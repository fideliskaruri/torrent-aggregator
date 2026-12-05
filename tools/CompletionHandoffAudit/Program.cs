using System.Reflection;
using MonoTorrent;
using TorrentFlow.Engine;
using TorrentFlow.Library;

var root = Path.GetFullPath(Path.Combine("artifacts", "completion-writer", Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(root);
File.WriteAllText(Path.Combine(root, "AUDIT-ONLY"), "Generated only");
var passed = 0;
try
{
    using (var writer = new LeasedPieceWriter(new PayloadLeaseFactory(), LibraryPaths.NoLinks, 0))
    {
        var file = Fixture("unlimited-a"); var other = Fixture("unlimited-b");
        await writer.WriteAsync(file, 0, new byte[] { 1, 2, 3 });
        await writer.WriteAsync(other, 0, new byte[] { 4, 5, 6 });
        Expect(writer.OpenFiles == 2, "zero must mean unlimited");
        var output = new byte[3];
        Expect(await writer.ReadAsync(file, 0, output) == 3 && output.SequenceEqual(new byte[]{1,2,3}), "read/write mismatch");
        await writer.FlushAsync(file);
        try { using var external = File.Open(file.FullPath, FileMode.Open, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete); throw new Exception("external writer opened"); }
        catch (IOException) { }
        try { File.Move(file.FullPath, file.FullPath + ".foreign"); throw new Exception("external rename allowed"); }
        catch (IOException) { }
        Expect(writer.Retain([file.FullPath]), "retention failed");
        await writer.CloseAsync(file);
        Expect(writer.Continuous(file.FullPath), "engine close lost retained handle");
        using var lease = writer.TakeLease(file.FullPath) ?? throw new Exception("handoff missing");
        Expect(writer.TakeLease(file.FullPath) is null, "handoff consumed twice");
        var identity = lease.Identity;
        lease.MoveTo(file.FullPath + ".final");
        Expect(identity == lease.Identity && File.Exists(lease.Path), "rename changed ownership");
        Expect(writer.OpenFiles == 1, "transferred handle remained in writer");
        Console.WriteLine("PASS real I/O, unlimited bound, denied external writes/rename, retained close, single consumption, native rename identity"); passed++;
    }
    using (var writer = new LeasedPieceWriter(new PayloadLeaseFactory(), LibraryPaths.NoLinks, 1))
    {
        var a = Fixture("bounded-a");var b=Fixture("bounded-b");
        await writer.WriteAsync(a,0,new byte[]{1});
        Expect(!writer.Retain([a.FullPath]), "retention must reserve active I/O capacity");
        await writer.WriteAsync(b,0,new byte[]{2});
        Expect(writer.OpenFiles == 1 && !writer.Continuous(a.FullPath), "eviction did not invalidate proof");
        await writer.WriteAsync(a,0,new byte[]{3});
        Expect(!writer.Continuous(a.FullPath), "reopen rehabilitated old proof");
        Console.WriteLine("PASS bounded eviction, no retained overflow, no continuity reset");passed++;
    }
    using (var writer = new LeasedPieceWriter(new PayloadLeaseFactory(), LibraryPaths.NoLinks, 0))
    {
        var files=Enumerable.Range(0,8).Select(i=>Fixture("race-"+i)).ToArray();
        var operations=Enumerable.Range(0,100).Select(async i=>
        {
            var f=files[i%files.Length];
            await writer.WriteAsync(f,0,new byte[]{(byte)i});
            await writer.CloseAsync(f);
        });
        await Task.WhenAll(operations);
        foreach(var f in files) await writer.WriteAsync(f,0,new byte[]{1});
        await writer.SetMaximumOpenFilesAsync(2);
        Expect(writer.OpenFiles <= 2, "lowered limit not enforced");
        Console.WriteLine("PASS concurrent write/close lifetime, lowering cap");passed++;
    }
    using (var writer = new LeasedPieceWriter(new PayloadLeaseFactory(), LibraryPaths.NoLinks, 0))
    {
        var file=Fixture("wrong-length");File.WriteAllBytes(file.FullPath,Enumerable.Repeat((byte)7,4097).ToArray());
        try { await writer.WriteAsync(file,0,new byte[]{1});throw new Exception("unexpected length accepted"); }
        catch(IOException){}
        Expect(File.ReadAllBytes(file.FullPath).SequenceEqual(Enumerable.Repeat((byte)7,4097)),"unexpected file truncated");
        Console.WriteLine("PASS unexpected file size preserved");passed++;
    }
    {
        var factory=new BlockingFlushFactory();
        using var writer=new LeasedPieceWriter(factory,LibraryPaths.NoLinks,0);
        var a=Fixture("blocking-flush-a");var b=Fixture("blocking-flush-b");
        await writer.WriteAsync(a,0,new byte[]{1});await writer.WriteAsync(b,0,new byte[]{2});
        var flushing=writer.FlushAsync(a).AsTask();
        if(!factory.Entered.Wait(TimeSpan.FromSeconds(5)))throw new Exception("Injected flush did not start");
        var waiters=Enumerable.Range(0,12).Select(i=>writer.WriteAsync(a,i,new byte[]{(byte)i}).AsTask()).ToArray();
        var timer=System.Diagnostics.Stopwatch.StartNew();
        var unrelated=writer.WriteAsync(b,1,new byte[]{3}).AsTask();
        var completed=await Task.WhenAny(unrelated,Task.Delay(1000))==unrelated;
        factory.Release.Set();await flushing;await unrelated;await Task.WhenAll(waiters);
        Expect(completed,"Blocked file or its twelve waiters starved a healthy file");
        Console.WriteLine($"PASS blocked flush with 12 same-file waiters: healthy file B completedWithin1s={completed}, elapsedMs={timer.ElapsedMilliseconds}");passed++;
    }
    {
        var factory=new BlockingFlushFactory();
        using var writer=new LeasedPieceWriter(factory,LibraryPaths.NoLinks,0);
        var a=Fixture("close-inflight");await writer.WriteAsync(a,0,new byte[]{1});
        var flushing=writer.FlushAsync(a).AsTask();
        if(!factory.Entered.Wait(TimeSpan.FromSeconds(5)))throw new Exception("Injected flush did not start");
        var closing=writer.CloseAsync(a).AsTask();
        var reopening=writer.WriteAsync(a,1,new byte[]{4}).AsTask();
        await Task.Delay(100);
        Expect(!closing.IsCompleted&&!reopening.IsCompleted,"Close/reopen raced an in-flight operation");
        factory.Release.Set();await Task.WhenAll(flushing,closing,reopening).WaitAsync(TimeSpan.FromSeconds(5));
        Expect(!writer.Continuous(a.FullPath),"Close/reopen restored stale integrity proof");
        Console.WriteLine("PASS close waits for in-flight I/O and same-path reacquire waits for old native handle");passed++;
    }
    {
        var factory=new BlockingFlushFactory();
        using var writer=new LeasedPieceWriter(factory,LibraryPaths.NoLinks,1);
        var a=Fixture("cap-inflight-a");var b=Fixture("cap-inflight-b");
        await writer.WriteAsync(a,0,new byte[]{1});var flushing=writer.FlushAsync(a).AsTask();
        if(!factory.Entered.Wait(TimeSpan.FromSeconds(5)))throw new Exception("Injected flush did not start");
        var pending=writer.WriteAsync(b,0,new byte[]{2}).AsTask();await Task.Delay(100);
        Expect(!pending.IsCompleted && writer.OpenFiles==1,"Handle cap exceeded while an operation was in flight");
        factory.Release.Set();await Task.WhenAll(flushing,pending).WaitAsync(TimeSpan.FromSeconds(5));
        Expect(writer.OpenFiles==1,"Eviction failed after in-flight I/O drained");
        Console.WriteLine("PASS bounded eviction waits for in-flight I/O before opening another file");passed++;
    }
    using (var writer=new LeasedPieceWriter(new PayloadLeaseFactory(),LibraryPaths.NoLinks,0))
    {
        var file=Fixture("short-existing-partial");File.WriteAllBytes(file.FullPath,new byte[]{7,8});
        await writer.WriteAsync(file,2,new byte[]{9});await writer.CloseAsync(file);
        var actual=File.ReadAllBytes(file.FullPath);
        Expect(actual[0]==7 && actual[1]==8 && actual[2]==9,"Short existing partial was damaged");
        Console.WriteLine("PASS shorter existing partial preserves original bytes and accepts later writes");passed++;
    }
    using (var writer=new LeasedPieceWriter(new PayloadLeaseFactory(),LibraryPaths.NoLinks,0))
    {
        var missing=Fixture("missing-old-path");var destination=Path.Combine(root,"existing-destination.bin");
        File.WriteAllBytes(destination,new byte[]{3,4,5});
        await writer.MoveAsync(missing,destination,false);
        Expect(File.ReadAllBytes(destination).SequenceEqual(new byte[]{3,4,5}),"Absent source changed existing destination");
        var existing=Fixture("existing-old-path");await writer.WriteAsync(existing,0,new byte[]{9});
        try {await writer.MoveAsync(existing,destination,false);throw new Exception("Existing destination overwritten");}catch(IOException){}
        Expect(File.ReadAllBytes(destination).SequenceEqual(new byte[]{3,4,5}),"Destination overwritten");
        Console.WriteLine("PASS absent-source move preserves existing recovery destination; real source cannot overwrite");passed++;
    }
    for(var iteration=0;iteration<60;iteration++)
    {
        using var writer=new LeasedPieceWriter(new PayloadLeaseFactory(),LibraryPaths.NoLinks,0);
        var file=Fixture("transfer-release-"+iteration);await writer.WriteAsync(file,0,new byte[]{1});
        Expect(writer.Retain([file.FullPath]),"Could not retain for release race");
        using var start=new ManualResetEventSlim();
        var release=Task.Run(()=>{start.Wait();writer.ReleaseRetained([file.FullPath]);});
        var transfer=Task.Run(()=>{start.Wait();return writer.TakeLease(file.FullPath);});
        start.Set();await Task.WhenAll(release,transfer).WaitAsync(TimeSpan.FromSeconds(5));
        if(transfer.Result is { } lease){Expect(!lease.Handle.IsClosed,"Release closed transferred lease");lease.Dispose();}
    }
    Console.WriteLine("PASS 60 release-versus-transfer races retain caller ownership");passed++;
    for(var iteration=0;iteration<60;iteration++)
    {
        using var writer=new LeasedPieceWriter(new PayloadLeaseFactory(),LibraryPaths.NoLinks,0);
        var a=Fixture("transfer-cap-a-"+iteration);var b=Fixture("transfer-cap-b-"+iteration);
        await writer.WriteAsync(a,0,new byte[]{1});await writer.WriteAsync(b,0,new byte[]{2});
        Expect(writer.Retain([a.FullPath,b.FullPath]),"Could not retain for cap race");
        using var start=new ManualResetEventSlim();
        var lower=Task.Run(async ()=>{start.Wait();await writer.SetMaximumOpenFilesAsync(1);});
        var transfer=Task.Run(()=>{start.Wait();return writer.TakeLease(a.FullPath);});
        start.Set();await Task.WhenAll(lower,transfer).WaitAsync(TimeSpan.FromSeconds(5));
        if(transfer.Result is { } lease){Expect(!lease.Handle.IsClosed,"Cap lowering closed transferred lease");lease.Dispose();}
        Expect(writer.OpenFiles<=1,"Lowered cap not enforced");
    }
    Console.WriteLine("PASS 60 cap-lowering-versus-transfer races retain caller ownership");passed++;
    using (var writer = new LeasedPieceWriter(new FailedFlushFactory(), LibraryPaths.NoLinks, 0))
    {
        var file=Fixture("flush-failure");await writer.WriteAsync(file,0,new byte[]{1});
        try { await writer.FlushAsync(file);throw new Exception("Injected flush failure swallowed"); }catch(IOException){}
        Expect(!writer.Continuous(file.FullPath) && !writer.Retain([file.FullPath]),"Failed flush still authorized completion proof");
        Console.WriteLine("PASS actual piece-writer flush failure invalidates handoff eligibility");passed++;
    }
    {
        var path=Path.Combine(root,"dispose.bin");File.WriteAllBytes(path,new byte[]{1});
        var lease=new PayloadFile(path);var handle=lease.Handle;lease.Dispose();
        Expect(handle.IsClosed,"payload native handle leaked after Dispose");
        var constructor=typeof(FileStream).GetConstructor([typeof(Microsoft.Win32.SafeHandles.SafeFileHandle),typeof(FileAccess),typeof(int),typeof(bool)])!;
        Expect(constructor.GetParameters()[3].Name == "isAsync","reviewed FileStream overload changed");
        Console.WriteLine("PASS native payload handle closed on Dispose; bool constructor parameter is isAsync, not ownsHandle");passed++;
    }
    Console.WriteLine($"Result: {passed} groups passed");
    return 0;
}
finally { Directory.Delete(root,true); }

ITorrentManagerFile Fixture(string name)
{
    var file=DispatchProxy.Create<ITorrentManagerFile, FileProxy>();
    ((FileProxy)(object)file).Path=Path.Combine(root,name+".bin");
    return file;
}
void Expect(bool condition,string message){if(!condition)throw new Exception(message);}
public class FileProxy:DispatchProxy
{
    public string Path {get;set;}="";
    protected override object? Invoke(MethodInfo? method, object?[]? args) => method?.Name switch
    {
        "get_FullPath" => Path,
        "get_Length" => 4096L,
        "get_BitField" => (ReadOnlyBitField)new BitField(1),
        "get_Priority" => Priority.Normal,
        _ => throw new NotSupportedException(method?.Name)
    };
}

sealed class FailedFlushFactory : TorrentFlow.Domain.IPayloadLeaseFactory
{
    public TorrentFlow.Domain.IPayloadLease Open(string path,bool writable) => new FailedFlushLease(new PayloadFile(path,writable));
}
sealed class FailedFlushLease(PayloadFile inner) : TorrentFlow.Domain.IPayloadLease
{
    public Microsoft.Win32.SafeHandles.SafeFileHandle Handle => inner.Handle;
    public FileStream Stream => inner.Stream;
    public string Identity => inner.Identity;
    public string Path => inner.Path;
    public long Length => inner.Length;
    public void MoveTo(string destination) => inner.MoveTo(destination);
    public void FlushWrites() => throw new IOException("Injected native flush failure");
    public Task<string> DigestAsync(CancellationToken ct) => inner.DigestAsync(ct);
    public void Dispose() => inner.Dispose();
}

sealed class BlockingFlushFactory: TorrentFlow.Domain.IPayloadLeaseFactory
{
    public ManualResetEventSlim Entered {get;}=new(false);
    public ManualResetEventSlim Release {get;}=new(false);
    public TorrentFlow.Domain.IPayloadLease Open(string path,bool writable)=>new BlockingFlushLease(new PayloadFile(path,writable),this);
}
sealed class BlockingFlushLease(PayloadFile inner,BlockingFlushFactory factory):TorrentFlow.Domain.IPayloadLease
{
    public Microsoft.Win32.SafeHandles.SafeFileHandle Handle=>inner.Handle;
    public FileStream Stream=>inner.Stream;
    public string Identity=>inner.Identity;
    public string Path=>inner.Path;
    public long Length=>inner.Length;
    public void MoveTo(string destination)=>inner.MoveTo(destination);
    public void FlushWrites(){factory.Entered.Set();if(!factory.Release.Wait(TimeSpan.FromSeconds(10)))throw new IOException("Flush audit timed out");inner.FlushWrites();}
    public Task<string> DigestAsync(CancellationToken ct)=>inner.DigestAsync(ct);
    public void Dispose()=>inner.Dispose();
}
