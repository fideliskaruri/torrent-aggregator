using System.Collections.Immutable;
using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Store;

namespace TorrentFlow.Targets;

public sealed partial class TargetPipeline
{
    public Task<TargetSnapshot> ReadAsync(CancellationToken ct) => ReadCoreAsync(ct, true);
    // Transfer/list consumers do not need the potentially large diagnostic attempt payloads.
    public Task<TargetSnapshot> ReadTransfersAsync(CancellationToken ct) => ReadCoreAsync(ct, false);
    public Task<ImmutableArray<EngineSnapshot>> ReadLiveSnapshotsAsync(CancellationToken ct) => engine.ReadSnapshotAsync(ct);
    private async Task<TargetSnapshot> ReadCoreAsync(CancellationToken ct, bool history)
    {
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
        var result = new TargetSnapshot([.. await store.ListAsync<TargetRow>(null, ct)],
            [.. await store.ListAsync<DownloadRow>(null, ct)], await engine.ReadSnapshotAsync(ct),
            history ? [.. await store.ListAsync<AttemptRow>(a => a.TargetId != null, ct)] : [],
            [.. await store.ListAsync<ScopeIntentRow>(null, ct)]);
        var raws = await store.ListAsync<RawIntentRow>(null, ct);
        return result with { RawIntents = [.. raws],
            Queue = [.. TargetQueue.Build(result.Downloads,
            [.. await store.ListAsync<DownloadTargetRow>(null, ct)], result.Targets, [.. raws])
            .OrderBy(q => q.Priority).ThenBy(q => q.Rank).ThenBy(q => q.DownloadId, StringComparer.Ordinal)] };
    }

    internal async Task RecoverAsync(CancellationToken ct)
    {
        await engine.WaitForStartupAsync(ct);
        await rawDownloads.RecoverAsync(ct);
        if (!await CanRunAsync(ct)) return;
        var snapshot = await ReadTransfersAsync(ct);
        foreach (var row in snapshot.Targets.Where(t => t.State == TargetState.Searching))
            await ChangeAsync(row.Id, row.LeaseToken, TargetState.Wanted, ct);
        await transfers.RecoverAsync(ChangeTransferAsync, ct);
    }

    private static readonly TimeSpan ActiveWait = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan MaxIdleWait = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan MinIdleWait = TimeSpan.FromMilliseconds(50);

    internal async Task TickAsync(CancellationToken ct) => _ = await TickAndComputeWaitAsync(ct);

