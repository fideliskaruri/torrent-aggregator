using System.Collections.Immutable;
using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TorrentFlow.Domain;
using TorrentFlow.Engine;
using TorrentFlow.Library;
using TorrentFlow.Store;

namespace TorrentFlow.Targets;

internal sealed partial class TargetTransfers(IServiceScopeFactory scopes, IEngine engine,
    ILogger<TargetPipeline> logger)
{
    private const string Prefix = "targets:";
    private const long SpaceWakeBytes = 1_000_000_000;
    private readonly SemaphoreSlim gate = new(1, 1);
    private sealed class DeletionSlot { internal readonly SemaphoreSlim Gate = new(1, 1); internal int Users; }
    private readonly Dictionary<string, DeletionSlot> deletionSlots = new(StringComparer.Ordinal);
    private readonly object deletionSlotGate = new();
    private readonly ConcurrentDictionary<string, byte> deleting = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Task> filingTasks = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, CancellationTokenSource> filingCancellations = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, long> noSpaceBaselines = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, DateTimeOffset> engineErrorRestarts = new(StringComparer.Ordinal);
    internal Task WaitForFilingAsync() => Task.WhenAll(filingTasks.Values);

    private static WaitReason PlacementWaitReason(string code) => code switch
    {
        nameof(WaitReason.DriveOffline) => WaitReason.DriveOffline,
        nameof(WaitReason.NoDriveSpace) => WaitReason.NoDriveSpace,
        nameof(WaitReason.MappingUncertain) => WaitReason.MappingUncertain,
        _ => WaitReason.PlacementBlocked,
    };

    private static bool IsDiskFull(EngineSnapshot snapshot) =>
        snapshot.Failure is { Code: "engine_error" } failure &&
        (snapshot.ErrorHResult is unchecked((int)0x80070070) or unchecked((int)0x80070027) ||
            failure.Message.Contains("not enough space", StringComparison.OrdinalIgnoreCase));

    private static long? FreeBytes(string path)
    {
        try
        {
            var drive = Path.GetPathRoot(path);
            return drive is null ? null : new DriveInfo(drive).AvailableFreeSpace;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { return null; }
    }

    private bool SpaceAvailableAgain(string downloadId, StorageRootRow? root)
    {
        if (root is null || !noSpaceBaselines.TryGetValue(downloadId, out var baseline) ||
            FreeBytes(root.Path) is not { } current || current < baseline + SpaceWakeBytes) return false;
        noSpaceBaselines.TryRemove(downloadId, out _);
        return true;
    }

    // A saved file list is not enough to start: the engine also needs the torrent's metadata on disk.
    private async Task CacheMetadataAsync(Candidate candidate, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(60));
        try
        {
            var attachment = await engine.AttachProbeAsync(candidate, deadline.Token);
            if (attachment.Handle is { } probe) await engine.ReleaseProbeAsync(probe, CancellationToken.None);
        }
        catch (OperationCanceledException) when (deadline.IsCancellationRequested && !ct.IsCancellationRequested)
        {
            logger.LogInformation("Metadata for {Hash} did not arrive in time; the start will be retried.", candidate.Release.Id);
        }
    }

    private async Task CleanRetiredAsync(TargetStore store, ILibraryDownloadRepository repository,
        DownloadRow download, ImmutableArray<DownloadFileRow> files,
        IEnumerable<DownloadTargetRow> links, CancellationToken ct)
    {
        foreach (var file in files.Where(f => !f.Filed && f.EnginePath is not null))
        {
            LibraryPaths.NoLinks(file.EnginePath!);
            if (File.Exists(file.EnginePath)) File.Delete(file.EnginePath);
        }
        if (!await repository.RemoveDownloadFilesAsync(download.Id, ct))
            throw new IOException("The previous source's files could not be cleaned. Trying again.");
        await TargetPipeline.CommitAsync(store, [], [.. links.Where(l => l.DownloadId == download.Id)
            .Select(l => new RowDelete(StoreTable.DownloadTarget, l.Id, null, l)),
            new(StoreTable.Download, download.Id, download.Version, null)], ct);
        await engine.DeleteTorrentAsync(download.Id, ct);
    }

    internal async Task AdmitAsync(WorkSnapshot work, ImmutableArray<TargetRow> targets, Assignment assignment,
        Candidate candidate, ImmutableArray<TorrentFile> metadata, ProbeHandle? handle,
        Func<string, TargetState, WaitReason?, string?, Task> change, SemaphoreSlim stateGate, CancellationToken ct)
    {
        if (handle is null && await engine.MetadataAsync(assignment.Hash, ct) is null)
            await CacheMetadataAsync(candidate, ct);
        await gate.WaitAsync(ct);
        Failure? admissionFailure = null;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var library = scope.ServiceProvider.GetRequiredService<ILibraryPlacement>();
            var repository = (ILibraryDownloadRepository)scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
            var current = await store.ListAsync<TargetRow>(row => row.WorkId == work.Work.Id, ct);
            targets = [.. targets.Where(t => current.Any(c => c.Id == t.Id && c.State == TargetState.Searching &&
                c.LeaseToken == t.LeaseToken))];
            if (targets.IsEmpty) return;
            var owned = await library.OwnedAsync(new(work.Work.Id,
                [.. targets.Where(t => t.EpisodeId is not null).Select(t => t.EpisodeId!)], targets[0].EpisodeId is null), ct);
            targets = [.. targets.Where(t => !owned.Any(o => o.EpisodeId == t.EpisodeId))];
            if (targets.IsEmpty) return;
            assignment = assignment with
            {
                TargetIds = [.. targets.Select(t => t.Id)],
                Files = [.. assignment.Files.Where(f => targets.Any(t => t.Id == f.TargetId))],
            };
            var oldDownload = (await store.ListAsync<DownloadRow>(null, ct))
                .SingleOrDefault(d => d.Hash == assignment.Hash);
            if (oldDownload is not null)
            {
                await JoinExistingAsync(store, library, repository, work, targets, assignment, metadata,
                    owned, oldDownload, change, stateGate, ct);
                return;
            }
            var destinationRoot = targets[0].DestinationRootId;
            var destinationDirectory = targets[0].DestinationDirectory;
            if (targets.Any(target => target.DestinationRootId != destinationRoot ||
                    !ManualDownloadDestination.SameDirectory(target.DestinationDirectory, destinationDirectory)))
            {
                foreach (var target in targets) await change(target.Id, TargetState.Waiting,
                    WaitReason.PlacementBlocked, "These items have different accepted destination folders.");
                return;
            }
            var placement = await library.PlaceAsync(new(work, targets, assignment, metadata,
                await library.RootsAsync(ct), owned, destinationRoot, destinationDirectory, null), ct);
            if (placement.Failure is { } failure)
            {
                foreach (var target in targets) await change(target.Id, TargetState.Waiting,
                    PlacementWaitReason(failure.Code), failure.Message);
                return;
            }
            var root = (await library.RootsAsync(ct)).Single(r => r.Id == placement.RootId);
            var itemFolder = placement.ItemDirectory ?? throw new IOException("The accepted download folder is unavailable.");
            var id = Prefix + assignment.Hash;
            var files = TorrentFlow.Library.DownloadFiling.BindUnwanted(id, assignment.Hash, itemFolder, metadata, placement.Files);
            var token = Guid.NewGuid().ToString("N");
            var now = DateTimeOffset.UtcNow;
            var claim = await engine.ClaimAdmissionAsync(new(token, assignment.Hash, id, handle, now.AddSeconds(90)), ct);
            if (!claim.Accepted)
            {
                foreach (var target in targets) await change(target.Id, TargetState.Waiting,
                    WaitReason.WaitingForSeeders, "No seeders yet, checking again soon");
                return;
            }
            try
            {
                var download = new DownloadRow { Id = id, Hash = assignment.Hash, Intent = DownloadIntent.Run, RootId = root.Id, AddedAt = now, FinishedAt = null, AdmissionToken = token, ResumeArtifact = null, RawIntentId = null, Version = 1 };
                await stateGate.WaitAsync(ct);
                try
                {
                    current = await store.ListAsync<TargetRow>(row => row.WorkId == work.Work.Id, ct);
                    var claimedTargets = targets.Select(t => current.Single(c => c.Id == t.Id)).ToArray();
                    if (claimedTargets.Any(t => t.State != TargetState.Searching || targets.All(p => p.Id != t.Id ||
                        p.LeaseToken != t.LeaseToken))) return;
                    await TargetPipeline.CommitAsync(store, [new(download, null, null),
                        .. FetchingWrites(claimedTargets, assignment.Hash, id, now),
                        .. claimedTargets.Select(t => new RowWrite(new DownloadTargetRow { Id = $"{id}:{t.Id}", DownloadId = id, TargetId = t.Id, Role = AssociationRole.Current, CreatedAt = now }, null, null))], [], ct);
                }
                finally { stateGate.Release(); }
                if (!await repository.SavePlacementAsync(files, placement.Folders, ct))
                    throw new IOException("The library placement changed.");
                var fresh = await store.ListAsync<TargetRow>(row => row.WorkId == work.Work.Id, ct);
                if (targets.Any(t => fresh.All(f => f.Id != t.Id || f.State != TargetState.Fetching)))
                    throw new IOException("The download intent changed before it could start.");
                var admission = new EngineAdmission(download, candidate,
                        [.. files.Select(f => new FileBinding(f.FileIndex, f.EnginePath!, f.Selected, root.Path))], token);
                await TargetQueue.ApplyAsync(engine, store, ct);
                var result = handle is null ? await engine.StartAsync(admission, ct) :
                    await engine.AdmitFromProbeAsync(handle, admission, ct);
                if (!result.Accepted)
                {
                    admissionFailure = result.Failure;
                    throw new IOException(result.Failure?.Message ?? "The download could not start. Trying again later.");
                }
                if (engine is MonoTorrentEngine concrete) await concrete.SaveDevStateAsync(ct);
            }
            catch (Exception ex)
            {
                await engine.StopAndReleaseFilesAsync(id, CancellationToken.None);
                await stateGate.WaitAsync(CancellationToken.None);
                try
                {
                    var persisted = (await store.ListAsync<DownloadRow>(row => row.Id == id, CancellationToken.None))
                        .SingleOrDefault(d => d.AdmissionToken == token);
                    if (persisted is not null)
                    {
                        if (!await repository.RemoveDownloadFilesAsync(id, CancellationToken.None))
                            throw new IOException("The failed download could not be rolled back.");
                        var affected = await store.ListAsync<TargetRow>(row => row.WorkId == work.Work.Id, CancellationToken.None);
                        var links = await store.ListAsync<DownloadTargetRow>(null, CancellationToken.None);
                        var failedAt = DateTimeOffset.UtcNow;
                        var reason = admissionFailure?.Code.Contains("metadata", StringComparison.OrdinalIgnoreCase) == true
                            ? WaitReason.MetadataUnavailable : WaitReason.SourceFailure;
                        var message = admissionFailure?.Message ?? ex.Message;
                        var retryAt = admissionFailure?.RetryAt is { } due && due > failedAt.AddMinutes(5)
                            ? due : failedAt.AddMinutes(5);
                        var failed = affected.Where(t => targets.Any(a => a.Id == t.Id && a.LeaseToken == t.LeaseToken) &&
                            t.ChosenReleaseHash == assignment.Hash && t.State == TargetState.Fetching).ToArray();
                        await TargetPipeline.CommitAsync(store,
                            [.. failed.Select(t => new RowWrite(t with { State = TargetState.Waiting, ChosenReleaseHash = null,
                                    ReasonCode = reason, ReasonText = $"{admissionFailure?.Code ?? "admission_failed"}: {message}",
                                    NextTryAt = retryAt, ResumeState = TargetState.Wanted, LeaseToken = null, LeaseUntil = null,
                                    UpdatedAt = failedAt, Version = t.Version + 1 }, t.Version, null)),
                                .. failed.Select(t => new RowWrite(new AttemptRow { Id = Guid.NewGuid().ToString("N"), TargetId = t.Id, WorkId = t.WorkId, ReleaseHash = assignment.Hash, ActorUserId = t.CreatedBy, Kind = AttemptKind.Fetch, StartedAt = failedAt, EndedAt = failedAt, Outcome = "Waiting", ReasonCode = admissionFailure?.Code ?? "admission_failed", ReasonText = message, Decision = null, LegacyContext = null, BatchId = t.BatchId, DownloadId = id, DeadlineAt = null, Swap = null },
                                    null, null))],
                            [.. links.Where(l => l.DownloadId == id).Select(l => new RowDelete(StoreTable.DownloadTarget, l.Id, null, l)),
                                new(StoreTable.Download, id, persisted.Version, null)], CancellationToken.None);
                        await engine.DeleteTorrentAsync(id, CancellationToken.None);
                    }
                }
                finally { stateGate.Release(); }
                throw;
            }
            finally
            {
                await engine.ReleaseAdmissionClaimAsync(token, CancellationToken.None);
                if (handle is not null) await engine.ReleaseProbeAsync(handle, CancellationToken.None);
            }
        }
        finally { gate.Release(); }
    }

    internal async Task RecoverAsync(Func<string, TargetState, WaitReason?, string?, CancellationToken, Task> change,
        CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
        var repository = (ILibraryDownloadRepository)scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
        var storage = scope.ServiceProvider.GetRequiredService<IStorageStatus>();
        var roots = await repository.RootsAsync(ct);
        var links = await store.ListAsync<DownloadTargetRow>(null, ct);
        var downloads = (await store.ListAsync<DownloadRow>(null, ct)).Where(d => d.Id.StartsWith(Prefix)).ToImmutableArray();
        var targets = await store.ListAsync<TargetRow>(null, ct);
        downloads = [.. downloads.Where(d => !targets.Any(t => t.ChosenReleaseHash == d.Hash &&
            t.ReasonCode == WaitReason.RemovalIncomplete && links.Any(l => l.TargetId == t.Id && l.DownloadId == d.Id)))];
        var offlineDownloads = downloads.Where(download => download.RootId is { } rootId &&
            roots.SingleOrDefault(root => root.Id == rootId) is { } root && !storage.IsOnline(root.Path)).ToArray();
        foreach (var download in offlineDownloads)
        {
            var root = roots.SingleOrDefault(candidate => candidate.Id == download.RootId);
            await engine.StopAndReleaseFilesAsync(download.Id, ct);
            foreach (var target in targets.Where(target => links.Any(link =>
                         link.DownloadId == download.Id && link.TargetId == target.Id) &&
                     target.State is TargetState.Fetching or TargetState.Filing))
                await change(target.Id, TargetState.Waiting, WaitReason.DriveOffline,
                    $"Waiting for drive {storage.Label(root!.Path)}", ct);
        }
        downloads = [.. downloads.Except(offlineDownloads)];
        var bindings = (await repository.BindingsAsync(ct)).Where(f => downloads.Any(d => d.Id == f.DownloadId)).ToImmutableArray();
        foreach (var interrupted in downloads.Where(d => links.Any(l => l.DownloadId == d.Id) &&
            links.Where(l => l.DownloadId == d.Id).All(l => l.Role == AssociationRole.Replacement)))
        {
            await engine.StopAndReleaseFilesAsync(interrupted.Id, ct);
            await CleanRetiredAsync(store, repository, interrupted,
                [.. bindings.Where(f => f.DownloadId == interrupted.Id)], links, ct);
        }
        downloads = [.. downloads.Where(d => !links.Any(l => l.DownloadId == d.Id &&
            l.Role == AssociationRole.Replacement))];
        foreach (var orphan in downloads.Where(d => bindings.All(f => f.DownloadId != d.Id)))
        {
            await engine.StopAndReleaseFilesAsync(orphan.Id, ct);
            foreach (var link in links.Where(l => l.DownloadId == orphan.Id))
                if (targets.Any(t => t.Id == link.TargetId && t.State != TargetState.Removed))
                    await change(link.TargetId, TargetState.Wanted, null, "The interrupted download will be found again.", ct);
            var retired = await store.ListAsync<DownloadTargetRow>(null, ct);
            await TargetPipeline.CommitAsync(store, [], [.. retired.Where(l => l.DownloadId == orphan.Id)
                .Select(l => new RowDelete(StoreTable.DownloadTarget, l.Id, null, l)),
                new(StoreTable.Download, orphan.Id, orphan.Version, null)], ct);
            await engine.DeleteTorrentAsync(orphan.Id, ct);
        }
        var resumable = downloads.Where(d => bindings.Any(f => f.DownloadId == d.Id) &&
            targets.Any(t => t.ChosenReleaseHash == d.Hash &&
                links.Any(l => l.TargetId == t.Id && l.DownloadId == d.Id) && t.State != TargetState.Removed))
            .Select(d => targets.Where(t => links.Any(l => l.TargetId == t.Id && l.DownloadId == d.Id))
                .All(t => t.IsPaused() || t.State == TargetState.Removed)
                ? d with { Intent = DownloadIntent.Paused } : d).ToImmutableArray();
        if (resumable.Length > 0) await engine.RecoverAsync(resumable, bindings, ct);
    }

    internal async Task TickAsync(Func<string, TargetState, WaitReason?, string?, CancellationToken, Task> change,
        SemaphoreSlim stateGate, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var repository = (ILibraryDownloadRepository)scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
            var storage = scope.ServiceProvider.GetRequiredService<IStorageStatus>();
            var roots = await repository.RootsAsync(ct);
            var targets = await store.ListAsync<TargetRow>(null, ct);
            var associations = await store.ListAsync<DownloadTargetRow>(null, ct);
            var downloads = (await store.ListAsync<DownloadRow>(null, ct)).Where(d => d.Id.StartsWith(Prefix)).ToArray();
            await TargetQueue.ApplyAsync(engine, store, ct);
            var bindingsForTick = await repository.BindingsAsync(ct);
            var filesByDownload = bindingsForTick.ToLookup(f => f.DownloadId);
            var idsByDownload = associations.ToLookup(a => a.DownloadId, a => a.TargetId);
            var targetById = targets.ToDictionary(t => t.Id, StringComparer.Ordinal);
            var liveForTick = (await engine.SnapshotAsync(ct)).ToDictionary(s => s.DownloadId, StringComparer.Ordinal);
            foreach (var download in downloads)
            {
                if (deleting.ContainsKey(download.Id)) continue;
                try
                {
                    var memberIds = idsByDownload[download.Id].Distinct().ToArray();
                    var members = memberIds.Where(targetById.ContainsKey).Select(id => targetById[id]).ToArray();
                    if (members.Any(t => t.ReasonCode == WaitReason.RemovalIncomplete &&
                        t.ChosenReleaseHash == download.Hash)) continue;
                    if (filingTasks.ContainsKey(download.Id)) continue;
                    var root = roots.SingleOrDefault(candidate => candidate.Id == download.RootId);
                    if (root is not null && !storage.IsOnline(root.Path))
                    {
                        if (liveForTick.ContainsKey(download.Id))
                            await engine.StopAndReleaseFilesAsync(download.Id, ct);
                        foreach (var target in members.Where(target =>
                                     target.State is TargetState.Fetching or TargetState.Filing))
                            await change(target.Id, TargetState.Waiting, WaitReason.DriveOffline,
                                $"Waiting for drive {storage.Label(root.Path)}", ct);
                        continue;
                    }
                    var files = filesByDownload[download.Id].ToImmutableArray();
                    if (members.Length > 0 && members.All(t => t.ChosenReleaseHash != download.Hash))
                    {
                        await engine.StopAndReleaseFilesAsync(download.Id, ct);
                        if (members.All(t => t.State is TargetState.Done or TargetState.Removed) &&
                            !files.Any(f => f.Filed))
                            await CleanRetiredAsync(store, repository, download, files, associations, ct);
                        continue;
                    }
                    if (members.All(t => t.State == TargetState.Removed))
                    {
                        await engine.StopAndReleaseFilesAsync(download.Id, ct);
                        var library = scope.ServiceProvider.GetRequiredService<ILibraryPlacement>();
                        foreach (var media in (await repository.MediaAsync(null, ct))
                            .Where(m => m.DownloadId == download.Id))
                        {
                            var failure = await library.RecordAsync(media with { DownloadId = null, FileIndex = null,
                                Version = media.Version + 1 }, null, ct);
                            if (failure is not null) throw new IOException(failure.Message);
                        }
                        if (!await repository.RemoveDownloadFilesAsync(download.Id, ct))
                            throw new IOException("The download cleanup changed. Trying again.");
                        await TargetPipeline.CommitAsync(store, [], [.. associations.Where(a => a.DownloadId == download.Id)
                            .Select(a => new RowDelete(StoreTable.DownloadTarget, a.Id, null, a)),
                            new(StoreTable.Download, download.Id, download.Version, null)], ct);
                        await engine.DeleteTorrentAsync(download.Id, ct);
                        if (engine is MonoTorrentEngine removedEngine) await removedEngine.SaveDevStateAsync(ct);
                        continue;
                    }
                    var live = liveForTick.GetValueOrDefault(download.Id);
                    if (live?.Failure?.Code == "engine_error")
                    {
                        if (IsDiskFull(live))
                        {
                            if (FreeBytes(root?.Path ?? "") is { } free) noSpaceBaselines[download.Id] = free;
                            await engine.StopAndReleaseFilesAsync(download.Id, ct);
                            foreach (var target in members.Where(target =>
                                         target.State is TargetState.Fetching or TargetState.Filing))
                                await change(target.Id, TargetState.Waiting, WaitReason.NoDriveSpace,
                                    "No drive has room", ct);
                            continue;
                        }
                        // MonoTorrent never leaves error mode by itself (for example after a short USB drop-out).
                        // Release the manager; the recovery below re-adds it with a bindings-aware hash check.
                        var errorAt = DateTimeOffset.UtcNow;
                        if (!engineErrorRestarts.TryGetValue(download.Id, out var lastRestart) ||
                            errorAt - lastRestart > TimeSpan.FromMinutes(1))
                        {
                            engineErrorRestarts[download.Id] = errorAt;
                            logger.LogWarning("Engine error for download {DownloadId}, restarting it: {Error}",
                                download.Id, live.Failure.Message);
                            await engine.StopAndReleaseFilesAsync(download.Id, ct);
                            live = null;
                        }
                    }
                    var retryNow = DateTimeOffset.UtcNow;
                    var spaceReady = SpaceAvailableAgain(download.Id, root);
                    bool Due(TargetRow target) => target.NextTryAt <= retryNow ||
                        target.ReasonCode == WaitReason.DriveOffline ||
                        target.ReasonCode == WaitReason.NoDriveSpace && spaceReady;
                    foreach (var retry in members.Where(target => target.State == TargetState.Waiting &&
                                 !target.IsPaused() && target.ResumeState == TargetState.Fetching && Due(target)))
                    {
                        if (live is null)
                        {
                            await engine.RecoverAsync([download], files, ct);
                            live = await engine.ReadDownloadAsync(download.Id, ct);
                        }
                        await change(retry.Id, TargetState.Fetching, null, null, ct);
                    }
                    foreach (var retry in members.Where(target => target.State == TargetState.Waiting &&
                                 !target.IsPaused() && target.ResumeState == TargetState.Filing && Due(target)))
                    {
                        if (live is null)
                        {
                            await engine.RecoverAsync([download], files, ct);
                            live = await engine.ReadDownloadAsync(download.Id, ct);
                        }
                        await change(retry.Id, TargetState.Filing, null, null, ct);
                    }
                    members = await store.ListAsync<TargetRow>(t => memberIds.Contains(t.Id), ct);
                    var runnable = members.Where(t => t.State is TargetState.Fetching or TargetState.Filing ||
                        t.State == TargetState.Waiting && t.ResumeState == TargetState.Filing).ToArray();
                    var run = runnable.Length > 0 && members.Any(t => t.State == TargetState.Fetching);
                    await engine.SetIntentAsync(download.Id, run, ct);
                    // With every member paused/removed no filing task will consume a completion handoff.
                    // Release only this download's still-engine-owned handles; resumed work re-verifies.
                    if (members.Length > 0 && members.All(t => t.IsPaused() || t.State == TargetState.Removed))
                        await engine.ReleaseVerifiedLeasesAsync(download.Id, CancellationToken.None);
                    var desired = members.All(t => t.IsPaused() || t.State == TargetState.Removed)
                        ? DownloadIntent.Paused : run ? DownloadIntent.Run : DownloadIntent.Stopped;
                    var latestDownload = download;
                    if (download.Intent != desired && download.FinishedAt is null)
                    {
                        latestDownload = download with { Intent = desired, Version = download.Version + 1 };
                        await TargetPipeline.CommitAsync(store, [new(latestDownload, download.Version, null)], [], ct);
                    }
                    if (live is null && members.Any(t => t.State == TargetState.Fetching))
                    {
                        await engine.RecoverAsync([latestDownload], files, ct);
                        live = await engine.ReadDownloadAsync(download.Id, ct);
                    }
                    var selected = files.Select(f => new FileBinding(f.FileIndex, f.EnginePath!, f.Selected &&
                        !f.Filed && members.Any(t => t.Id == f.TargetId && t.State == TargetState.Fetching), root?.Path))
                        .ToImmutableArray();
                    if (live is not null && selected.Any(f =>
                        live.Files.FirstOrDefault(l => l.Index == f.FileIndex)?.Selected != f.Selected))
                    {
                        await engine.SelectAsync(download.Id, selected, ct);
                        live = await engine.ReadDownloadAsync(download.Id, ct);
                    }
                    var now = DateTimeOffset.UtcNow;
                    var filingReady = members.Any(t => !t.IsPaused() && t.State == TargetState.Filing &&
                        t.ReasonCode != WaitReason.FilingBlocked &&
                        (t.NextTryAt is null || t.NextTryAt <= now));
                    var fetchingReady = live?.Complete == true &&
                        members.Any(t => !t.IsPaused() && t.State == TargetState.Fetching);
                    if (runnable.Length == 0 || !filingReady && !fetchingReady) continue;
                    StartFiling(download.Id, latestDownload, live, stateGate, ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception ex)
                {
                    logger.LogError(ex, "Target download tick failed for {DownloadId}", download.Id);
                }
            }
        }
        finally { gate.Release(); }
    }

    private void StartFiling(string downloadId, DownloadRow download, EngineSnapshot? snapshot,
        SemaphoreSlim stateGate, CancellationToken ct)
    {
        var completion = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!filingTasks.TryAdd(downloadId, completion.Task)) return;
        var cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct);
        filingCancellations[downloadId] = cancellation;
        _ = FileDownloadAsync(downloadId, download, snapshot, stateGate, cancellation.Token, completion);
    }

    private async Task FileDownloadAsync(string downloadId, DownloadRow download, EngineSnapshot? snapshot,
        SemaphoreSlim stateGate, CancellationToken ct, TaskCompletionSource completion)
    {
        var filingCalled = false;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var repository = (ILibraryDownloadRepository)scope.ServiceProvider
                .GetRequiredService<ILibraryRepository>();
            var links = await store.ListAsync<DownloadTargetRow>(null, ct);
            var members = (await store.ListAsync<TargetRow>(null, ct))
                .Where(t => links.Any(a => a.DownloadId == downloadId && a.TargetId == t.Id))
                .ToImmutableArray();
            var files = (await repository.BindingsAsync(ct))
                .Where(f => f.DownloadId == downloadId).ToImmutableArray();
            filingCalled = true;
            await DownloadFiling.FileAsync(store, repository, engine, download, snapshot, files,
                members, stateGate, ct, logger);
            if (scope.ServiceProvider.GetService<TargetPipeline>() is { } pipeline)
            {
                foreach (var replaceId in members
                    .Where(m => m.Kind == TargetKind.Replace && m.ReplaceMediaFileId is not null)
                    .Select(m => m.ReplaceMediaFileId!).Distinct(StringComparer.Ordinal))
                {
                    try { await pipeline.FinalizeReplacementAsync(replaceId, ct, intent: DeletionIntent.OwnerExplicit); }
                    catch (Exception ex) when (ex is TorrentFlow.Library.Jellyfin.JellyfinDeleteRefusedException or IOException or UnauthorizedAccessException)
                    { logger.LogWarning(ex, "Automatic replacement swap deferred for {MediaFileId}", replaceId); }
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception ex)
        {
            logger.LogError(ex, "Target download filing failed for {DownloadId}", downloadId);
        }
        finally
        {
            try
            {
                if (!filingCalled)
                {
                    using var publication = await PublicationCoordination.Downloads.LockAsync(downloadId, CancellationToken.None);
                    await engine.ReleaseVerifiedLeasesAsync(downloadId, CancellationToken.None);
                }
            }
            catch (Exception ex) { logger.LogWarning(ex, "Could not release pending publication handles for {DownloadId}", downloadId); }
            finally
            {
                filingTasks.TryRemove(downloadId, out _);
                if (filingCancellations.TryRemove(downloadId, out var cancellation)) cancellation.Dispose();
                completion.TrySetResult();
            }
        }
    }
}
