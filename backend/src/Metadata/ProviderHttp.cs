using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Metadata;

internal sealed record ProviderAnswer(JsonElement? Json, bool Stale, bool Complete, Failure? Failure);

internal sealed class ProviderHttp(IDbContextFactory<TorrentFlowDbContext> dbs) : IDisposable
{
    internal static readonly AsyncLocal<bool> Background = new();
    private readonly long startedAt = Stopwatch.GetTimestamp();
    private sealed class Gate(int concurrency, int spacing)
    {
        internal readonly SemaphoreSlim Slots = new(concurrency);
        internal readonly SemaphoreSlim Starts = new(1);
        internal readonly SemaphoreSlim BackgroundSlots = new(Math.Max(1, concurrency - 1));
        internal readonly int Spacing = spacing;
        internal long LastStart;
        internal DateTimeOffset? Cooldown;
        internal int Strikes;
        internal int Pending;
    }

    private const int L1Capacity = 512;
    private const long L1MaxBytes = 20L * 1024 * 1024;
    internal const int MaxPersistedProviderDetailRows = 500;
    private sealed class Flight
    {
        internal readonly CancellationTokenSource Cts = new();
        internal readonly Lazy<Task<ProviderAnswer>> Task;
        internal int Waiters;
        internal bool Cancelled;

        internal Flight(Func<CancellationToken, Task<ProviderAnswer>> factory)
        {
            Task = new(() => factory(Cts.Token), LazyThreadSafetyMode.ExecutionAndPublication);
        }
    }

    private readonly HttpClient client = new(new SocketsHttpHandler
    {
        AutomaticDecompression = DecompressionMethods.All, ConnectTimeout = TimeSpan.FromSeconds(4),
        PooledConnectionLifetime = TimeSpan.FromMinutes(10),
    }) { Timeout = Timeout.InfiniteTimeSpan };
    private readonly Lock flightsLock = new();
    private readonly Dictionary<string, Flight> flights = new(StringComparer.Ordinal);
    private readonly Lock l1Lock = new();
    private readonly Dictionary<string, (MetadataCacheRow Row, LinkedListNode<string> Node, long Bytes)> l1 = new(StringComparer.Ordinal);
    private readonly LinkedList<string> l1Order = new();
    private long l1Bytes;
    private readonly ConcurrentDictionary<string, (ProviderAnswer Answer, DateTimeOffset Until)> misses = new();
    private readonly Dictionary<string, Gate> gates = new(StringComparer.Ordinal)
    {
        ["tmdb"] = new(4, 0), ["anilist"] = new(4, 700), ["cinemeta"] = new(4, 100),
        ["imdb"] = new(2, 100), ["tvmaze"] = new(2, 200), ["itunes"] = new(2, 200), ["fribb"] = new(1, 0),
    };

    private bool TryGetL1(string id, out MetadataCacheRow? row)
    {
        lock (l1Lock)
        {
            if (l1.TryGetValue(id, out var entry))
            {
                l1Order.Remove(entry.Node);
                l1Order.AddFirst(entry.Node);
                row = entry.Row;
                return true;
            }
        }
        row = null;
        return false;
    }

    private static long EstimateRowBytes(MetadataCacheRow row, long? observedPayloadBytes = null)
    {
        var payloadBytes = observedPayloadBytes ?? (row.Payload.ValueKind == JsonValueKind.Undefined
            ? 0L : Encoding.UTF8.GetByteCount(row.Payload.GetRawText()));
        return Math.Max(256L, payloadBytes + (row.CacheKey?.Length ?? 0) * 2L + 256L);
    }