    private async Task<TimeSpan> TickAndComputeWaitAsync(CancellationToken ct)
    {
        await rawDownloads.TickAsync(ct);
        if (!await CanRunAsync(ct)) return MaxIdleWait;
        foreach (var flight in flights.Where(f => f.Value.IsCompleted)) flights.TryRemove(flight.Key, out _);
        await transfers.TickAsync(ChangeTransferAsync, stateGate, ct);
        var snapshot = await ReadTransfersAsync(ct);
        if (snapshot.Live.Any(l => l.Active && !l.Complete && (l.StalledMetadata || l.StalledProgress)))
        {
            await RecoverStallsAsync(snapshot, ct);
            snapshot = await ReadTransfersAsync(ct);
        }
        var now = DateTimeOffset.UtcNow;
        var wakeMetadataWaits = Interlocked.Exchange(ref metadataWakePending, 0) != 0;
        var dueTargets = TargetQueue.Order(snapshot.Targets.Where(t => t.State == TargetState.Wanted ||
            t.State == TargetState.Waiting &&
                (t.NextTryAt <= now || (wakeMetadataWaits && t.ReasonCode == WaitReason.MetadataUnavailable)) &&
                t.ReasonCode != WaitReason.Paused &&
                t.ResumeState is not (TargetState.Filing or TargetState.Fetching))).ToArray();
        Dictionary<string, string> episodeSeasons = [];
        if (dueTargets.Length > 0)
        {
            var episodeIds = dueTargets.Where(t => t.EpisodeId is not null).Select(t => t.EpisodeId!).Distinct().ToArray();
            if (episodeIds.Length > 0)
            {
                await using var scope = scopes.CreateAsyncScope();
                var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
                var episodes = await store.ListAsync<EpisodeRow>(e => episodeIds.Contains(e.Id), ct);
                episodeSeasons = episodes.ToDictionary(e => e.Id, e => e.SeasonId);
            }
        }
        // A picked source is searched on its own: discovery fetches only that release for the whole group.
        // Targets with different manual destinations are also kept separate so placement never mixes folders.
        var due = dueTargets.GroupBy(t => (t.WorkId, SeasonId: t.EpisodeId is null ? null :
            episodeSeasons.GetValueOrDefault(t.EpisodeId), t.PickedReleaseHash,
            t.DestinationRootId, DestinationKey: t.DestinationDirectory is { } path ? LibraryPaths.PhysicalKey(path) : null));
        foreach (var group in due)
        {
            if (flights.Count >= maximumScopes) break;
            var groupKey = $"{group.Key.WorkId}:{group.Key.SeasonId ?? "film"}" +
                (group.Key.PickedReleaseHash is { } picked ? ":pick:" + picked : "") +
                (group.Key.DestinationRootId is { } destRoot ? ":dest:" + destRoot : "") +
                (group.Key.DestinationKey is { } destKey ? ":" + destKey : "");
            if (flights.ContainsKey(groupKey)) continue;
            var rows = group.ToImmutableArray();
            flights[groupKey] = RunScopeAsync(rows, ct);
        }
        foreach (var intent in snapshot.Scopes.Where(s => s.State == ScopeIntentState.Pending && s.NextTryAt <= now))
        {
            if (flights.Count >= maximumScopes) break;
            var key = "scope:" + intent.Id;
            if (!flights.ContainsKey(key)) flights[key] = MaterializeAsync([intent], ct);
        }
        if (!flights.IsEmpty ||
            snapshot.Targets.Any(t => t.State is TargetState.Wanted or TargetState.Searching or TargetState.Fetching or TargetState.Filing) ||
            snapshot.RawIntents.Any(r => snapshot.Downloads.Any(d => d.Id == r.Id && d.FinishedAt is null)) ||
            snapshot.Live.Any(l => l.Active))
            return ActiveWait;

        DateTimeOffset? earliest = null;
        foreach (var target in snapshot.Targets)
        {
            if (target.State == TargetState.Waiting &&
                target.ReasonCode != WaitReason.Paused &&
                target.ResumeState is not (TargetState.Filing or TargetState.Fetching) &&
                target.NextTryAt is { } next &&
                (earliest is null || next < earliest.Value))
                earliest = next;
        }
        foreach (var intent in snapshot.Scopes)
        {
            if (intent.State == ScopeIntentState.Pending &&
                intent.NextTryAt is { } next &&
                (earliest is null || next < earliest.Value))
                earliest = next;
        }
        if (earliest is null) return MaxIdleWait;
        var wait = earliest.Value - DateTimeOffset.UtcNow;
        if (wait < MinIdleWait) return MinIdleWait;
        return wait > MaxIdleWait ? MaxIdleWait : wait;
    }

