using System.Collections.Immutable;
using Microsoft.Extensions.DependencyInjection;
using TorrentFlow.Domain;
using TorrentFlow.Library;

namespace TorrentFlow.Targets;

public sealed partial class TargetPipeline
{
    // Caller owns capacity before stateGate. SQL root+intent writes share one transaction.
    private async Task CommitDestinationAsync(TorrentFlow.Store.TargetStore store, ImmutableArray<RowWrite> writes,
        ManualDownloadDestination? destination, CancellationToken ct)
    {
        if (destination is null) { await CommitAsync(store, writes, [], ct); return; }
        var root = destination.Root;
        var markerCreated = false;
        var committed = false;
        try
        {
            Directory.CreateDirectory(destination.Directory);
            LibraryPaths.NoLinks(destination.Directory);
            if (LibraryPaths.Volume(destination.Directory) != root.VolumeSerial)
                throw new IOException("The destination drive changed before the download was accepted.");
            if (destination.NewRoot)
            {
                // CreateNew never overwrites another location's existing marker.
                await using var stream = new FileStream(StorageIdentity.MarkerPath(root.Path), FileMode.CreateNew,
                    FileAccess.Write, FileShare.None);
                markerCreated = true;
                await using var writer = new StreamWriter(stream);
                await writer.WriteAsync(StorageIdentity.MarkerContents(root.Id, root.VolumeSerial).AsMemory(), ct);
                await writer.FlushAsync(ct);
            }
            else ManualDownloadDestination.VerifyRoot(root);
            // A tiny owned probe checks writable access without reading or hashing payload files.
            var probe = Path.Combine(destination.Directory, ".torrentflow-write-" + Guid.NewGuid().ToString("N"));
            using (new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
            await CommitAsync(store, destination.NewRoot ? writes.Insert(0, new(root, null, null)) : writes, [], ct);
            committed = true;
            await using var scope = scopes.CreateAsyncScope();
            long? free = null;
            try { free = LibraryPaths.FreeBytes(root.Path); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException) { }
            scope.ServiceProvider.GetRequiredService<IStorageStatus>().Update(root.Path, true, free);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        { throw new ArgumentException("The destination could not be accepted. " + ex.Message, ex); }
        finally
        {
            if (!committed && markerCreated)
                try
                {
                    var contents = StorageIdentity.ReadMarker(root.Path);
                    if (contents is not null && StorageIdentity.MarkerContents(root.Id, root.VolumeSerial).StartsWith(contents, StringComparison.Ordinal))
                        File.Delete(StorageIdentity.MarkerPath(root.Path));
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
            // Never remove directories: an existing or concurrently populated folder belongs to the owner.
        }
    }
}
