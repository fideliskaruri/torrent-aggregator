using System.Collections.Immutable;
using Microsoft.Extensions.DependencyInjection;
using TorrentFlow.Domain;
using TorrentFlow.Store;

namespace TorrentFlow.Requests;

public sealed class AutomationRepository(IServiceScopeFactory scopes)
{
    public async Task<ImmutableArray<T>> ReadAsync<T>(CancellationToken ct) where T : StoreRow
    {
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
        return [.. await store.ListAsync<T>(null, ct)];
    }

    public async Task SaveAsync(StoreRow row, long? version, CancellationToken ct) =>
        await CommitAsync([new(row, version, null)], [], ct);

    public async Task SaveAsync(ImmutableArray<RowWrite> writes, CancellationToken ct) =>
        await CommitAsync(writes, [], ct);

    private async Task CommitAsync(ImmutableArray<RowWrite> writes, ImmutableArray<RowDelete> deletes, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<TargetStore>();
        if (!await store.SaveAsync(writes, deletes, ct))
            throw new InvalidOperationException("This changed while you were saving. Refresh and try again.");
    }
}