    private async Task MaterializeAsync(IEnumerable<ScopeIntentRow> pending, CancellationToken ct)
    {
        foreach (var intent in pending.Take(1))
        {
            if (!await CanRunAsync(ct)) continue;
            await using var scope = scopes.CreateAsyncScope();
            var result = await scope.ServiceProvider.GetRequiredService<IMetadata>().GetWorkAsync(intent.WorkId, true, ct);
            var work = result.Work;
            var episode = intent.Scope == RequestScope.Episodes ? intent.Episode : null;
            using var destinationReservation = intent.Policy.DestinationDirectory is null ? null :
                await scope.ServiceProvider.GetRequiredService<CapacityReservationGate>().EnterAsync(ct);
            await stateGate.WaitAsync(ct);
            try
            {
                var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
                var current = (await store.ListAsync<ScopeIntentRow>(row => row.Id == intent.Id, ct)).SingleOrDefault();
                if (current is null || current.State != ScopeIntentState.Pending || current.Version != intent.Version) continue;
                if (work is not null && result.Failure is null && !result.Stale)
                foreach (var season in intent.ScopeData.Seasons)
                {
                    var request = (await store.ListAsync<RequestRow>(row => row.Id == intent.ActorUserId, ct)).SingleOrDefault();
                    await AcceptAsync(new(work.Work.Id, season, episode, intent.Policy.ResolutionFloor,
                        intent.Policy.DestinationDirectory, null, intent.Policy.RootOverrideId),
                        intent.ActorUserId, request is null ? IntentOrigin.Owner : IntentOrigin.Request,
                        null, null, null, ct, lockHeld: true, resolved: result,
                        destinationReservationOwned: intent.Policy.DestinationDirectory is not null);
                }
                var ready = work is not null && result.Failure is null && !result.Stale &&
                    intent.ScopeData.Seasons.All(n => work.Seasons.Any(s => s.Number == n &&
                    s.MappingStatus == MappingStatus.Confirmed && work.Episodes.Any(e => e.SeasonId == s.Id &&
                        (episode is null || e.Number == episode) && e.MappingStatus == MappingStatus.Confirmed) &&
                    work.Episodes.Where(e => e.SeasonId == s.Id && (episode is null || e.Number == episode))
                        .All(e => e.MappingStatus == MappingStatus.Confirmed)));
                await CommitAsync(store, [new(intent with
                {
                    State = ready ? ScopeIntentState.Materialized : ScopeIntentState.Pending,
                    NextTryAt = DateTimeOffset.UtcNow.AddHours(1), UpdatedAt = DateTimeOffset.UtcNow,
                    Version = intent.Version + 1,
                }, intent.Version, null)], [], ct);
            }
            finally
            {
                stateGate.Release();
                pipelineWakeup?.Signal();
            }
        }
    }

