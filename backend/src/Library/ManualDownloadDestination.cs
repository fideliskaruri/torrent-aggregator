using System.Collections.Immutable;
using TorrentFlow.Domain;

namespace TorrentFlow.Library;

/// <summary>Validated one-off acquisition placement. It does not save roots or alter automatic pins.</summary>
public sealed record ManualDownloadDestination(StorageRootRow Root, string Directory, bool NewRoot)
{
    public static string Normalize(string input)
    {
        if (string.IsNullOrWhiteSpace(input) || !Path.IsPathFullyQualified(input) ||
            input.Contains('\0') || input.Split('/', '\\').Any(segment => segment is "." or ".."))
            throw new ArgumentException("Choose a full folder path without parent-directory segments.");
        var path = Path.GetFullPath(input).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        if (path == Path.GetPathRoot(path)?.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))
            throw new ArgumentException("Choose a folder, not the drive root.");
        var relative = Path.GetRelativePath(Path.GetPathRoot(path)!, path);
        if (relative.Split(['/', '\\'], StringSplitOptions.RemoveEmptyEntries).Any(segment =>
            LibraryPaths.SafeLeaf(segment) != segment || segment.Length > 240) || path.Length > (OperatingSystem.IsWindows() ? 32700 : 4096))
            throw new ArgumentException("The folder path contains an illegal, reserved or overly long name.");
        LibraryPaths.NoLinks(path);
        if (File.Exists(path)) throw new ArgumentException("Choose a folder, not an existing file.");
        return path;
    }

    public static bool SameDirectory(string? left, string? right) => left is null || right is null
        ? left is null && right is null : LibraryPaths.PhysicalKey(left) == LibraryPaths.PhysicalKey(right);

    public static void VerifyRoot(StorageRootRow root)
    {
        LibraryPaths.NoLinks(root.Path);
        if (!root.Enabled || !root.Online || root.ReviewRequired || !System.IO.Directory.Exists(root.Path) ||
            string.IsNullOrWhiteSpace(root.VolumeSerial) || LibraryPaths.Volume(root.Path) != root.VolumeSerial ||
            !StorageIdentity.MarkerMatches(root.Path, root.Id, root.VolumeSerial))
            throw new IOException("The selected location is unavailable or its drive identity changed. Check it in Storage settings.");
    }

    public static async Task<ManualDownloadDestination> PrepareAsync(ILibraryRepository repository,
        string workId, LibraryKind kind, string input, long? newLocationMaxBytes, string? expectedRootId,
        CancellationToken ct)
    {
        var path = Normalize(input);
        var roots = await repository.RootsAsync(ct);
        var containing = roots.Where(root => SameDirectory(root.Path, path) || LibraryPaths.IsInside(root.Path, path)).ToArray();
        if (containing.Length > 1) throw new ArgumentException("The folder belongs to overlapping storage locations. Fix their configuration first.");
        var root = containing.SingleOrDefault();
        if (expectedRootId is not null && root?.Id != expectedRootId)
            throw new InvalidOperationException("The accepted storage location changed. Reload before trying again.");
        foreach (var other in roots.Where(other => other.Id != root?.Id))
            if (LibraryPaths.IsInside(path, other.Path))
                throw new ArgumentException("This folder contains another storage location. Choose a separate folder.");
        foreach (var folder in (await repository.FoldersAsync(ct)).Where(folder => folder.WorkId != workId))
        {
            var owner = folder.RootId is null ? null : roots.SingleOrDefault(item => item.Id == folder.RootId);
            var existing = owner is null ? folder.ExternalItemFolder : folder.RelativeItemFolder is null ? null :
                LibraryPaths.Within(owner.Path, folder.RelativeItemFolder);
            if (existing is not null && (SameDirectory(path, existing) || LibraryPaths.IsInside(existing, path) || LibraryPaths.IsInside(path, existing)))
                throw new ArgumentException("This folder overlaps another title's library folder. Choose a separate folder.");
        }
        if (root is not null)
        {
            VerifyRoot(root);
            if (!root.Kinds.Contains(kind)) throw new ArgumentException("This storage location does not accept this media type.");
            if (newLocationMaxBytes is not null && newLocationMaxBytes != root.MaxAllocatedBytes)
                throw new ArgumentException("This folder already has a storage limit. Change it in Storage settings instead.");
            return new(root, path, false);
        }
        if (newLocationMaxBytes is not > 0)
            throw new ArgumentException("Set a positive space limit for this new download folder.");
        var ancestor = new DirectoryInfo(path);
        while (!ancestor.Exists) ancestor = ancestor.Parent ?? throw new IOException("The destination drive is unavailable.");
        LibraryPaths.NoLinks(ancestor.FullName);
        var serial = LibraryPaths.Volume(ancestor.FullName);
        var now = DateTimeOffset.UtcNow;
        root = new StorageRootRow
        {
            Id = Guid.NewGuid().ToString("N"), Path = path, PhysicalKey = LibraryPaths.PhysicalKey(path),
            Kinds = [kind], LibraryFolders = LibraryPaths.DefaultFolders, VolumeSerial = serial,
            Priority = int.MaxValue, AutomaticPlacementAllowed = false, ReserveBytes = 0,
            MaxAllocatedBytes = newLocationMaxBytes, Enabled = true, Online = true, ReviewRequired = false,
            LastCheckedAt = now, CreatedAt = now, UpdatedAt = now, Version = 1,
        };
        // Never replace an identity marker in a pre-existing directory.
        if (System.IO.Directory.Exists(path) && StorageIdentity.ReadMarker(path) is not null)
            throw new ArgumentException("This folder already has a storage identity. Check its existing location first.");
        return new(root, path, true);
    }
}
