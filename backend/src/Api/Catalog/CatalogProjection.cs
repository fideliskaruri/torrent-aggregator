using System.Text.Json;
using TorrentFlow.Library.Jellyfin;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Targets;

namespace TorrentFlow.Api.Catalog;

internal static class CatalogProjection
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    internal static string Title(WorkSnapshot w) => w.Names.FirstOrDefault(n => n.Label == NameLabel.English)?.Value
        ?? w.Names.FirstOrDefault()?.Value ?? w.Work.WorkKey;
    internal static bool Series(WorkSnapshot w) => w.Work.Kind == WorkKind.Series;
    internal static string Type(WorkSnapshot w) => w.Work.Anime == true ? "anime" : Series(w) ? "tv" : "movie";
    internal static string TitleType(WorkSnapshot w) => Series(w) ? Type(w) : "movie";
    internal static string? Format(WorkSnapshot w) => w.Work.Format == WorkFormat.Unknown ? null :
        w.Work.Format.ToString().ToLowerInvariant();
    internal static string? PresentationLanguage(WorkSnapshot w) =>
        w.Work.RatingSource == "anilist" ? null : w.Work.OriginalLanguage;
    internal static WorkLinkRow? Primary(WorkSnapshot w) =>
        w.Links.FirstOrDefault(l => l.IsPrimary && l.Status == LinkStatus.Verified)
        ?? w.Links.FirstOrDefault(l => l.Status == LinkStatus.Verified);
    internal static string? Provider(WorkSnapshot w) => Primary(w)?.Provider is "imdb" ? "cinemeta" : Primary(w)?.Provider;
    internal static string? Release(WorkSnapshot w) =>
        (w.PremiereAt ?? w.Work.TheatricalAt ??
            w.Episodes.Where(e => e.AirAt is not null && w.Seasons.Any(s => s.Id == e.SeasonId && s.Number > 0))
                .MinBy(e => e.AirAt)?.AirAt)?.ToString("yyyy-MM-dd");
    internal static IEnumerable<SeasonRow> TitleSeasons(WorkSnapshot w) =>
        w.Seasons.Where(s => s.Number > 0 && w.Episodes.Any(e => e.SeasonId == s.Id &&
            e.MappingStatus != MappingStatus.Unavailable)).OrderBy(s => s.Number);
    internal static string[] Aliases(WorkSnapshot w) =>
        [.. w.Names.Select(n => n.Value).Where(n => n != Title(w)).Distinct(StringComparer.OrdinalIgnoreCase)];
    internal static string[] AudioLanguageCodes(MediaFileRow file) =>
        string.IsNullOrWhiteSpace(file.AudioLanguages) ? [] :
            [.. file.AudioLanguages.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(LanguageCodes.Normalize).OfType<string>().Distinct(StringComparer.Ordinal)];
    internal sealed record MediaFileReplacement(string TargetId, string State,
        string? MediaFileId, string? InspectionState);
    internal static IReadOnlyDictionary<string, MediaFileReplacement> Replacements(
        IEnumerable<TargetRow> targets, IEnumerable<DownloadFileRow> bindings,
        IEnumerable<MediaFileRow> mediaFiles)
    {
        var bindingList = bindings as IReadOnlyCollection<DownloadFileRow> ?? [.. bindings];
        var mediaList = mediaFiles as IReadOnlyCollection<MediaFileRow> ?? [.. mediaFiles];
        var result = new Dictionary<string, MediaFileReplacement>(StringComparer.Ordinal);
        foreach (var target in targets.Where(target => target.Kind == TargetKind.Replace &&
                     target.ReplaceMediaFileId is not null)
                 .OrderByDescending(target => target.UpdatedAt).ThenByDescending(target => target.Id,
                     StringComparer.Ordinal))
        {
            var readyFile = TargetPipeline.ReplacementCopy(target, bindingList, mediaList);
            var state = target.State switch
            {
                TargetState.Wanted or TargetState.Searching or TargetState.Waiting => "looking",
                TargetState.Fetching or TargetState.Filing => "downloading",
                TargetState.Done when readyFile is not null => "ready",
                _ => "failed",
            };
            result.TryAdd(target.ReplaceMediaFileId!, new(target.Id, state,
                state == "ready" ? readyFile!.Id : null,
                state == "ready" ? readyFile!.InspectionState : null));
        }
        return result;
    }
    internal static object? RejectedAudio(IEnumerable<MediaFileRow> files,
        IEnumerable<MediaFileRow>? allPresentFiles = null)
    {
        var selected = files.Where(file => file.Role == FileRole.Video &&
            file.Status == FilePresence.Present && file.MissingSince is null).ToArray();
        var present = selected.Concat((allPresentFiles ?? []).Where(file => file.Role == FileRole.Video &&
                file.Status == FilePresence.Present && file.MissingSince is null))
            .DistinctBy(file => file.Id).ToArray();
        var languages = selected.Where(file => file.InspectionState == "rejected" &&
                !present.Any(other => other.Id != file.Id && other.WorkId == file.WorkId &&
                    other.EpisodeId == file.EpisodeId &&
                    other.InspectionState is "verified" or "unknown" or "pending"))
            .SelectMany(AudioLanguageCodes).Distinct(StringComparer.Ordinal).ToArray();
        return languages.Length == 0 ? null : new { languages };
    }
    internal static bool IsPresent(MediaFileRow file, bool rootAvailable = true) =>
        rootAvailable && file.Status == FilePresence.Present && file.MissingSince is null;
    internal static bool RootAvailable(MediaFileRow file, IReadOnlyDictionary<string, StorageRootRow> roots) =>
        file.RootId is null || roots.TryGetValue(file.RootId, out var root) && root.Online && !root.ReviewRequired;
    // Snapshot-only facts. Native containment is separate from historical inventory presence;
    // no existence/link checks or filesystem scans belong on a catalogue GET.
    internal static string FileAvailability(MediaFileRow file, IReadOnlyDictionary<string, StorageRootRow> roots)
    {
        if (file.RootId is { } id)
        {
            if (!roots.TryGetValue(id, out var root)) return "unknown";
            if (root.ReviewRequired) return "needs_review";
            if (!root.Online) return "drive_offline";
        }
        if (file.Status == FilePresence.Offline) return "drive_offline";
        if (file.MissingConfirmedAt is not null) return "missing";
        if (file.Status != FilePresence.Present || file.MissingSince is not null) return "unknown";
        if (file.Role != FileRole.Video) return "unknown";
        try
        {
            if (file.Path.Contains('\0') || !Path.IsPathFullyQualified(file.Path)) return "outside_locations";
            // Matches LocalFiles.VerifyVideo's lexical boundary, including rejecting a root itself.
            var full = Path.GetFullPath(file.Path);
            if (roots.Values.Any(root => LibraryPaths.PhysicalKey(root.Path) == LibraryPaths.PhysicalKey(full)))
                return "outside_locations";
            var containing = roots.Values.Where(root => LibraryPaths.IsInside(root.Path, full)).ToArray();
            if (containing.Length == 0) return "outside_locations";
            if (containing.Any(root => root.Online && !root.ReviewRequired)) return "available";
            return containing.Any(root => root.ReviewRequired) ? "needs_review" : "drive_offline";
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
        { return "unknown"; }
    }
    internal static bool NativeOpenEligible(MediaFileRow file, IReadOnlyDictionary<string, StorageRootRow> roots) =>
        FileAvailability(file, roots) == "available";
    // One deterministic copy preference; callers retain their own eligibility contract.
    internal static MediaFileRow? PreferredMediaFile(IEnumerable<MediaFileRow> files) =>
        files.OrderByDescending(file => file.Resolution).ThenByDescending(file => file.Bytes)
            .ThenBy(file => file.Id, StringComparer.Ordinal).FirstOrDefault();
    // Collection Play requires an accessible current video, not merely an owned inventory record.
    internal static MediaFileRow? PlaybackFile(IEnumerable<MediaFileRow> files, Func<MediaFileRow, bool> rootAvailable) =>
        PreferredMediaFile(files.Where(file => file.Role == FileRole.Video && IsPresent(file, rootAvailable(file))));
    internal static object MediaFileInspection(MediaFileRow file,
        IReadOnlyDictionary<string, MediaFileReplacement>? replacements = null,
        bool rootAvailable = true,
        IReadOnlyDictionary<string, StorageRootRow>? roots = null) => new
    {
        mediaFileId = file.Id,
        present = IsPresent(file, rootAvailable),
        nativeOpenEligible = roots is null ? (bool?)null : NativeOpenEligible(file, roots),
        availability = roots is null ? null : FileAvailability(file, roots),
        inspectionState = file.InspectionState,
        audioLanguages = AudioLanguageCodes(file),
        replacement = replacements?.GetValueOrDefault(file.Id),
    };
    internal static string Href(WorkSnapshot w)
    {
        var link = Primary(w);
        return "/title/" + Uri.EscapeDataString(w.Work.WorkKey) + "?t=" + Uri.EscapeDataString(Title(w))
            + "&type=" + TitleType(w) + (w.Work.Year is { } y ? "&y=" + y : "")
            + (link is null ? "" : "&provider=" + Uri.EscapeDataString(Provider(w)!)
                + "&providerId=" + Uri.EscapeDataString(link.ExternalId));
    }
    internal static object Hit(WorkSnapshot w, CatalogCardAction action) => new
    {
        w.Work.WorkKey, title = Title(w), w.Work.Year,
        category = w.Work.Anime == true ? "anime" : Series(w) ? "series" : "movies",
        provider = Provider(w), providerId = Primary(w)?.ExternalId, aliases = Aliases(w),
        mediaType = Type(w), titleMediaType = TitleType(w), isSeries = Series(w), format = w.ProviderFormat,
        w.Work.PosterUrl, overview = w.Work.Synopsis, releaseDate = Release(w), href = Href(w),
        inTheatricalWindow = ReleaseAvailability.InTheatricalWindow(w, DateTimeOffset.UtcNow),
        nextHomeReleaseAt = new[] { w.Work.DigitalAt, w.Work.PhysicalAt }.OfType<DateTimeOffset>()
            .Order().Cast<DateTimeOffset?>().FirstOrDefault()?.ToString("yyyy-MM-dd"),
        action,
        externalIds = w.Links.Where(l => l.Status == LinkStatus.Verified).DistinctBy(l => l.Provider)
            .ToDictionary(l => l.Provider, l => l.ExternalId),
    };
    internal static object Card(WorkSnapshot w, CatalogCardAction action, bool inCinemas = false) => new
    {
        id = w.Work.Id, workId = w.Work.Id, w.Work.WorkKey, title = Title(w), w.Work.Year,
        subtitle = w.Work.Year?.ToString(System.Globalization.CultureInfo.InvariantCulture),
        w.Work.PosterUrl, w.Work.BackdropUrl, availability = (string?)null,
        infoHash = (string?)null, filePath = (string?)null, watchListItemId = (string?)null, mediaType = TitleType(w),
        href = Href(w), action,
        releaseDate = Release(w), overview = w.Work.Synopsis, season = (int?)null, episode = (int?)null,
        provider = Provider(w), providerId = Primary(w)?.ExternalId,
        inTheatricalWindow = inCinemas,
        nextHomeReleaseAt = inCinemas ? new[] { w.Work.DigitalAt, w.Work.PhysicalAt }
            .OfType<DateTimeOffset>().Order().Cast<DateTimeOffset?>().FirstOrDefault()?.ToString("yyyy-MM-dd") : null,
    };
    internal static object AddPayload(WorkSnapshot w, string key) => new
    {
        mediaType = TitleType(w), externalId = Primary(w)?.ExternalId ?? "work:" + key, title = Title(w),
        w.Work.PosterUrl, synopsis = w.Work.Synopsis, w.Work.Rating, workKey = key,
        provider = Provider(w), providerId = Primary(w)?.ExternalId, format = w.Work.Format.ToString(),
    };
    internal static object Watch(WatchItemRow item, WorkSnapshot w, FollowRow? follow = null,
        WorkPreferenceRow? preference = null, IEnumerable<TargetRow>? workTargets = null,
        IEnumerable<OwnedItem>? ownedItems = null,
        IReadOnlyCollection<StorageRootRow>? roots = null,
        IReadOnlyDictionary<string, MediaFileReplacement>? replacements = null)
    {
        var now = DateTimeOffset.UtcNow;
        var targets = (workTargets ?? []).Where(t => t.Kind == TargetKind.Acquire &&
            t.State is not (TargetState.Removed or TargetState.Done)).ToArray();
        var owned = (ownedItems ?? []).ToArray();
        var mediaFiles = owned.SelectMany(item => item.Videos).DistinctBy(file => file.Id).ToArray();
        var rootById = (roots ?? []).ToDictionary(root => root.Id, StringComparer.Ordinal);
        bool RootAvailable(MediaFileRow file) => CatalogProjection.RootAvailable(file, rootById);
        var ready = mediaFiles.Any(file => IsPresent(file, RootAvailable(file)));
        var playableMediaFileId = w.Work.Kind == WorkKind.Film
            ? PlaybackFile(mediaFiles.Where(file => file.EpisodeId is null),
                file => NativeOpenEligible(file, rootById))?.Id : null;
        var unavailableRoots = mediaFiles.Select(file => file.RootId is { } id ? rootById.GetValueOrDefault(id) : null)
            .OfType<StorageRootRow>().ToArray();
        var reviewRoot = unavailableRoots.FirstOrDefault(root => root.ReviewRequired);
        var offlineRoot = unavailableRoots.FirstOrDefault(root => !root.Online && !root.ReviewRequired);
        bool HasCopy(TargetRow target) => target.State == TargetState.Waiting &&
            (target.ChosenReleaseHash is not null ||
             target.ReasonCode is WaitReason.DownloadCap or WaitReason.FileBusy or WaitReason.NoDriveSpace or
                 WaitReason.DriveOffline or WaitReason.PlacementBlocked or WaitReason.WaitingForSeeders);
        var storageWait = targets.Where(target => target.State == TargetState.Waiting &&
                target.ReasonCode is WaitReason.DriveOffline or WaitReason.NoDriveSpace or WaitReason.PlacementBlocked)
            .OrderByDescending(target => target.UpdatedAt).FirstOrDefault();
        var downloading = targets.Any(t => t.State is TargetState.Fetching or TargetState.Filing || HasCopy(t));
        var lookingTargets = targets.Where(t =>
            (t.State is TargetState.Wanted or TargetState.Searching) &&
            !HasCopy(t) && t.ReasonCode != WaitReason.PlacementBlocked &&
            (t.ExpectedAt is null || t.ExpectedAt <= now)).ToArray();
        var hasFiles = ready;
        var libraryState = storageWait?.ReasonCode switch
        {
            WaitReason.DriveOffline => "waiting_drive",
            WaitReason.NoDriveSpace => "no_space",
            WaitReason.PlacementBlocked => "needs_you",
            _ => downloading ? "downloading" : lookingTargets.Length > 0 ? "looking" :
            !hasFiles && reviewRoot is not null ? "needs_you" :
            !hasFiles && offlineRoot is not null ? "waiting_drive" :
            hasFiles ? "downloaded" : follow?.Enabled == true || targets.Any(t => t.ExpectedAt > now)
                ? "coming_up" : "idle",
        };
        var airedEpisodes = Series(w)
            ? w.Episodes.Count(e => e.MappingStatus == MappingStatus.Confirmed &&
                e.AirAt is { } air && air <= now && w.Seasons.Any(s => s.Id == e.SeasonId && s.Number >= 1))
            : 0;
        var ownedEpisodes = Series(w) ? owned.Where(o => o.EpisodeId is not null)
            .Select(o => o.EpisodeId).Distinct(StringComparer.Ordinal).Count() : 0;
        var activeEpisodes = Series(w) ? targets.Count(t => t.EpisodeId is not null) : 0;
        var nextReleaseAt = NextReleaseAt(w, now);
        var latestLooking = lookingTargets.OrderByDescending(t => t.UpdatedAt).FirstOrDefault();
        var earliestLooking = lookingTargets.Length == 0 ? (DateTimeOffset?)null :
            lookingTargets.Min(t => t.CreatedAt);
        return new
        {
        item.Id, item.UserId, workId = item.WorkId, w.Work.WorkKey, mediaType = TitleType(w),
        externalId = Primary(w)?.ExternalId ?? "work:" + w.Work.WorkKey, provider = Provider(w) ?? "",
        title = Title(w), w.Work.PosterUrl, synopsis = w.Work.Synopsis, w.Work.Rating,
        status = item.Status.ToString().ToLowerInvariant(), monitored = follow?.Enabled ?? false,
        automation = AutomationStopEndpoints.Project(w.Work.Id, follow),
        automationRevision = AutomationStopEndpoints.Revision(w.Work.Id, follow),
        lastChecked = item.UpdatedAt, nextCheckAt = (string?)null, nextCheckReason = (string?)null,
        lastEpisode = (string?)null, fromSeason = Coordinate(w, follow)?.Season, fromEpisode = Coordinate(w, follow)?.Episode,
        cursorSeason = Coordinate(w, follow)?.Season, cursorEpisode = Coordinate(w, follow)?.Episode, cursorMisses = 0,
        monitorMode = follow is { NewEpisodesSince: var since } && since > DateTimeOffset.UnixEpoch ? "new" : "ongoing",
        newEpisodesSince = follow is { NewEpisodesSince: var date } && date > DateTimeOffset.UnixEpoch ? (DateTimeOffset?)date : null,
        latestReleaseTitle = (string?)null, latestReleaseAt = (string?)null,
        latestReleaseMagnet = (string?)null, nextEpisodeHint = (string?)null, item.CreatedAt, item.UpdatedAt,
        seederWaitSince = (string?)null, preferredResolution = preference?.PreferredResolution, ready,
        libraryState, hasFiles, playableMediaFileId,
        mediaFiles = mediaFiles.Select(file => MediaFileInspection(file, replacements, RootAvailable(file), rootById)),
        rejectedAudio = RejectedAudio(mediaFiles),
        ownedEpisodes = Series(w) ? (int?)ownedEpisodes : null,
        airedEpisodes = Series(w) ? (int?)airedEpisodes : null,
        activeEpisodes, nextReleaseAt,
        lookingReason = latestLooking?.ReasonText, lookingSince = earliestLooking,
        libraryReason = storageWait?.ReasonText ?? (!hasFiles && reviewRoot is not null
            ? "Check this storage location in Settings." : !hasFiles && offlineRoot is not null
                ? "Reconnect its storage location to access these files." : null),
        };
    }
    private static string? NextReleaseAt(WorkSnapshot w, DateTimeOffset now)
    {
        DateTimeOffset? release = Series(w)
            ? w.Episodes.Where(e => e.AirAt > now && w.Seasons.Any(s => s.Id == e.SeasonId && s.Number >= 1))
                .MinBy(e => e.AirAt)?.AirAt
            : new[] { w.Work.DigitalAt, w.Work.PhysicalAt }.OfType<DateTimeOffset>()
                .Where(at => at > now).Order().Cast<DateTimeOffset?>().FirstOrDefault()
                ?? new[] { w.Work.TheatricalAt, w.PremiereAt }.OfType<DateTimeOffset>()
                    .Where(at => at > now).Order().Cast<DateTimeOffset?>().FirstOrDefault();
        return release?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
    }
    internal static EpisodeCoordinate? Coordinate(WorkSnapshot w, FollowRow? follow)
    {
        var episode = w.Episodes.FirstOrDefault(e => e.Id == follow?.FromEpisodeId);
        var season = w.Seasons.FirstOrDefault(s => s.Id == episode?.SeasonId);
        return episode is not null && season is not null ? new(season.Number, episode.Number, episode.AbsoluteNumber) : null;
    }
}