    private async Task RunScopeAsync(ImmutableArray<TargetRow> rows, CancellationToken shutdown, bool forceOwner = false)
    {
        if (!await CanRunAsync(shutdown)) return;
        using var lifetime = CancellationTokenSource.CreateLinkedTokenSource(shutdown);
        var token = Guid.NewGuid().ToString("N");
        try
        {
            var claimed = ImmutableArray.CreateBuilder<TargetRow>();
            foreach (var row in rows)
            {
                var next = await ChangeAsync(row.Id, row.LeaseToken, TargetState.Searching, lifetime.Token,
                    newLease: token, expectedVersion: row.Version);
                if (next is not null)
                {
                    claimed.Add(next);
                    cancellations[row.Id] = lifetime;
                }
            }
            if (claimed.Count == 0) return;
            rows = claimed.ToImmutable();
            await using var scope = scopes.CreateAsyncScope();
            var workResult = await scope.ServiceProvider.GetRequiredService<IMetadata>()
                .GetWorkAsync(rows[0].WorkId, false, lifetime.Token);
            if (workResult.Work is not { } work)
            {
                foreach (var row in rows) await WaitAsync(row, token, WaitReason.MetadataUnavailable,
                    workResult.Failure?.Message ?? "The catalog is unavailable. Trying again later.", lifetime.Token);
                return;
            }
            var targetScope = new TargetScope(work.Work.Id, [.. rows.Where(r => r.EpisodeId is not null).Select(r => r.EpisodeId!)],
                rows[0].EpisodeId is null);
            var library = scope.ServiceProvider.GetRequiredService<ILibraryPlacement>();
            var owned = await library.OwnedAsync(targetScope, lifetime.Token);
            foreach (var row in rows.Where(r => r.Kind == TargetKind.Acquire && owned.Any(o => o.EpisodeId == r.EpisodeId)))
                await ChangeAsync(row.Id, token, TargetState.Done, lifetime.Token);
            rows = [.. rows.Where(r => !owned.Any(o => o.EpisodeId == r.EpisodeId))];
            if (rows.IsEmpty) return;
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var audioLanguage = await GlobalAudioLanguageAsync(store, lifetime.Token);
            var policy = new Policy(rows[0].ResolutionFloor, rows[0].PreferredResolution, audioLanguage,
                rows[0].MaxBytes, rows[0].DestinationRootId, rows[0].DestinationDirectory);
            var lane = !forceOwner && rows.All(r => !r.DownloadNow &&
                (r.SubstantiveMisses > 0 || r.Origin is IntentOrigin.Follow or IntentOrigin.Rule or IntentOrigin.Hunter or IntentOrigin.Upgrade))
                ? PriorityLane.Background : PriorityLane.Owner;
            var blocked = await ExcludedAsync(store, work.Work.WorkKey, null, lifetime.Token);
            var probeEpoch = DateTimeOffset.UtcNow.UtcTicks;
            var result = await discovery.RunAsync(work, targetScope, policy, lane,
                false, lifetime.Token, actualTargets: rows, owned: owned, excludedHashes: blocked);
            var plannedAt = DateTimeOffset.UtcNow;
            logger.LogInformation("Search {WorkKey} ({Targets} item(s), {Lane}): {Candidates} candidate(s), {Assigned} picked, " +
                "{Rejected} rejected, waiting for seeders {Waiting}.", work.Work.WorkKey, rows.Length, lane,
                result.Find.Candidates.Length, result.Plan.Assignments.Length, result.Plan.Rejections.Length,
                result.WaitingForSeeders);
            await CommitAsync(store, [.. rows.Select(row => new RowWrite(new AttemptRow { Id = $"plan:{row.Id}:{Guid.NewGuid():N}", TargetId = row.Id, WorkId = row.WorkId, ReleaseHash = null, ActorUserId = row.CreatedBy, Kind = AttemptKind.Plan, StartedAt = plannedAt, EndedAt = plannedAt, Outcome = "planned", ReasonCode = null, ReasonText = null, Decision = null, LegacyContext = JsonSerializer.SerializeToElement(new { lane, result.Plan.Assignments, result.Plan.Rejections,
                    result.Plan.UncoveredTargetIds }), BatchId = row.BatchId, DownloadId = null, DeadlineAt = null, Swap = null }, null, null))],
                [], lifetime.Token);
            try
            {
                foreach (var assignment in result.Plan.Assignments)
                {
                    var assigned = rows.Where(r => assignment.TargetIds.Contains(r.Id)).ToImmutableArray();
                    var candidate = result.Find.Candidates.Single(c => c.Release.Id == assignment.Hash);
                    if (candidate.Release.Files is not { } files)
                    {
                        foreach (var row in assigned) await ChangeAsync(row.Id, token, TargetState.Waiting,
                            lifetime.Token, WaitReason.WaitingForSeeders,
                            "No seeders yet, checking again soon", chosen: assignment.Hash);
                        continue;
                    }
                    if (!await CanRunAsync(lifetime.Token)) continue;
                    await transfers.AdmitAsync(work, assigned, assignment, candidate, files,
                        result.Attachments.GetValueOrDefault(assignment.Hash),
                        async (id, state, reason, text) => await ChangeAsync(id, token, state, lifetime.Token,
                            reason, text, chosen: assignment.Hash), stateGate, lifetime.Token);
                }
                foreach (var row in rows.Where(r => result.Plan.UncoveredTargetIds.Contains(r.Id)))
                {
                    var rejection = result.Plan.Rejections.FirstOrDefault(r => r.TargetId == row.Id &&
                        r.Code != "uncovered_item");
                    var waitReason = result.MetadataTimedOut ? WaitReason.MetadataUnavailable :
                        result.Find.Candidates.IsEmpty ? WaitReason.NoResults :
                        result.WaitingForSeeders ? WaitReason.WaitingForSeeders : WaitReason.RejectedCandidates;
                    var text = result.MetadataTimedOut ? "Reading the torrent's file list" :
                        rejection?.Explanation ?? (waitReason == WaitReason.WaitingForSeeders
                            ? "No seeders yet, checking again soon"
                            : "No eligible source covers this item. Trying again later.");
                    var metadataReadySinceStart = result.MetadataTimedOut &&
                        Volatile.Read(ref lastMetadataReadyTicks) >= probeEpoch;
                    await WaitAsync(row, token, waitReason, text, lifetime.Token,
                        result.MetadataTimedOut
                            ? (metadataReadySinceStart ? TimeSpan.Zero : TimeSpan.FromSeconds(15))
                            : null);
                    if (metadataReadySinceStart)
                    {
                        Volatile.Write(ref metadataWakePending, 1);
                        pipelineWakeup?.Signal();
                    }
                }
            }
            finally
            {
                foreach (var handle in result.Attachments.Values)
                    await engine.ReleaseProbeAsync(handle, CancellationToken.None);
            }
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Target scope failed");
            foreach (var row in rows)
                await WaitAsync(row, token, WaitReason.SourceFailure,
                    "The download could not start. Trying again later.", CancellationToken.None);
        }
        finally
        {
            await using var cleanup = scopes.CreateAsyncScope();
            var current = await cleanup.ServiceProvider.GetRequiredService<TargetStore>()
                .ListAsync<TargetRow>(null, CancellationToken.None);
            foreach (var row in rows)
            {
                ((ICollection<KeyValuePair<string, CancellationTokenSource>>)cancellations)
                    .Remove(new(row.Id, lifetime));
                if (current.Any(t => t.Id == row.Id && t.LeaseToken == token &&
                    t.State == TargetState.Searching))
                    await ChangeAsync(row.Id, token, TargetState.Wanted, CancellationToken.None);
            }
            pipelineWakeup?.Signal();
        }
    }

