using System.Collections.Immutable;
using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Api.Access;
using TorrentFlow.Api.Catalog;
using TorrentFlow.Domain;
using TorrentFlow.Engine;
using TorrentFlow.Library;
using TorrentFlow.Store;
using TorrentFlow.Targets;

namespace TorrentFlow.Api;

internal static class DownloadEndpoints
{
    private static IResult Reply(object body) => Results.Json(body, SharedJson.Web);

    internal static void MapDownloads(this WebApplication app)
    {
        var group = app.MapGroup("/api").AddEndpointFilter(async (context, next) =>
        {
            if (AccessIdentity.Actor(context.HttpContext).Role != UserRole.Owner)
                return Results.StatusCode(403);
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            try { return await next(context); }
            catch (ArgumentException ex) { return Results.BadRequest(new { message = ex.Message }); }
            catch (InvalidOperationException ex) { return Results.Conflict(new { message = ex.Message }); }
            catch (IOException ex) { return Results.Conflict(new { ok = false, message = ex.Message }); }
        });
        ReleaseReplacementEndpoints.Map(group);
        TorrentSendEndpoints.Map(group);
        group.MapGet("/client/torrents", async (DownloadsApi api, CancellationToken ct) =>
            Reply(await api.ListAsync(ct)));
        group.MapPost("/client/torrents", async (DownloadAction input, DownloadsApi api,
            IAppEventPublisher events, ILoggerFactory logs, CancellationToken ct) =>
        {
            if (!input.DeleteFiles)
            {
                var result = await api.ActionAsync(input, ct);
                events.Publish("downloads");
                return Reply(result);
            }
            using var measurement = new DeletionMeasurement();
            try
            {
                var result = await api.ActionAsync(input, ct);
                events.Publish("downloads");
                events.Publish("watchlist");
                return Reply(result);
            }
            finally
            {
                logs.CreateLogger("DownloadDeletion").LogInformation(
                    "Download file deletion: {Milliseconds}ms, guarded files {GuardedFiles}, payload hash bytes {HashBytes}, identity-only files {IdentityFiles}",
                    measurement.ElapsedMilliseconds, measurement.Counters.GetValueOrDefault("guardedFiles"),
                    measurement.Counters.GetValueOrDefault("shaBytes"), measurement.Counters.GetValueOrDefault("identityOnlyFiles"));
            }
        });
        group.MapPost("/downloads/{transferId}/keep", async (string transferId, DownloadsApi api, CancellationToken ct) =>
            await api.KeepAsync(transferId, ct));
        group.MapPost("/title/{workKey}", async (string workKey, TitleDownload input, HttpContext http,
            TargetPipeline targets, IMetadata metadata, ILibraryPlacement library,
            IAppEventPublisher events, CancellationToken ct) =>
        {
            if (input.Season is < 0 or > 999 || input.Episode is < 1 or > 99999 ||
                input.PreferredResolution is < 1 or > 4320)
                return Results.BadRequest(new { message = "Choose a valid season, episode and quality." });
            if (input.DestinationDirectory is null && !DownloadsApi.SetupComplete(await library.RootsAsync(ct)))
            {
                const string message = "Choose a download folder first.";
                return Results.Conflict(new { ok = false, message, storage = new { limit = "setup", message } });
            }
            var work = (await metadata.GetWorkAsync(workKey, false, ct)).Work;
            if (work is null && input.Provider is { } provider && input.ProviderId is { } providerId)
            {
                if (provider is not ("tmdb" or "anilist" or "cinemeta" or "tvmaze" or "itunes"))
                    return Results.BadRequest(new { ok = false, message = "A supported title provider is required." });
                work = (await metadata.ResolveAsync(new(new(provider, providerId,
                    input.MediaType == "movie" ? "movie" : "tv"), input.Title, input.Year,
                    input.MediaType == "movie" ? WorkKind.Film : WorkKind.Series), ct)).Work;
            }
            var resolvedKey = work?.Work.WorkKey ?? workKey;
            var reply = await targets.AcquireAsync(new(resolvedKey, input.Season, input.Episode,
                input.PreferredResolution, input.DestinationDirectory, input.NewLocationMaxBytes), AccessIdentity.Actor(http).UserId, ct);
            events.Publish("downloads");
            events.Publish("title", resolvedKey);
            return Results.Ok(AdmissionProjection.Title(reply, resolvedKey));
        });
        group.MapGet("/wanted", async (DownloadsApi api, CancellationToken ct) =>
            Reply(await api.WantedAsync(ct)));
        group.MapDelete("/wanted", async (string workKey, int? season, int? episode,
            DownloadsApi api, IAppEventPublisher events, CancellationToken ct) =>
        {
            var result = await api.WantedActionAsync(workKey, season, episode, TargetAction.Remove, ct);
            events.Publish("downloads");
            events.Publish("title", workKey);
            return Reply(result);
        });
        group.MapPost("/wanted/try", async (string workKey, int? season, int? episode,
            DownloadsApi api, IAppEventPublisher events, CancellationToken ct) =>
        {
            var result = await api.WantedActionAsync(workKey, season, episode, TargetAction.TryNow, ct);
            events.Publish("downloads");
            events.Publish("title", workKey);
            return Reply(result);
        });
        group.MapGet("/settings/client", async (DownloadsApi api, LibraryPlacement library, CancellationToken ct) =>
            Reply(await api.SettingsAsync(null, library, ct)));
        group.MapPut("/settings/client", async (JsonElement input, DownloadsApi api, LibraryPlacement library,
            TargetPipeline targets, CancellationToken ct) =>
        {
            var result = await api.SettingsAsync(input, library, ct);
            await targets.WakeStorageWaitsAsync(ct);
            return Reply(result);
        });
    }

