using System.Collections.Immutable;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;

namespace TorrentFlow.Metadata;

internal sealed partial class Browse
{
    private static bool NeedsHomeRelease(WorkSnapshot work) =>
        work.Work.Kind == WorkKind.Film && work.Work.TheatricalAt >= DateTimeOffset.UtcNow.AddDays(-180) &&
        work.Work.TheatricalAt <= DateTimeOffset.UtcNow &&
        work.Links.Any(l => l.Status == LinkStatus.Verified && l.Provider == "tmdb");

    private async Task<WorkSnapshot> HomeReleaseAsync(WorkSnapshot work, CancellationToken ct)
    {
        if (!NeedsHomeRelease(work)) return work;
        var link = work.Links.First(l => l.Status == LinkStatus.Verified && l.Provider == "tmdb");
        ProviderAnswer detail;
        var background = ProviderHttp.Background.Value;
        try
        {
            ProviderHttp.Background.Value = true;
            detail = await tmdb.DetailAsync(link.ExternalId, WorkKind.Film, ct, false);
        }
        finally { ProviderHttp.Background.Value = background; }
        return detail.Json is { ValueKind: JsonValueKind.Object } json ? ApplyHomeRelease(work, json) : work;
    }

    private static WorkSnapshot ApplyHomeRelease(WorkSnapshot work, JsonElement json)
    {
        var now = DateTimeOffset.UtcNow;
        var link = work.Links.First(l => l.Status == LinkStatus.Verified && l.Provider == "tmdb");
        var b = new WorkBuilder(new("tmdb", link.ExternalId, "movie")) { Work = work.Work };
        b.Names.AddRange(work.Names); b.Links.AddRange(work.Links);
        Catalog.MapTmdb(b, json, WorkKind.Film);
        var releases = json.Obj("release_dates").Obj("results").Items()
            .SelectMany(country => country.Obj("release_dates").Items()).ToArray();
        var checkedEvidence = releases.Any(r => r.Int("type") is >= 1 and <= 6 &&
            JsonFacts.Date(r.Text("release_date")) is not null);
        var theatrical = Catalog.EarliestRelease(json, [1, 2, 3]);
        var home = new[] { b.Work.DigitalAt, b.Work.PhysicalAt }.OfType<DateTimeOffset>().Order()
            .Cast<DateTimeOffset?>().FirstOrDefault();
        var primary = work.PremiereAt ?? work.Work.TheatricalAt;
        var today = new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero);
        var inCinemas = checkedEvidence
            ? primary <= today && theatrical <= today && primary >= today.AddDays(-180) &&
                theatrical >= today.AddDays(-180) && (home is null || home > today)
            : primary <= today && primary >= today.AddDays(-21);
        return b.Build() with { PremiereAt = work.PremiereAt, InTheatricalWindow = inCinemas };
    }

    private async Task<BrowseRail?> HomeRecommendationsAsync(WorkSnapshot seed, BrowseRail[] rails, CancellationToken ct)
    {
        var title = seed.Names.FirstOrDefault(n => n.Label == NameLabel.English)?.Value ?? seed.Names.First().Value;
        var pool = rails.Where(r => r.Id is "films-popular" or "series-popular" or "anime-trending")
            .SelectMany(r => r.Works).ToArray();
        var onScreen = rails.Where(r => r.Id is "films-popular" or "series-popular" or "anime-trending")
            .SelectMany(r => r.Works.Take(24)).Select(w => w.Work.WorkKey).ToHashSet();
        var rows = new List<WorkSnapshot>();
        if (await tmdb.EnabledAsync(ct))
        {
            var id = seed.Links.FirstOrDefault(l => l.Provider == "tmdb" && l.Status == LinkStatus.Verified)?.ExternalId;
            if (id is null)
            {
                var search = await tmdb.SearchAsync(title, seed.Work.Kind, null, ct);
                id = search.Json?.Obj("results").Items().FirstOrDefault().Text("id");
            }
            if (id is not null)
                rows.AddRange(await TmdbRecommendationsAsync(id, seed.Work.Kind, ct));
        }
        if (rows.Count == 0)
        {
            var seedIndex = Array.FindIndex(pool, w => w.Work.Id == seed.Work.Id);
            rows.AddRange(pool.Where(w => w.Work.Kind == seed.Work.Kind && w.Work.Id != seed.Work.Id)
                .OrderBy(w => onScreen.Contains(w.Work.WorkKey))
                .ThenBy(w => seedIndex < 0 ? 0 : Math.Abs(Array.IndexOf(pool, w) - seedIndex)));
        }
        var stored = await Catalog.PersistListingsAsync(dbs, rows.Where(w => !string.IsNullOrWhiteSpace(w.Work.PosterUrl) &&
            SearchText.Normalize(w.Names.First().Value) != SearchText.Normalize(title))
            .OrderBy(w => onScreen.Contains(w.Work.WorkKey)).Take(24), ct);
        return stored.IsEmpty ? null : new("because", "Because you're watching " + title, stored);
    }

    // This transient read preserves provider facts; it is not another recommendation store.
    private sealed record RecommendationRead(ImmutableArray<WorkSnapshot> Works, string? Provider,
        bool Supported, bool Complete, bool Stale, Failure? Failure);

    private async Task<RecommendationRead> TmdbRecommendationReadAsync(string id, WorkKind kind, CancellationToken ct)
    {
        var answer = await tmdb.GetAsync("/" + JsonFacts.Kind(kind) + "/" + id + "/recommendations",
            "", ct, ttl: TimeSpan.FromDays(1));
        return ParseRecommendations("tmdb", kind, answer);
    }

    private async Task<List<WorkSnapshot>> TmdbRecommendationsAsync(string id, WorkKind kind, CancellationToken ct) =>
        [.. (await TmdbRecommendationReadAsync(id, kind, ct)).Works];

    private async Task<RecommendationRead> ProviderRecommendationsAsync(WorkSnapshot seed, CancellationToken ct)
    {
        var link = seed.Links.FirstOrDefault(l => l.Provider == "tmdb" && l.Status == LinkStatus.Verified);
        if (seed.Work.Anime != true && link is not null && await tmdb.EnabledAsync(ct))
            return await TmdbRecommendationReadAsync(link.ExternalId, seed.Work.Kind, ct);
        if (seed.Links.FirstOrDefault(l => l.Provider == "anilist" && l.Status == LinkStatus.Verified) is { } anime)
            return ParseRecommendations("anilist", seed.Work.Kind, await anilist.RecommendationsAsync(anime.ExternalId, ct));
        return new([], null, false, true, false, null);
    }

    private static RecommendationRead ParseRecommendations(string provider, WorkKind kind, ProviderAnswer answer, string tmdbProperty = "results")
    {
        var failure = answer.Failure;
        if (provider == "anilist" && answer.Json?.Obj("errors").Items().Any() == true && failure is null)
            failure = new("invalid_recommendations", "The catalog could not complete its recommendations. Try again.", null, false);
        var container = provider == "tmdb" ? answer.Json : answer.Json?.Obj("data").Obj("Media").Obj("recommendations");
        var property = provider == "tmdb" ? tmdbProperty : "nodes";
        var valid = container is { ValueKind: JsonValueKind.Object } root &&
            root.TryGetProperty(property, out var array) && array.ValueKind == JsonValueKind.Array;
        if (!valid)
            return new([], provider, true, false, answer.Stale, failure ??
                new Failure("invalid_recommendations", "The catalog did not return usable recommendations. Try again.", null, false));
        var rows = ImmutableArray.CreateBuilder<WorkSnapshot>();
        var malformed = false;
        foreach (var node in container!.Value.GetProperty(property).EnumerateArray())
        {
            var media = provider == "tmdb" ? node : node.Obj("mediaRecommendation");
            var id = media.ValueKind == JsonValueKind.Object ? media.Text("id") : null;
            var named = provider == "tmdb" ? media.Text(kind == WorkKind.Film ? "title" : "name") :
                media.Obj("title").Text("english") ?? media.Obj("title").Text("romaji") ?? media.Obj("title").Text("native");
            if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(named)) { malformed = true; continue; }
            var builder = new WorkBuilder(new(provider, id, provider == "tmdb" ? JsonFacts.Kind(kind) : null));
            if (provider == "tmdb") Catalog.MapTmdb(builder, media, kind);
            else Catalog.MapAnime(builder, media);
            builder.Work = builder.Work with { RefreshedAt = null };
            rows.Add(builder.Build());
        }
        if (malformed && failure is null)
            failure = new("invalid_recommendations", "Some catalog recommendations could not be read. Try again.", null, false);
        return new(rows.ToImmutable(), provider, true, answer.Complete && !malformed && failure is null,
            answer.Stale, failure);
    }

    private async Task<ImmutableArray<WorkSnapshot>> StoreRecommendationsAsync(IEnumerable<WorkSnapshot> rows,
        ImmutableArray<string> seedWorkIds, int limit, CancellationToken ct) =>
        [.. (await Catalog.PersistListingsAsync(dbs, rows.Where(w => !string.IsNullOrWhiteSpace(w.Work.PosterUrl))
            .DistinctBy(w => w.Work.WorkKey), ct)).Where(w => !seedWorkIds.Contains(w.Work.Id)).DistinctBy(w => w.Work.Id).Take(limit)];

    internal async Task<MetadataExtras?> ExtrasAsync(MetadataQuery query, int? season, CancellationToken cancellationToken, Func<MetadataQuery, CancellationToken, Task<MetadataResult>> resolve)
    {
        var result = await resolve(query, cancellationToken);
        if (result.Work is not { } work) return null;
        work = await HomeReleaseAsync(work, cancellationToken);
        var primary = work.Links.FirstOrDefault(l => l.Provider == "tmdb" && l.Status == LinkStatus.Verified);
        int? votes = null;
        string? certification = null;
        string? status = work.Work.Kind == WorkKind.Series ? NormalizeSeriesStatus(work.Work.ProviderStatus) : null;
        ImmutableArray<string> directors = [];
        ImmutableArray<string> cast = [];
        WorkSnapshot? partOf = null;
        var relatedRails = ImmutableArray<RelatedRail>.Empty;
        // Title similarity is provider-backed only. Home's generic fallback is a different task.
        var recommendationsTask = ProviderRecommendationsAsync(work, cancellationToken);
        var detailTask = primary?.Provider == "tmdb"
            ? tmdb.DetailAsync(primary.ExternalId, work.Work.Kind, cancellationToken, false)
            : null;
        var recommendations = await recommendationsTask;
        var similar = await StoreRecommendationsAsync(recommendations.Works, [work.Work.Id], 12, cancellationToken);
        var similarProvider = recommendations.Provider;
        var similarSupported = recommendations.Supported;
        var similarComplete = recommendations.Complete;
        var similarStale = recommendations.Stale;
        var similarFailure = recommendations.Failure;
        if (similar.IsEmpty)
        {
            var local = await LocalSimilarAsync(work, 12, cancellationToken);
            if (!local.IsEmpty)
            {
                similar = local;
                similarProvider = "local";
                similarSupported = true;
                similarComplete = true;
                similarStale = false;
                similarFailure = null;
            }
        }
        if (detailTask is not null)
        {
            var detail = await detailTask;
            votes = detail.Json?.Int("vote_count");
            if (work.Work.Kind == WorkKind.Series && detail.Json?.Text("status") is { Length: > 0 } tmdbStatus)
                status = tmdbStatus;
            certification = detail.Json?.Obj("release_dates").Obj("results").Items()
                .Where(c => c.Text("iso_3166_1") == "US").SelectMany(c => c.Obj("release_dates").Items())
                .Select(c => c.Text("certification")).FirstOrDefault(c => !string.IsNullOrWhiteSpace(c));
            if (detail.Json?.Obj("credits") is { ValueKind: JsonValueKind.Object } credits)
            {
                directors = [.. credits.Obj("crew").Items()
                    .Where(c => string.Equals(c.Text("job"), "Director", StringComparison.OrdinalIgnoreCase))
                    .Select(c => c.Text("name")).OfType<string>()
                    .Distinct(StringComparer.OrdinalIgnoreCase).Take(3)];
                cast = [.. credits.Obj("cast").Items()
                    .Select(c => c.Text("name")).OfType<string>()
                    .Distinct(StringComparer.OrdinalIgnoreCase).Take(6)];
            }
            if (detail.Json?.Obj("belongs_to_collection") is { ValueKind: JsonValueKind.Object } collection)
            {
                var collectionId = collection.Text("id");
                if (collectionId is not null)
                {
                    var b = new WorkBuilder(new("tmdbcollection", collectionId, null));
                    var link = b.Link("tmdbcollection", collectionId);
                    b.Name(collection.Text("name"), NameLabel.English, link);
                    b.Work = b.Work with { PosterUrl = JsonFacts.Image(collection.Text("poster_path"), "w500"),
                        BackdropUrl = JsonFacts.Image(collection.Text("backdrop_path"), "w1280") };
                    partOf = b.Build();
                }
            }
            if (primary is not null && work.Work.Anime != true)
                relatedRails = await RelatedRailsAsync(work, primary.ExternalId, detail.Json, similar, cancellationToken);
        }
        var now = DateTimeOffset.UtcNow;
        var home = new[] { work.Work.DigitalAt, work.Work.PhysicalAt }.OfType<DateTimeOffset>().Order().Cast<DateTimeOffset?>().FirstOrDefault();
        var theatrical = InCinemas(work, now);
        return new(work, season is { } number ? work.Seasons.FirstOrDefault(s => s.Number == number)?.Id : null,
            similar, partOf, votes, certification, result.Complete, theatrical, home > now ? home : null, now)
        {
            SimilarProvider = similarProvider,
            SimilarSupported = similarSupported,
            SimilarComplete = similarComplete,
            SimilarStale = similarStale,
            SimilarFailure = similarFailure,
            Status = status,
            Directors = directors,
            Cast = cast,
            RelatedRails = relatedRails,
        };
    }

    // Rows after "More like this": the franchise (TMDB collection), similar titles, then popular in the first genre.
    // Two rows at most, so the page shows three rows of related content in total; titles never repeat across rows.
    private async Task<ImmutableArray<RelatedRail>> RelatedRailsAsync(WorkSnapshot work, string tmdbId,
        JsonElement? detail, ImmutableArray<WorkSnapshot> shown, CancellationToken ct)
    {
        var seedIds = ImmutableArray.Create(work.Work.Id);
        var kind = JsonFacts.Kind(work.Work.Kind);
        async Task<ImmutableArray<WorkSnapshot>> ReadAsync(string path, string query, string property)
        {
            var answer = await tmdb.GetAsync(path, query, ct, ttl: TimeSpan.FromDays(1));
            return await StoreRecommendationsAsync(ParseRecommendations("tmdb", work.Work.Kind, answer, property).Works, seedIds, 20, ct);
        }
        string? collectionId = null, collectionName = null;
        if (detail?.Obj("belongs_to_collection") is { ValueKind: JsonValueKind.Object } part)
        {
            collectionId = part.Text("id");
            collectionName = part.Text("name");
        }
        var genre = detail?.Obj("genres").Items().FirstOrDefault();
        var genreId = genre?.Text("id");
        var franchiseTask = collectionId is null ? null : ReadAsync("/collection/" + collectionId, "", "parts");
        var similarTask = ReadAsync("/" + kind + "/" + tmdbId + "/similar", "", "results");
        var genreTask = genreId is null ? null : ReadAsync("/discover/" + kind,
            "with_genres=" + genreId + "&sort_by=popularity.desc&vote_count.gte=300&include_adult=false", "results");
        var seen = new HashSet<string>(shown.Select(w => w.Work.WorkKey), StringComparer.Ordinal);
        var rails = new List<RelatedRail>();
        void Add(string id, string title, ImmutableArray<WorkSnapshot> works)
        {
            var fresh = works.Where(w => seen.Add(w.Work.WorkKey)).ToImmutableArray();
            if (!fresh.IsEmpty) rails.Add(new(id, title, fresh));
        }
        if (franchiseTask is not null) Add("franchise", collectionName ?? "Same franchise", await franchiseTask);
        Add("similar", "Similar titles", await similarTask);
        if (genreTask is not null) Add("genre", "Popular " + (genre?.Text("name") ?? "picks"), await genreTask);
        return [.. rails.Take(2)];
    }

    internal async Task<CollectionRead> CollectionAsync(string id, CancellationToken ct)
    {
        if (!await tmdb.EnabledAsync(ct))
            return new(id, "", null, null, null, [],
                new Failure("tmdb_disabled", "Collections need a TMDB key. Add one in Settings.", null, false));
        var answer = await tmdb.GetAsync("/collection/" + Uri.EscapeDataString(id), "", ct, ttl: TimeSpan.FromDays(1));
        if (answer.Json is not { ValueKind: JsonValueKind.Object } root)
            return new(id, "", null, null, null, [], answer.Failure ??
                new Failure("collection_unavailable", "This collection could not be loaded. Try again.", null, false));
        var read = ParseRecommendations("tmdb", WorkKind.Film, answer, "parts");
        var parts = await StoreRecommendationsAsync(read.Works, [], 60, ct);
        return new(id, root.Text("name") ?? "Collection", root.Text("overview"),
            JsonFacts.Image(root.Text("poster_path"), "w500"), JsonFacts.Image(root.Text("backdrop_path"), "w1280"),
            [.. parts.OrderBy(w => w.Work.TheatricalAt ?? DateTimeOffset.MaxValue)], read.Failure);
    }

    private async Task<ImmutableArray<WorkSnapshot>> LocalSimilarAsync(WorkSnapshot seed, int limit, CancellationToken ct)
    {
        var seedGenres = seed.Work.Genres.Where(g => !string.IsNullOrWhiteSpace(g))
            .Select(g => g.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var seedTitle = SearchText.Normalize(seed.Names.FirstOrDefault()?.Value ?? "");
        var seedAnime = seed.Work.Anime == true;

        List<WorkRow> pool;
        await using (var db = await dbs.CreateDbContextAsync(ct))
        {
            pool = await db.Works.AsNoTracking()
                .Where(w => w.Id != seed.Work.Id && w.Kind == seed.Work.Kind && w.PosterUrl != null && w.PosterUrl != "")
                .OrderByDescending(w => w.Rating ?? 0)
                .ThenByDescending(w => w.UpdatedAt)
                .Take(500)
                .ToListAsync(ct);
        }

        if (pool.Count < limit)
        {
            try
            {
                var browseType = seedAnime ? "anime" : seed.Work.Kind == WorkKind.Series ? "series" : "films";
                var browse = await BrowseAsync(new(browseType, null, null), ct);
                var fromBrowse = browse.Rails.SelectMany(r => r.Works)
                    .Where(w => w.Work.Id != seed.Work.Id && w.Work.Kind == seed.Work.Kind &&
                        !string.IsNullOrWhiteSpace(w.Work.PosterUrl) &&
                        SearchText.Normalize(w.Names.FirstOrDefault()?.Value ?? "") != seedTitle)
                    .DistinctBy(w => w.Work.WorkKey)
                    .OrderByDescending(w => (w.Work.Anime == true) == seedAnime)
                    .ThenByDescending(w => seedGenres.Count == 0 ? 0 : w.Work.Genres.Count(g => seedGenres.Contains(g.Trim())))
                    .ThenByDescending(w => w.Work.Rating ?? 0)
                    .Take(limit)
                    .ToArray();
                if (fromBrowse.Length > 0)
                    return await StoreRecommendationsAsync(fromBrowse, [seed.Work.Id], limit, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException) { }
        }

        if (pool.Count == 0) return [];

        var ranked = pool
            .OrderByDescending(w => (w.Anime == true) == seedAnime)
            .ThenByDescending(w => seedGenres.Count == 0 ? 0 : w.Genres.Count(g => seedGenres.Contains(g.Trim())))
            .ThenByDescending(w => w.Rating ?? 0)
            .ThenByDescending(w => seed.Work.Year is int sy && w.Year is int wy ? -Math.Abs(sy - wy) : -9999)
            .Take(limit * 2)
            .ToArray();
        var ids = ranked.Select(w => w.Id).ToArray();

        Dictionary<string, WorkNameRow[]> namesByWork;
        Dictionary<string, WorkLinkRow[]> linksByWork;
        await using (var db = await dbs.CreateDbContextAsync(ct))
        {
            namesByWork = (await db.WorkNames.AsNoTracking().Where(n => ids.Contains(n.WorkId))
                .OrderBy(n => n.Ordinal).ToListAsync(ct))
                .GroupBy(n => n.WorkId, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.ToArray(), StringComparer.Ordinal);
            linksByWork = (await db.WorkLinks.AsNoTracking().Where(l => ids.Contains(l.WorkId))
                .OrderBy(l => l.Id).ToListAsync(ct))
                .GroupBy(l => l.WorkId, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.ToArray(), StringComparer.Ordinal);
        }

        var seenTitles = new HashSet<string>(StringComparer.Ordinal);
        if (!string.IsNullOrEmpty(seedTitle)) seenTitles.Add(seedTitle);
        var results = ImmutableArray.CreateBuilder<WorkSnapshot>();
        foreach (var row in ranked)
        {
            if (results.Count >= limit) break;
            var names = namesByWork.GetValueOrDefault(row.Id) ?? [];
            var normalized = SearchText.Normalize(names.FirstOrDefault()?.Value ?? "");
            if (!string.IsNullOrEmpty(normalized) && !seenTitles.Add(normalized)) continue;
            var links = linksByWork.GetValueOrDefault(row.Id) ?? [];
            results.Add(new(row, [.. names], [.. links], [], []));
        }
        return results.ToImmutable();
    }

    public async Task<BrowseRail?> RecommendAsync(ImmutableArray<string> seedWorkIds, CancellationToken cancellationToken)
    {
        var rows = new List<WorkSnapshot>();
        foreach (var id in seedWorkIds.Take(3))
        {
            var seed = await Catalog.SnapshotAsync(dbs, id, cancellationToken);
            if (seed is null) continue;
            var recommendation = await ProviderRecommendationsAsync(seed, cancellationToken);
            if (recommendation.Supported) rows.AddRange(recommendation.Works);
            else
            {
                var browse = await BrowseAsync(new(seed.Work.Anime == true ? "anime" :
                    seed.Work.Kind == WorkKind.Series ? "series" : "films", null, null),
                    cancellationToken);
                rows.AddRange(browse.Rails.SelectMany(r => r.Works).Where(w => !seedWorkIds.Contains(w.Work.Id))
                    .OrderByDescending(w => w.Work.Genres.Intersect(seed.Work.Genres).Count()).Take(20));
            }
        }
        var stored = await StoreRecommendationsAsync(rows, seedWorkIds, 20, cancellationToken);
        var first = seedWorkIds.IsEmpty ? null : await Catalog.SnapshotAsync(dbs, seedWorkIds[0], cancellationToken);
        var title = first?.Names.FirstOrDefault(n => n.Label == NameLabel.English)?.Value ?? first?.Names.FirstOrDefault()?.Value;
        return stored.IsEmpty ? null : new("because", "Because you're watching " + title, stored);
    }

    private static string GenreQuery(string type, string genre) => "with_genres=" + GenreId(genre) +
        "&sort_by=popularity.desc&vote_count.gte=" + (type == "films" ? "300" : "100") +
        (type == "series" ? "&without_genres=10763|10767|10766&without_keywords=210024" : "") + "&include_adult=false";

    private static string GenreName(string genre) => genre.Replace('-', ' ') switch
    {
        "science fiction" or "sci fi" or "sci fi fantasy" => "Sci-Fi", "slice of life" => "Slice of Life",
        "action adventure" => "Action",
        "reality" => "Reality-TV",
        var value => System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(value),
    };
    private static string? NormalizeSeriesStatus(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var trimmed = raw.Trim();
        return trimmed.ToUpperInvariant() switch
        {
            "FINISHED" => "Ended",
            "RELEASING" => "Airing",
            "NOT_YET_RELEASED" => "Upcoming",
            "CANCELLED" => "Canceled",
            "HIATUS" => "On Hiatus",
            _ => trimmed,
        };
    }

    private static bool InCinemas(WorkSnapshot snapshot, DateTimeOffset now)
        => ReleaseAvailability.InTheatricalWindow(snapshot, now);
    private static int GenreId(string genre) => genre switch
    {
        "action" => 28, "comedy" => 35, "drama" => 18, "thriller" => 53, "horror" => 27,
        "science-fiction" or "sci-fi" => 878, "crime" => 80, "romance" => 10749, "family" => 10751,
        "documentary" => 99, "mystery" => 9648, "action-adventure" => 10759, "sci-fi-fantasy" => 10765,
        "reality" => 10764, _ => 0,
    };
}
