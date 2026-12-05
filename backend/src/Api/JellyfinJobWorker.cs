using System.Net;
using System.Net.NetworkInformation;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TorrentFlow.Domain;
using TorrentFlow.Library.Jellyfin;
using TorrentFlow.Store;

namespace TorrentFlow.Api;

internal sealed class JellyfinJobWorker(IServiceScopeFactory scopes, JellyfinClient client, string dataDirectory,
    ILogger<JellyfinJobWorker> logger, IJellyfinJobWakeup wakeup) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(10);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var wait = Interval;
            try { wait = await ProcessDueAsync(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception ex) { logger.LogWarning(ex, "Jellyfin job pass failed"); }
            try
            {
                // The durable queue survives missed hints/restarts. Coalesce pack completion bursts
                // in this worker, never while the filing state/engine/SQLite gates are held.
                if (await wakeup.WaitAsync(wait, stoppingToken))
                    await Task.Delay(TimeSpan.FromMilliseconds(150), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }

    private async Task<TimeSpan> ProcessDueAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TorrentFlowDbContext>();
        var now = DateTimeOffset.UtcNow;

        var obsolete = await db.JellyfinJobs.Where(job => job.State == "pending" && job.Kind != "rescan")
            .ToArrayAsync(ct);
        foreach (var job in obsolete)
            db.Entry(job).CurrentValues.SetValues(job with { State = "done", LastError = null });
        if (obsolete.Length > 0) await db.SaveChangesAsync(ct);

        var expired = await db.JellyfinJobs.Where(job => job.State == "pending" && job.CreatedAt < now.AddDays(-7))
            .ToArrayAsync(ct);
        foreach (var job in expired)
            db.Entry(job).CurrentValues.SetValues(job with
            { State = "failed", LastError = "This Jellyfin update expired after 7 days.", NextAttemptAt = now });
        if (expired.Length > 0) await db.SaveChangesAsync(ct);

        var due = await db.JellyfinJobs.AsNoTracking().Where(job => job.State == "pending" &&
            job.Kind == "rescan" && job.NextAttemptAt <= now && job.CreatedAt >= now.AddDays(-7))
            .OrderBy(job => job.CreatedAt).Take(100).ToArrayAsync(ct);
        if (due.Length > 0) await ProcessRescansAsync(db, due, ct);

        var next = await db.JellyfinJobs.AsNoTracking().Where(job => job.State == "pending" && job.Kind == "rescan")
            .OrderBy(job => job.NextAttemptAt).Select(job => (DateTimeOffset?)job.NextAttemptAt).FirstOrDefaultAsync(ct);
        return next is null ? Interval : TimeSpan.FromMilliseconds(Math.Clamp(
            (next.Value - DateTimeOffset.UtcNow).TotalMilliseconds, 100, Interval.TotalMilliseconds));
    }

    private async Task ProcessRescansAsync(TorrentFlowDbContext db, JellyfinJobRow[] jobs, CancellationToken ct)
    {
        var setting = await db.Settings.AsNoTracking().SingleAsync(row => row.Id == "jellyfin", ct);
        var settings = SettingsCatalog.Read<JellyfinSettings>(setting);
        var token = SecretFiles.Read(dataDirectory, settings.Credential);
        if (settings.ServerUrl is null || token is null)
        {
            await FailJobsAsync(db, jobs, "Connect to Jellyfin to send the pending file updates.", ct);
            return;
        }
        var mapper = new JellyfinPathMapper(settings.PathMappings);
        if (settings.PathMappings.IsEmpty && !JellyfinHost.IsThisComputer(settings.ServerUrl))
        {
            await FailJobsAsync(db, jobs, "Jellyfin runs on another computer. Add a path mapping in Jellyfin settings.", ct);
            return;
        }
        var updates = new List<(JellyfinJobRow Job, JellyfinMediaUpdate Update)>();
        foreach (var job in jobs)
        {
            try
            {
                var payload = job.PayloadJson;
                var paths = payload.TryGetProperty("paths", out var pathArray) ? pathArray :
                    payload.TryGetProperty("Paths", out pathArray) ? pathArray : default;
                if (paths.ValueKind != JsonValueKind.Array) throw new InvalidDataException("The update has no folder paths.");
                var updateType = payload.TryGetProperty("updateType", out var type) ? type.GetString() : null;
                if (string.IsNullOrWhiteSpace(updateType)) updateType = "Created";
                foreach (var pathValue in paths.EnumerateArray())
                {
                    var local = pathValue.GetString();
                    var serverPath = local is null ? null : mapper.ToJellyfin(local);
                    if (serverPath is null) throw new InvalidDataException("Add a path mapping in Jellyfin settings for this storage folder.");
                    updates.Add((job, new(serverPath, updateType)));
                }
            }
            catch (Exception ex) when (ex is InvalidDataException or InvalidOperationException or JsonException)
            {
                await FailJobsAsync(db, [job], ex.Message, ct);
            }
        }
        if (updates.Count == 0) return;
        var batchJobs = updates.Select(item => item.Job).DistinctBy(job => job.Id).ToArray();
        try
        {
            var distinctUpdates = updates.Select(item => item.Update).DistinctBy(update =>
                update.UpdateType + "\0" + update.Path.Replace('\\', '/').TrimEnd('/'),
                StringComparer.OrdinalIgnoreCase);
            await client.ReportMediaUpdated(settings.ServerUrl, token, distinctUpdates, ct);
            await CompleteJobsAsync(db, batchJobs, ct);
        }
        catch (Exception ex) when (ex is JellyfinException or HttpRequestException)
        {
            await FailJobsAsync(db, batchJobs, ex.Message, ct);
        }
    }

    private static async Task CompleteJobsAsync(TorrentFlowDbContext db, JellyfinJobRow[] jobs, CancellationToken ct)
    {
        foreach (var job in jobs)
        {
            var current = await db.JellyfinJobs.SingleOrDefaultAsync(row => row.Id == job.Id, ct);
            if (current is not null)
                db.Entry(current).CurrentValues.SetValues(current with { State = "done", LastError = null });
        }
        await db.SaveChangesAsync(ct);
    }

    private static async Task FailJobsAsync(TorrentFlowDbContext db, JellyfinJobRow[] jobs, string error,
        CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var job in jobs)
        {
            var current = await db.JellyfinJobs.SingleOrDefaultAsync(row => row.Id == job.Id, ct);
            if (current is null) continue;
            var attempts = current.Attempts + 1;
            var seconds = Math.Min(30 * Math.Pow(2, Math.Min(attempts - 1, 10)), 1800);
            db.Entry(current).CurrentValues.SetValues(current with
            {
                Attempts = attempts,
                NextAttemptAt = now.AddSeconds(seconds),
                LastError = error,
                State = current.CreatedAt < now.AddDays(-7) ? "failed" : "pending",
            });
        }
        await db.SaveChangesAsync(ct);
    }
}

internal static class JellyfinHost
{
    // With no path mappings, TorrentFlow's paths only mean the same folder when Jellyfin runs on this computer.
    internal static bool IsThisComputer(string? serverUrl)
    {
        if (!Uri.TryCreate(serverUrl, UriKind.Absolute, out var uri)) return false;
        var host = uri.Host.Trim('[', ']');
        if (uri.IsLoopback || string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)) return true;
        var machine = Environment.MachineName;
        if (string.Equals(host, machine, StringComparison.OrdinalIgnoreCase) ||
            host.StartsWith(machine + ".", StringComparison.OrdinalIgnoreCase)) return true;
        if (!IPAddress.TryParse(host, out var address)) return false;
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces()
                .SelectMany(network => network.GetIPProperties().UnicastAddresses)
                .Any(unicast => unicast.Address.Equals(address));
        }
        catch (NetworkInformationException) { return false; }
    }
}
