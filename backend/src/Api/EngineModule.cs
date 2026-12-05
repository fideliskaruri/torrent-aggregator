using System.Collections.Immutable;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Engine;
using TorrentFlow.Library;
using TorrentFlow.Store;
using TorrentFlow.Targets;

namespace TorrentFlow.Api;

internal static class EngineModule
{
    internal static IServiceCollection AddEngine(this IServiceCollection services, string directory)
    {
        services.AddSingleton(sp => new MonoTorrentEngine(directory,
            message => sp.GetRequiredService<ILogger<MonoTorrentEngine>>().LogInformation("{EngineMessage}", message),
            fileState: new FilingFileState(sp.GetRequiredService<IServiceScopeFactory>()),
            payloadLeases: OperatingSystem.IsWindows() ? new PayloadLeaseFactory() : null));
        services.AddSingleton<IEngine>(sp => sp.GetRequiredService<MonoTorrentEngine>());
        services.AddHostedService<EngineHost>();
        return services;
    }

    private sealed class FilingFileState(IServiceScopeFactory scopes) : IEngineFileState
    {
        public async Task<bool> CanStartAsync(DownloadRow download, CancellationToken ct)
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var stored = (await store.ListAsync<DownloadRow>(d => d.Id == download.Id, ct)).SingleOrDefault();
            if (stored is null) return !download.Id.StartsWith("targets:", StringComparison.Ordinal);
            if (stored.Version != download.Version) return false;
            return !(await store.ListAsync<TargetRow>(t => t.ChosenReleaseHash == stored.Hash &&
                t.ReasonCode == WaitReason.RemovalIncomplete, ct)).Any();
        }

        public async Task<ImmutableArray<EngineRecoveryFiles>> ReadAsync(CancellationToken ct)
        {
            await using var scope = scopes.CreateAsyncScope();
            var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
            var repository = (ILibraryDownloadRepository)scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
            var recovery = await DownloadFiling.RecoveryAsync(repository, ct);
            var downloads = await store.ListAsync<DownloadRow>(null, ct);
            var rootsById = (await store.ListAsync<StorageRootRow>(null, ct)).ToDictionary(r => r.Id, r => r.Path, StringComparer.Ordinal);
            var heldByTargetId = (await store.ListAsync<TargetRow>(t => t.ReasonCode == WaitReason.RemovalIncomplete, ct))
                .ToDictionary(t => t.Id, t => t.ChosenReleaseHash, StringComparer.Ordinal);
            var downloadsById = downloads.ToDictionary(d => d.Id, StringComparer.Ordinal);
            var heldIds = new HashSet<string>(StringComparer.Ordinal);
            if (heldByTargetId.Count > 0)
            {
                var links = await store.ListAsync<DownloadTargetRow>(null, ct);
                foreach (var link in links)
                {
                    if (heldByTargetId.TryGetValue(link.TargetId, out var hash) &&
                        downloadsById.TryGetValue(link.DownloadId, out var download) &&
                        download.Hash == hash)
                        heldIds.Add(download.Id);
                }
            }
            var recoveryIds = recovery.Select(r => r.DownloadId).ToHashSet(StringComparer.Ordinal);
            return [.. recovery.Concat(downloads.Where(d => heldIds.Contains(d.Id) &&
                    !recoveryIds.Contains(d.Id)).Select(d => new EngineRecoveryFiles(d.Id, [])))
                .Select(item => item with
            {
                Suppressed = heldIds.Contains(item.DownloadId),
                StorageRootPath = downloadsById.TryGetValue(item.DownloadId, out var dl) && dl.RootId is { } rootId
                    ? rootsById.GetValueOrDefault(rootId) : null,
            })];
        }
    }

    private sealed class EngineHost(MonoTorrentEngine engine, IDbContextFactory<TorrentFlowDbContext> contexts,
        IHostEnvironment environment, ILogger<EngineHost> logger) : BackgroundService
    {
        private readonly CancellationTokenSource initCts = new();
        private Task? initTask;
        private volatile bool initialized;

        public override Task StartAsync(CancellationToken ct)
        {
            // Never block Kestrel HTTP binding on MonoTorrent / DHT / recovery initialization.
            initTask = Task.Run(() => InitializeEngineAsync(initCts.Token), CancellationToken.None);
            engine.AttachStartup(initTask);
            return base.StartAsync(ct);
        }

        private async Task InitializeEngineAsync(CancellationToken ct)
        {
            EngineSettings settings;
            await using (var db = await contexts.CreateDbContextAsync(ct))
                settings = SettingsCatalog.Read<EngineSettings>(await db.Settings.AsNoTracking().SingleAsync(s => s.Id == "engine", ct));
            await engine.InitializeAsync(settings, async (port, token) =>
            {
                for (var attempt = 0; attempt < 3; attempt++)
                {
                    await using var db = await contexts.CreateDbContextAsync(token);
                    var old = await db.Settings.SingleAsync(s => s.Id == "engine", token);
                    var value = SettingsCatalog.Read<EngineSettings>(old) with { ListenPort = port };
                    var next = old with { Value = JsonSerializer.SerializeToElement(value, SharedJson.WebEnums),
                        Revision = old.Revision + 1, UpdatedAt = DateTimeOffset.UtcNow };
                    SettingsCatalog.Validate(next);
                    db.Entry(old).CurrentValues.SetValues(next);
                    try { await db.SaveChangesAsync(token); return; }
                    catch (DbUpdateConcurrencyException) { }
                }
                throw new InvalidOperationException("Engine listen port settings changed repeatedly. Restart to retry.");
            }, environment.IsDevelopment(), ct);
            initialized = true;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            if (initTask is not null)
            {
                try { await initTask.WaitAsync(stoppingToken); }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
                catch (Exception ex)
                {
                    logger.LogError(ex, "Background engine initialization failed.");
                    return;
                }
            }
            using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(250));
            var ticks = 0;
            try
            {
                while (await timer.WaitForNextTickAsync(stoppingToken))
                    try
                    {
                        ticks++;
                        if (ticks % 20 == 0) await engine.TickAsync(environment.IsDevelopment(), stoppingToken);
                        else if (ticks % 2 == 0) await engine.SnapshotAsync(stoppingToken);
                    }
                    catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
                    { logger.LogError(ex, "Engine tick failed; the next tick will retry."); }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        }

        public override async Task StopAsync(CancellationToken ct)
        {
            await initCts.CancelAsync();
            await base.StopAsync(ct);
            if (initTask is not null)
            {
                try { await initTask.WaitAsync(TimeSpan.FromSeconds(5), ct); }
                catch { /* Stopping host; dispose engine cleanly below. */ }
            }
            if (initialized && environment.IsDevelopment()) await engine.SaveDevStateAsync(CancellationToken.None);
            await engine.DisposeAsync();
            initCts.Dispose();
        }
    }
}