    private Task<TargetRow?> WaitAsync(TargetRow row, string token, WaitReason reason, string text,
        CancellationToken ct, TimeSpan? retryDelay = null) =>
        ChangeAsync(row.Id, token, TargetState.Waiting, ct, reason, text, retryDelay: retryDelay);

    private async Task ChangeTransferAsync(string id, TargetState state, WaitReason? reason, string? text, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var row = (await scope.ServiceProvider.GetRequiredService<TargetStore>()
            .ListAsync<TargetRow>(target => target.Id == id, ct)).SingleOrDefault();
        if (row is not null) await ChangeAsync(id, row.LeaseToken, state, ct, reason, text);
    }

    private async Task<bool> CanRunAsync(CancellationToken ct)
    {
        if (schedulerDisabled) return false;
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
        var row = (await store.ListAsync<SettingRow>(setting => setting.Id == "scheduler", ct)).SingleOrDefault();
        var settings = row is null ? null : TorrentFlow.Store.SettingsCatalog.Read<SchedulerSettings>(row);
        return settings is { Enabled: true };
    }

    private Task WaitForJournalWorkersAsync() => Task.WhenAll(transfers.WaitForFilingAsync(), rawDownloads.WaitForPublicationsAsync());

    private sealed class PipelineWorker(TargetPipeline pipeline, ILogger<PipelineWorker> logger) : BackgroundService
    {
        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await pipeline.RecoverAsync(stoppingToken);
                while (!stoppingToken.IsCancellationRequested)
                {
                    var delay = ActiveWait;
                    try { delay = await pipeline.TickAndComputeWaitAsync(stoppingToken); }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                    catch (Exception ex)
                    {
                        logger.LogWarning(ex, "Targets worker tick failed");
                        delay = ActiveWait;
                    }
                    try
                    {
                        if (pipeline.pipelineWakeup is { } signal)
                            await signal.WaitAsync(delay, stoppingToken);
                        else
                            await Task.Delay(delay, stoppingToken);
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                }
            }
            finally
            {
                foreach (var cancellation in pipeline.cancellations.Values)
                    try { cancellation.Cancel(); } catch (ObjectDisposedException) { }
                try
                {
                    await Task.WhenAll(Task.WhenAll(pipeline.flights.Values), pipeline.WaitForJournalWorkersAsync())
                        .WaitAsync(TimeSpan.FromSeconds(10));
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
                catch (TimeoutException) { logger.LogWarning("Download workers did not stop within ten seconds; durable operations will recover on restart."); }
            }
        }
    }
}