    private void PutL1(MetadataCacheRow row, long? observedPayloadBytes = null)
    {
        if (row.Kind == CacheKind.FribbMap) return;
        var bytes = EstimateRowBytes(row, observedPayloadBytes);
        if (bytes > L1MaxBytes) return;
        lock (l1Lock)
        {
            if (l1.TryGetValue(row.Id, out var existing))
            {
                l1Order.Remove(existing.Node);
                l1Order.AddFirst(existing.Node);
                l1Bytes = Math.Max(0, l1Bytes - existing.Bytes) + bytes;
                l1[row.Id] = (row, existing.Node, bytes);
            }
            else
            {
                var node = l1Order.AddFirst(row.Id);
                l1[row.Id] = (row, node, bytes);
                l1Bytes += bytes;
            }
            while ((l1.Count > L1Capacity || l1Bytes > L1MaxBytes) && l1Order.Last is { } oldest)
            {
                if (l1.Remove(oldest.Value, out var evicted))
                    l1Bytes = Math.Max(0, l1Bytes - evicted.Bytes);
                l1Order.RemoveLast();
            }
        }
    }

    private Flight AcquireFlight(string id, Func<CancellationToken, Task<ProviderAnswer>> factory)
    {
        lock (flightsLock)
        {
            if (!flights.TryGetValue(id, out var flight) || flight.Cancelled ||
                (flight.Task.IsValueCreated && flight.Task.Value.IsCompleted))
            {
                flight = new Flight(factory);
                flights[id] = flight;
            }
            flight.Waiters++;
            return flight;
        }
    }