    internal sealed record DownloadAction(string Action, string? Hash = null, string[]? Hashes = null,
        string? OwnerClientType = null, bool DeleteFiles = false, string[]? TransferIds = null,
        bool ConfirmCurrentFiles = false);
    internal sealed record TitleDownload(int? Season = null, int? Episode = null, int? PreferredResolution = null,
        string? Provider = null, string? ProviderId = null, string? MediaType = null, string? Title = null, int? Year = null,
        string? DestinationDirectory = null, long? NewLocationMaxBytes = null);
}

internal sealed class DownloadsApi(TargetPipeline targets, RawDownloads rawDownloads, IEngine engine,
    IDbContextFactory<TorrentFlowDbContext> contexts, IConfiguration configuration, IParser parser,
    IStorageStatus storage)
{
    private readonly SemaphoreSlim settingsGate = new(1, 1);
    private static readonly ConcurrentDictionary<string, ParsedRelease> ParsedReleases = new(StringComparer.Ordinal);

    internal async Task<object> ListAsync(CancellationToken ct)
    {
        var snapshot = await targets.ReadTransfersAsync(ct);
        if (snapshot.Downloads.IsEmpty) return new { torrents = Array.Empty<object>() };
        await using var db = await contexts.CreateDbContextAsync(ct);
        var downloadIds = snapshot.Downloads.Select(d => d.Id).ToArray();
        var links = await db.DownloadTargets.AsNoTracking()
            .Where(l => downloadIds.Contains(l.DownloadId)).ToListAsync(ct);
        var linksByDownload = links.ToLookup(l => l.DownloadId, StringComparer.Ordinal);
        var files = await db.DownloadFiles.AsNoTracking()
            .Where(f => downloadIds.Contains(f.DownloadId)).OrderBy(f => f.Id).ToListAsync(ct);
        var filesByDownload = files.ToLookup(f => f.DownloadId, StringComparer.Ordinal);
        var media = await db.MediaFiles.AsNoTracking()
            .Where(m => m.DownloadId != null && downloadIds.Contains(m.DownloadId)).OrderBy(m => m.Id).ToListAsync(ct);
        var mediaByDownload = media.ToLookup(m => m.DownloadId!, StringComparer.Ordinal);
        var mediaById = media.ToDictionary(m => m.Id, StringComparer.Ordinal);

        var targetsById = snapshot.Targets.ToDictionary(t => t.Id, StringComparer.Ordinal);
        var downloadsById = snapshot.Downloads.ToDictionary(d => d.Id, StringComparer.Ordinal);
        var liveByDownload = snapshot.Live.ToDictionary(l => l.DownloadId, StringComparer.Ordinal);
        var rawById = snapshot.RawIntents.ToDictionary(r => r.Id, StringComparer.Ordinal);

        var referencedWorkIds = snapshot.Targets.Select(t => t.WorkId)
            .Concat(media.Select(m => m.WorkId))
            .Where(id => !string.IsNullOrEmpty(id)).Distinct(StringComparer.Ordinal).ToArray();
        var referencedEpisodeIds = snapshot.Targets.Select(t => t.EpisodeId)
            .Concat(media.Select(m => m.EpisodeId))
            .OfType<string>().Distinct(StringComparer.Ordinal).ToArray();

        var worksById = referencedWorkIds.Length == 0
            ? new Dictionary<string, WorkRow>(StringComparer.Ordinal)
            : (await db.Works.AsNoTracking().Where(w => referencedWorkIds.Contains(w.Id)).ToListAsync(ct))
                .ToDictionary(w => w.Id, StringComparer.Ordinal);
        var namesByWork = referencedWorkIds.Length == 0
            ? Enumerable.Empty<WorkNameRow>().ToLookup(n => n.WorkId, StringComparer.Ordinal)
            : (await db.WorkNames.AsNoTracking().Where(n => referencedWorkIds.Contains(n.WorkId))
                .OrderBy(n => n.Id).ToListAsync(ct)).ToLookup(n => n.WorkId, StringComparer.Ordinal);
        var episodesById = referencedEpisodeIds.Length == 0
            ? new Dictionary<string, EpisodeRow>(StringComparer.Ordinal)
            : (await db.Episodes.AsNoTracking().Where(e => referencedEpisodeIds.Contains(e.Id)).ToListAsync(ct))
                .ToDictionary(e => e.Id, StringComparer.Ordinal);
        var seasonIds = episodesById.Values.Select(e => e.SeasonId).Distinct(StringComparer.Ordinal).ToArray();
        var seasonsById = seasonIds.Length == 0
            ? new Dictionary<string, SeasonRow>(StringComparer.Ordinal)
            : (await db.Seasons.AsNoTracking().Where(s => seasonIds.Contains(s.Id)).ToListAsync(ct))
                .ToDictionary(s => s.Id, StringComparer.Ordinal);

        var releaseHashes = snapshot.Downloads.Select(d => d.Hash).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var releasesByHash = (await db.Releases.AsNoTracking().Where(r => releaseHashes.Contains(r.Id)).ToListAsync(ct))
            .ToDictionary(r => r.Id, StringComparer.OrdinalIgnoreCase);
        var replacements = CatalogProjection.Replacements(snapshot.Targets, files, media);
        var rootsById = (await db.StorageRoots.AsNoTracking().OrderBy(r => r.Priority).ThenBy(r => r.Id).ToListAsync(ct))
            .ToDictionary(r => r.Id, StringComparer.Ordinal);
        var cap = SettingsCatalog.Read<EngineSettings>(await db.Settings.AsNoTracking().SingleAsync(s => s.Id == "engine", ct))
            .MaxActiveDownloads;
        var nowDownloads = snapshot.Queue.Where(q => q.Now).Select(q => q.DownloadId).ToHashSet(StringComparer.Ordinal);
        var full = snapshot.Live.Count(l => l.Active && !l.Complete && !nowDownloads.Contains(l.DownloadId)) >= cap;
        var rows = new List<object>(snapshot.Queue.Length);
        var queuePosition = 0;
        foreach (var entry in snapshot.Queue)
        {
            if (!downloadsById.TryGetValue(entry.DownloadId, out var download)) continue;
            var associations = linksByDownload[download.Id].ToArray();
            var linked = associations
                .Select(l => targetsById.GetValueOrDefault(l.TargetId))
                .Where(t => t is not null && t.State != TargetState.Removed)
                .Select(t => t!).ToArray();
            // A target re-requested onto another release keeps an old link here; it belongs to its new download.
            var current = linked.Where(t => download.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase))
                .ToArray();
            var items = current.Length > 0 ? current : linked;
            if (associations.Length > 0 && items.Length == 0) continue;
            var live = liveByDownload.GetValueOrDefault(download.Id);
            var rawIntent = download.RawIntentId is null ? null : rawById.GetValueOrDefault(download.RawIntentId);
            var release = releasesByHash.GetValueOrDefault(download.Hash);
            var downloadFiles = filesByDownload[download.Id].ToArray();
            var downloadMedia = mediaByDownload[download.Id].ToArray();
            var queued = items.Length > 0
                ? items.Any(target => DownloadRowView.State(target.State == TargetState.Done,
                    target.IsPaused() || live?.Intent == DownloadIntent.Paused,
                    target.State == TargetState.Filing, live,
                    target.State == TargetState.Filing && target.ReasonCode == WaitReason.FilingBlocked) == "queued")
                : DownloadRowView.State(download.FinishedAt is not null || rawIntent?.State == RawDownloadState.Done,
                    rawIntent?.State == RawDownloadState.Paused || live?.Intent == DownloadIntent.Paused,
                    rawIntent?.State == RawDownloadState.Publishing, live) == "queued";
            var downloadPosition = queued ? ++queuePosition : (int?)null;
            var packed = items.Length > 1;

            void AddRow(TargetRow? target)
            {
                var inspectedFiles = downloadMedia.Where(m => m.Role == FileRole.Video &&
                    (target is null || m.EpisodeId == target.EpisodeId)).ToArray();
                var libraryFile = inspectedFiles.FirstOrDefault();
                var workId = target?.WorkId ?? libraryFile?.WorkId;
                var work = workId is null ? null : worksById.GetValueOrDefault(workId);
                var episodeId = target?.EpisodeId ?? libraryFile?.EpisodeId;
                var episode = episodeId is null ? null : episodesById.GetValueOrDefault(episodeId);
                var season = episode is null ? null : seasonsById.GetValueOrDefault(episode.SeasonId);
                var selected = target is null
                    ? downloadFiles.Where(f => f.Role != FileRole.Unwanted).ToArray()
                    : downloadFiles.Where(f => f.TargetId == target.Id && f.Role != FileRole.Unwanted).ToArray();
                var done = target is null
                    ? download.FinishedAt is not null || rawIntent?.State == RawDownloadState.Done
                    : target.State == TargetState.Done || !packed && download.FinishedAt is not null;
                var paused = target?.IsPaused() == true || rawIntent?.State == RawDownloadState.Paused ||
                    live?.Intent == DownloadIntent.Paused;
                var storageState = target?.State == TargetState.Waiting ? target.ReasonCode switch
                {
                    WaitReason.DriveOffline => "waiting_drive",
                    WaitReason.NoDriveSpace => "no_space",
                    WaitReason.PlacementBlocked or WaitReason.RemovalIncomplete => "needs_you",
                    _ => null,
                } : null;
                var checking = live?.Checking == true;
                var state = storageState ?? (checking ? "checking_files" :
                    DownloadRowView.State(done, paused, target?.State == TargetState.Filing, live,
                        target?.State == TargetState.Filing && target.ReasonCode == WaitReason.FilingBlocked,
                        target is null && rawIntent?.State == RawDownloadState.Publishing));
                var failed = state == "error";
                var size = target is not null ? selected.Sum(f => f.ExpectedBytes) :
                    selected.Length > 0 ? selected.Sum(f => f.ExpectedBytes) :
                    live?.SelectedBytes ?? release?.TotalBytes ?? 0;
                if (target is null)
                    size += downloadMedia.Where(m => selected.All(f => f.FileIndex != m.FileIndex)).Sum(m => m.Bytes);
                var completed = target is not null || selected.Length > 0
                    ? selected.Sum(f => f.Filed ? f.ExpectedBytes :
                        live?.Files.FirstOrDefault(l => l.Index == f.FileIndex)?.CompletedBytes ?? 0)
                    : live?.CompletedSelectedBytes ?? 0;
                var title = work is null ? null : CatalogProjection.Title(new(work,
                    [.. namesByWork[work.Id]], [], [], []));
                var releaseName = release?.Name ?? title ?? download.Hash;
                var parsed = ParseRelease(releaseName);
                var rowError = target?.State == TargetState.Filing &&
                    target.ReasonCode == WaitReason.FilingBlocked ? target.ReasonText :
                    live?.Failure?.Message ?? (failed ? target?.ReasonText : null);
                var position = state == "queued" ? downloadPosition : null;
                var heldStatus = packed && target is not null
                    ? DownloadRowView.HeldStatus(state, live, selected.Select(file => (file.FileIndex, file.Filed)))
                    : null;
                var driveLabel = download.RootId is { } rootId && rootsById.TryGetValue(rootId, out var rootRow)
                    ? storage.Label(rootRow.Path) : null;
                var rowStatus = heldStatus ?? storageState switch
                {
                    "waiting_drive" => new("waiting", $"Waiting for drive {driveLabel ?? "drive"}"),
                    "no_space" => new("waiting", "No drive has room"),
                    "needs_you" => new("waiting", "Needs you"),
                    _ when checking => new("waiting", "Checking files"),
                    _ => DownloadRowView.Status(state, position, full, live?.StalledMetadata == true, rowError),
                };
                if (target?.State == TargetState.Filing && target.ReasonCode == WaitReason.FileBusy &&
                    rowStatus.Status == "finishing")
                    rowStatus = rowStatus with { StatusLabel = "Finishing, retrying soon" };
                var forced = target?.DownloadNow == true || rawIntent?.NowAt is not null;
                var filesExist = selected.Length > 0 && selected.All(f => f.MediaFileId is not null &&
                    mediaById.TryGetValue(f.MediaFileId, out var mediaRow) && mediaRow.MissingSince is null);
                var filesMissing = done && selected.Length > 0 && !filesExist;
                rows.Add(new
                {
                    hash = download.Hash, name = releaseName,
                    progress = done ? 1d : size > 0 ? Math.Clamp((double)completed / size, 0, 1) : 0,
                    sizeBytes = size, dlspeed = heldStatus is null ? live?.BytesPerSecond ?? 0 : 0, upspeed = 0,
                    eta = heldStatus is null ? live?.Eta?.TotalSeconds : null, peers = live?.Peers ?? 0,
                    status = rowStatus.Status, statusLabel = rowStatus.StatusLabel, state,
                    reason = target?.ReasonText,
                    error = rowError,
                    category = work?.Kind == WorkKind.Series ? "TV" : "Movies",
                    savePath = rawIntent?.ExplicitDirectory ?? Path.GetDirectoryName(selected.FirstOrDefault()?.FinalPath),
                    magnet = release?.Magnet, addedAt = download.AddedAt, filesMissing,
                    transferId = packed && target is not null
                        ? $"builtin:{download.Hash}:{target.Id}" : "builtin:" + download.Hash,
                    targetId = packed ? target?.Id : null,
                    packed,
                    workId = work?.Id, workKey = work?.WorkKey,
                    workTitle = title ?? (string.IsNullOrWhiteSpace(parsed.Title) ? null : parsed.Title), workYear = work?.Year,
                    workMediaType = work is null ? null : work.Kind == WorkKind.Series ? "tv" : "movie",
                    posterUrl = work?.PosterUrl,
                    mediaFiles = inspectedFiles.Select(file =>
                        CatalogProjection.MediaFileInspection(file, replacements)),
                    rejectedAudio = CatalogProjection.RejectedAudio(inspectedFiles, media),
                    season = season?.Number ?? (parsed.Seasons.IsEmpty ? null : parsed.Seasons[0]),
                    episode = episode?.Number ??
                        (parsed.Episodes.IsEmpty ? parsed.AbsoluteNumbers.IsEmpty ? null : parsed.AbsoluteNumbers[0] : parsed.Episodes[0]),
                    quality = DownloadRowView.Quality(parsed.Quality),
                    mediaKind = DownloadRowView.MediaKind(work, parsed),
                    groupKey = work?.WorkKey ?? "raw:" + download.Hash,
                    isSeries = DownloadRowView.IsSeries(work, parsed),
                    actions = DownloadRowView.Actions(rowStatus.Status, forced, target is not null, filesExist,
                        target?.State == TargetState.Filing &&
                        target.ReasonCode is WaitReason.FilingBlocked or WaitReason.FileBusy),
                });
            }

            if (packed)
                foreach (var target in items) AddRow(target);
            else
                AddRow(items.FirstOrDefault());
        }
        return new { torrents = rows };
    }

    internal async Task<object> ActionAsync(DownloadEndpoints.DownloadAction input, CancellationToken ct)
    {
        if (input.OwnerClientType is not (null or "builtin"))
            throw new ArgumentException("Only the built-in client is available.");
        var retryFiling = input.Action == "retry-filing";
        var action = input.Action switch
        {
            "pause" => TargetAction.Pause, "resume" => TargetAction.Resume,
            "delete" => TargetAction.Remove, "force" => TargetAction.DownloadNow,
            "retry-filing" => TargetAction.Acquire,
            _ => throw new ArgumentException("Choose pause, resume, delete, force or retry filing."),
        };
        if (input.DeleteFiles && action != TargetAction.Remove)
            throw new ArgumentException("Delete files is only available when removing a download.");
        if (input.ConfirmCurrentFiles)
            throw new ArgumentException("This version cannot delete changed files. Refresh the app and try again without that option.");
        var hashes = input.Hashes ?? (input.Hash is { } singleHash ? [singleHash] : []);
        var transferIds = input.TransferIds ?? [];
        if (hashes.Length + transferIds.Length == 0 || hashes.Length + transferIds.Length > 500)
            throw new ArgumentException("Choose downloads to change.");
        if (input.DeleteFiles)
            return await DeleteFilesBatchAsync(hashes, transferIds, ct);
        var work = new List<(string Hash, string? TargetId)>();
        work.AddRange(hashes.Select(hash => (hash, (string?)null)));
        foreach (var transferId in transferIds)
        {
            var match = System.Text.RegularExpressions.Regex.Match(transferId.Trim(),
                "^(?:builtin:)?([0-9a-f]{40}|[0-9a-f]{64})(?::(.+))?$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase |
                    System.Text.RegularExpressions.RegexOptions.CultureInvariant);
            if (!match.Success) throw new ArgumentException("Choose a valid download.");
            work.Add((match.Groups[1].Value, match.Groups[2].Success ? match.Groups[2].Value : null));
        }
        var snapshot = await targets.ReadTransfersAsync(ct);
        var requestedHashes = work.Select(w => w.Hash).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var downloadIds = snapshot.Downloads.Where(d => requestedHashes.Contains(d.Hash))
            .Select(d => d.Id).ToArray();
        await using var db = await contexts.CreateDbContextAsync(ct);
        var links = downloadIds.Length == 0 ? [] : await db.DownloadTargets.AsNoTracking()
            .Where(l => downloadIds.Contains(l.DownloadId)).OrderBy(l => l.Id).ToListAsync(ct);
        foreach (var (hash, targetId) in work.Distinct())
        {
            var download = snapshot.Downloads.FirstOrDefault(d => d.Hash.Equals(hash, StringComparison.OrdinalIgnoreCase));
            if (download is null)
            {
                if (targetId is not null) throw new ArgumentException("This download no longer has an action.");
                continue;
            }
            var ids = links.Where(l => l.DownloadId == download.Id).Select(l => l.TargetId).Distinct().ToArray();
            if (targetId is not null)
            {
                if (!ids.Contains(targetId, StringComparer.Ordinal) ||
                    !snapshot.Targets.Any(t => t.Id == targetId &&
                        download.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase)))
                    throw new ArgumentException("This download no longer has an action.");
                if (retryFiling)
                {
                    await targets.RetryFilingAsync(targetId, ct);
                    continue;
                }
                if (input.DeleteFiles) await targets.DeleteTargetFilesAsync(download.Hash, targetId, ct);
                await targets.ActionAsync(targetId, action, ct);
                continue;
            }
            if (retryFiling)
            {
                var blocked = snapshot.Targets.Where(t => ids.Contains(t.Id, StringComparer.Ordinal) &&
                    t.State == TargetState.Filing &&
                    download.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase)).ToArray();
                if (blocked.Length == 0) throw new ArgumentException("This download cannot retry filing.");
                foreach (var target in blocked) await targets.RetryFilingAsync(target.Id, ct);
                continue;
            }
            if (ids.Length == 0 && download.RawIntentId is not null)
            {
                if (action == TargetAction.Remove) await rawDownloads.RemoveAsync(download.Hash, input.DeleteFiles, ct);
                else if (action == TargetAction.DownloadNow)
                    await rawDownloads.DownloadNowAsync(download.Hash, ct);
                else await rawDownloads.PauseAsync(download.RawIntentId, action == TargetAction.Pause, ct);
                continue;
            }
            if (ids.Length == 0) throw new ArgumentException("This download no longer has an action.");
            if (input.DeleteFiles) await targets.DeleteDownloadFilesAsync(hash, ct);
            foreach (var id in ids) await targets.ActionAsync(id, action, ct);
        }
        return new { ok = true };
    }

    private async Task<object> DeleteFilesBatchAsync(string[] hashes, string[] transferIds, CancellationToken ct)
    {
        // Resolve the whole request before the first mutation. List reads must not
        // hydrate managers or force a pack through recovery for every episode.
        var selectors = new List<(string Hash, string? Target)>();
        foreach (var value in hashes.Concat(transferIds))
        {
            if (string.IsNullOrWhiteSpace(value)) throw new ArgumentException("Choose a valid download.");
            var match = System.Text.RegularExpressions.Regex.Match(value.Trim(),
                "^(?:builtin:)?([0-9a-f]{40}|[0-9a-f]{64})(?::(.+))?$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase |
                    System.Text.RegularExpressions.RegexOptions.CultureInvariant);
            if (!match.Success) throw new ArgumentException("Choose a valid download.");
            selectors.Add((match.Groups[1].Value.ToLowerInvariant(),
                match.Groups[2].Success ? match.Groups[2].Value : null));
        }
        await using var db = await contexts.CreateDbContextAsync(ct);
        var requestedHashes = selectors.Select(s => s.Hash).Distinct().ToArray();
        var downloads = await db.Downloads.AsNoTracking().Where(d => requestedHashes.Contains(d.Hash)).ToListAsync(ct);
        var downloadIds = downloads.Select(d => d.Id).ToArray();
        var links = await db.DownloadTargets.AsNoTracking().Where(l => downloadIds.Contains(l.DownloadId)).ToListAsync(ct);
        var targetIds = links.Select(l => l.TargetId).Concat(selectors.Select(s => s.Target).OfType<string>()).Distinct().ToArray();
        var current = await db.Targets.AsNoTracking().Where(t => targetIds.Contains(t.Id)).ToListAsync(ct);
        var bindings = await db.DownloadFiles.AsNoTracking().Where(f => downloadIds.Contains(f.DownloadId)).ToListAsync(ct);
        foreach (var selector in selectors)
        {
            var download = downloads.SingleOrDefault(d => d.Hash.Equals(selector.Hash, StringComparison.OrdinalIgnoreCase));
            if (download is null)
            {
                if (selector.Target is not null && !current.Any(t => t.Id == selector.Target &&
                    t.State == TargetState.Removed && selector.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase)))
                    throw new ArgumentException("This download no longer has an action.");
                continue;
            }
            var ids = links.Where(l => l.DownloadId == download.Id).Select(l => l.TargetId).ToArray();
            if (selector.Target is { } id && !current.Any(t => t.Id == id && t.State == TargetState.Removed &&
                download.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase)) && (!ids.Contains(id, StringComparer.Ordinal) ||
                !current.Any(t => t.Id == id && download.Hash.Equals(t.ChosenReleaseHash, StringComparison.OrdinalIgnoreCase))))
                throw new ArgumentException("This download no longer has an action.");
            if (selector.Target is null && ids.Length == 0 && download.RawIntentId is null)
                throw new ArgumentException("This download no longer has an action.");
        }
        var resolved = new List<string>();
        foreach (var group in selectors.GroupBy(s => s.Hash, StringComparer.OrdinalIgnoreCase))
        {
            ct.ThrowIfCancellationRequested();
            var submitted = group.Select(s => $"builtin:{s.Hash.ToLowerInvariant()}{(s.Target is null ? "" : ":" + s.Target)}").Distinct().ToArray();
            var download = downloads.SingleOrDefault(d => d.Hash.Equals(group.Key, StringComparison.OrdinalIgnoreCase));
            if (download is null) { resolved.AddRange(submitted); continue; }
            var whole = group.Any(s => s.Target is null);
            var ids = whole ? links.Where(l => l.DownloadId == download.Id).Select(l => l.TargetId).Distinct().ToArray()
                : group.Select(s => s.Target!).Distinct(StringComparer.Ordinal)
                    .Where(id => !current.Any(t => t.Id == id && t.State == TargetState.Removed)).ToArray();
            if (!whole && ids.Length == 0) { resolved.AddRange(submitted); continue; }
            try
            {
                if (ids.Length == 0 && download.RawIntentId is not null)
                    await rawDownloads.RemoveAsync(download.Hash, true, ct, DeletionIntent.OwnerExplicit);
                else
                    await targets.DeleteCapturedFilesAsync(new(download,
                        [.. bindings.Where(f => f.DownloadId == download.Id)],
                        [.. links.Where(l => l.DownloadId == download.Id)],
                        [.. current.Where(t => links.Any(l => l.DownloadId == download.Id && l.TargetId == t.Id))]),
                        whole ? null : [.. ids], ct, DeletionIntent.OwnerExplicit);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                var message = ex is UnauthorizedAccessException ? "Couldn't remove a selected file. Check folder permissions and try again."
                    : ex.HResult is unchecked((int)0x80070020) or unchecked((int)0x80070021)
                        ? "A selected file is in use. Close its player and try again." : ex.Message;
                return new { ok = false, message, resolvedTransferIds = resolved.ToArray() };
            }
            resolved.AddRange(submitted);
        }
        return new { ok = true };
    }

    private ParsedRelease ParseRelease(string releaseName)
    {
        if (ParsedReleases.Count > 4000) ParsedReleases.Clear();
        try { return ParsedReleases.GetOrAdd(releaseName, parser.Parse); }
        catch (System.Text.RegularExpressions.RegexMatchTimeoutException)
        {
            return new ParsedRelease(releaseName, releaseName, null, [], [], [], [], false, false, null,
                new(null, null, null, null), null, [], false, false, false);
        }
    }

    internal async Task<IResult> KeepAsync(string transferId, CancellationToken ct)
    {
        var match = System.Text.RegularExpressions.Regex.Match(transferId.Trim(),
            "^(?:builtin:)?([0-9a-f]{40}|[0-9a-f]{64})(?::(.+))?$", System.Text.RegularExpressions.RegexOptions.IgnoreCase |
                System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        if (!match.Success) return Results.BadRequest(new { ok = false, reason = "invalid-id",
            error = "That is not a download id.", message = "Reload the page and try again." });
        var hash = match.Groups[1].Value.ToLowerInvariant();
        var snapshot = await targets.ReadTransfersAsync(ct);
        var download = snapshot.Downloads.SingleOrDefault(d => d.Hash == hash);
        if (download is null) return Results.NotFound(new { ok = false, reason = "not-found",
            error = "Torrent not found in engine.", message = "Torrent not found in engine." });
        var episodeDone = match.Groups[2].Success &&
            snapshot.Targets.Any(t => t.Id == match.Groups[2].Value && t.State == TargetState.Done);
        if (download.FinishedAt is null && !episodeDone) return Results.Conflict(new { ok = false, reason = "not-held",
            error = "This download is still finishing. Try again when it is ready.",
            message = "This download is still finishing. Try again when it is ready." });
        return Results.Ok(new { ok = true, message = "The download is already kept in your library." });
    }

    private async Task<(TargetRow Target, WorkRow? Work, string? Title, int? Season, int? Episode)[]> WantedRows(CancellationToken ct, TargetSnapshot? captured = null)
    {
        var snapshot = captured ?? await targets.ReadTransfersAsync(ct);
        var candidateTargets = snapshot.Targets
            .Where(t => !t.IsPaused() && t.State is TargetState.Wanted or TargetState.Waiting or TargetState.Searching)
            .ToArray();
        if (candidateTargets.Length == 0) return [];
        await using var db = await contexts.CreateDbContextAsync(ct);
        var targetIds = candidateTargets.Select(t => t.Id).ToArray();
        var downloadIds = snapshot.Downloads.Select(d => d.Id).ToHashSet(StringComparer.Ordinal);
        var linkedTargets = downloadIds.Count == 0
            ? new HashSet<string>(StringComparer.Ordinal)
            : (await db.DownloadTargets.AsNoTracking()
                .Where(l => targetIds.Contains(l.TargetId)).ToListAsync(ct))
                .Where(l => downloadIds.Contains(l.DownloadId))
                .Select(l => l.TargetId).ToHashSet(StringComparer.Ordinal);
        var unlinked = candidateTargets.Where(t => !linkedTargets.Contains(t.Id)).ToArray();
        if (unlinked.Length == 0) return [];
        var workIds = unlinked.Select(t => t.WorkId).Distinct(StringComparer.Ordinal).ToArray();
        var episodeIds = unlinked.Select(t => t.EpisodeId).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
        var worksById = (await db.Works.AsNoTracking().Where(w => workIds.Contains(w.Id)).ToListAsync(ct))
            .ToDictionary(w => w.Id, StringComparer.Ordinal);
        var namesByWork = (await db.WorkNames.AsNoTracking().Where(n => workIds.Contains(n.WorkId))
            .OrderBy(n => n.Id).ToListAsync(ct)).ToLookup(n => n.WorkId, StringComparer.Ordinal);
        var episodesById = episodeIds.Length == 0
            ? new Dictionary<string, EpisodeRow>(StringComparer.Ordinal)
            : (await db.Episodes.AsNoTracking().Where(e => episodeIds.Contains(e.Id)).ToListAsync(ct))
                .ToDictionary(e => e.Id, StringComparer.Ordinal);
        var seasonIds = episodesById.Values.Select(e => e.SeasonId).Distinct(StringComparer.Ordinal).ToArray();
        var seasonsById = seasonIds.Length == 0
            ? new Dictionary<string, SeasonRow>(StringComparer.Ordinal)
            : (await db.Seasons.AsNoTracking().Where(s => seasonIds.Contains(s.Id)).ToListAsync(ct))
                .ToDictionary(s => s.Id, StringComparer.Ordinal);
        return unlinked.Select(t =>
        {
            var work = worksById.GetValueOrDefault(t.WorkId);
            var episode = t.EpisodeId is null ? null : episodesById.GetValueOrDefault(t.EpisodeId);
            var season = episode is null ? null : seasonsById.GetValueOrDefault(episode.SeasonId);
            return (t, work, work is null ? null : CatalogProjection.Title(new(work,
                [.. namesByWork[t.WorkId]], [], [], [])),
                season?.Number, episode?.Number);
        }).ToArray();
    }

    internal async Task<object> WantedAsync(CancellationToken ct)
    {
        var snapshot = await targets.ReadTransfersAsync(ct);
        var pendingScopes = snapshot.Scopes.Where(s => s.State == ScopeIntentState.Pending).ToArray();
        var hasWantedCandidates = snapshot.Targets.Any(t => !t.IsPaused() &&
            t.State is TargetState.Wanted or TargetState.Waiting or TargetState.Searching);
        if (!hasWantedCandidates && pendingScopes.Length == 0)
            return new { wanted = Array.Empty<object>(), queue = snapshot.Queue };
        var rows = (await WantedRows(ct, snapshot)).Select(r => (object)new
        {
            status = "waiting", statusLabel = DownloadRowView.WantedStatusLabel(r.Target.State, r.Target.ReasonText),
            workKey = r.Work?.WorkKey ?? r.Target.WorkId, title = r.Title, year = r.Work?.Year,
            mediaType = r.Work?.Kind == WorkKind.Series ? "tv" : "movie", season = r.Season, episode = r.Episode,
            mediaKind = r.Work?.Anime == true ? "anime" : r.Work?.Kind == WorkKind.Series ? "series" : "movie",
            looking = r.Target.State is TargetState.Wanted or TargetState.Searching,
            nextAttemptAt = r.Target.NextTryAt,
        }).ToList();
        if (pendingScopes.Length > 0)
        {
            var scopeWorkIds = pendingScopes.Select(s => s.WorkId).Distinct(StringComparer.Ordinal).ToArray();
            await using var db = await contexts.CreateDbContextAsync(ct);
            var worksById = (await db.Works.AsNoTracking().Where(w => scopeWorkIds.Contains(w.Id)).ToListAsync(ct))
                .ToDictionary(w => w.Id, StringComparer.Ordinal);
            var namesByWork = (await db.WorkNames.AsNoTracking().Where(n => scopeWorkIds.Contains(n.WorkId))
                .OrderBy(n => n.Id).ToListAsync(ct)).ToLookup(n => n.WorkId, StringComparer.Ordinal);
            foreach (var intent in pendingScopes)
            {
                var work = worksById.GetValueOrDefault(intent.WorkId);
                var title = work is null ? intent.WorkId : CatalogProjection.Title(new(work,
                    [.. namesByWork[work.Id]], [], [], []));
                var episode = intent.Scope == RequestScope.Episodes ? intent.Episode : null;
                foreach (var season in intent.ScopeData.Seasons.Distinct())
                    rows.Add(new
                    {
                        status = "waiting", statusLabel = "Waiting for the episode list",
                        workKey = work?.WorkKey ?? intent.WorkId, title, year = work?.Year,
                        mediaType = "tv", mediaKind = work?.Anime == true ? "anime" : "series",
                        season = (int?)season, episode,
                        looking = false, nextAttemptAt = intent.NextTryAt,
                    });
            }
        }
        return new { wanted = rows, queue = snapshot.Queue };
    }

    internal async Task<object> WantedActionAsync(string key, int? season, int? episode, TargetAction action, CancellationToken ct)
    {
        var rows = (await WantedRows(ct)).Where(r => (r.Work?.WorkKey == key || r.Target.WorkId == key) &&
            (season is null || r.Season == season) && (episode is null || r.Episode == episode)).ToArray();
        foreach (var row in rows) await targets.ActionAsync(row.Target.Id, action, ct);
        var pending = await targets.ScopeActionAsync(key, season, episode, action, ct);
        return new { ok = true, removed = action == TargetAction.Remove ? rows.Length + pending : 0,
            retried = action == TargetAction.TryNow ? rows.Length + pending : 0 };
    }

    internal async Task<object> SettingsAsync(JsonElement? input, LibraryPlacement library, CancellationToken ct)
    {
        await settingsGate.WaitAsync(ct);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(ct);
            var row = await db.Settings.SingleAsync(s => s.Id == "engine", ct);
            var value = SettingsCatalog.Read<EngineSettings>(row);
            var qualityRow = await db.Settings.SingleAsync(s => s.Id == "quality", ct);
            var quality = SettingsCatalog.Read<QualitySettings>(qualityRow);
            if (input is { } body)
            {
                if (body.ValueKind != JsonValueKind.Object)
                    throw new ArgumentException("Send a settings object.");
                await SaveRootAsync(library, body, ct);
                if (body.TryGetProperty("preferredResolution", out var resolution))
                {
                    if (resolution.ValueKind != JsonValueKind.Number || !resolution.TryGetInt32(out var pixels) ||
                        pixels is not (480 or 720 or 1080 or 2160))
                        throw new ArgumentException("Choose 480, 720, 1080 or 2160 for download quality.");
                    quality = quality with { PreferredResolution = pixels };
                }
                if (body.TryGetProperty("audioLanguage", out var audio))
                {
                    if (audio.ValueKind != JsonValueKind.String || audio.GetString() is not ("auto" or "english" or "en" or "any"))
                        throw new ArgumentException("Choose automatic, English or any audio language.");
                    quality = quality with { AudioLanguage = audio.GetString() };
                }
                if (body.TryGetProperty("maxActiveDownloads", out var cap))
                {
                    if (cap.ValueKind != JsonValueKind.Number || !cap.TryGetInt32(out var count) || count is < 1 or > 20)
                        throw new ArgumentException("Downloads at once must be a whole number from 1 to 20.");
                    value = value with { MaxActiveDownloads = count };
                }
                if (body.TryGetProperty("verboseDiagnostics", out var verbose))
                    value = value with { VerboseDiagnostics = verbose.GetBoolean() };
                var next = row with { Value = JsonSerializer.SerializeToElement(value, SharedJson.WebEnums),
                    Revision = row.Revision + 1, UpdatedAt = DateTimeOffset.UtcNow };
                var nextQuality = qualityRow with { Value = JsonSerializer.SerializeToElement(quality, SharedJson.WebEnums),
                    Revision = qualityRow.Revision + 1, UpdatedAt = next.UpdatedAt };
                SettingsCatalog.Validate(next);
                SettingsCatalog.Validate(nextQuality);
                db.Entry(row).CurrentValues.SetValues(next);
                db.Entry(qualityRow).CurrentValues.SetValues(nextQuality);
                try { await db.SaveChangesAsync(ct); }
                catch (DbUpdateConcurrencyException) { throw new InvalidOperationException("Settings changed. Try again."); }
                await engine.UpdateSettingsAsync(value, ct);
            }
            var roots = await db.StorageRoots.AsNoTracking().OrderBy(r => r.Priority).ThenBy(r => r.Id).ToListAsync(ct);
            var scheduler = SettingsCatalog.Read<SchedulerSettings>(
                await db.Settings.AsNoTracking().SingleAsync(s => s.Id == "scheduler", ct));
            var mediaBytes = await db.MediaFiles.SumAsync(m => m.Bytes, ct);
            var primaryRoot = roots.FirstOrDefault(r => r.AutomaticPlacementAllowed && r.Priority == 0);
            var maximum = primaryRoot?.MaxAllocatedBytes;
            var rootPath = primaryRoot?.Path;
            var setupComplete = SetupComplete(roots);
            var categories = new[] { "Anime", "Movies", "TV", "Music", "Games", "Software", "Books", "Other" };
            // The write contract is the editable form, not the richer read-only settings view.
            if (input is not null)
                return new { settings = new
                {
                    clientType = "builtin", externalClientType = "",
                    host = "http://127.0.0.1:8080", username = "", password = "", category = "", savePath = "",
                    baseDownloadPath = rootPath ?? "",
                    maxStorageGb = (maximum / 1_000_000_000d ?? 0).ToString(CultureInfo.InvariantCulture),
                    preferredResolution = quality.PreferredResolution, audioLanguage = quality.AudioLanguage ?? "auto",
                    automationIntervalMinutes = scheduler.Enabled ? scheduler.IntervalMinutes : 0,
                    maxActiveDownloads = value.MaxActiveDownloads, setupComplete,
                    downloadWindows = Array.Empty<object>(), categories, pathRules = new { },
                }, testResult = (object?)null, retentionWarning = (string?)null };
            return new { settings = new
            {
                clientType = "builtin", externalClientType = (string?)null, externalClientsEnabled = false,
                host = "http://127.0.0.1:8080", username = (string?)null, hasPassword = false, category = (string?)null,
                savePath = (string?)null, baseDownloadPath = rootPath,
                maxStorageBytes = maximum, maxStorageGb = maximum / 1_000_000_000d ?? 0,
                storageCapConfigured = maximum is not null,
                setupComplete, verboseDiagnostics = value.VerboseDiagnostics,
                preferredResolution = quality.PreferredResolution, audioLanguage = quality.AudioLanguage ?? "auto",
                automationIntervalMinutes = scheduler.Enabled ? scheduler.IntervalMinutes : 0,
                maxActiveDownloads = value.MaxActiveDownloads, maxActiveDownloadsDefault = 4,
                effectiveMaxActive = value.MaxActiveDownloads, maxActiveSource = "setting",
                downloadWindows = Array.Empty<object>(), downloadWindowOpen = true,
                categories, pathRules = new { },
                pathWarnings = Array.Empty<object>(), hasExternal = false,
                defaultRetentionPolicy = "KEPT", defaultRetentionPolicyPersisted = true,
                storageUsage = new { totalBytes = mediaBytes, keptBytes = mediaBytes,
                    indeterminateBytes = 0, items = Array.Empty<object>(),
                    diskBytes = 0L, orphanBytes = 0L, orphans = Array.Empty<object>(),
                    disk = new
                    {
                        root = rootPath, status = "not-scanned", authoritative = false,
                        observedBytes = 0L, trackedBytes = mediaBytes, internalBytes = 0L,
                        fileCount = 0, orphanFileCount = 0, truncated = false,
                        truncatedBy = Array.Empty<string>(), groupsTruncated = false,
                        unreadablePaths = Array.Empty<string>(), linksSkipped = 0, scannedAtMs = 0L,
                    } },
            }, defaults = new
            {
                categories, baseDownloadPath = configuration["TorrentFlow:DefaultDownloadDirectory"] is { Length: > 0 } configured
                    ? configured
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads", "TorrentFlow"),
                clientType = "builtin",
            } };
        }
        finally { settingsGate.Release(); }
    }

    internal static bool SetupComplete(IEnumerable<StorageRootRow> roots) =>
        roots.Any(r => r.AutomaticPlacementAllowed && r.Enabled);

    private static async Task SaveRootAsync(LibraryPlacement library, JsonElement body, CancellationToken ct)
    {
        var path = body.TryGetProperty("baseDownloadPath", out var p) && p.ValueKind == JsonValueKind.String &&
            p.GetString() is { Length: > 0 } text ? text.Trim() : null;
        if (path is null) return;
        if (!Path.IsPathFullyQualified(path))
            throw new ArgumentException("Enter the full folder path, for example D:\\Media.");
        var current = (await library.RootsAsync(ct)).FirstOrDefault(r => r.AutomaticPlacementAllowed && r.Priority == 0);
        if (current is not null && string.Equals(Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar),
                current.Path, StringComparison.OrdinalIgnoreCase))
            return;
        var result = await library.SetDownloadRootAsync(path, null, ct);
        if (result.Root is null)
            throw new ArgumentException(result.Failure?.Message ?? "Could not save the download folder.");
    }
}
