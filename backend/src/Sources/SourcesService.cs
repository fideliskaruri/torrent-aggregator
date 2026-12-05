using System.Collections.Immutable;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Extensions.Configuration;
using TorrentFlow.Domain;

namespace TorrentFlow.Sources;

internal sealed class SourcesService(SourceTransport transport, IConfiguration configuration) : ISources
{
    public async Task<SourceResult> SearchAsync(SourceSettings source, SourceQuery query, CancellationToken cancellationToken)
    {
        SourceResult? final = null;
        await foreach (var batch in SearchStreamAsync(source, query, cancellationToken)) final = batch;
        return final!;
    }

    public Task<SourceResult> TestAsync(SourceSettings source, CancellationToken cancellationToken) =>
        SearchAsync(source, new("Sintel", "all", null, PriorityLane.Owner, 50,
            DateTimeOffset.UtcNow.AddSeconds(6), 0, 0), cancellationToken);

    public async Task<SourceAudioEvidence?> ReadAudioAsync(SourceSettings source, string sourceItemId, string hash,
        PriorityLane lane, CancellationToken cancellationToken)
    {
        if (source.Id != "nyaa" || !source.Enabled || NyaaAudioDetails.ListingId(sourceItemId) is not { } id)
            return null;
        var root = source.BaseUrl ?? SourceDefaults.Endpoints["nyaa"];
        if (!Uri.TryCreate(root.TrimEnd('/') + "/view/" + id, UriKind.Absolute, out var uri)) return null;
        var timeout = lane == PriorityLane.Owner ? TimeSpan.FromMilliseconds(3500) : TimeSpan.FromSeconds(6);
        var query = new SourceQuery("", "anime", null, lane, 50, DateTimeOffset.UtcNow + timeout, 0, 0);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(timeout);
        try
        {
            var html = await transport.ReadAsync(uri, null, source, query, new CallTrace(), deadline.Token,
                followRedirects: false);
            return NyaaAudioDetails.Parse(html, sourceItemId, hash);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { return null; }
        catch (Exception ex) when (ex is SourceException or HttpRequestException or IOException or ArgumentException or
            InvalidOperationException or NotSupportedException or System.Text.RegularExpressions.RegexMatchTimeoutException)
        { return null; }
    }

    private async IAsyncEnumerable<SourceResult> SearchStreamAsync(SourceSettings source, SourceQuery query,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var enqueued = Stopwatch.GetTimestamp();
        var maxBudget = query.Lane == PriorityLane.Owner ? TimeSpan.FromMilliseconds(3500) : TimeSpan.FromSeconds(6);
        var budget = query.DeadlineAt - DateTimeOffset.UtcNow;
        if (budget > maxBudget) budget = maxBudget;
        var channel = Channel.CreateUnbounded<SourceResult>(new() { SingleReader = true, SingleWriter = true });
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        if (budget <= TimeSpan.Zero) deadline.Cancel();
        else deadline.CancelAfter(budget);
        var producer = RunAsync(source, query, enqueued, channel.Writer, deadline.Token, cancellationToken);
        try
        {
            await foreach (var result in channel.Reader.ReadAllAsync(cancellationToken)) yield return result;
        }
        finally
        {
            await deadline.CancelAsync();
            await producer.ConfigureAwait(false);
        }
    }

    private async Task RunAsync(SourceSettings source, SourceQuery query, long enqueued, ChannelWriter<SourceResult> writer,
        CancellationToken ct, CancellationToken caller)
    {
        var id = source.Id;
        var trace = new CallTrace();
        var pool = ImmutableArray.CreateBuilder<RawRelease>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var limit = Math.Clamp(query.Limit, 50, 80);
        SourceResult Snapshot(SourceOutcome outcome, string code, string? error = null,
            DateTimeOffset? retry = null, bool truncated = false) =>
            new(id, outcome, pool.ToImmutable(), retry, error, Stopwatch.GetElapsedTime(enqueued))
            {
                Complete = outcome == SourceOutcome.Success,
                Diagnostics = new(code, trace.QueueWait, trace.Requests, trace.HttpStatus,
                    trace.StartedAt, pool.Count, truncated) { UpstreamElapsed = trace.UpstreamElapsed }
            };
        try
        {
            ct.ThrowIfCancellationRequested();
            var settings = source with { BaseUrl = source.BaseUrl ?? SourceDefaults.Endpoints.GetValueOrDefault(id) };
            if (!settings.Enabled)
            {
                writer.TryWrite(Snapshot(SourceOutcome.Unsupported, "Disabled", "This source is disabled or unknown."));
                return;
            }
            if ((!SourceDefaults.Endpoints.ContainsKey(id) && settings.Type != "torznab") || settings.BaseUrl is null)
            {
                writer.TryWrite(Snapshot(SourceOutcome.Unconfigured, "Unconfigured", id == "torznab"
                    ? "Torznab needs a configured API endpoint. Set its BaseUrl before enabling it."
                    : "This adapter is not installed."));
                return;
            }
            var category = query.Category switch { "tv" => "series", "movies" => "films", _ => query.Category };
            if (string.IsNullOrWhiteSpace(query.Query) || category != "all" &&
                !settings.Categories.Contains("all", StringComparer.OrdinalIgnoreCase) &&
                !settings.Categories.Contains(category, StringComparer.OrdinalIgnoreCase))
            {
                writer.TryWrite(Snapshot(SourceOutcome.Unsupported, "Unsupported", "The source does not support this category or query."));
                return;
            }
            if (id == "eztv" && (query.Identity?.Provider != "imdb" ||
                !query.Identity.ExternalId.StartsWith("tt", StringComparison.Ordinal) ||
                !query.Identity.ExternalId.AsSpan(2).ContainsAnyInRange('0', '9') ||
                query.Identity.ExternalId.AsSpan(2).ContainsAnyExceptInRange('0', '9')))
            {
                writer.TryWrite(Snapshot(SourceOutcome.Unsupported, "IdentityRequired", "EZTV needs an IMDb series identity from Metadata."));
                return;
            }
            var truncated = false;
            await foreach (var parsed in PagesAsync(id, settings, query, limit, trace, ct))
            {
                ct.ThrowIfCancellationRequested();
                truncated = parsed.HasMore;
                foreach (var release in parsed.Rows)
                {
                    ct.ThrowIfCancellationRequested();
                    if (pool.Count == limit) { truncated = true; break; }
                    var identity = release.Hash.Length > 0 ? release.Hash : release.TorrentUri ?? release.Magnet ?? release.Name;
                    if (!seen.Add(identity)) continue;
                    pool.Add(release);
                    if (pool.Count % 20 == 0)
                        writer.TryWrite(Snapshot(SourceOutcome.Partial, "Streaming"));
                }
                writer.TryWrite(Snapshot(SourceOutcome.Partial, "Streaming"));
                if (pool.Count >= limit) break;
            }
            ct.ThrowIfCancellationRequested();
            writer.TryWrite(Snapshot(truncated ? SourceOutcome.Partial : SourceOutcome.Success,
                truncated ? "PoolCap" : "Complete", truncated: truncated));
        }
        catch (OperationCanceledException) when (!caller.IsCancellationRequested)
        {
            writer.TryWrite(Snapshot(SourceOutcome.TimedOut, "Deadline",
                "The source could not finish within six seconds from enqueue."));
        }
        catch (OperationCanceledException)
        {
            writer.TryComplete();
        }
        catch (SourceException ex)
        {
            writer.TryWrite(Snapshot(ex.Code switch
                {
                    "CoolingDown" => SourceOutcome.CoolingDown, "Unsupported" => SourceOutcome.Unsupported,
                "Unconfigured" => SourceOutcome.Unconfigured,
                    _ => SourceOutcome.Failed
                },
                ex.Code, ex.Message, ex.RetryAt));
        }
        catch (System.Xml.XmlException ex)
        {
            writer.TryWrite(Snapshot(SourceOutcome.Failed, "SourceFailure",
                $"The site returned invalid RSS/XML at line {ex.LineNumber}, column {ex.LinePosition}."));
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or
            FormatException or InvalidOperationException or ArgumentException or IOException or
            NotSupportedException or
            System.Text.RegularExpressions.RegexMatchTimeoutException)
        {
            writer.TryWrite(Snapshot(SourceOutcome.Failed, "SourceFailure",
                ex is HttpRequestException ? "The source could not be reached securely." : "The source returned a malformed response."));
        }
        finally { writer.TryComplete(); }
    }

    private async IAsyncEnumerable<CoreAdapters.Page> PagesAsync(string id, SourceSettings settings, SourceQuery query,
        int limit, CallTrace trace, [EnumeratorCancellation] CancellationToken ct)
    {
        if (settings.Type == "torznab") id = "torznab";
        if (id is not ("apibay" or "nyaa" or "eztv" or "yts" or "torrentscsv" or "knaben" or "animetosho"))
        {
            await foreach (var page in AdditionalAdapters.SearchAsync(id, settings, query, limit, transport, trace, configuration, ct))
                yield return page;
            yield break;
        }
        string? cursor = null;
        var hashes = new HashSet<string>(StringComparer.Ordinal);
        for (var page = 1; page <= 4; page++)
        {
            ct.ThrowIfCancellationRequested();
            var request = CoreAdapters.Request(id, settings.BaseUrl!, query, page, limit, cursor);
            var content = await transport.ReadAsync(request.Uri, request.Body, settings, query, trace, ct);
            var parsed = CoreAdapters.Parse(id, content);
            ct.ThrowIfCancellationRequested();
            cursor = parsed.Cursor;
            foreach (var release in parsed.Rows) hashes.Add(release.Hash);
            var more = parsed.HasMore || parsed.Rows.Count > limit;
            yield return parsed with { HasMore = more };
            if (!more || !request.Paginates || hashes.Count >= limit || page == 4) yield break;
        }
    }
}
