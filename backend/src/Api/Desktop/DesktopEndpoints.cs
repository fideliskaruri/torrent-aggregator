using System.Text.Json;
using TorrentFlow.Api.Access;
using System.Text.Json.Serialization;
using System.Net;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Api.Desktop;

public static class DesktopModule
{
    /// <summary>Desktop services exist on every platform so /api/desktop can answer; they only act on the Windows desktop app.</summary>
    public static IServiceCollection AddDesktop(this IServiceCollection services, DesktopEnvironment desktop)
    {
        services.AddSingleton(desktop);
        services.AddSingleton<DesktopSettingsStore>();
        services.AddSingleton<ILocalJellyfinController, WindowsLocalJellyfinController>();
        services.AddSingleton<LocalJellyfinStart>();
        services.AddSingleton(TimeProvider.System);
        if (OperatingSystem.IsWindows()) services.AddSingleton<IAutostartRegistry, WindowsAutostartRegistry>();
        else services.AddSingleton<IAutostartRegistry, UnsupportedAutostartRegistry>();
        services.AddSingleton<AutostartService>();
        services.AddHttpClient(GitHubReleaseSource.HttpClientName, c =>
        {
            c.Timeout = TimeSpan.FromMinutes(10);
            c.DefaultRequestHeaders.UserAgent.ParseAdd($"TorrentFlow/{desktop.Version}");
        });
        services.AddSingleton<IReleaseSource, GitHubReleaseSource>();
        services.AddSingleton<IProcessLauncher, ShellProcessLauncher>();
        services.AddSingleton<UpdateChecker>();
        services.AddHostedService(sp => sp.GetRequiredService<UpdateChecker>());
        services.AddSingleton<UpdateInstaller>();
        services.AddHostedService<DesktopShellService>();
        return services;
    }

    private sealed class UnsupportedAutostartRegistry : IAutostartRegistry
    {
        public string? Get(string name) => null;
        public void Set(string name, string command) => throw new PlatformNotSupportedException();
        public void Delete(string name) { }
    }
}

public static class DesktopEndpoints
{
    public static IEndpointRouteBuilder MapDesktopEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapMethods("/api/desktop/jellyfin/start", ["GET", "POST"], HandleLocalJellyfinStart);

        app.MapPost("/api/desktop/downloads/{action}", async (string action, HttpContext http,
            TorrentFlow.Targets.TargetPipeline targets, CancellationToken ct) =>
        {
            if (Refuse(http) is { } refused) return refused;
            if (AccessIdentity.Role(http) != "owner") return Results.StatusCode(403);
            var command = action switch { "pause" => TorrentFlow.Domain.TargetAction.Pause,
                "resume" => TorrentFlow.Domain.TargetAction.Resume, _ => (TorrentFlow.Domain.TargetAction?)null };
            return command is null ? Error(400, "Choose Pause all or Resume all.") :
                Results.Json(await targets.BulkActionAsync(command.Value, ct), Json);
        });