    private void ReleaseFlight(string id, Flight flight)
    {
        var shouldCancel = false;
        Task<ProviderAnswer>? taskToDisposeAfter = null;
        var disposeNow = false;
        lock (flightsLock)
        {
            flight.Waiters--;
            var started = flight.Task.IsValueCreated;
            var completed = started && flight.Task.Value.IsCompleted;
            if (completed && flights.TryGetValue(id, out var current) && ReferenceEquals(current, flight))
                flights.Remove(id);
            if (flight.Waiters == 0)
            {
                if (!completed)
                {
                    flight.Cancelled = true;
                    if (flights.TryGetValue(id, out var active) && ReferenceEquals(active, flight))
                        flights.Remove(id);
                    shouldCancel = true;
                    if (started) taskToDisposeAfter = flight.Task.Value;
                    else disposeNow = true;
                }
                else
                {
                    disposeNow = true;
                }
            }
        }
        if (shouldCancel)
        {
            try { flight.Cts.Cancel(); } catch (ObjectDisposedException) { }
        }
        if (taskToDisposeAfter is not null)
        {
            _ = taskToDisposeAfter.ContinueWith(static (t, state) =>
            {
                _ = t.Exception;
                ((CancellationTokenSource)state!).Dispose();
            }, flight.Cts, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
        }
        else if (disposeNow)
        {
            flight.Cts.Dispose();
        }
    }

    internal async Task<ProviderAnswer> FetchAsync(string provider, string key, Func<HttpRequestMessage> request,
        TimeSpan ttl, CancellationToken ct, int timeoutSeconds = 10, int maxBytes = 8 * 1024 * 1024,
        bool force = false, CacheKind kind = CacheKind.ProviderDetail, Func<JsonElement, bool>? validate = null)
    {
        var settings = await SettingsAsync(dbs, ct);
        var configured = settings.Sources.FirstOrDefault(s => s.Id == provider);
        if (configured is { Enabled: false })
            return new(null, false, false, new("provider_disabled", "This catalog is disabled in Settings.", null, true));
        if (configured is not null)
        {
            key += "|" + JsonSerializer.Serialize(configured);
            timeoutSeconds = Math.Max(1, (int)Math.Ceiling(configured.TimeoutMilliseconds / 1000d));
            var create = request;
            request = () =>
            {
                var message = create();
                if (configured.BaseUrl is { Length: > 0 } baseUrl && message.RequestUri is { } original)
                {
                    var endpoint = new Uri(baseUrl.TrimEnd('/') + "/");
                    var oldPath = original.AbsolutePath;
                    if (provider == "tmdb" && oldPath.StartsWith("/3/", StringComparison.Ordinal)) oldPath = oldPath[2..];
                    message.RequestUri = new Uri(endpoint, oldPath.TrimStart('/') + original.Query);
                }
                return message;
            };
        }
        var id = Id(provider + ":" + key);
        if (!force && misses.TryGetValue(id, out var missing) && missing.Until > DateTimeOffset.UtcNow)
            return missing.Answer;
        MetadataCacheRow? previous;
        if (!TryGetL1(id, out previous) && kind != CacheKind.TitleSearch)
        {
            await using var db = await dbs.CreateDbContextAsync(ct);
            previous = await db.MetadataCaches.AsNoTracking().SingleOrDefaultAsync(c => c.Id == id, ct);
            if (previous is not null) PutL1(previous);
        }
        if (!force && previous is { Complete: true } && previous.ExpiresAt > DateTimeOffset.UtcNow)
            return new(previous.Payload, false, true, null);
        var providerEnabled = provider == "fribb" || settings.EnabledProviders.Contains(provider == "imdb" ? "cinemeta" : provider);
        var flight = AcquireFlight(id, flightToken => SendAsync(provider, key, id, request, ttl, previous,
            timeoutSeconds, maxBytes, kind, validate, providerEnabled, flightToken));
        try
        {
            ct.ThrowIfCancellationRequested();
            return await flight.Task.Value.WaitAsync(ct);
        }
        finally
        {
            ReleaseFlight(id, flight);
        }
    }

    internal async Task<Dictionary<string, JsonElement>> ReadCachedAsync(string provider,
        Dictionary<string, string> keys, CancellationToken ct)
    {
        var settings = await SettingsAsync(dbs, ct);
        var configured = settings.Sources.FirstOrDefault(s => s.Id == provider);
        if (configured is { Enabled: false } || !settings.EnabledProviders.Contains(provider))
            return [];
        var suffix = configured is null ? "" : "|" + JsonSerializer.Serialize(configured);
        var ids = keys.ToDictionary(pair => pair.Key, pair => Id(provider + ":" + pair.Value + suffix));
        var wanted = ids.Values.Distinct().ToArray();
        var rows = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        var missing = new List<string>();
        foreach (var cacheId in wanted)
        {
            if (TryGetL1(cacheId, out var cached) && cached is { Complete: true })
                rows[cacheId] = cached.Payload;
            else
                missing.Add(cacheId);
        }
        if (missing.Count > 0)
        {
            await using var db = await dbs.CreateDbContextAsync(ct);
            var fromDb = await db.MetadataCaches.AsNoTracking()
                .Where(c => missing.Contains(c.Id) && c.Complete)
                .ToListAsync(ct);
            foreach (var item in fromDb)
            {
                PutL1(item);
                rows[item.Id] = item.Payload;
            }
        }
        return ids.Where(p => rows.ContainsKey(p.Value)).ToDictionary(p => p.Key, p => rows[p.Value]);
    }

    internal static async Task<MetadataSettings> SettingsAsync(IDbContextFactory<TorrentFlowDbContext> dbs,
        CancellationToken ct)
    {
        await using var db = await dbs.CreateDbContextAsync(ct);
        var row = await db.Settings.AsNoTracking().SingleOrDefaultAsync(s => s.Id == "metadata", ct);
        var settings = row is null ? new(null, FribbMap.DefaultUrl, ["tmdb", "anilist", "cinemeta", "tvmaze", "itunes"])
            : SettingsCatalog.Read<MetadataSettings>(row);
        var metadata = settings.Sources.Where(s => s.Kind == "metadata").ToArray();
        return metadata.Length == 0 ? settings : settings with
            { EnabledProviders = [.. metadata.Where(s => s.Enabled).Select(s => s.Type)] };
    }

    internal static bool Conflict(DbUpdateException ex) =>
        ex is DbUpdateConcurrencyException || ex.InnerException is SqliteException { SqliteErrorCode: 19 };

    private async Task<ProviderAnswer> SendAsync(string provider, string key, string id,
        Func<HttpRequestMessage> create, TimeSpan ttl, MetadataCacheRow? previous,
        int timeoutSeconds, int maxBytes, CacheKind kind, Func<JsonElement, bool>? validate,
        bool providerEnabled, CancellationToken flightToken)
    {
        var gate = gates[provider];
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(flightToken);
        deadline.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        var ct = deadline.Token;
        var entered = false;
        var backgroundEntered = false;
        Interlocked.Increment(ref gate.Pending);
        try
        {
            if (Volatile.Read(ref gate.Pending) > 64)
                return Failed("provider_busy", "The catalog is busy. Try again shortly.", DateTimeOffset.UtcNow.AddSeconds(10));
            if (!providerEnabled)
                return Failed("provider_disabled", "This catalog is disabled in Settings.", null);
            if (gate.Cooldown is { } due && due > DateTimeOffset.UtcNow)
                return Failed("rate_limited", "The catalog is busy. Try again after its cooldown.", due);
            if (Background.Value)
            {
                await gate.BackgroundSlots.WaitAsync(ct);
                backgroundEntered = true;
            }
            await gate.Slots.WaitAsync(ct);
            entered = true;
            await gate.Starts.WaitAsync(ct);
            try
            {
                if (provider == "anilist" && Background.Value &&
                    Stopwatch.GetElapsedTime(startedAt) < TimeSpan.FromSeconds(60))
                    return Failed("provider_busy", "Catalog maintenance will resume after startup.", DateTimeOffset.UtcNow.AddMinutes(1));
                if (gate.Cooldown is { } blocked && blocked > DateTimeOffset.UtcNow)
                    return Failed("rate_limited", "The catalog is busy. Try again after its cooldown.", blocked);
                var wait = gate.Spacing - Stopwatch.GetElapsedTime(gate.LastStart).TotalMilliseconds;
                if (wait > 0) await Task.Delay(TimeSpan.FromMilliseconds(wait), ct);
                gate.LastStart = Stopwatch.GetTimestamp();
            }
            finally { gate.Starts.Release(); }
            using var request = create();
            request.Headers.UserAgent.ParseAdd("TorrentFlow/0.2");
            if (previous?.Etag is { } etag) request.Headers.TryAddWithoutValidation("If-None-Match", etag);
            if (previous?.LastModified is { } modified) request.Headers.TryAddWithoutValidation("If-Modified-Since", modified);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            var now = DateTimeOffset.UtcNow;
            if (response.StatusCode == HttpStatusCode.TooManyRequests ||
                response.StatusCode == HttpStatusCode.ServiceUnavailable && response.Headers.RetryAfter is not null)
            {
                var retry = response.Headers.RetryAfter;
                gate.Cooldown = retry?.Date ?? now + (retry?.Delta ??
                    TimeSpan.FromSeconds(Math.Min(300, 30 * Math.Pow(2, Math.Min(gate.Strikes++, 4)))));
                return Failed("rate_limited", "The catalog is busy. Try again after its cooldown.", gate.Cooldown);
            }
            JsonElement payload;
            long? observedBytes = null;
            if (response.StatusCode == HttpStatusCode.NotModified && previous is not null)
                payload = previous.Payload;
            else
            {
                if (response.StatusCode == HttpStatusCode.NotFound)
                {
                    var absent = new ProviderAnswer(null, false, true,
                        new("not_found", "This catalog entry was not found.", null, false));
                    if (misses.Count >= 500) misses.TryRemove(misses.MinBy(p => p.Value.Until).Key, out _);
                    misses[id] = (absent, now.AddMinutes(3));
                    return absent;
                }
                if (!response.IsSuccessStatusCode)
                    return Failed("provider_failed", "The catalog did not answer. Try again later.", null);
                if (response.Content.Headers.ContentLength > maxBytes) throw new InvalidDataException("Catalog response is too large.");
                await using var stream = await response.Content.ReadAsStreamAsync(ct);
                await using var bounded = new BoundedReadStream(stream, maxBytes);
                payload = await JsonSerializer.DeserializeAsync<JsonElement>(bounded, cancellationToken: ct);
                observedBytes = bounded.Position;
                if (validate is not null && !validate(payload))
                    return Failed("invalid_catalog", "The catalog returned incomplete data. Try again later.", null);
                if (payload.ValueKind == JsonValueKind.Object && payload.TryGetProperty("errors", out var errors)
                    && errors.ValueKind == JsonValueKind.Array && errors.GetArrayLength() > 0)
                    return Failed("provider_failed", "The catalog could not complete this lookup. Try again later.", null);
            }
            gate.Strikes = 0;
            var row = new MetadataCacheRow { Id = id, Kind = kind, CacheKey = provider + ":" + key, Payload = payload, FetchedAt = now, ExpiresAt = now + ttl, Etag = response.Headers.ETag?.ToString() ?? previous?.Etag, LastModified = response.Content.Headers.LastModified?.ToString("R") ?? previous?.LastModified, Complete = true, Provider = provider };
            PutL1(row, observedBytes);
            // TitleSearch stays RAM-only (L1 LRU) so ephemeral keystrokes never bloat SQLite.
            if (kind != CacheKind.TitleSearch)
            {
                await using var db = await dbs.CreateDbContextAsync(ct);
                if (previous is null) db.Add(row);
                else db.Update(row);
                try
                {
                    await db.SaveChangesAsync(ct);
                    if (kind == CacheKind.ProviderDetail && previous is null)
                        await PruneProviderDetailRowsAsync(db, ct);
                }
                catch (DbUpdateException ex) when (Conflict(ex)) { }
            }
            return new(payload, false, true, null);
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or JsonException
            or IOException)
        {
            return Failed("provider_unavailable", "The catalog could not be reached. Try again later.", null);
        }
        finally
        {
            if (entered) gate.Slots.Release();
            if (backgroundEntered) gate.BackgroundSlots.Release();
            Interlocked.Decrement(ref gate.Pending);
        }

        ProviderAnswer Failed(string code, string message, DateTimeOffset? retry)
        {
            var stale = previous is not null && (previous.Kind != CacheKind.TitleSearch ||
                previous.FetchedAt > DateTimeOffset.UtcNow.AddDays(-1)) ? previous : null;
            return new(stale?.Payload, stale is not null, false, new(code, message, retry, false));
        }
    }

    private const string PruneProviderDetailSql =
        "DELETE FROM MetadataCache WHERE kind = 'providerdetail' AND id NOT IN (" +
        "SELECT id FROM MetadataCache WHERE kind = 'providerdetail' ORDER BY fetchedAt DESC, id DESC LIMIT 500);";

    internal static Task PruneProviderDetailRowsAsync(TorrentFlowDbContext db, CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync(PruneProviderDetailSql, ct);

    internal static async Task PrunePersistedCachesAsync(TorrentFlowDbContext db, CancellationToken ct)
    {
        await db.Database.ExecuteSqlRawAsync("DELETE FROM MetadataCache WHERE kind = 'titlesearch';", ct);
        await PruneProviderDetailRowsAsync(db, ct);
    }

    internal static string Id(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

    private sealed class BoundedReadStream(Stream inner, long limit) : Stream
    {
        private long read;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => read; set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count)
        {
            var received = inner.Read(buffer, offset, count);
            Account(received);
            return received;
        }
        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            var received = await inner.ReadAsync(buffer, cancellationToken);
            Account(received);
            return received;
        }
        private void Account(int count)
        {
            read += count;
            if (read > limit) throw new InvalidDataException("Catalog response is too large.");
        }
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    public void Dispose()
    {
        client.Dispose();
        foreach (var gate in gates.Values) { gate.Slots.Dispose(); gate.Starts.Dispose(); gate.BackgroundSlots.Dispose(); }
    }
}
