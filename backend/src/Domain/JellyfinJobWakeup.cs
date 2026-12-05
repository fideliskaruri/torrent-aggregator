namespace TorrentFlow.Domain;

/// <summary>Best-effort hint after a durable job commit; persisted jobs remain the source of truth.</summary>
public interface IJellyfinJobWakeup
{
    void Signal();
    Task<bool> WaitAsync(TimeSpan timeout, CancellationToken cancellationToken);
}
