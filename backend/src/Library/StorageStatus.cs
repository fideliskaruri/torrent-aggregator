using TorrentFlow.Domain;

namespace TorrentFlow.Library;

public sealed record StoragePathStatus(bool Online, long? FreeBytes, DateTimeOffset CheckedAt);

public interface IStorageStatus
{
    bool IsOnline(string rootPath);
    string Label(string rootPath);
    StoragePathStatus Status(string rootPath);
    StoragePathStatus CachedStatus(string rootPath) => new(false, null, DateTimeOffset.MinValue);
    void Update(string rootPath, bool online, long? freeBytes);
    void Update(StorageRootRow root, bool online, long? freeBytes) => Update(root.Path, online, freeBytes);
}

public sealed class StorageStatus : IStorageStatus
{
    private readonly Dictionary<string, StoragePathStatus> states = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, (string Id, DateTimeOffset CreatedAt, long Version)> versions = new(StringComparer.OrdinalIgnoreCase);
    private readonly object gate = new();

    public bool IsOnline(string rootPath) => Status(rootPath).Online;

    public StoragePathStatus Status(string rootPath)
    {
        lock (gate)
            if (states.TryGetValue(Key(rootPath), out var status)) return status;
        // Before the watcher's first pass, answer from the disk so startup never treats every drive as unplugged.
        bool exists;
        try { exists = Directory.Exists(rootPath); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { exists = false; }
        return new(exists, null, DateTimeOffset.MinValue);
    }

    public StoragePathStatus CachedStatus(string rootPath)
    {
        lock (gate)
            return states.TryGetValue(Key(rootPath), out var state)
                ? state : new(false, null, DateTimeOffset.MinValue);
    }

    public void Update(string rootPath, bool online, long? freeBytes)
    {
        lock (gate) states[Key(rootPath)] = new(online, online ? freeBytes : null, DateTimeOffset.UtcNow);
    }

    public void Update(StorageRootRow root, bool online, long? freeBytes)
    {
        lock (gate)
        {
            var key = Key(root.Path);
            if (versions.TryGetValue(key, out var prior) &&
                (prior.CreatedAt > root.CreatedAt || prior.CreatedAt == root.CreatedAt &&
                    (prior.Id != root.Id || prior.Version > root.Version))) return;
            versions[key] = (root.Id, root.CreatedAt, root.Version);
            states[key] = new(online && root.Enabled, online && root.Enabled ? freeBytes : null, DateTimeOffset.UtcNow);
        }
    }

    public string Label(string rootPath)
    {
        try
        {
            var root = Path.GetPathRoot(rootPath);
            return root is { Length: 3 } && char.IsLetter(root[0]) && root[1] == ':' &&
                (root[2] == Path.DirectorySeparatorChar || root[2] == Path.AltDirectorySeparatorChar)
                ? root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                : rootPath;
        }
        catch
        {
            return rootPath;
        }
    }

    private static string Key(string path)
    {
        try { return Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar); }
        catch { return path; }
    }
}
