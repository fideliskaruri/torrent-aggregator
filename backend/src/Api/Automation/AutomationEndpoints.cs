using TorrentFlow.Domain;
using TorrentFlow.Requests;

namespace TorrentFlow.Api.Automation;

internal static class AutomationEndpoints
{
    internal static void MapAutomation(this WebApplication app)
    {
        app.MapPost("/api/automation/run", async (Hunter hunter, CancellationToken ct) =>
        {
            var pass = await hunter.RunAsync(ct);
            var queued = pass.Items.Count(i => i.Status == "queued");
            var message = pass.Busy ? "Automatic checks are already running." : $"{queued} queued";
            var summary = new
            {
                library = new
                {
                    @checked = pass.Items.Count(i => i.Origin == "Follow"),
                    sent = queued,
                    skipped = pass.Owned + pass.Existing,
                    failed = 0,
                    deferred = 0,
                },
                offline = false,
                message,
            };
            return Results.Json(new { ok = true, offline = false, message, summary }, SharedJson.Web);
        });
    }
}
