using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Find;

internal sealed partial class FindService(IParser parser, ISources sources, SourceSearches<SourceResult> searches,
    ReleaseFacts facts, IHostApplicationLifetime hostLifetime,
    IDbContextFactory<TorrentFlowDbContext> contexts, IConfiguration configuration) : IFind
{
    private readonly SourceSearches<SourceAudioEvidence?> audioDetails = new(result => result is not null);
    private readonly ConcurrentDictionary<(long Revision, string Hash), byte> confirmedEnglishHashes = new();

    public async Task<ImmutableArray<Candidate>> EnrichAudioAsync(SearchRequest request,
        ImmutableArray<Candidate> candidates, CancellationToken cancellationToken)
    {
        if (!candidates.Any(c => c.Observations.Any(o => o.SourceId == "nyaa"))) return candidates;
        var nyaa = (await SettingsAsync(cancellationToken)).FirstOrDefault(s => s.Enabled && s.Id == "nyaa");
        if (nyaa is null) return candidates;
        var lookups = candidates.Select(candidate => (Candidate: candidate, Observation: candidate.Observations
                .FirstOrDefault(o => o.SourceId == nyaa.Id && !string.IsNullOrWhiteSpace(o.SourceItemId))))
            .Where(pair => pair.Observation is not null)
            .Select(pair => (pair.Candidate, Item: pair.Observation!.SourceItemId!, Key: JsonSerializer.Serialize(new
            {
                nyaa.BaseUrl, request.SourceRevision, pair.Candidate.Release.Id, pair.Observation!.SourceItemId,
            })))
            .ToArray();
        var resolved = candidates.ToDictionary(c => c.Release.Id, StringComparer.OrdinalIgnoreCase);
        var remainingRequests = request.Lane == PriorityLane.Owner ? 12 : 6;
        foreach (var window in lookups.Chunk(3))
        {
            var results = await Task.WhenAll(window.Select(async lookup =>
            {
                SourceAudioEvidence? evidence = null;
                if (audioDetails.HasEntry(lookup.Key) || Interlocked.Decrement(ref remainingRequests) >= 0)
                {
                    var answer = await audioDetails.GetAsync(lookup.Key,
                        stopping => sources.ReadAudioAsync(nyaa, lookup.Item, lookup.Candidate.Release.Id, request.Lane, stopping),
                        hostLifetime.ApplicationStopping, cancellationToken);
                    evidence = answer.Result;
                }
                var updated = lookup.Candidate with { AudioEvidence = evidence, AudioDetailUnavailable = evidence is null };
                var cacheKey = (request.SourceRevision, lookup.Candidate.Release.Id.ToLowerInvariant());
                if (evidence is not null && AnimeAudioPolicy.Match(updated) == AnimeAudioMatch.English)
                    confirmedEnglishHashes[cacheKey] = 0;
                else if (evidence is not null)
                    confirmedEnglishHashes.TryRemove(cacheKey, out _);
                return updated;
            }));
            foreach (var candidate in results) resolved[candidate.Release.Id] = candidate;
        }
        return [.. candidates.Select(candidate => resolved[candidate.Release.Id])];
    }

    public async IAsyncEnumerable<CandidateBatch> SearchAsync(SearchRequest request,
        IAsyncEnumerable<SearchFeedback> feedback, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        Validate(request);
        var timer = Stopwatch.StartNew();
        var englishAudioFirst = AnimeAudioPolicy.EnglishFirst(request.Work, request.Policy.AudioLanguage);
        var limit = configuration.GetValue<int?>($"TorrentFlow:Find:{(request.Lane == PriorityLane.Owner
            ? "OwnerRequestLimit" : "BackgroundRequestLimit")}") ?? (request.Lane == PriorityLane.Owner ? 12 : 6);
        if (limit is < 1 or > 64) throw new InvalidOperationException("Find request limits must be between 1 and 64.");
        using var lifetime = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var settings = await SettingsAsync(lifetime.Token);
        var signals = Channel.CreateUnbounded<SearchFeedback>(new() { SingleReader = true, SingleWriter = true });
        var feedbackTask = ListenAsync(feedback, signals.Writer, lifetime.Token);
        var pool = new CandidatePool(parser, request.Work, request.Scope);
        var traces = new Dictionary<string, FindQueryTrace>(StringComparer.Ordinal);
        var covered = new HashSet<string>(StringComparer.Ordinal);
        var filmCovered = false;
        var early = false;
        var provisional = false;
        long revision = 0;
        TimeSpan? first = null;
        var phase = SearchNamePhase.English;
        var tier = SourceTier.Core;
        var lastFeedbackRevision = -1L;
        var feedbackEnded = false;
        var needFallback = false;
        var stageStartRevision = 1L;
        var englishHealthy = false;
        var hedgeRequested = false;
        bool AllCovered() => request.Scope.Film ? filmCovered : request.Scope.EpisodeIds.All(covered.Contains);
        bool HasConfirmedEnglishInPool() => pool.Candidates.Any(c =>
            c.TrustedSeeders is >= 1 &&
            (AnimeAudioPolicy.Match(c) == AnimeAudioMatch.English ||
             confirmedEnglishHashes.ContainsKey((request.SourceRevision, c.Release.Id.ToLowerInvariant()))));
        void Feedback()
        {
            while (signals.Reader.TryRead(out var next))
            {
                if (next.PoolRevision < lastFeedbackRevision || next.PoolRevision > revision) continue;
                lastFeedbackRevision = next.PoolRevision;
                // Coverage is supplied only by the coordinator after Plan gates, never by listed seeds.
                covered.UnionWith(next.CoveredEpisodeIds.Where(request.Scope.EpisodeIds.Contains));
                filmCovered |= next.FilmCovered;
                pool.Scrapes(next.ScrapedSeeders);
                if (phase == SearchNamePhase.English)
                    englishHealthy |= next.HasHealthyRelease || next.FilmCovered || !next.CoveredEpisodeIds.IsEmpty;
                if (next.PoolRevision >= stageStartRevision) needFallback = next.NeedFallbackTier;
                var englishConfirmed = !englishAudioFirst || (next.ConfirmedEnglishAudio && HasConfirmedEnglishInPool());
                if (next.Stop && AllCovered() && englishConfirmed)
                    early = true;
                if (next.HedgeReady && !request.Exhaust && next.PoolRevision >= stageStartRevision &&
                    AllCovered() && englishConfirmed)
                    hedgeRequested = true;
            }
            feedbackEnded = signals.Reader.Completion.IsCompleted;
        }
        CandidateBatch Snapshot(bool complete, bool tierComplete = false, bool waveComplete = false) => new(request.SessionId, ++revision, pool.Candidates,
            [.. traces.Values.Select(t => t.Result)], complete, phase, tier)
        {
            TierComplete = complete || tierComplete,
            WaveComplete = complete || tierComplete || waveComplete,
            Rejections = pool.Rejections,
            Queries = [.. traces.Values],
            FirstCandidateAt = first,
            Elapsed = timer.Elapsed,
            EarlyStopped = early,
            ProvisionalStopped = provisional,
            SourceRequests = traces.Values.Sum(t => t.Result.Diagnostics?.Requests ?? 0),
            RequestLimit = limit,
            WindowSourceRequests = traces.Values.Sum(t => t.Result.Diagnostics?.Requests ?? 0),
            EnglishLabelMissing = !request.Work.Names.Any(n => n.Label == NameLabel.English)
        };
        try
        {
            foreach (var name in SearchQueries.Names(request.Work))
            {
                phase = name.Phase;
                foreach (var currentTier in englishAudioFirst
                             ? new[] { SourceTier.Core, SourceTier.Fallback, SourceTier.OptIn }
                             : new[] { SourceTier.Core, SourceTier.Fallback })
                {
                    Feedback();
                    if (early || provisional) break;
                    tier = currentTier;
                    var selected = settings.Where(s => s.Enabled && s.Tier == tier && Supports(s, request.Work))
                        .Where(s => !englishAudioFirst || s.Id != "eztv" || request.Work.Links.Any(l =>
                            l.Provider == "imdb" && l.Status == LinkStatus.Verified))
                        .Where(s => request.SourceIds.IsEmpty || request.SourceIds.Contains(s.Id))
                        .OrderByDescending(s => request.Work.Work.Anime == true &&
                            s.Categories.Contains("anime") && !s.Categories.Contains("all")).ToArray();
                    var singleSeason = request.Scope.EpisodeIds.Length > 1 && request.Work.Episodes
                        .Where(e => request.Scope.EpisodeIds.Contains(e.Id)).Select(e => e.SeasonId).Distinct().Count() == 1;
                    var plans = selected.SelectMany((source, index) => SearchQueries.Build(request.Work, request.Scope, name.Name,
                            configuration.GetValue<bool>($"TorrentFlow:Sources:{source.Id}:RequiresYear"), englishAudioFirst,
                            includeWrittenSeason: source.Id == "apibay")
                        .Skip(!englishAudioFirst && tier == SourceTier.Fallback && singleSeason ? 1 : 0)
                        .Take(!englishAudioFirst && tier == SourceTier.Fallback ? 1 : int.MaxValue)
                        .Select((query, ordinal) => (Source: source, Query: query, Ordinal: ordinal, Index: index)))
                        .OrderBy(plan => plan.Ordinal).ThenBy(plan => plan.Index).Take(englishAudioFirst ? int.MaxValue : limit)
                        .Select(plan => (plan.Source, plan.Query)).ToArray();
                    if (plans.Length == 0) continue;
                    needFallback = false;
                    hedgeRequested = false;
                    stageStartRevision = revision + 1;
                    var hasNyaa = selected.Any(s => s.Id == "nyaa");
                    var respondedSources = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    DateTimeOffset? hedgeDeadline = null;
                    using var tierCancel = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                    var results = Channel.CreateUnbounded<(string Query, string Source, SourceResult? Result, bool Cached, bool Shared, TaskCompletionSource? WaveGate)>(
                        new() { SingleReader = true, SingleWriter = false });
                    var producers = ProduceTierAsync(request, phase, plans,
                        results.Writer, limit, tierCancel.Token);
                    TaskCompletionSource? pendingGate = null;
                    try
                    {
                        while (true)
                        {
                            Feedback();
                            if (hedgeRequested && hedgeDeadline is null &&
                                (!englishAudioFirst || !hasNyaa || respondedSources.Contains("nyaa")))
                                hedgeDeadline = DateTimeOffset.UtcNow.AddMilliseconds(500);
                            if (hedgeDeadline is { } deadline && DateTimeOffset.UtcNow >= deadline)
                                early = true;
                            if (early || provisional) { pendingGate?.TrySetCanceled(); await tierCancel.CancelAsync(); break; }
                            if (results.Reader.TryRead(out var answer))
                            {
                                if (answer.WaveGate is { } gate)
                                {
                                    pendingGate = gate;
                                    var waveRevision = revision + 1;
                                    yield return Snapshot(false, waveComplete: true);
                                    Feedback();
                                    if (englishAudioFirst && !request.Exhaust && !pool.Candidates.IsEmpty &&
                                        !feedbackEnded && !early && lastFeedbackRevision < waveRevision)
                                    {
                                        using var wait = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                                        wait.CancelAfter(TimeSpan.FromSeconds(2));
                                        while (!early && !feedbackEnded && lastFeedbackRevision < waveRevision)
                                        {
                                            try { await signals.Reader.WaitToReadAsync(wait.Token); }
                                            catch (OperationCanceledException) when (!lifetime.IsCancellationRequested) { break; }
                                            Feedback();
                                        }
                                    }
                                    pendingGate = null;
                                    if (early || provisional) { gate.TrySetCanceled(); await tierCancel.CancelAsync(); break; }
                                    gate.TrySetResult();
                                    continue;
                                }
                                respondedSources.Add(answer.Source);
                                pool.Add(answer.Result!, answer.Query);
                                if (first is null && !pool.Candidates.IsEmpty) first = timer.Elapsed;
                                traces[phase + "\0" + answer.Source + "\0" + answer.Query] =
                                    new(answer.Query, answer.Source, phase, tier, answer.Cached, answer.Shared, answer.Result!);
                                provisional = !englishAudioFirst && !request.Exhaust && request.ProvisionalGood &&
                                    pool.Candidates.Any(c => c.TrustedSeeders is >= 1);
                                yield return Snapshot(false);
                                continue;
                            }
                            if (results.Reader.Completion.IsCompleted) break;
                            // Do not leave an unbounded pile of pending ReadAsync tasks when feedback wins.
                            using var wake = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                            var data = results.Reader.WaitToReadAsync(wake.Token).AsTask();
                            var signal = feedbackEnded ? Task.Delay(Timeout.Infinite, wake.Token) :
                                signals.Reader.WaitToReadAsync(wake.Token).AsTask();
                            var hedgeTimer = hedgeDeadline is { } hd
                                ? Task.Delay(TimeSpan.FromMilliseconds(Math.Max(1, (hd - DateTimeOffset.UtcNow).TotalMilliseconds)), wake.Token)
                                : Task.Delay(Timeout.Infinite, wake.Token);
                            await Task.WhenAny(data, signal, hedgeTimer);
                            await wake.CancelAsync();
                        }
                    }
                    finally
                    {
                        pendingGate?.TrySetCanceled();
                        await tierCancel.CancelAsync();
                        await producers;
                    }
                    var tierRevision = revision + 1;
                    yield return Snapshot(false, true);
                    Feedback();
                    if (early || provisional) break;
                    // Let already-started checks answer at a tier boundary, at most five seconds.
                    if (!request.Exhaust && !pool.Candidates.IsEmpty && !feedbackEnded && !needFallback &&
                        (!englishAudioFirst || lastFeedbackRevision < tierRevision))
                    {
                        using var wait = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                        wait.CancelAfter(TimeSpan.FromSeconds(englishAudioFirst ? 2 : 5));
                        while (!early && !feedbackEnded && !needFallback &&
                               (!englishAudioFirst || lastFeedbackRevision < tierRevision))
                        {
                            try { await signals.Reader.WaitToReadAsync(wait.Token); }
                            catch (OperationCanceledException) when (!lifetime.IsCancellationRequested) { break; }
                            Feedback();
                        }
                    }
                    if (early || provisional) break;
                }
                if (early || provisional || !englishAudioFirst && englishHealthy) break;
            }
            var final = Snapshot(true);
            yield return final;
        }
        finally
        {
            await lifetime.CancelAsync();
            await feedbackTask;
        }
    }

    private async Task ProduceTierAsync(SearchRequest request, SearchNamePhase phase,
        (SourceSettings Source, string Query)[] plans,
        ChannelWriter<(string Query, string Source, SourceResult? Result, bool Cached, bool Shared, TaskCompletionSource? WaveGate)> output, int parallelism,
        CancellationToken ct)
    {
        async Task Produce(SourceSettings settings, string query)
        {
            var source = settings.Id;
            var category = request.Work.Work.Anime == true && (settings.Categories.Contains("anime") ||
                settings.Categories.Contains("all")) ? "anime" : request.Scope.Film ? "films" : "series";
            var imdb = request.Work.Links.FirstOrDefault(l => l.Provider == "imdb" && l.Status == LinkStatus.Verified);
            var sourceBudget = request.Lane == PriorityLane.Owner
                ? TimeSpan.FromMilliseconds(3500) : TimeSpan.FromSeconds(6);
            var call = new SourceQuery(query, category,
                imdb is null ? null : new("imdb", imdb.ExternalId, request.Scope.Film ? "movie" : "series"),
                request.Lane, 80, DateTimeOffset.UtcNow + sourceBudget, request.SourceRevision, request.CredentialRevision);
            var seasonIds = request.Work.Episodes.Where(e => request.Scope.EpisodeIds.Contains(e.Id))
                .Select(e => e.SeasonId).Distinct().Order(StringComparer.Ordinal).ToArray();
            var key = JsonSerializer.Serialize(new
            {
                queryVersion = 4,
                query = SearchQueries.Fold(query),
                source,
                category,
                work = request.Work.Work.Id,
                request.Work.Work.Year,
                request.Work.Work.Kind,
                request.Work.Work.NumberingVersion,
                seasons = seasonIds,
                phase,
                request.SourceRevision,
                request.CredentialRevision,
                parserVersion = 1,
                sources = request.SourceIds.Order(StringComparer.Ordinal),
                settings
            });
            try
            {
                var answer = await searches.GetAsync(key, async stopping =>
                {
                    var sourceQuery = call with { DeadlineAt = DateTimeOffset.UtcNow + sourceBudget };
                    var result = await sources.SearchAsync(settings, sourceQuery, stopping);
                    await facts.SaveAsync(source, sourceQuery, result, stopping);
                    return result;
                }, hostLifetime.ApplicationStopping, ct);
                output.TryWrite((query, source, answer.Result, answer.Cached, answer.Shared, null));
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
            catch (Exception ex) when (ex is HttpRequestException or IOException or InvalidOperationException)
            {
                var failed = new SourceResult(source, SourceOutcome.Failed, [],
                    null, "The source search failed. Retry this source later.", TimeSpan.Zero);
                output.TryWrite((query, source, failed, false, false, null));
            }
        }
        try
        {
            var windows = plans.Chunk(parallelism).ToArray();
            for (var i = 0; i < windows.Length; i++)
            {
                ct.ThrowIfCancellationRequested();
                await Task.WhenAll(windows[i].Select(plan => Produce(plan.Source, plan.Query)));
                if (i + 1 < windows.Length)
                {
                    var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                    output.TryWrite(("", "", null, false, false, gate));
                    using var reg = ct.Register(static s => ((TaskCompletionSource)s!).TrySetCanceled(), gate);
                    try { await gate.Task; }
                    catch (OperationCanceledException) { break; }
                }
            }
        }
        finally { output.TryComplete(); }
    }

    private static async Task ListenAsync(IAsyncEnumerable<SearchFeedback> input, ChannelWriter<SearchFeedback> writer,
        CancellationToken ct)
    {
        try
        {
            await foreach (var feedback in input.WithCancellation(ct)) await writer.WriteAsync(feedback, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        finally { writer.TryComplete(); }
    }

    private async Task<ImmutableArray<SourceSettings>> SettingsAsync(CancellationToken ct)
    {
        await using var db = await contexts.CreateDbContextAsync(ct);
        var row = await db.Settings.AsNoTracking().SingleOrDefaultAsync(s => s.Id == "sources", ct);
        if (row is null) return [];
        return [.. SettingsCatalog.Read<ImmutableArray<SourceSettings>>(row).Select(settings =>
        {
            var section = configuration.GetSection($"TorrentFlow:Sources:{settings.Id}");
            return settings with
            {
                BaseUrl = section["BaseUrl"] ?? settings.BaseUrl,
                Enabled = section.GetValue<bool?>("Enabled") ?? settings.Enabled
            };
        })];
    }

    private static bool Supports(SourceSettings source, WorkSnapshot work)
    {
        var category = work.Work.Kind == WorkKind.Film ? "films" : "series";
        return source.Categories.Contains("all") || source.Categories.Contains(category) ||
            work.Work.Anime == true && source.Categories.Contains("anime");
    }

    private static void Validate(SearchRequest request)
    {
        if (request.Work.Work.Id != request.Scope.WorkId || request.Work.Work.Kind == WorkKind.Unknown ||
            request.Scope.Film != (request.Work.Work.Kind == WorkKind.Film) || request.Work.Names.IsEmpty ||
            request.Scope.Film && !request.Scope.EpisodeIds.IsEmpty ||
            request.SourceRevision < 0 || request.CredentialRevision < 0)
            throw new ArgumentException("A confirmed work identity, names and matching scope are required.");
        if (!request.Scope.Film && (request.Scope.EpisodeIds.IsEmpty ||
            request.Scope.EpisodeIds.Any(id => !request.Work.Episodes.Any(e => e.Id == id &&
                e.MappingStatus == MappingStatus.Confirmed &&
                request.Work.Seasons.Any(s => s.Id == e.SeasonId && s.MappingStatus == MappingStatus.Confirmed)))))
            throw new ArgumentException("Episode scope requires confirmed catalog numbering.");
    }

    public async Task<RawSearchResult> SearchRawAsync(RawSearchQuery query, CancellationToken ct)
    {
        var page = Math.Max(1, query.Page);
        var size = Math.Clamp(query.PageSize, 1, 200);
        var settings = await SettingsAsync(ct);
        var descriptors = settings.Where(s => s.Enabled).Select(s => new SourceDescriptor(s.Id, s.Id, s.Categories)).ToImmutableArray();
        if (string.IsNullOrWhiteSpace(query.Query))
            return new([], [], descriptors, 0, page, size, null);
        var pool = new CandidatePool(parser, null, null);
        var selected = settings.Where(s => s.Enabled && (query.SourceIds.IsEmpty || query.SourceIds.Contains(s.Id))).ToArray();
        var results = await Task.WhenAll(selected.Select(async source =>
        {
            var call = new SourceQuery(query.Query.Trim(), query.Category, null, PriorityLane.Owner,
                80, DateTimeOffset.UtcNow.AddMilliseconds(3500), 0, 0);
            var key = JsonSerializer.Serialize(new { raw = SearchQueries.Fold(query.Query), query.Category, source });
            var answer = await searches.GetAsync(key, async stopping =>
            {
                var sourceQuery = call with { DeadlineAt = DateTimeOffset.UtcNow.AddMilliseconds(3500) };
                var sourceResult = await sources.SearchAsync(source, sourceQuery, stopping);
                await facts.SaveAsync(source.Id, sourceQuery, sourceResult, stopping);
                return sourceResult;
            }, hostLifetime.ApplicationStopping, ct, query.Refresh);
            return answer.Result;
        }));
        foreach (var result in results) pool.Add(result, query.Query);
        var rows = pool.Candidates.Where(c => Matches(c, query.Filters))
            .OrderByDescending(c => c.TrustedSeeders ?? -1).ThenBy(c => c.Release.Id, StringComparer.Ordinal).ToArray();
        return new([.. rows.Skip((page - 1) * size).Take(size)], [.. results], descriptors, rows.Length, page, size, null);
    }

    private static bool Matches(Candidate c, RawSearchFilters f) =>
        (f.MinSeeders is null || c.TrustedSeeders >= f.MinSeeders) &&
        (f.MaxSeeders is null || c.TrustedSeeders <= f.MaxSeeders) &&
        (f.MinBytes is null || c.Release.TotalBytes >= f.MinBytes) &&
        (f.MaxBytes is null || c.Release.TotalBytes <= f.MaxBytes) &&
        (f.Season is null || c.Release.Parsed.Seasons.Contains(f.Season.Value)) &&
        (f.Episode is null || c.Release.Parsed.Episodes.Contains(f.Episode.Value)) &&
        (f.Resolution is null || c.Release.Parsed.Quality.Resolution?.ToString() == f.Resolution.TrimEnd('p')) &&
        (f.Codec is null || string.Equals(c.Release.Parsed.Quality.Codec, f.Codec, StringComparison.OrdinalIgnoreCase)) &&
        (f.ReleaseKind is null || string.Equals(c.Release.Parsed.Kind.ToString(), f.ReleaseKind, StringComparison.OrdinalIgnoreCase)) &&
        (f.HasMagnet is null || f.HasMagnet == !string.IsNullOrEmpty(c.Release.Magnet));
}
