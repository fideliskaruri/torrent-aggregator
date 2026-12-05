using MonoTorrent;
using MonoTorrent.PieceWriter;
using ReusableTasks;
using TorrentFlow.Domain;

namespace TorrentFlow.Engine;

/// <summary>Bounded parallel disk I/O with per-file ordering and owned handle lifetime.</summary>
public sealed class LeasedPieceWriter : IPieceWriter
{
    private sealed class Slot(string path)
    {
        public string Path { get; } = path;
        public readonly SemaphoreSlim Order = new(1, 1);
        public readonly TaskCompletionSource<IPayloadLease> Ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource Closed = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public int Users;
        public bool Retained;
        public bool Closing;
        public long LastUsed = Environment.TickCount64;
    }
    private readonly IPayloadLeaseFactory leases;
    private readonly Action<string> refuseLinks;
    private readonly object sync = new();
    private readonly Dictionary<string, Slot> slots = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> interrupted = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> moving = new(StringComparer.OrdinalIgnoreCase);
    private readonly SemaphoreSlim diskOperations = new(8, 8);
    private TaskCompletionSource changed = NewSignal();
    private int maximumOpenFiles;
    private bool disposed;

    public LeasedPieceWriter(IPayloadLeaseFactory leases, Action<string> refuseLinks, int maximumOpenFiles)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(maximumOpenFiles);
        this.leases = leases; this.refuseLinks = refuseLinks; this.maximumOpenFiles = maximumOpenFiles;
    }
    public int MaximumOpenFiles { get { lock(sync) return maximumOpenFiles; } }
    public int OpenFiles { get { lock(sync) return slots.Count; } }
    private static TaskCompletionSource NewSignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);
    private void Pulse() { var old=changed; changed=NewSignal(); old.TrySetResult(); }

    public async ReusableTask CloseAsync(ITorrentManagerFile file)
    {
        ArgumentNullException.ThrowIfNull(file);
        Slot? slot;
        lock(sync)
        {
            var key=Normalize(file.FullPath);
            if(!slots.TryGetValue(key,out slot))return;
            if(slot.Retained)return;
            var limit=maximumOpenFiles==0?256:Math.Max(0,maximumOpenFiles-1);
            if(!slot.Closing && slot.Ready.Task.IsCompletedSuccessfully && file.Priority!=Priority.DoNotDownload &&
               file.BitField.AllTrue && !interrupted.Contains(key) && slots.Values.Count(s=>s.Retained)<limit)
            { slot.Retained=true; return; }
        }
        await CloseSlotAsync(slot).ConfigureAwait(false);
    }
    public async ReusableTask<bool> ExistsAsync(ITorrentManagerFile file)
    {
        ArgumentNullException.ThrowIfNull(file);
        await diskOperations.WaitAsync().ConfigureAwait(false);
        try { return await Task.Run(()=>{refuseLinks(file.FullPath);return File.Exists(file.FullPath);}).ConfigureAwait(false); }
        finally {diskOperations.Release();}
    }
    public async ReusableTask FlushAsync(ITorrentManagerFile file)
    {
        ArgumentNullException.ThrowIfNull(file);
        Slot? slot;
        lock(sync)
        {
            if(!slots.TryGetValue(Normalize(file.FullPath),out slot) || slot.Closing)return;
            slot.Users++;
        }
        try
        {
            await RunSlotAsync(slot, async lease=> { await Task.Run(lease.FlushWrites).ConfigureAwait(false); }).ConfigureAwait(false);
        }
        catch {lock(sync)interrupted.Add(slot.Path);throw;}
        finally {ReleaseUser(slot);}
    }
    public async ReusableTask MoveAsync(ITorrentManagerFile file,string newPath,bool overwrite)
    {
        ArgumentNullException.ThrowIfNull(file);
        var source=Normalize(file.FullPath);var destination=Normalize(newPath);
        if(StringComparer.OrdinalIgnoreCase.Equals(source,destination))return;
        while(true)
        {
            Task? wait=null;Slot? existing=null;
            lock(sync)
            {
                ObjectDisposedException.ThrowIf(disposed,this);
                if(moving.Contains(source)||moving.Contains(destination))wait=changed.Task;
                else {moving.Add(source);moving.Add(destination);slots.TryGetValue(source,out existing);}
            }
            if(wait is not null){await wait.ConfigureAwait(false);continue;}
            try
            {
                if(existing is not null)await CloseSlotAsync(existing).ConfigureAwait(false);
                await diskOperations.WaitAsync().ConfigureAwait(false);
                try
                {
                    await Task.Run(()=>{
                        refuseLinks(source);refuseLinks(destination);
                        // MonoTorrent uses MoveFile to bind a newly added manager to an existing partial.
                        // If the manager's old path is absent, preserve the existing destination unchanged.
                        if(!File.Exists(source))return;
                        if(File.Exists(destination)||Directory.Exists(destination))throw new IOException("An existing torrent destination was left untouched.");
                        Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                        using var owned=leases.Open(source,true);
                        owned.MoveTo(destination);
                    }).ConfigureAwait(false);
                }
                finally {diskOperations.Release();}
                lock(sync){interrupted.Add(source);interrupted.Add(destination);}
                return;
            }
            finally {lock(sync){moving.Remove(source);moving.Remove(destination);Pulse();}}
        }
    }
    public async ReusableTask<int> ReadAsync(ITorrentManagerFile file,long offset,Memory<byte> buffer)
    {
        ValidateRange(file,offset,buffer.Length);
        var slot=await AcquireAsync(file).ConfigureAwait(false);
        try
        {
            var total=0;
            await RunSlotAsync(slot,async lease=>{
                while(total<buffer.Length){var read=await RandomAccess.ReadAsync(lease.Handle,buffer[total..],offset+total).ConfigureAwait(false);if(read==0)break;total+=read;}
            }).ConfigureAwait(false);
            return total;
        }
        finally {ReleaseUser(slot);}
    }
    public async ReusableTask WriteAsync(ITorrentManagerFile file,long offset,ReadOnlyMemory<byte> buffer)
    {
        ValidateRange(file,offset,buffer.Length);
        var slot=await AcquireAsync(file).ConfigureAwait(false);
        try { await RunSlotAsync(slot,async lease=>await RandomAccess.WriteAsync(lease.Handle,buffer,offset).ConfigureAwait(false)).ConfigureAwait(false); }
        finally {ReleaseUser(slot);}
    }
    private async Task RunSlotAsync(Slot slot,Func<IPayloadLease,Task> action)
    {
        var lease=await slot.Ready.Task.ConfigureAwait(false);
        // Waiters for one file do not occupy the shared disk budget.
        await slot.Order.WaitAsync().ConfigureAwait(false);
        try
        {
            await diskOperations.WaitAsync().ConfigureAwait(false);
            try {await action(lease).ConfigureAwait(false);}
            finally {diskOperations.Release();}
        }
        finally {slot.Order.Release();}
    }
    private async Task<Slot> AcquireAsync(ITorrentManagerFile file)
    {
        var key=Normalize(file.FullPath);
        while(true)
        {
            Slot? slot=null,evict=null;Task? wait=null;bool opening=false;
            lock(sync)
            {
                ObjectDisposedException.ThrowIf(disposed,this);
                if(moving.Contains(key))wait=changed.Task;
                else if(slots.TryGetValue(key,out slot))
                {
                    if(slot.Closing){slot=null;wait=changed.Task;}
                    else {slot.Users++;slot.LastUsed=Environment.TickCount64;}
                }
                else if(maximumOpenFiles>0 && slots.Count>=maximumOpenFiles)
                {
                    evict=slots.Values.Where(s=>!s.Retained&&!s.Closing&&s.Users==0).OrderBy(s=>s.LastUsed).FirstOrDefault();
                    if(evict is null)wait=changed.Task;
                    else evict.Closing=true;
                }
                else {slot=new Slot(key){Users=1};slots.Add(key,slot);opening=true;}
            }
            if(wait is not null){await wait.ConfigureAwait(false);continue;}
            if(evict is not null){await FinishCloseAsync(evict).ConfigureAwait(false);continue;}
            if(opening)
            {
                try
                {
                    await diskOperations.WaitAsync().ConfigureAwait(false);
                    IPayloadLease opened;
                    try
                    {
                        opened=await Task.Run(()=>{
                            refuseLinks(key);Directory.CreateDirectory(Path.GetDirectoryName(key)!);
                            var lease=leases.Open(key,true);
                            try {
                                if(lease.Length==0 && file.Length>0)RandomAccess.SetLength(lease.Handle,file.Length);
                                // Existing partials (including sparse boundary fragments) may be shorter.
                                // Preserve their bytes and let later writes extend them; never truncate an oversized object.
                                else if(lease.Length>file.Length)throw new IOException("The reserved torrent file has an unexpected length.");
                                return lease;
                            } catch {lease.Dispose();throw;}
                        }).ConfigureAwait(false);
                    }
                    finally {diskOperations.Release();}
                    slot!.Ready.TrySetResult(opened);
                }
                catch(Exception ex)
                {
                    slot!.Ready.TrySetException(ex);
                    lock(sync){slot.Users--;slot.Closing=true;interrupted.Add(key);Pulse();}
                    await FinishCloseAsync(slot).ConfigureAwait(false);
                    throw;
                }
            }
            return slot!;
        }
    }
    private void ReleaseUser(Slot slot){lock(sync){slot.Users--;slot.LastUsed=Environment.TickCount64;Pulse();}}
    private async Task CloseSlotAsync(Slot slot)
    {
        bool owner;
        lock(sync)
        {
            // A publication may have taken this slot after a caller took a snapshot.
            // Once transferred, only that caller can dispose its handle.
            if(!slots.TryGetValue(slot.Path,out var current) || !ReferenceEquals(current,slot))return;
            owner=!slot.Closing;if(owner)slot.Closing=true;
        }
        if(owner)await FinishCloseAsync(slot).ConfigureAwait(false);
        else await slot.Closed.Task.ConfigureAwait(false);
    }
    private async Task FinishCloseAsync(Slot slot)
    {
        while(true)
        {
            Task? wait;
            lock(sync){wait=slot.Users==0?null:changed.Task;}
            if(wait is null)break;
            await wait.ConfigureAwait(false);
        }
        try
        {
            IPayloadLease? lease=null;
            try {lease=await slot.Ready.Task.ConfigureAwait(false);}catch { }
            if(lease is not null){await diskOperations.WaitAsync().ConfigureAwait(false);try{await Task.Run(lease.Dispose).ConfigureAwait(false);}finally{diskOperations.Release();}}
        }
        finally
        {
            lock(sync){if(slots.TryGetValue(slot.Path,out var existing)&&ReferenceEquals(existing,slot))slots.Remove(slot.Path);interrupted.Add(slot.Path);Pulse();}
            slot.Closed.TrySetResult();
        }
    }
    public async ReusableTask SetMaximumOpenFilesAsync(int value)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(value);
        lock(sync){maximumOpenFiles=value;Pulse();}
        while(true)
        {
            Slot? oldest;Task? wait=null;
            lock(sync)
            {
                if(value==0||slots.Count<=value)return;
                oldest=slots.Values.Where(s=>!s.Closing).OrderBy(s=>s.Retained).ThenBy(s=>s.LastUsed).FirstOrDefault();
                if(oldest is null)wait=changed.Task;
            }
            if(wait is not null){await wait.ConfigureAwait(false);continue;}
            await CloseSlotAsync(oldest!).ConfigureAwait(false);
        }
    }
    public bool Retain(IEnumerable<string> paths)
    {
        lock(sync)
        {
            if(disposed)return false;
            var keys=paths.Select(Normalize).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            if(keys.Any(key=>!slots.TryGetValue(key,out var s)||s.Closing||!s.Ready.Task.IsCompletedSuccessfully||interrupted.Contains(key)))return false;
            var count=slots.Count(p=>p.Value.Retained||keys.Contains(p.Key,StringComparer.OrdinalIgnoreCase));
            if(maximumOpenFiles>0&&count>=maximumOpenFiles)return false;
            foreach(var key in keys)slots[key].Retained=true;
            return true;
        }
    }
    public bool Continuous(string path){lock(sync){var key=Normalize(path);return slots.TryGetValue(key,out var s)&&!s.Closing&&s.Ready.Task.IsCompletedSuccessfully&&!interrupted.Contains(key);}}
    public IPayloadLease? TakeLease(string path)
    {
        lock(sync)
        {
            var key=Normalize(path);
            if(disposed||!slots.TryGetValue(key,out var s)||s.Closing||!s.Retained||s.Users!=0||!s.Ready.Task.IsCompletedSuccessfully||interrupted.Contains(key))return null;
            slots.Remove(key);Pulse();return s.Ready.Task.Result;
        }
    }
    public void ReleaseRetained(IEnumerable<string> paths)
    {
        Slot[] closing;
        lock(sync)closing=paths.Select(Normalize).Distinct(StringComparer.OrdinalIgnoreCase).Where(slots.ContainsKey).Select(k=>slots[k]).Where(s=>s.Retained).ToArray();
        Task.WhenAll(closing.Select(CloseSlotAsync)).GetAwaiter().GetResult();
    }
    public void Forget(IEnumerable<string> paths){lock(sync)foreach(var key in paths.Select(Normalize))if(!slots.ContainsKey(key))interrupted.Remove(key);}
    public void Dispose()
    {
        Slot[] all;lock(sync){if(disposed)return;disposed=true;all=slots.Values.ToArray();Pulse();}
        Task.WhenAll(all.Select(CloseSlotAsync)).GetAwaiter().GetResult();
        WaitForMovesAsync().GetAwaiter().GetResult();
        lock(sync)interrupted.Clear();
    }
    private async Task WaitForMovesAsync()
    {
        while(true)
        {
            Task? wait;lock(sync)wait=moving.Count==0?null:changed.Task;
            if(wait is null)return;
            await wait.ConfigureAwait(false);
        }
    }
    private static void ValidateRange(ITorrentManagerFile file,long offset,int count)
    {ArgumentNullException.ThrowIfNull(file);if(offset<0||offset>file.Length||count>file.Length-offset)throw new ArgumentOutOfRangeException(nameof(offset));}
    private static string Normalize(string path)=>Path.GetFullPath(path);
}