        app.MapGet("/api/desktop", (HttpContext http, DesktopEnvironment desktop, DesktopSettingsStore store, AutostartService autostart,
            UpdateChecker checker, UpdateInstaller installer) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Json(Describe(http, desktop, store, autostart, checker, installer), Json);
        });

        app.MapPut("/api/desktop/settings", async (HttpContext http, DesktopEnvironment desktop, DesktopSettingsStore store, AutostartService autostart,
            UpdateChecker checker, UpdateInstaller installer, ILogger<DesktopSettingsStore> logger) =>
        {
            if (Refuse(http) is { } refused) return refused;
            if (http.Request.ContentLength > 4096) return Error(413, "JSON body is too large");
            JsonElement body;
            try
            {
                using var doc = await JsonDocument.ParseAsync(http.Request.Body, cancellationToken: http.RequestAborted);
                body = doc.RootElement.Clone();
            }
            catch (JsonException) { return Error(400, "Request body is not valid JSON"); }
            if (body.ValueKind != JsonValueKind.Object) return Error(400, "JSON body must be an object");

            bool? startWithWindows = null, checkForUpdates = null;
            foreach (var property in body.EnumerateObject())
            {
                if (property.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    return Error(400, $"{property.Name} must be a boolean");
                switch (property.Name)
                {
                    case "startWithWindows": startWithWindows = property.Value.GetBoolean(); break;
                    case "checkForUpdates": checkForUpdates = property.Value.GetBoolean(); break;
                    default: return Error(400, $"Unknown field `{property.Name}`");
                }
            }
            if (startWithWindows is not null && !autostart.Status().Available)
                return Error(409, "Start with Windows is only available in the installed Windows app.");
            try
            {
                if (startWithWindows is { } start)
                {
                    autostart.SetEnabled(start);
                    store.Update(s => s with { StartWithWindows = start });
                }
                if (checkForUpdates is { } check) store.Update(s => s with { CheckForUpdates = check });
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                logger.LogError(ex, "Could not save desktop settings");
                return Error(500, $"The setting could not be saved: {ex.Message}");
            }
            // Turning checks back on should not wait up to a day for the first answer.
            if (checkForUpdates == true && checker.IsDue(store.Current)) _ = Task.Run(() => checker.CheckNowAsync(CancellationToken.None));
            http.Response.Headers.CacheControl = "no-store";
            return Results.Json(Describe(http, desktop, store, autostart, checker, installer), Json);
        });

        app.MapPost("/api/desktop/update/check", async (HttpContext http, DesktopEnvironment desktop, DesktopSettingsStore store, AutostartService autostart,
            UpdateChecker checker, UpdateInstaller installer) =>
        {
            if (Refuse(http) is { } refused) return refused;
            if (!checker.Supported) return Error(409, "Update checks are only available in the installed Windows app.");
            await checker.CheckNowAsync(http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Json(Describe(http, desktop, store, autostart, checker, installer), Json);
        });

        app.MapPost("/api/desktop/update/install", (HttpContext http, UpdateInstaller installer) =>
        {
            if (Refuse(http) is { } refused) return refused;
            var problem = installer.Start();
            return problem is null ? Results.Json(new { ok = true, progress = installer.Progress }, statusCode: 202) : Error(409, problem);
        });

        return app;
    }

    public static async Task<IResult> HandleLocalJellyfinStart(HttpContext http,
        TorrentFlowDbContext db, LocalJellyfinStart service, CancellationToken ct)
    {
        if (!IsLocalOwner(http)) return Error(403, "Start Jellyfin on the computer running TorrentFlow.");
        if (http.Request.ContentLength is > 0 || http.Request.Headers.ContainsKey("Transfer-Encoding"))
            return Error(400, "This action does not accept commands or settings.");
        http.Response.Headers.CacheControl = "no-store";
        var row = await db.Settings.AsNoTracking().SingleOrDefaultAsync(s => s.Id == "jellyfin", ct);
        var settings = row is null ? null : SettingsCatalog.Read<JellyfinSettings>(row);
        var result = service.Run(settings?.Credential is null ? null : settings.ServerUrl, http.Request.Method == "POST");
        return Results.Json(result, Json);
    }

    private static object Describe(HttpContext http, DesktopEnvironment desktop, DesktopSettingsStore store, AutostartService autostart,
        UpdateChecker checker, UpdateInstaller installer)
    {
        var settings = store.Current;
        var auto = autostart.Status();
        return new
        {
            supported = desktop.IsDesktop,
            platform = OperatingSystem.IsWindows() ? "windows" : OperatingSystem.IsMacOS() ? "macos" : OperatingSystem.IsLinux() ? "linux" : "other",
            version = desktop.Version,
            editable = AccessIdentity.Via(http) == "local",
            autostart = new { available = auto.Available, enabled = auto.Enabled, pointsElsewhere = auto.PointsElsewhere },
            updates = new
            {
                available = checker.Supported,
                enabled = settings.CheckForUpdates,
                checking = checker.Checking,
                lastCheckedAt = settings.LastCheckedAt,
                lastError = settings.LastCheckError,
                updateAvailable = checker.UpdateAvailable(settings),
                latest = settings.Latest is { } latest
                    ? new { version = latest.Version, tag = latest.Tag, pageUrl = latest.PageUrl, hasInstaller = latest.InstallerUrl is not null && latest.InstallerSha256 is not null }
                    : null,
                install = installer.Progress,
            },
        };
    }

    private static IResult? Refuse(HttpContext http) =>
        AccessIdentity.Via(http) != "local" ? Error(403, "Desktop settings can only be changed on the computer running TorrentFlow.") : null;

    private static bool IsLocalOwner(HttpContext http) => AccessIdentity.Via(http) == "local"
        && AccessIdentity.Role(http) == "owner" && http.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    { DefaultIgnoreCondition = JsonIgnoreCondition.Never };
    private static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);
}
