namespace TorrentFlow.Domain;

// Raw and library admissions share one database reservation budget. Retain this
// lease from the capacity read through durable binding writes, never payload hashing.
public sealed class CapacityReservationGate
{
    private readonly SemaphoreSlim gate = new(1, 1);

    public async ValueTask<IDisposable> EnterAsync(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        return new Lease(gate);
    }

    private sealed class Lease(SemaphoreSlim gate) : IDisposable
    {
        private SemaphoreSlim? owned = gate;
        public void Dispose() => Interlocked.Exchange(ref owned, null)?.Release();
    }
}
