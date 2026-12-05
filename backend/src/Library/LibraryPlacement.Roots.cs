using System.Collections.Immutable;
using System.Collections.Concurrent;
using TorrentFlow.Domain;

namespace TorrentFlow.Library;

public sealed partial class LibraryPlacement
{
    // Live marker/path changes exclude recovery checks; after a crash the persisted
    // offline review checkpoint is resolved by the ordinary identity rules.
    private static readonly ConcurrentDictionary<string, byte> confirmingRoots = new(StringComparer.Ordinal);
    public Task<ImmutableArray<StorageRootRow>> RootsAsync(CancellationToken ct) => repository.RootsAsync(ct);

    public async Task<LibraryRootResult> SetDownloadRootAsync(string path, long? maxBytes, CancellationToken ct)
    {
        string? changingRoot = null;
        try
        {
            if (!Path.IsPathFullyQualified(path) || maxBytes is <= 0)
                return RootFailure("InvalidRoot", "Choose a full download folder and a positive storage limit.");
            path = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var roots = await repository.RootsAsync(ct);
            var current = roots.FirstOrDefault(r => r.AutomaticPlacementAllowed && r.Priority == 0);
            if (current is not null)
            {
                if (!confirmingRoots.TryAdd(current.Id, 0))
                    return RootFailure("RootConflict", "This storage location is being changed. Try again shortly.");
                changingRoot = current.Id;
            }
            ValidateRootPath(path, roots, current?.Id);
            LibraryPaths.NoLinks(path);
            var now = DateTimeOffset.UtcNow;
            Directory.CreateDirectory(path);
            var serial = LibraryPaths.Volume(path);
            if (current is not null)
            {
                if (LibraryPaths.PhysicalKey(path) != current.PhysicalKey)
                {
                    var media = (await repository.MediaAsync(null, ct)).Any(m => m.RootId == current.Id);
                    var files = (await repository.BindingsAsync(ct)).Any(f =>
                        new[] { f.FinalPath, f.EnginePath, f.PartialPath }.OfType<string>()
                            .Any(p => LibraryPaths.IsInside(current.Path, p)));
                    if (media || files)
                        return RootFailure("RootInUse", "Remove or move the files using this location before changing its path.");
                }
                var checkpoint = current with { Online = false, ReviewRequired = true,
                    LastError = "Location confirmation did not finish. Confirm it again.",
                    UpdatedAt = now, Version = current.Version + 1 };
                if (!await repository.SaveRootAsync(checkpoint, current.Version, ct))
                    return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
                storage.Update(checkpoint, false, null);
                current = checkpoint;
                ct.ThrowIfCancellationRequested();
                WriteCheckedIdentity(path, current.Id, serial);
                var updated = current with { Path = path, PhysicalKey = LibraryPaths.PhysicalKey(path),
                    VolumeSerial = serial, MaxAllocatedBytes = maxBytes ?? current.MaxAllocatedBytes, Enabled = true,
                    Online = true, ReviewRequired = false, LastError = null, LastCheckedAt = now,
                    UpdatedAt = now, Version = current.Version + 1 };
                if (!await repository.SaveRootAsync(updated, current.Version, ct))
                    return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
                storage.Update(updated, true, ReadFreeBytes(path));
                return new(updated, null);
            }
            return await AddRootAsync(new(path, [.. Enum.GetValues<LibraryKind>()], 0, 0,
                MaxAllocatedBytes: maxBytes), ct);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        { return RootFailure("InvalidRoot", ex.Message); }
        finally { if (changingRoot is not null) confirmingRoots.TryRemove(changingRoot, out _); }
    }

    public async Task<LibraryRootResult> AddRootAsync(LibraryRootInput input, CancellationToken ct)
    {
        try
        {
            if (!Path.IsPathFullyQualified(input.Path))
                return RootFailure("InvalidRoot", "Choose the full path to a folder, not a relative path.");
            if (input.ReserveBytes < 0 || input.MaxAllocatedBytes is <= 0 ||
                input.Kinds.IsDefaultOrEmpty || input.Kinds.Any(k => !Enum.IsDefined(k)) ||
                input.Kinds.Distinct().Count() != input.Kinds.Length)
                return RootFailure("InvalidRoot", "Choose at least one valid library type and non-negative limits.");
            var roots = await repository.RootsAsync(ct);
            var path = Path.GetFullPath(input.Path).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            ValidateRootPath(path, roots, null);
            LibraryPaths.NoLinks(path);
            Directory.CreateDirectory(path);
            var now = DateTimeOffset.UtcNow;
            var serial = LibraryPaths.Volume(path);
            var root = new StorageRootRow
            {
                Id = Guid.NewGuid().ToString("N"), Path = path, PhysicalKey = LibraryPaths.PhysicalKey(path),
                Kinds = input.Kinds, LibraryFolders = input.Folders ?? LibraryPaths.DefaultFolders,
                VolumeSerial = serial, Priority = roots.Where(r => r.AutomaticPlacementAllowed)
                    .Select(r => r.Priority).DefaultIfEmpty(-1).Max() + 1,
                ReserveBytes = input.ReserveBytes, MaxAllocatedBytes = input.MaxAllocatedBytes,
                Enabled = true, Online = true, ReviewRequired = false, LastCheckedAt = now, LastError = null,
                CreatedAt = now, UpdatedAt = now, Version = 1,
            };
            if (!confirmingRoots.TryAdd(root.Id, 0))
                return RootFailure("RootConflict", "This storage location is being changed. Try again shortly.");
            try
            {
                var checkpoint = root with { Online = false, ReviewRequired = true,
                    LastError = "Location confirmation did not finish. Confirm it again." };
                if (!await repository.SaveRootAsync(checkpoint, null, ct))
                    return RootFailure("RootConflict", "This location could not be saved. Refresh the list and try again.");
                storage.Update(checkpoint, false, null);
                ct.ThrowIfCancellationRequested();
                try { WriteCheckedIdentity(path, root.Id, serial); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
                {
                    return RootFailure("RootNeedsConfirmation",
                        "Location saved. Close this dialog and choose Confirm location to finish.");
                }
                root = root with { Version = checkpoint.Version + 1 };
                if (!await repository.SaveRootAsync(root, checkpoint.Version, ct))
                    return RootFailure("RootNeedsConfirmation",
                        "Location saved. Close this dialog and check it in Storage locations.");
                storage.Update(root, true, ReadFreeBytes(path));
                return new(root, null);
            }
            finally { confirmingRoots.TryRemove(root.Id, out _); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        { return RootFailure("InvalidRoot", ex.Message); }
    }

    public Task<LibraryRootResult> CheckRootAsync(string id, CancellationToken ct) => CheckRootCoreAsync(id, null, ct);

    public Task<LibraryRootResult> CheckRootAsync(string id, long expectedVersion, CancellationToken ct) =>
        CheckRootCoreAsync(id, expectedVersion, ct);

    private async Task<LibraryRootResult> CheckRootCoreAsync(string id, long? expectedVersion, CancellationToken ct)
    {
        var root = (await repository.RootsAsync(ct)).SingleOrDefault(r => r.Id == id);
        if (root is null) return RootFailure("RootNotFound", "This storage location no longer exists.");
        if (expectedVersion is { } version && (!root.Enabled || root.Version != version))
            return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
        if (confirmingRoots.ContainsKey(root.Id))
            return RootFailure("RootConflict", "This storage location is being confirmed. Try again shortly.");
        var online = false;
        string? error = null;
        string? actualSerial = null;
        var legacyMarker = false;
        var identityMismatch = false;
        try
        {
            LibraryPaths.NoLinks(root.Path);
            if (Directory.Exists(root.Path))
            {
                actualSerial = LibraryPaths.Volume(root.Path);
                var marker = StorageIdentity.ReadMarker(root.Path, root.Id, actualSerial);
                legacyMarker = string.IsNullOrEmpty(root.VolumeSerial) && !marker.Exists && !root.ReviewRequired;
                var identityMatches = legacyMarker || actualSerial == root.VolumeSerial && marker.Matches;
                identityMismatch = !identityMatches;
                online = identityMatches;
                if (identityMismatch) error = "Cannot verify this storage location. Confirm it if it is the right drive.";
            }
            else error = "This location is offline. Reconnect it and check again.";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        { error = "This location is offline. Reconnect it and check again."; }

        var now = DateTimeOffset.UtcNow;
        var inventory = (await repository.MediaAsync(null, ct)).Where(m => m.RootId == id).ToArray();
        var seen = new HashSet<string>();
        if (online)
        {
            foreach (var file in inventory)
            {
                try
                {
                    LibraryPaths.NoLinks(file.Path);
                    var info = new FileInfo(file.Path);
                    if (info.Exists && info.Length == file.Bytes) seen.Add(file.Id);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { }
            }
        }
        var updated = root with { Online = online,
            ReviewRequired = online ? false : root.ReviewRequired || identityMismatch,
            VolumeSerial = online && legacyMarker ? actualSerial! : root.VolumeSerial,
            LastError = error, LastCheckedAt = now, UpdatedAt = now, Version = root.Version + 1 };
        var changes = inventory.Select(m => (File: m, Status:
                online ? seen.Contains(m.Id) ? FilePresence.Present : FilePresence.Missing
                    : FilePresence.Offline))
            .Where(item => item.File.Status != item.Status)
            .Select(item => item.File with { Status = item.Status,
                LastSeenAt = item.Status == FilePresence.Present ? now : item.File.LastSeenAt,
                MissingSince = item.Status == FilePresence.Missing ? item.File.MissingSince ?? now : null,
                MissingConfirmedAt = item.Status == FilePresence.Present ? null : item.File.MissingConfirmedAt,
                Version = item.File.Version + 1 }).ToImmutableArray();
        if (!await repository.SaveRootCheckAsync(updated, root.Version, changes, ct))
            return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
        if (online && legacyMarker) StorageIdentity.WriteMarker(root.Path, root.Id, actualSerial!);
        storage.Update(updated, online, online ? ReadFreeBytes(root.Path) : null);
        return new(updated, null);
    }

    public async Task<LibraryRootResult> ConfigureRootAsync(string id, LibraryRootConfiguration input, CancellationToken ct)
    {
        var root = (await repository.RootsAsync(ct)).SingleOrDefault(r => r.Id == id);
        if (root is null) return RootFailure("RootNotFound", "This storage location no longer exists.");
        if (input.ExpectedVersion != root.Version || input.Priority != root.Priority ||
            input.ReserveBytes < 0 || input.MaxAllocatedBytes is <= 0 || input.Kinds.IsDefaultOrEmpty ||
            input.Kinds.Any(k => !Enum.IsDefined(k)) || input.Kinds.Distinct().Count() != input.Kinds.Length)
            return RootFailure("InvalidSettings", "Reload the location, choose valid settings, and try again.");
        if (input.ConfirmIdentity && !confirmingRoots.TryAdd(root.Id, 0))
            return RootFailure("RootConflict", "This storage location is already being confirmed.");
        try
        {
            var updated = root with { ReserveBytes = input.ReserveBytes,
                MaxAllocatedBytes = input.ClearMaxAllocatedBytes ? null : input.MaxAllocatedBytes ?? root.MaxAllocatedBytes,
                Enabled = input.Enabled, Kinds = input.Kinds, UpdatedAt = DateTimeOffset.UtcNow,
                Version = root.Version + 1 };
            if (input.ConfirmIdentity)
            {
                try
                {
                    LibraryPaths.NoLinks(root.Path);
                    if (!Directory.Exists(root.Path))
                        return RootFailure("DriveOffline", "Reconnect this location before confirming its identity.");
                    var serial = LibraryPaths.Volume(root.Path);
                    // Persist a recoverable, offline identity checkpoint before touching disk.
                    // A losing settings CAS must never rewrite the marker. Desired settings
                    // are applied only by the final save, not this confirmation checkpoint.
                    var checkpoint = root with { Online = false, ReviewRequired = true,
                        LastError = "Location confirmation did not finish. Confirm it again.",
                        UpdatedAt = DateTimeOffset.UtcNow, Version = root.Version + 1 };
                    if (!await repository.SaveRootAsync(checkpoint, root.Version, ct))
                        return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
                    storage.Update(checkpoint, false, null);
                    root = checkpoint;
                    ct.ThrowIfCancellationRequested();
                    WriteCheckedIdentity(root.Path, root.Id, serial);
                    updated = updated with { VolumeSerial = serial, Online = true, ReviewRequired = false,
                        LastError = null, LastCheckedAt = DateTimeOffset.UtcNow, Version = root.Version + 1 };
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
                { return RootFailure("InvalidRoot", ex.Message); }
            }
            if (!await repository.SaveRootAsync(updated, root.Version, ct))
                return RootFailure("RootConflict", "The storage settings changed. Reload them and try again.");
            if (input.ConfirmIdentity) storage.Update(updated, true, ReadFreeBytes(root.Path));
            else if (!input.Enabled) storage.Update(updated, false, null);
            else if (!root.Enabled && updated is { Online: true, ReviewRequired: false } && QuickIdentityMatches(updated))
                storage.Update(updated, true, ReadFreeBytes(root.Path));
            else
            {
                var currentStatus = storage.Status(root.Path);
                storage.Update(updated, currentStatus.Online, currentStatus.FreeBytes);
            }
            return new(updated, null);
        }
        finally { if (input.ConfirmIdentity) confirmingRoots.TryRemove(root.Id, out _); }
    }

    public async Task<LibraryRootResult> RemoveRootAsync(string id, CancellationToken ct)
    {
        var roots = await repository.RootsAsync(ct);
        var root = roots.SingleOrDefault(r => r.Id == id);
        if (root is null) return RootFailure("RootNotFound", "This storage location no longer exists.");
        if (!confirmingRoots.TryAdd(root.Id, 0))
            return RootFailure("RootConflict", "This storage location is being changed. Try again shortly.");
        try
        {
            if (root.AutomaticPlacementAllowed && roots.Count(r => r.AutomaticPlacementAllowed) <= 1)
                return RootFailure("LastRoot", "Keep at least one storage location. Turn off this location after adding another.");
            if (root.AutomaticPlacementAllowed && root.Enabled && roots.Count(r => r.AutomaticPlacementAllowed && r.Enabled) <= 1)
                return RootFailure("LastRoot", "Keep at least one location enabled. Turn off this location only after enabling another.");
            if ((await repository.MediaAsync(null, ct)).Any(m => m.RootId == id))
                return RootFailure("RootInUse", "Remove or move the titles stored here before removing this location. You can turn it off instead.");
            if (!await repository.RemoveRootAsync(id, root.Version, ct))
                return RootFailure("RootInUse", "Remove or move unfinished downloads using this location first. You can turn it off instead.");
            storage.Update(root with { Enabled = false, Version = root.Version + 1 }, false, null);
            return new(null, null);
        }
        finally { confirmingRoots.TryRemove(root.Id, out _); }
    }

    public Task<bool> ReorderRootsAsync(ImmutableArray<string> ids, CancellationToken ct) =>
        repository.ReorderRootsAsync(ids, ct);

    private static void ValidateRootPath(string path, ImmutableArray<StorageRootRow> roots, string? exceptId)
    {
        if (path == Path.GetPathRoot(path)?.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))
            throw new ArgumentException("Choose a folder on the drive, not the drive root.");
        var key = LibraryPaths.PhysicalKey(path);
        foreach (var root in roots.Where(r => r.Id != exceptId))
            if (key == root.PhysicalKey || LibraryPaths.IsInside(root.Path, path) || LibraryPaths.IsInside(path, root.Path))
                throw new ArgumentException($"This folder overlaps the storage location {root.Path}. Choose a separate folder.");
    }

    private static long? ReadFreeBytes(string path)
    {
        try { return LibraryPaths.FreeBytes(path); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return null; }
    }

    private static void WriteCheckedIdentity(string path, string rootId, string serial)
    {
        LibraryPaths.NoLinks(path);
        if (LibraryPaths.Volume(path) != serial)
            throw new IOException("The storage location changed. Reconnect the right drive and try again.");
        StorageIdentity.WriteMarker(path, rootId, serial);
        if (LibraryPaths.Volume(path) != serial || !StorageIdentity.MarkerMatches(path, rootId, serial))
            throw new IOException("The storage location changed. Reconnect the right drive and try again.");
    }

    private static bool QuickIdentityMatches(StorageRootRow root)
    {
        try
        {
            LibraryPaths.NoLinks(root.Path);
            return Directory.Exists(root.Path) && LibraryPaths.Volume(root.Path) == root.VolumeSerial &&
                StorageIdentity.MarkerMatches(root.Path, root.Id, root.VolumeSerial);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return false; }
    }
}
