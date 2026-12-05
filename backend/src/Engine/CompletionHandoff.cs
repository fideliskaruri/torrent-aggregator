using System.Collections.Immutable;
using TorrentFlow.Domain;

namespace TorrentFlow.Engine;

// Engine-owned completion proof. Eligibility is computed on the serialized engine loop when a download completes,
// before its manager is removed. Publication takes each lease exactly once; anything else falls back to the guarded verifier.
public sealed partial class MonoTorrentEngine
{
    private const int MaximumPendingHandoffs = 4;
    private LeasedPieceWriter? pieceWriter;
    private readonly IPayloadLeaseFactory? payloadLeases;
    private readonly Dictionary<string, PendingHandoff> handoffs = [];
    private readonly HashSet<string> resumeLoadedHashes = new(StringComparer.OrdinalIgnoreCase);

    private sealed record HandoffFile(string Path, long Length);
    private sealed class PendingHandoff(Dictionary<int, HandoffFile> files)
    {
        public Dictionary<int, HandoffFile> Files { get; } = files;
    }

    private static Dictionary<int, HandoffFile> SelectedHandoffFiles(Entry entry) =>
        SelectedFiles(entry).ToDictionary(index => index, index =>
        {
            var file = entry.Manager.Files[index];
            return new HandoffFile(Path.GetFullPath(file.FullPath), file.Length);
        });

    // Called before the manager is stopped: retention must already protect the leases from its writer closes.
    private void RetainForHandoff(Entry entry, out Dictionary<int, HandoffFile> files, out bool retained)
    {
        files = pieceWriter is null || !entry.Bound || entry.Probe ? [] : SelectedHandoffFiles(entry);
        retained = files.Count > 0 && handoffs.Count < MaximumPendingHandoffs &&
            pieceWriter!.Retain(files.Values.Select(file => file.Path));
    }

    // Evaluated after StopDownloadAsync has flushed the disk manager and every lease.
    private void RecordHandoff(Entry entry, Dictionary<int, HandoffFile> files, bool retained)
    {
        if (pieceWriter is null || files.Count == 0) return;
        var eligible = retained && !entry.FlushFailed && !entry.Probe && entry.Bound &&
            !resumeLoadedHashes.Contains(Hash(entry.Manager)) && SelectedComplete(entry) &&
            files.Values.All(file => pieceWriter.Continuous(file.Path));
        if (eligible) handoffs[entry.Id] = new PendingHandoff(files);
        else pieceWriter.ReleaseRetained(files.Values.Select(file => file.Path));
    }

    private void ReleaseHandoff(string downloadId)
    {
        if (!handoffs.Remove(downloadId, out var pending)) return;
        pieceWriter?.ReleaseRetained(pending.Files.Values.Select(file => file.Path));
    }

    public async Task<ImmutableDictionary<int, IPayloadLease>?> TakeVerifiedLeasesAsync(string downloadId,
        ImmutableArray<FileBinding> files, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            if (pieceWriter is null || !handoffs.TryGetValue(downloadId, out var pending)) return null;
            var wanted = files.Where(file => file.Selected).ToArray();
            var matches = wanted.Length > 0 && wanted.All(file => pending.Files.TryGetValue(file.FileIndex, out var held) &&
                StringComparer.OrdinalIgnoreCase.Equals(held.Path, Path.GetFullPath(file.AbsolutePath)));
            if (!matches)
            {
                ReleaseHandoff(downloadId);
                return null;
            }
            var taken = ImmutableDictionary.CreateBuilder<int, IPayloadLease>();
            foreach (var file in wanted)
            {
                var expected = pending.Files[file.FileIndex];
                var lease = pieceWriter.TakeLease(expected.Path);
                if (lease is null || lease.Length != expected.Length)
                {
                    lease?.Dispose();
                    foreach (var held in taken.Values) held.Dispose();
                    ReleaseHandoff(downloadId);
                    return null;
                }
                taken.Add(file.FileIndex, lease);
            }
            foreach (var index in taken.Keys) pending.Files.Remove(index);
            if (pending.Files.Count == 0) handoffs.Remove(downloadId);
            return taken.ToImmutable();
        }
        finally { gate.Release(); }
    }

    public async Task ReleaseVerifiedLeasesAsync(string downloadId, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try { ReleaseHandoff(downloadId); }
        finally { gate.Release(); }
    }

    private void ReleaseAllHandoffs()
    {
        foreach (var downloadId in handoffs.Keys.ToArray()) ReleaseHandoff(downloadId);
    }
}
