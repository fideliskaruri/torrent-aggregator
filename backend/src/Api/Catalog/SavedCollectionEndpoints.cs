using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Api.Access;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Api.Catalog;

/// Explicit saved membership. These commands never remove files, targets or automation.
internal static class SavedCollectionEndpoints
{
    internal static void MapSavedCollection(this WebApplication app)
    {
        var group = app.MapGroup("/api/watchlist/saved").AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return AccessIdentity.Actor(context.HttpContext).Role != UserRole.Owner
                ? Results.StatusCode(403) : await next(context);
        });
        group.MapGet("", List);
        group.MapDelete("/{id}", Remove);
    }

    private static async Task<IResult> List(HttpContext http, TorrentFlowDbContext db,
        IMetadata metadata, ILibraryPlacement library, CancellationToken ct)
    {
        var actor = AccessIdentity.UserId(http);
        var intent = await db.WatchItems.AsNoTracking().Where(item => item.UserId == actor)
            .OrderByDescending(item => item.UpdatedAt).ToArrayAsync(ct);
        if (intent.Length == 0) return Results.Json(new { items = Array.Empty<object>() }, CatalogProjection.Json);

        var snapshots = new Dictionary<string, WorkSnapshot>(StringComparer.Ordinal);
        var availableMetadata = new HashSet<string>(StringComparer.Ordinal);
        foreach (var workId in intent.Select(item => item.WorkId).Distinct(StringComparer.Ordinal))
        {
            if ((await metadata.GetWorkAsync(workId, false, ct)).Work is { } work)
            {
                snapshots[workId] = work;
                availableMetadata.Add(workId);
            }
        }
        // A metadata cache miss must not erase explicit membership. Use only stored identity.
        var missing = intent.Select(item => item.WorkId).Distinct(StringComparer.Ordinal)
            .Where(id => !snapshots.ContainsKey(id)).ToArray();
        if (missing.Length > 0)
        {
            var works = await db.Works.AsNoTracking().Where(work => missing.Contains(work.Id)).ToArrayAsync(ct);
            var names = await db.WorkNames.AsNoTracking().Where(name => missing.Contains(name.WorkId))
                .OrderBy(name => name.Ordinal).ToArrayAsync(ct);
            foreach (var work in works)
                snapshots[work.Id] = new(work, [.. names.Where(name => name.WorkId == work.Id)], [], [], []);
        }
        var items = new JsonArray();
        foreach (var item in intent)
        {
            if (!snapshots.TryGetValue(item.WorkId, out var work)) continue;
            var projection = await CatalogEndpoints.WatchProjection(item, work, db, library, ct);
            var value = Project(projection, item);
            value["metadataUnavailable"] = !availableMetadata.Contains(item.WorkId);
            items.Add(value);
        }
        return Results.Json(new { items }, CatalogProjection.Json);
    }

    private static async Task<IResult> Remove(string id, HttpContext http, TorrentFlowDbContext db,
        IAppEventPublisher events, CancellationToken ct)
    {
        var revision = http.Request.Query["savedRevision"].ToString();
        if (revision.Length != 64 || revision.Any(value => !char.IsAsciiHexDigit(value)))
            return Reply(new { ok = false, reason = "invalid", error = "Refresh the saved title before removing it." }, 400);
        var actor = AccessIdentity.UserId(http);
        var item = await db.WatchItems.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id && row.UserId == actor, ct);
        if (item is null) return Reply(new { ok = true, removed = false, id });
        if (!string.Equals(Revision(item), revision, StringComparison.Ordinal)) return Changed();

        // The incarnation matters: deterministic IDs can be deleted and saved again with version zero.
        var removed = await db.WatchItems.Where(row => row.Id == id && row.UserId == actor &&
            row.WorkId == item.WorkId && row.Version == item.Version &&
            row.CreatedAt == item.CreatedAt && row.UpdatedAt == item.UpdatedAt).ExecuteDeleteAsync(ct);
        if (removed == 1)
        {
            var workKey = await db.Works.AsNoTracking().Where(w => w.Id == item.WorkId)
                .Select(w => w.WorkKey).SingleOrDefaultAsync(ct);
            events.Publish("watchlist");
            if (workKey is not null) events.Publish("title", workKey);
            return Reply(new { ok = true, removed = true, id });
        }
        return await db.WatchItems.AsNoTracking().AnyAsync(row => row.Id == id && row.UserId == actor, ct)
            ? Changed() : Reply(new { ok = true, removed = false, id });
    }

    internal static string Revision(WatchItemRow item) => Convert.ToHexStringLower(SHA256.HashData(
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        { item.Id, item.UserId, item.WorkId, item.CreatedAt, item.UpdatedAt, item.Version }))));

    internal static JsonObject Project(object projection, WatchItemRow item)
    {
        var result = JsonSerializer.SerializeToNode(projection, CatalogProjection.Json)!.AsObject();
        result["saved"] = true;
        result["savedId"] = item.Id;
        result["savedRevision"] = Revision(item);
        return result;
    }

    private static IResult Changed() => Reply(new { ok = false, reason = "changed",
        error = "This saved title changed. Refresh before removing it." }, 409);
    private static IResult Reply(object value, int status = 200) => Results.Json(value, CatalogProjection.Json, statusCode: status);
}
