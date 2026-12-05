using Microsoft.Extensions.DependencyInjection;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Store;

namespace TorrentFlow.Targets;

public sealed record ReplacementFinalizationResult(bool Accepted, int Status, string? Reason = null,
    string? Message = null, LibraryDeleteResult? Deletion = null);

public sealed partial class TargetPipeline
{
    private static bool SameIntent(TargetRow? current, TargetRow expected) =>
        current is not null && current.Id == expected.Id && current.Version == expected.Version &&
        current.Kind == expected.Kind && current.State == expected.State &&
        current.ReplaceMediaFileId == expected.ReplaceMediaFileId &&
        current.ChosenReleaseHash == expected.ChosenReleaseHash &&
        current.PickedReleaseHash == expected.PickedReleaseHash;

    public async Task<ReplacementFinalizationResult> FinalizeReplacementAsync(string mediaFileId,
        bool keepBoth, CancellationToken ct, bool deleteWithoutPlaybackCheck = false,
        DeletionIntent intent = DeletionIntent.OwnerExplicit)
    {
        // Source selection and old-copy removal share this outer gate. Neither may replace
        // the intent while the other is awaiting playback or physical deletion.
        await libraryDeletionGate.WaitAsync(ct);
        var oldCopyRemoved = false;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var library = scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
            var storage = scope.ServiceProvider.GetRequiredService<IStorageStatus>();
            TargetRow target;
            MediaFileRow oldFile;
            MediaFileRow survivor;
            LibraryDeletePreview? preview = null;
            await stateGate.WaitAsync(ct);
            try
            {
                var old = await library.MediaFileAsync(mediaFileId, ct);
                if (old is null || old.Role != FileRole.Video)
                    return new(false, 404, "not-found", "File not found.");
                oldFile = old;
                var replacements = await store.ListAsync<TargetRow>(row =>
                    row.Kind == TargetKind.Replace && row.ReplaceMediaFileId == mediaFileId, ct);
                if (replacements.Length == 0)
                    return keepBoth ? new(true, 200) : new(false, 409, "not-ready", "The new copy isn't ready yet.");
                if (replacements.Length != 1 || replacements[0].State != TargetState.Done)
                    return new(false, 409, "not-ready", "The new copy isn't ready yet.");
                target = replacements[0];
                var bindings = await library.BindingsAsync(ct);
                var media = await library.MediaAsync(old.WorkId, ct);
                var ready = ReplacementCopy(target, bindings, media);
                if (ready is null)
                    return new(false, 409, "not-ready", "The new copy isn't ready yet.");
                survivor = ready;
                var roots = await library.RootsAsync(ct);
                VerifySurvivorOnDisk(survivor, roots.SingleOrDefault(row => row.Id == survivor.RootId), storage);
                if (!keepBoth)
                {
                    var sidecars = media.Where(file => file.ParentMediaFileId == oldFile.Id &&
                        file.Status == FilePresence.Present && file.MissingSince is null);
                    // Do not include the shared target: it also owns the surviving new copy.
                    preview = LibraryRemoval.PreviewFiles([oldFile, .. sidecars],
                        [.. await store.ListAsync<DownloadTargetRow>(null, ct)],
                        await library.DownloadsAsync(ct), bindings);
                }
            }
            finally { stateGate.Release(); }

            async Task ValidateCurrentAsync()
            {
                await stateGate.WaitAsync(ct);
                try
                {
                    var current = (await store.ListAsync<TargetRow>(row => row.Id == target.Id, ct)).SingleOrDefault();
                    var currentFile = await library.MediaFileAsync(survivor.Id, ct);
                    if (!SameIntent(current, target) || currentFile is null ||
                        currentFile.Version != survivor.Version || currentFile.Path != survivor.Path ||
                        currentFile.PhysicalKey != survivor.PhysicalKey || currentFile.RootId != survivor.RootId ||
                        currentFile.Bytes != survivor.Bytes || currentFile.MtimeUtc != survivor.MtimeUtc ||
                        currentFile.Status != FilePresence.Present || currentFile.MissingSince is not null)
                        throw new IOException("The replacement changed. Refresh the title and try again.");
                    var roots = await library.RootsAsync(ct);
                    VerifySurvivorOnDisk(currentFile, roots.SingleOrDefault(row => row.Id == currentFile.RootId), storage);
                }
                finally { stateGate.Release(); }
            }

            if (!keepBoth)
            {
                // Playback can await a remote server. Recheck the survivor and exact intent afterward.
                var deleted = await DeleteLibraryCoreAsync(preview!, ct, deleteWithoutPlaybackCheck,
                    intent, ValidateCurrentAsync);
                if (!deleted.Ok) return new(false, 409, Deletion: deleted);
                oldCopyRemoved = true;
            }
            else await ValidateCurrentAsync();

            await stateGate.WaitAsync(ct);
            try
            {
                var current = (await store.ListAsync<TargetRow>(row => row.Id == target.Id, ct)).SingleOrDefault();
                // Inventory removal clears the old-file foreign key in its own transaction.
                // Recognize only that exact transition, never a newer replacement intent.
                if (!keepBoth && current is { Kind: TargetKind.Acquire, State: TargetState.Done,
                        ReplaceMediaFileId: null, ReplacementMode: null } &&
                    current.Version == target.Version + 1 && current.ChosenReleaseHash == target.ChosenReleaseHash)
                    return new(true, 200);
                if (!SameIntent(current, target))
                    return new(false, 409, "changed", "The replacement changed. Refresh the title and try again.");
                await CommitAsync(store, [new RowWrite(target with
                {
                    Kind = TargetKind.Acquire, ReplaceMediaFileId = null, ReplacementMode = null,
                    UpdatedAt = DateTimeOffset.UtcNow, Version = target.Version + 1,
                }, target.Version, null)], [], ct);
                return new(true, 200);
            }
            finally { stateGate.Release(); }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return new(false, 409, "replacement-unavailable",
                oldCopyRemoved ? "The old copy was removed, but finalization could not finish. Refresh the title. " + ex.Message :
                "The new copy or its drive is unavailable or changed. The existing copy was kept. " + ex.Message);
        }
        finally { libraryDeletionGate.Release(); }
    }

    private static void VerifySurvivorOnDisk(MediaFileRow survivor, StorageRootRow? root, IStorageStatus storage)
    {
        LibraryPaths.NoLinks(survivor.Path);
        if (survivor.RootId is not null)
        {
            if (root is null || !root.Online || root.ReviewRequired || !storage.IsOnline(root.Path) ||
                !LibraryPaths.IsInside(root.Path, survivor.Path))
                throw new IOException("The replacement's storage location is unavailable.");
            ManualDownloadDestination.VerifyRoot(root);
        }
        var info = new FileInfo(survivor.Path);
        if (!info.Exists || info.Length != survivor.Bytes)
            throw new IOException("The new copy is missing or changed on disk.");
    }
}
