using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Api.Access;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Api.Catalog;

/// Work-level automation management never implies saved membership or target cancellation.
internal static class AutomationStopEndpoints
{
    internal static void MapAutomationStop(this WebApplication app) =>
        app.MapPut("/api/title/{workKey}/automation", Stop).AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return AccessIdentity.Actor(context.HttpContext).Role != UserRole.Owner
                ? Results.StatusCode(403) : await next(context);
        });

    internal static string Revision(string workId, FollowRow? follow) => Convert.ToHexStringLower(SHA256.HashData(
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            workId, id = follow?.Id, createdAt = follow?.CreatedAt.ToUniversalTime(),
            updatedAt = follow?.UpdatedAt.ToUniversalTime(), version = follow?.Version,
        }))));

    internal static object Project(string workId, FollowRow? follow) =>
        new { enabled = follow?.Enabled ?? false, revision = Revision(workId, follow) };

    internal static bool ValidRevision(string? revision) => revision is { Length: 64 } &&
        revision.All(char.IsAsciiHexDigit);

    internal static bool Matches(string workId, FollowRow? follow, string? revision) =>
        revision is null || ValidRevision(revision) &&
            string.Equals(Revision(workId, follow), revision, StringComparison.Ordinal);

    internal static bool SameEpoch(FollowRow? left, FollowRow? right) => left is null ? right is null :
        right is not null && left.Id == right.Id && left.WorkId == right.WorkId &&
        left.CreatedAt == right.CreatedAt && left.UpdatedAt == right.UpdatedAt && left.Version == right.Version;

    internal static IResult Changed() => Reply(new { ok = false, reason = "automation_changed",
        error = "Auto-download changed. Refresh its settings before trying again." }, 409);

    private static async Task<IResult> Stop(string workKey, HttpContext http, TorrentFlowDbContext db,
        IAppEventPublisher events, CancellationToken ct)
    {
        if (http.Request.ContentLength > 4096) return Invalid();
        JsonElement body;
        try
        {
            // Bound chunked requests too; this command only needs a boolean and one revision.
            var buffer = new byte[4097];
            var length = 0;
            while (length < buffer.Length)
            {
                var read = await http.Request.Body.ReadAsync(buffer.AsMemory(length), ct);
                if (read == 0) break;
                length += read;
            }
            if (length > 4096) return Invalid();
            body = JsonSerializer.Deserialize<JsonElement>(buffer.AsSpan(0, length));
        }
        catch (JsonException) { return Invalid(); }
        if (body.ValueKind != JsonValueKind.Object || body.EnumerateObject().Count() != 2 ||
            !body.TryGetProperty("enabled", out var enabled) || enabled.ValueKind != JsonValueKind.False ||
            !body.TryGetProperty("automationRevision", out var value) || value.ValueKind != JsonValueKind.String ||
            !ValidRevision(value.GetString())) return Invalid();
        var revision = value.GetString()!;
        try
        {
            var works = await db.Works.AsNoTracking().Where(work => work.Id == workKey || work.WorkKey == workKey)
                .Select(work => work.Id).Take(2).ToArrayAsync(ct);
            if (works.Length == 0) return Reply(new { ok = false, error = "Title not found." }, 404);
            if (works.Length != 1) return Reply(new { ok = false, error = "Open the exact title before stopping auto-download." }, 409);
            var workId = works[0];
            var follow = await db.Follows.AsNoTracking().SingleOrDefaultAsync(row => row.WorkId == workId, ct);
            if (follow is not { Enabled: true }) return Stopped(workId, follow, false);
            if (!Matches(workId, follow, revision)) return Changed();
            var now = DateTimeOffset.UtcNow;
            var count = await db.Follows.Where(row => row.Id == follow.Id && row.WorkId == workId &&
                row.CreatedAt == follow.CreatedAt && row.UpdatedAt == follow.UpdatedAt &&
                row.Version == follow.Version && row.Enabled).ExecuteUpdateAsync(update => update
                    .SetProperty(row => row.Enabled, false)
                    .SetProperty(row => row.UpdatedAt, now)
                    .SetProperty(row => row.Version, row => row.Version + 1), ct);
            if (count == 1)
            {
                events.Publish("watchlist");
                events.Publish("title", workKey);
                return Stopped(workId, follow with
                { Enabled = false, UpdatedAt = now, Version = follow.Version + 1 }, true);
            }
            var current = await db.Follows.AsNoTracking().SingleOrDefaultAsync(row => row.WorkId == workId, ct);
            return current is { Enabled: true } ? Changed() : Stopped(workId, current, false);
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode is 5 or 6)
        { return Reply(new { ok = false, reason = "busy", error = "Auto-download settings are busy. Try again." }, 503); }
    }

    private static IResult Stopped(string workId, FollowRow? follow, bool changed) =>
        Reply(new { ok = true, changed, automation = Project(workId, follow) });
    private static IResult Invalid() => Reply(new { ok = false, reason = "invalid",
        error = "Send enabled:false and the current automationRevision." }, 400);
    private static IResult Reply(object value, int status = 200) =>
        Results.Json(value, CatalogProjection.Json, statusCode: status);
}
