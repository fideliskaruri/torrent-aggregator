using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using TorrentFlow.Api.Access;
using TorrentFlow.Domain;

namespace TorrentFlow.Api.Events;

internal static class EventStreamEndpoints
{
    private static readonly TimeSpan KeepAliveInterval = TimeSpan.FromSeconds(25);
    private static readonly byte[] ConnectedFrame = Encoding.UTF8.GetBytes(": connected\n\n");
    private static readonly byte[] PingFrame = Encoding.UTF8.GetBytes(": ping\n\n");

    internal static IServiceCollection AddEventStream(this IServiceCollection services)
    {
        services.AddSingleton<EventStreamHub>();
        services.AddSingleton<IAppEventPublisher>(sp => sp.GetRequiredService<EventStreamHub>());
        services.AddHostedService(sp => sp.GetRequiredService<EventStreamHub>());
        return services;
    }

    internal static void MapEventStream(this WebApplication app)
    {
        app.MapGet("/api/events/stream", async (HttpContext http, EventStreamHub hub,
            IHostApplicationLifetime lifetime) =>
        {
            if (AccessIdentity.Actor(http).Role != UserRole.Owner)
            {
                http.Response.StatusCode = 403;
                return;
            }
            http.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
            http.Response.ContentType = "text/event-stream; charset=utf-8";
            http.Response.Headers.CacheControl = "no-cache, no-store";
            http.Response.Headers["X-Accel-Buffering"] = "no";

            using var linked = CancellationTokenSource.CreateLinkedTokenSource(
                http.RequestAborted, lifetime.ApplicationStopping);
            var ct = linked.Token;
            var (id, reader) = hub.Subscribe();
            try
            {
                await http.Response.Body.WriteAsync(ConnectedFrame, ct);
                await http.Response.Body.FlushAsync(ct);

                var pending = new HashSet<AppEvent>();
                while (!ct.IsCancellationRequested)
                {
                    using var pingCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    pingCts.CancelAfter(KeepAliveInterval);
                    bool ready;
                    try
                    {
                        ready = await reader.WaitToReadAsync(pingCts.Token);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        await http.Response.Body.WriteAsync(PingFrame, ct);
                        await http.Response.Body.FlushAsync(ct);
                        continue;
                    }
                    if (!ready) break;

                    pending.Clear();
                    while (reader.TryRead(out var ev)) pending.Add(ev);
                    if (pending.Count == 0) continue;

                    var sb = new StringBuilder();
                    foreach (var ev in pending)
                    {
                        sb.Append("data: ");
                        sb.Append(JsonSerializer.Serialize(ev, SharedJson.WebIgnoreNull));
                        sb.Append("\n\n");
                    }
                    await http.Response.Body.WriteAsync(Encoding.UTF8.GetBytes(sb.ToString()), ct);
                    await http.Response.Body.FlushAsync(ct);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
            finally
            {
                hub.Unsubscribe(id);
            }
        });
    }
}
