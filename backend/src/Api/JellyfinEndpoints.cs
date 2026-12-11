using System.Collections.Immutable;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Library.Jellyfin;
using TorrentFlow.Store;

namespace TorrentFlow.Api;

internal static class JellyfinEndpoints
{
    internal sealed record JellyfinTitleRead(JellyfinTitleState? State, object? Playback);
    internal static JellyfinWatchState Adapter { get; private set; } = null!;
    internal static JellyfinClient Client { get; private set; } = null!;
    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly SemaphoreSlim StatusGate = new(1, 1);
    private static CachedStatus? statusCache;

    internal static IResult TitleJson(object value)
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var node = JsonSerializer.SerializeToNode(value, options)!.AsObject();
        foreach (var key in new[] { "watchState", "jellyfinNextUp" })
            if (node[key] is null) node.Remove(key);
        foreach (var episode in node["episodes"]!.AsArray())
        {
            if (episode!["watchState"] is null) episode.AsObject().Remove("watchState");
            if (episode["jellyfinItemId"] is null) episode.AsObject().Remove("jellyfinItemId");
        }
        return Results.Json(node, options);
    }

    internal static void MapJellyfin(this RouteGroupBuilder group, string directory,
        JellyfinClient client, JellyfinWatchState adapter)
    {
        Client = client;
        Adapter = adapter;
        group.MapGet("/jellyfin", async (TorrentFlowDbContext db, CancellationToken ct) =>
            await Status(db, directory, ct));
        group.MapPost("/jellyfin/check", async (TorrentFlowDbContext db, CancellationToken ct) =>
            await Status(db, directory, ct, force: true));
        group.MapPut("/jellyfin", async (TorrentFlowDbContext db, JsonElement body, CancellationToken ct) =>
        {
            var baseline = await db.Settings.AsNoTracking().SingleAsync(setting => setting.Id == "jellyfin", ct);
            var old = SettingsCatalog.Read<JellyfinSettings>(baseline);
            var server = JellyfinWatchState.ValidateUrl(body.GetProperty("serverUrl").GetString());
            var userId = body.GetProperty("userId").GetString()?.Trim();
            if (string.IsNullOrWhiteSpace(userId) || userId.Length > 200 || userId.Any(char.IsControl))
                throw new ArgumentException("Choose a Jellyfin user.");
            var key = body.TryGetProperty("apiKey", out var input) ? input.GetString()?.Trim() :
                SameServer(old.ServerUrl, server) ? SecretFiles.Read(directory, old.Credential) : null;
            if (string.IsNullOrWhiteSpace(key) || key.Length > 4096 || key.Any(char.IsControl))
                throw new ArgumentException("Enter a usable Jellyfin API key for this server.");
            try
            {
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
                deadline.CancelAfter(TimeSpan.FromSeconds(10));
                var user = await Client.GetCurrentUser(server, key, deadline.Token);
                if (user?.Id != userId) user = await Client.GetUser(server, key, userId, deadline.Token);
                if (user is null || user.Id != userId || user.IsDisabled)
                    return Results.Json(new { message = "Jellyfin did not allow this user. Check the API key and user ID." }, statusCode: 401);
                return await CommitConnection(db, baseline, server, key, user.Id, null, directory, ct);
            }
            catch (JellyfinException ex) { return ConnectionFailure(ex); }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            { return Results.Json(new { message = "Jellyfin did not answer while checking this account. Try again." }, statusCode: 503); }
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(8192));
        group.MapDelete("/jellyfin", async (TorrentFlowDbContext db, CancellationToken ct) =>
        {
            await Gate.WaitAsync(ct);
            try
            {
                var row = await db.Settings.SingleAsync(setting => setting.Id == "jellyfin", ct);
                await Save(db, row, new JellyfinSettings(null, null, null), ct);
            }
            catch (JellyfinSettingsConflictException) { return SettingsConflict(); }
            finally { Gate.Release(); }
            return await Status(db, directory, ct);
        });
        group.MapPost("/jellyfin/signin", async (TorrentFlowDbContext db, JsonElement body, CancellationToken ct) =>
        {
            var server = JellyfinWatchState.ValidateUrl(body.TryGetProperty("serverUrl", out var serverValue) ?
                serverValue.GetString() : null);
            var username = body.TryGetProperty("username", out var usernameValue) ? usernameValue.GetString()?.Trim() : null;
            var password = body.TryGetProperty("password", out var passwordValue) ? passwordValue.GetString() : null;
            if (string.IsNullOrWhiteSpace(username) || username.Length > 200 || username.Any(char.IsControl) ||
                string.IsNullOrEmpty(password) || password.Length > 4096 || password.Any(char.IsControl))
                return Results.BadRequest(new { message = "Enter your Jellyfin username and password." });
            var baseline = await db.Settings.AsNoTracking().SingleAsync(setting => setting.Id == "jellyfin", ct);
            try
            {
                var authentication = await Client.AuthenticateByName(server, username, password, ct);
                if (authentication.User.IsDisabled)
                    return Results.Json(new { message = "This Jellyfin account is disabled. Choose an enabled account." }, statusCode: 401);
                return await CommitConnection(db, baseline, server, authentication.AccessToken,
                    authentication.User.Id, authentication.ServerId, directory, ct);
            }
            catch (JellyfinException ex) { return ConnectionFailure(ex); }
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(8192));
        group.MapGet("/jellyfin/users", async (TorrentFlowDbContext db, CancellationToken ct) =>
        {
            var settings = await Settings(db, ct);
            var token = SecretFiles.Read(directory, settings.Credential);
            try
            {
                var user = await CurrentUser(settings, token, ct);
                if (user?.IsAdmin != true)
                    return Results.Json(new { message = "Sign in with a Jellyfin admin account to choose watch users." }, statusCode: 403);
                var users = await Client.GetUsers(settings.ServerUrl!, token!, ct);
                return Results.Json(users.Where(item => !item.IsDisabled)
                    .Select(item => new { id = item.Id, name = item.Name, isAdmin = item.IsAdmin }));
            }
            catch (JellyfinException ex)
            {
                return Results.Json(new { message = ex.Message }, statusCode: ex.Kind == JellyfinErrorKind.Unauthorized ? 403 : 503);
            }
        });
        group.MapPatch("/jellyfin/options", async (TorrentFlowDbContext db, JsonElement body, CancellationToken ct) =>
        {
            await Gate.WaitAsync(ct);
            try
            {
                var row = await db.Settings.SingleAsync(setting => setting.Id == "jellyfin", ct);
                var existing = SettingsCatalog.Read<JellyfinSettings>(row);
                var settings = existing with
                {
                    PublicUrl = body.TryGetProperty("publicUrl", out _) ? OptionalString(body, "publicUrl") : existing.PublicUrl,
                    PathMappings = body.TryGetProperty("pathMappings", out _) ? ReadMappings(body) : existing.PathMappings,
                    WatchUserIds = body.TryGetProperty("watchUserIds", out _) ? ReadStringArray(body, "watchUserIds") : existing.WatchUserIds,
                    UserMappings = body.TryGetProperty("userMappings", out _) ? ReadUserMappings(body) : existing.UserMappings,
                };
                var validation = row with { Value = JsonSerializer.SerializeToElement(settings) };
                SettingsCatalog.Validate(validation);
                await Save(db, row, settings, ct);
            }
            catch (JellyfinSettingsConflictException) { return SettingsConflict(); }
            catch (Exception ex) when (ex is ArgumentException or JsonException or InvalidOperationException or KeyNotFoundException)
            {
                return Results.BadRequest(new { message = ex.Message });
            }
            finally { Gate.Release(); }
            return await Status(db, directory, ct);
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(16384));
        group.MapPost("/jellyfin/scan", async (TorrentFlowDbContext db, CancellationToken ct) =>
        {
            var settings = await Settings(db, ct);
            var token = SecretFiles.Read(directory, settings.Credential);
            if (settings.ServerUrl is null || token is null)
                return Results.Json(new { ok = false, message = "Connect to Jellyfin before scanning your library." }, statusCode: 400);
            try
            {
                await Client.RefreshLibrary(settings.ServerUrl, token, ct);
                return Results.Json(new { ok = true, message = "Started a Jellyfin library scan." });
            }
            catch (JellyfinException ex)
            {
                return Results.Json(new { ok = false, message = ex.Message },
                    statusCode: ex.Kind == JellyfinErrorKind.Unauthorized ? 403 : 503);
            }
        });
        group.MapPost("/jellyfin/test", async (TorrentFlowDbContext db, JsonElement body, CancellationToken ct) =>
        {
            var saved = await Settings(db, ct);
            var settings = saved with
            {
                ServerUrl = body.TryGetProperty("serverUrl", out var server) ? JellyfinWatchState.ValidateUrl(server.GetString()) : saved.ServerUrl,
                UserId = body.TryGetProperty("userId", out var user) ? user.GetString() : saved.UserId,
            };
            var key = body.TryGetProperty("apiKey", out var input) ? input.GetString() : SecretFiles.Read(directory, saved.Credential);
            var ok = await Adapter.TestAsync(settings, key, ct);
            return Results.Json(new { ok, status = ok ? "ok" : "unavailable", message = ok ?
                "Connected to Jellyfin." : "Could not connect to Jellyfin. Check the server URL, API key and user." });
        }).WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(8192));
    }

    internal static async Task<JellyfinTitleRead> ReadTitle(HttpContext h, TorrentFlowDbContext db, WorkSnapshot work,
        ImmutableArray<MediaFileRow> files, CancellationToken ct)
    {
        var settings = await Settings(db, ct);
        JellyfinTitleState? state;
        try
        {
            state = await Adapter.ReadAsync(settings, SecretFiles.Read(HostPaths.DataDirectory(
                h.RequestServices.GetRequiredService<IConfiguration>()), settings.Credential), work, files, ct);
        }
        catch (Exception ex) when (ex is JellyfinException or OperationCanceledException or JsonException or
                                   ArgumentException or IOException or UnauthorizedAccessException)
        {
            return new(null, null);
        }
        var itemId = work.Work.Kind switch
        {
            WorkKind.Film => state?.FilmItemId,
            WorkKind.Series => state?.SeriesItemId,
            _ => null,
        };
        var playUrl = PlayUrl(settings, itemId);
        // Jellyfin is connected but has not indexed this title yet: Play still goes to Jellyfin (its search page for the
        // title) and a library scan is started so the next visit deep-links to the item. The device's own player is
        // only the fallback when Jellyfin is not configured or unreachable.
        if (itemId is null && playUrl is null && state is not null && !files.IsDefaultOrEmpty &&
            (settings.PublicUrl ?? settings.ServerUrl) is { } baseUrl)
        {
            var title = work.Names.FirstOrDefault(n => n.Label == NameLabel.English)?.Value
                ?? work.Names.FirstOrDefault()?.Value ?? work.Work.WorkKey;
            playUrl = $"{baseUrl.TrimEnd('/')}/web/#/search?query={Uri.EscapeDataString(title)}&serverId={Uri.EscapeDataString(settings.ServerId ?? "")}";
            StartScanSoon(settings, SecretFiles.Read(HostPaths.DataDirectory(
                h.RequestServices.GetRequiredService<IConfiguration>()), settings.Credential));
            return new(state, new { itemId = (string?)null, playUrl });
        }
        playUrl ??= PlayUrl(settings, itemId);
        var playback = itemId is null || playUrl is null ? null : new { itemId, playUrl };
        return new(state, playback);
    }

    private static long lastScanTicks;

    // At most one fire-and-forget library scan every two minutes, however many title pages are opened.
    private static void StartScanSoon(JellyfinSettings settings, string? token)
    {
        if (settings.ServerUrl is null || token is null) return;
        var now = Environment.TickCount64;
        var last = Interlocked.Read(ref lastScanTicks);
        if (last != 0 && now - last < 120_000) return;
        if (Interlocked.CompareExchange(ref lastScanTicks, now, last) != last) return;
        _ = Task.Run(async () =>
        {
            try { await Client.RefreshLibrary(settings.ServerUrl, token); }
            catch (Exception ex) when (ex is JellyfinException or OperationCanceledException or HttpRequestException) { }
        });
    }

    // Jellyfin's own page for an item, on the address people open Jellyfin with.
    private static string? PlayUrl(JellyfinSettings settings, string? itemId) =>
        itemId is null || (settings.PublicUrl ?? settings.ServerUrl) is not { } publicUrl ? null :
            $"{publicUrl.TrimEnd('/')}/web/#/details?id={Uri.EscapeDataString(itemId)}&serverId={Uri.EscapeDataString(settings.ServerId ?? "")}";

    internal static async Task<(ImmutableDictionary<string, JellyfinTitleState> States, Func<string?, string?> PlayUrl)>
        ReadLibrary(HttpContext h, TorrentFlowDbContext db, IEnumerable<WorkSnapshot> works, ILibraryRepository inventory, CancellationToken ct)
    {
        var settings = await Settings(db, ct);
        var states = await LibraryRead.WatchAsync(Adapter, settings, SecretFiles.Read(HostPaths.DataDirectory(
            h.RequestServices.GetRequiredService<IConfiguration>()), settings.Credential), works, inventory, ct);
        return (states, itemId => PlayUrl(settings, itemId));
    }

    internal static async Task<JellyfinBatchRead> ReadCleanup(HttpContext h, TorrentFlowDbContext db,
        IEnumerable<(WorkSnapshot Work, ImmutableArray<MediaFileRow> Files)> works, CancellationToken ct)
    {
        var settings = await Settings(db, ct);
        var key = SecretFiles.Read(HostPaths.DataDirectory(
            h.RequestServices.GetRequiredService<IConfiguration>()), settings.Credential);
        var input = works.ToArray();
        var userIds = settings.WatchUserIds.IsEmpty
            ? settings.UserId is null ? [] : [settings.UserId]
            : settings.WatchUserIds.Distinct(StringComparer.Ordinal).ToArray();
        if (settings.ServerUrl is null || string.IsNullOrWhiteSpace(key) || userIds.Length == 0)
            return new("off", ImmutableDictionary<string, JellyfinTitleState>.Empty);

        var reads = new List<JellyfinBatchRead>(userIds.Length);
        foreach (var userId in userIds)
        {
            var read = await Adapter.ReadBatchWithStatusAsync(settings, key, input, ct, userId);
            if (read.Status != "ok") return read;
            reads.Add(read);
        }

        var combined = ImmutableDictionary.CreateBuilder<string, JellyfinTitleState>();
        foreach (var (work, _) in input)
        {
            var states = reads.Select(read => read.Items.GetValueOrDefault(work.Work.Id)).ToArray();
            if (states.Any(state => state is null)) continue;
            var first = states[0]!;
            var film = work.Work.Kind == WorkKind.Film && states.All(state => state!.Film?.Watched == true)
                ? new JellyfinProgress(true, null, states.Select(state => state!.Film!.LastPlayedAt)
                    .OfType<DateTimeOffset>().Select(value => (DateTimeOffset?)value).Max())
                : null;
            var episodes = ImmutableDictionary.CreateBuilder<string, JellyfinProgress>();
            foreach (var episode in work.Episodes)
                if (states.All(state => state!.Episodes.TryGetValue(episode.Id, out var progress) && progress.Watched))
                {
                    var lastPlayed = states.Select(state => state!.Episodes[episode.Id].LastPlayedAt)
                        .OfType<DateTimeOffset>().Select(value => (DateTimeOffset?)value).Max();
                    episodes[episode.Id] = new(true, null, lastPlayed);
                }
            combined[work.Work.Id] = first with { Film = film, Episodes = episodes.ToImmutable() };
        }
        return new("ok", combined.ToImmutable());
    }

    private static async Task<IResult> Status(TorrentFlowDbContext db, string directory, CancellationToken ct,
        bool force = false)
    {
        var settings = await Settings(db, ct);
        var credential = SecretFiles.Read(directory, settings.Credential);
        var connection = await CheckConnection(settings, credential, ct, force);
        var userName = connection.User?.Name;
        var isAdmin = connection.User?.IsAdmin ?? false;
        var people = await db.Users.AsNoTracking().OrderBy(user => user.Role == UserRole.Owner ? 0 : 1)
            .ThenBy(user => user.Name).Select(user => new { id = user.Id, name = user.Name, owner = user.Role == UserRole.Owner })
            .ToArrayAsync(ct);
        return Results.Json(new
        {
            people,
            settings.ServerUrl,
            settings.UserId,
            configured = settings.Credential is not null,
            userName,
            isAdmin,
            settings.ServerId,
            serverName = connection.ServerName,
            publicUrl = settings.PublicUrl ?? settings.ServerUrl,
            pathMappings = settings.PathMappings,
            watchUserIds = settings.WatchUserIds,
            userMappings = settings.UserMappings,
            connection = connection.State,
            message = connection.State switch
            {
                "ok" => "Connected to Jellyfin.",
                "unreachable" => "Jellyfin did not answer. Check it is running and the address is right.",
                "unauthorized" => "Jellyfin did not allow this request. Check the account and its permissions.",
                _ => "Connect to Jellyfin to use this feature.",
            },
        });
    }

    private static async Task<ConnectionStatus> CheckConnection(JellyfinSettings settings, string? token, CancellationToken ct,
        bool force = false)
    {
        if (settings.ServerUrl is null || token is null)
            return new("notConfigured", null, null);
        var key = settings.ServerUrl + "|" + settings.Credential?.FileId + "|" + settings.Credential?.Revision + "|" + settings.UserId;
        var cached = statusCache;
        if (!force && cached is not null && cached.Key == key && cached.ExpiresAt > DateTimeOffset.UtcNow)
            return cached.Status;
        await StatusGate.WaitAsync(ct);
        try
        {
            cached = statusCache;
            if (!force && cached is not null && cached.Key == key && cached.ExpiresAt > DateTimeOffset.UtcNow)
                return cached.Status;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            // Cold servers may need more than one short request to verify the saved account.
            // Keep the combined public-info/user probe bounded, including response bodies.
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            ConnectionStatus status;
            try
            {
                var publicInfo = await Client.GetPublicSystemInfo(settings.ServerUrl, timeout.Token);
                var user = await CurrentUser(settings, token, timeout.Token);
                var serverName = publicInfo.TryGetProperty("ServerName", out var name) ? name.GetString() : null;
                // Public server info proves reachability, not that the saved account works.
                status = new(user is { IsDisabled: false } ? "ok" : "unauthorized", user, serverName);
            }
            catch (JellyfinException ex)
            {
                status = new(ex.Kind == JellyfinErrorKind.Unauthorized ? "unauthorized" : "unreachable", null, null);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                status = new("unreachable", null, null);
            }
            statusCache = new CachedStatus(key, status, DateTimeOffset.UtcNow.AddSeconds(30));
            return status;
        }
        finally { StatusGate.Release(); }
    }

    private static async Task<JellyfinUser?> CurrentUser(JellyfinSettings settings, string? token, CancellationToken ct)
    {
        if (settings.ServerUrl is null || token is null) return null;
        var user = await Client.GetCurrentUser(settings.ServerUrl, token, ct);
        return user ?? (settings.UserId is null ? null : await Client.GetUser(settings.ServerUrl, token, settings.UserId, ct));
    }

    private static string? OptionalString(JsonElement body, string name) =>
        body.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value.GetString()?.Trim() : null;

    private static ImmutableArray<JellyfinPathMapping> ReadMappings(JsonElement body)
    {
        if (!body.TryGetProperty("pathMappings", out var mappings) || mappings.ValueKind != JsonValueKind.Array)
            throw new ArgumentException("Send a list of folder path mappings.");
        return [.. mappings.EnumerateArray().Select(mapping => new JellyfinPathMapping(
            mapping.GetProperty("from").GetString()?.Trim() ?? "",
            mapping.GetProperty("to").GetString()?.Trim() ?? ""))];
    }

    private static ImmutableArray<string> ReadStringArray(JsonElement body, string name)
    {
        if (!body.TryGetProperty(name, out var values) || values.ValueKind != JsonValueKind.Array)
            throw new ArgumentException($"Send a list for {name}.");
        return [.. values.EnumerateArray().Select(value =>
            value.ValueKind == JsonValueKind.String ? value.GetString()?.Trim() ?? "" :
            throw new ArgumentException($"Every {name} entry must be text."))];
    }

    private static ImmutableArray<JellyfinUserMapping> ReadUserMappings(JsonElement body)
    {
        if (!body.TryGetProperty("userMappings", out var mappings) || mappings.ValueKind != JsonValueKind.Array)
            throw new ArgumentException("Send a list of TorrentFlow and Jellyfin user mappings.");
        return [.. mappings.EnumerateArray().Select(mapping => new JellyfinUserMapping(
            mapping.GetProperty("torrentFlowUserId").GetString()?.Trim() ?? "",
            mapping.GetProperty("jellyfinUserId").GetString()?.Trim() ?? ""))];
    }

    private static async Task<JellyfinSettings> Settings(TorrentFlowDbContext db, CancellationToken ct) =>
        SettingsCatalog.Read<JellyfinSettings>(await db.Settings.AsNoTracking().SingleAsync(setting => setting.Id == "jellyfin", ct));

    private static IResult ConnectionFailure(JellyfinException error) => Results.Json(new { message = error.Message },
        statusCode: error.Kind == JellyfinErrorKind.Unauthorized ? 401 : 503);

    private static IResult SettingsConflict() => Results.Json(new
    {
        message = "Jellyfin settings changed. Review the current connection and try again.",
    }, statusCode: 409);

    private static bool SameServer(string? previous, string next)
    {
        if (previous is null || !Uri.TryCreate(previous, UriKind.Absolute, out var first)) return false;
        var second = new Uri(next, UriKind.Absolute);
        return Uri.Compare(first, second, UriComponents.SchemeAndServer, UriFormat.UriEscaped,
            StringComparison.OrdinalIgnoreCase) == 0 &&
            string.Equals(first.AbsolutePath.TrimEnd('/'), second.AbsolutePath.TrimEnd('/'), StringComparison.Ordinal);
    }

    private static async Task<IResult> CommitConnection(TorrentFlowDbContext db, SettingRow baseline,
        string server, string token, string userId, string? serverId, string directory,
        CancellationToken ct)
    {
        // Authentication runs outside this gate. A newer accepted option/account/disconnect
        // invalidates this draft through the persisted revision, without another status store.
        await Gate.WaitAsync(ct);
        try
        {
            var row = await db.Settings.SingleAsync(setting => setting.Id == "jellyfin", ct);
            if (row.Revision != baseline.Revision) return SettingsConflict();
            var old = SettingsCatalog.Read<JellyfinSettings>(row);
            var changedServer = !SameServer(old.ServerUrl, server) ||
                (old.ServerId is not null && serverId is not null && old.ServerId != serverId);
            var owner = await db.Users.AsNoTracking().SingleAsync(user => user.Role == UserRole.Owner, ct);
            var mappings = changedServer ? ImmutableArray<JellyfinUserMapping>.Empty : old.UserMappings;
            var settings = old with
            {
                ServerUrl = server,
                UserId = userId,
                ServerId = serverId ?? (changedServer ? null : old.ServerId),
                UserMappings = [.. mappings.Where(mapping => mapping.TorrentFlowUserId != owner.Id), new(owner.Id, userId)],
                WatchUserIds = changedServer ? [] : old.WatchUserIds,
                PathMappings = changedServer ? [] : old.PathMappings,
                PublicUrl = changedServer ? null : old.PublicUrl,
            };
            // Do not create a secret for bad credentials, disabled users or superseded drafts.
            settings = settings with { Credential = SecretFiles.Save(directory, token) };
            await Save(db, row, settings, ct);
        }
        catch (JellyfinSettingsConflictException) { return SettingsConflict(); }
        finally { Gate.Release(); }
        // Status is read-only HTTP work, and must not hold up an unrelated disconnect.
        return await Status(db, directory, ct);
    }

    private static async Task Save(TorrentFlowDbContext db, SettingRow row, JellyfinSettings settings,
        CancellationToken ct)
    {
        var next = row with { Value = JsonSerializer.SerializeToElement(settings),
            Revision = row.Revision + 1, UpdatedAt = DateTimeOffset.UtcNow };
        SettingsCatalog.Validate(next);
        db.Entry(row).CurrentValues.SetValues(next);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw new JellyfinSettingsConflictException(); }
        Adapter.Invalidate();
        statusCache = null;
    }

    private sealed record ConnectionStatus(string State, JellyfinUser? User, string? ServerName);
    private sealed record CachedStatus(string Key, ConnectionStatus Status, DateTimeOffset ExpiresAt);
    private sealed class JellyfinSettingsConflictException : InvalidOperationException { }
}
