using System.Collections.Concurrent;
using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Api.Events;

internal sealed class EventStreamHub(IEngine engine, ILogger<EventStreamHub> logger)
    : BackgroundService, IAppEventPublisher
{
    private readonly ConcurrentDictionary<long, Channel<AppEvent>> subscribers = new();
    private readonly ConcurrentDictionary<string, int> unreadCache = new(StringComparer.Ordinal);
    private readonly Channel<bool> wakeup = Channel.CreateBounded<bool>(new BoundedChannelOptions(1)
    {
        SingleReader = true,
        AllowSynchronousContinuations = false,
        FullMode = BoundedChannelFullMode.DropWrite,
    });
    private long nextId;

    public void Publish(string type, string? workKey = null)
    {
        if (type == "notifications") unreadCache.Clear();
        Broadcast(new AppEvent(type, workKey));
        if (type == "downloads" && !subscribers.IsEmpty)
            wakeup.Writer.TryWrite(true);
    }

    internal async Task<int> GetUnreadCountAsync(string userId, StoreDatabase storeDb, CancellationToken ct)
    {
        if (unreadCache.TryGetValue(userId, out var cached)) return cached;
        var count = await storeDb.CountUnreadNotificationsRawAsync(userId, ct);
        unreadCache[userId] = count;
        return count;
    }

    internal (long Id, ChannelReader<AppEvent> Reader) Subscribe()
    {
        var id = Interlocked.Increment(ref nextId);
        var channel = Channel.CreateBounded<AppEvent>(new BoundedChannelOptions(64)
        {
            SingleReader = true,
            AllowSynchronousContinuations = false,
            FullMode = BoundedChannelFullMode.DropOldest,
        });
        subscribers[id] = channel;
        wakeup.Writer.TryWrite(true);
        return (id, channel.Reader);
    }

    internal void Unsubscribe(long id)
    {
        if (subscribers.TryRemove(id, out var channel))
            channel.Writer.TryComplete();
    }

    private void Broadcast(AppEvent ev)
    {
        foreach (var channel in subscribers.Values)
            channel.Writer.TryWrite(ev);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        int? lastActiveFingerprint = null;
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                if (subscribers.IsEmpty)
                {
                    lastActiveFingerprint = null;
                    await wakeup.Reader.ReadAsync(stoppingToken);
                    continue;
                }

                try
                {
                    var snapshots = await engine.ReadSnapshotAsync(stoppingToken);
                    var hasActive = false;
                    var hash = new HashCode();
                    foreach (var s in snapshots)
                    {
                        if ((s.Active && !s.Complete) || s.Checking || s.BytesPerSecond > 0)
                            hasActive = true;
                        hash.Add(s.DownloadId, StringComparer.Ordinal);
                        hash.Add(s.Active);
                        hash.Add(s.Complete);
                        hash.Add(s.Checking);
                        hash.Add(s.CompletedSelectedBytes);
                        hash.Add(s.BytesPerSecond);
                        hash.Add(s.Peers);
                        hash.Add(s.Intent);
                        hash.Add(s.Failure?.Code, StringComparer.Ordinal);
                    }

                    if (hasActive)
                    {
                        var fp = hash.ToHashCode();
                        if (lastActiveFingerprint is { } prev && prev != fp)
                            Broadcast(new AppEvent("downloads"));
                        lastActiveFingerprint = fp;
                        await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken);
                    }
                    else
                    {
                        if (lastActiveFingerprint is not null)
                        {
                            lastActiveFingerprint = null;
                            Broadcast(new AppEvent("downloads"));
                        }
                        await wakeup.Reader.ReadAsync(stoppingToken);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
                catch (Exception ex)
                {
                    logger.LogDebug(ex, "SSE progress check skipped; waiting for next wakeup.");
                    lastActiveFingerprint = null;
                    await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}
