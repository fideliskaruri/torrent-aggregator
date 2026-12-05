using System.Threading.Channels;
using TorrentFlow.Domain;

namespace TorrentFlow.Store;

internal sealed class JellyfinJobWakeup : IJellyfinJobWakeup
{
    private readonly Channel<bool> signal = Channel.CreateBounded<bool>(new BoundedChannelOptions(1)
    {
        SingleReader = true,
        AllowSynchronousContinuations = false,
        FullMode = BoundedChannelFullMode.DropWrite,
    });

    public void Signal() => signal.Writer.TryWrite(true);

    public async Task<bool> WaitAsync(TimeSpan timeout, CancellationToken cancellationToken)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        deadline.CancelAfter(timeout);
        try { return await signal.Reader.ReadAsync(deadline.Token); }
        // Cancel the read itself at timeout, so an abandoned read cannot swallow a later hint.
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { return false; }
    }
}
