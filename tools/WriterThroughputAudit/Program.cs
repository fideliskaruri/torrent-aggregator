using System.Collections.Concurrent;
using System.Diagnostics;
using System.Reflection;
using MonoTorrent;
using MonoTorrent.PieceWriter;
using TorrentFlow.Engine;
using TorrentFlow.Library;

var root=Path.GetFullPath(Path.Combine("artifacts","terra-writer-throughput",Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(root);File.WriteAllText(Path.Combine(root,"AUDIT-ONLY"),"Generated only");
try {
    using var sync=new Loop();
    var data=new byte[65536];new Random(1234).NextBytes(data);
    foreach(var pair in new[]{("stock",0),("lease",0),("lease",1),("stock",1),("stock",2),("lease",2)}) {
        var folder=Path.Combine(root,pair.Item1);Directory.CreateDirectory(folder);
        var files=Enumerable.Range(0,8).Select(i=>Fixture(Path.Combine(folder,$"file-{i}.bin"))).ToArray();
        var watch=Stopwatch.StartNew();
        double writeMs=0,flushMs=0;
        await sync.Run(async ()=> {
            using IPieceWriter writer=pair.Item1=="stock" ? new DiskWriter(128) : new LeasedPieceWriter(new PayloadLeaseFactory(),LibraryPaths.NoLinks,128);
            var writeWatch=Stopwatch.StartNew();
            for(var block=0;block<256;block++) {
                var pending=new Task[files.Length];
                for(var i=0;i<files.Length;i++) pending[i]=writer.WriteAsync(files[i],block*65536L,data).AsTask();
                await Task.WhenAll(pending);
            }
            writeMs=writeWatch.Elapsed.TotalMilliseconds;
            var flushWatch=Stopwatch.StartNew();
            foreach(var file in files) await writer.FlushAsync(file);
            flushMs=flushWatch.Elapsed.TotalMilliseconds;
        });
        watch.Stop();
        foreach(var file in files) using(var input=File.OpenRead(file.FullPath)) {
            var buffer=new byte[data.Length];for(var b=0;b<256;b++) {input.ReadExactly(buffer);if(!buffer.AsSpan().SequenceEqual(data))throw new Exception("Output mismatch");}
        }
        Console.WriteLine($"{pair.Item1} iteration={pair.Item2} bytes={8L*256*65536} writeMs={writeMs:F1} flushMs={flushMs:F1} totalMs={watch.Elapsed.TotalMilliseconds:F1} verified=true");
    }
} finally {Directory.Delete(root,true);}

static ITorrentManagerFile Fixture(string path){var f=DispatchProxy.Create<ITorrentManagerFile,Proxy>();((Proxy)(object)f).Path=path;return f;}
public class Proxy:DispatchProxy {
    public string Path{get;set;}="";
    protected override object? Invoke(MethodInfo? m,object?[]? a)=>m?.Name switch {"get_FullPath"=>Path,"get_Length"=>16L*1024*1024,"get_Priority"=>Priority.Normal,"get_BitField"=>(ReadOnlyBitField)new BitField(1),_=>throw new NotSupportedException(m?.Name)};
}
public sealed class Loop:SynchronizationContext,IDisposable {
    private readonly BlockingCollection<(SendOrPostCallback,object?)> queue=new();
    private readonly Thread thread;
    public Loop(){thread=new Thread(()=>{SetSynchronizationContext(this);foreach(var (cb,state) in queue.GetConsumingEnumerable())cb(state);}){IsBackground=true};thread.Start();}
    public override void Post(SendOrPostCallback callback,object? state)=>queue.Add((callback,state));
    public Task Run(Func<Task> action){var done=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);Post(async _=>{try{await action();done.SetResult();}catch(Exception ex){done.SetException(ex);}},null);return done.Task;}
    public void Dispose(){queue.CompleteAdding();thread.Join();queue.Dispose();}
}
