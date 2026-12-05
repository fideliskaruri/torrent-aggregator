using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Targets;

namespace TorrentFlow.Api;

internal sealed class StorageWatcher(IServiceScopeFactory scopes, IStorageStatus status,
    TargetPipeline targets, JellyfinLibrarySync jellyfinSync, ILogger<StorageWatcher> logger) : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan ProbeDeadline = TimeSpan.FromSeconds(3);
    private readonly ConcurrentDictionary<string, PendingProbe> pending = new(StringComparer.Ordinal);
    private readonly Dictionary<string, int> failures = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Task<LibraryRootResult>> recoveries = new(StringComparer.Ordinal);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await PollAsync(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { logger.LogError(ex, "Storage watch pass failed"); }
            try { await Task.Delay(PollInterval, stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }

    private async Task PollAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var repository = scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
        var roots = await repository.RootsAsync(ct);
        foreach (var removed in recoveries.Keys.Except(roots.Select(r => r.Id)).ToArray())
            if (recoveries[removed].IsCompleted)
            {
                _ = recoveries[removed].Exception;
                recoveries.Remove(removed);
            }
        foreach (var removed in pending.Keys.Except(roots.Select(r => r.Id)).ToArray())
            if (pending.TryGetValue(removed, out var probe) && probe.Task.IsCompleted)
            {
                _ = probe.Task.Exception;
                pending.TryRemove(removed, out _);
                failures.Remove(removed);
            }
        foreach (var snapshot in roots)
        {
            var root = snapshot;
            if (recoveries.TryGetValue(root.Id, out var recovery) && recovery.IsCompleted)
            {
                recoveries.Remove(root.Id);
                LibraryRootResult? result = null;
                try { result = await recovery; }
                catch (Exception ex) { logger.LogDebug(ex, "Storage recovery failed for {RootId}", root.Id); }
                var current = (await repository.RootsAsync(ct)).SingleOrDefault(r => r.Id == root.Id);
                if (current is null) continue;
                root = current;
                if (root.Enabled && root.Online && !root.ReviewRequired && result?.Root is { Online: true, ReviewRequired: false } recovered &&
                    root.Version == recovered.Version && root.Path == recovered.Path)
                {
                    status.Update(root, true, null);
                    await targets.StorageRootOnlineAsync(ct);
                    jellyfinSync.RequestSync();
                }
            }
            if (!root.Enabled)
            {
                status.Update(root, false, null);
                continue;
            }
            var initializing = status.CachedStatus(root.Path).CheckedAt == DateTimeOffset.MinValue;
            if (initializing)
                status.Update(root, root.Online && !root.ReviewRequired, null);
            if (!pending.TryGetValue(root.Id, out var item))
            {
                StartProbe(root);
                item = pending[root.Id];
                // Consume ordinary local probes in this pass instead of adding a full poll interval.
                await Task.WhenAny(item.Task, Task.Delay(TimeSpan.FromMilliseconds(100), ct));
            }
            if (!item.Task.IsCompleted)
            {
                // A drive that stops answering is treated as unplugged; the stuck probe is left to finish on its own.
                if (DateTimeOffset.UtcNow - item.StartedAt > ProbeDeadline)
                    await ProbeFailedAsync(root, ct);
                continue;
            }
            pending.TryRemove(root.Id, out _);
            if (item.Root.Version != root.Version || item.Root.Path != root.Path)
            {
                StartProbe(root);
                continue;
            }
            StartProbe(root);
            ProbeResult probe;
            try { probe = await item.Task; }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Storage probe failed for {RootId}", root.Id);
                await ProbeFailedAsync(root, ct);
                continue;
            }
            if (!probe.Exists)
            {
                await ProbeFailedAsync(root, ct);
                continue;
            }

            failures.Remove(root.Id);
            var legacy = root.VolumeSerial.Length == 0 && !probe.MarkerExists && !root.ReviewRequired;
            if (legacy)
            {
                StartRecovery(root, ct);
                continue;
            }

            var identityMatches = probe.MarkerMatches && probe.VolumeSerial == root.VolumeSerial;
            if (!identityMatches)
            {
                status.Update(root, false, null);
                if (!root.ReviewRequired)
                {
                    var review = root with { Online = false, ReviewRequired = true,
                        LastError = "Cannot verify this storage location. Confirm it if it is the right drive.",
                        LastCheckedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow,
                        Version = root.Version + 1 };
                    if (await repository.SaveRootAsync(review, root.Version, ct))
                    {
                        status.Update(review, false, null);
                        if (root.Online) await targets.StorageRootOfflineAsync(root.Id, status.Label(root.Path), ct);
                    }
                }
                continue;
            }
            if (!root.Online || root.ReviewRequired)
            {
                StartRecovery(root, ct);
                continue;
            }

            var prior = status.CachedStatus(root.Path);
            status.Update(root, true, probe.FreeBytes);
            if (initializing)
                await targets.WakeStorageWaitsAsync(ct);
            else if (prior.FreeBytes is { } before && probe.FreeBytes - before >= 1_000_000_000L)
                await targets.WakeStorageWaitsAsync(ct);
        }
    }

    private async Task ProbeFailedAsync(StorageRootRow root, CancellationToken ct)
    {
        var count = failures.GetValueOrDefault(root.Id) + 1;
        failures[root.Id] = count;
        if (count < 2)
            return;

        status.Update(root, false, null);
        if (!root.Online) return;
        var offline = root with { Online = false, LastError = "This location is offline. Reconnect it to continue downloads.",
            LastCheckedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow, Version = root.Version + 1 };
        if (await SaveRootAsync(offline, root.Version, ct))
        {
            status.Update(offline, false, null);
            await targets.StorageRootOfflineAsync(root.Id, status.Label(root.Path), ct);
        }
    }

    private async Task<bool> SaveRootAsync(StorageRootRow root, long version, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<ILibraryRepository>()
            .SaveRootAsync(root, version, ct);
    }

    private static ProbeResult Probe(StorageRootRow root)
    {
        if (!Directory.Exists(root.Path)) return new(false, false, false, "", null);
        LibraryPaths.NoLinks(root.Path);
        var volumeSerial = LibraryPaths.Volume(root.Path);
        var marker = StorageIdentity.ReadMarker(root.Path, root.Id, volumeSerial);
        var freeBytes = LibraryPaths.FreeBytes(root.Path);
        return new(true, marker.Exists, marker.Matches, volumeSerial, freeBytes);
    }

    private void StartRecovery(StorageRootRow root, CancellationToken ct)
    {
        if (recoveries.ContainsKey(root.Id)) return;
        var task = Task.Run(async () =>
        {
            await using var scope = scopes.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<ILibraryPlacement>()
                .CheckRootAsync(root.Id, root.Version, ct);
        }, CancellationToken.None);
        _ = task.ContinueWith(t => _ = t.Exception, CancellationToken.None,
            TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        recoveries[root.Id] = task;
    }

    private void StartProbe(StorageRootRow root) =>
        pending[root.Id] = new(DateTimeOffset.UtcNow, root, Task.Run(() => Probe(root), CancellationToken.None));

    private sealed record PendingProbe(DateTimeOffset StartedAt, StorageRootRow Root, Task<ProbeResult> Task);
    private sealed record ProbeResult(bool Exists, bool MarkerExists, bool MarkerMatches,
        string VolumeSerial, long? FreeBytes);
}
