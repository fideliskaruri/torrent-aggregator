using System.Collections.Immutable;
using System.Reflection;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using TorrentFlow.Domain;
using TorrentFlow.Library;

var dir = Path.GetFullPath(Path.Combine("artifacts", "coordinator", "watch-recovery-20261205", Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(dir);
var now = DateTimeOffset.UtcNow;
StorageRootRow Make(string id, bool online) {
 var path=Path.Combine(dir,id); Directory.CreateDirectory(path); var serial=LibraryPaths.Volume(path); StorageIdentity.WriteMarker(path,id,serial);
 return new StorageRootRow { Id=id, Path=path, PhysicalKey=LibraryPaths.PhysicalKey(path), Kinds=[LibraryKind.TV], LibraryFolders=new("Movies","TV","Anime","AnimeMovies"), VolumeSerial=serial, Priority=0, ReserveBytes=0, Enabled=true, Online=online, ReviewRequired=!online, CreatedAt=now, UpdatedAt=now, Version=1 };
}
var a=Make("a",false); var b=Make("b",true);
var repo=DispatchProxy.Create<ILibraryRepository, Fake>(); ((Fake)(object)repo).Handler=(m,args)=>m.Name=="RootsAsync" ? Task.FromResult(ImmutableArray.Create(a,b)) : throw new Exception(m.Name);
var hold=new TaskCompletionSource<LibraryRootResult>(TaskCreationOptions.RunContinuationsAsynchronously);
var calls=0;
var disposed=0;
var status=new StorageStatus(); status.Update(b.Path,true,null);
var services=new ServiceCollection().AddSingleton(repo).AddScoped<ILibraryPlacement>(_ => {
 var placement=DispatchProxy.Create<ILibraryPlacement, Fake>();
 var fake=(Fake)(object)placement; fake.OnDispose=()=>Interlocked.Increment(ref disposed);
 fake.Handler=(m,args)=> { if(m.Name!="CheckRootAsync") throw new Exception(m.Name); Interlocked.Increment(ref calls); return hold.Task; };
 return placement;
}).AddSingleton<IStorageStatus>(status).BuildServiceProvider();
var type=Assembly.Load("TorrentFlow").GetType("TorrentFlow.Api.StorageWatcher")!;
var logger=typeof(NullLogger<>).MakeGenericType(type).GetField("Instance")!.GetValue(null);
var watcher=Activator.CreateInstance(type, services.GetRequiredService<IServiceScopeFactory>(), status, null, null, logger)!;
var poll=type.GetMethod("PollAsync",BindingFlags.NonPublic|BindingFlags.Instance)!;
var bBefore=status.Status(b.Path).CheckedAt;
var first=(Task)poll.Invoke(watcher,[CancellationToken.None])!;

var completed=await Task.WhenAny(first,Task.Delay(1000))==first;
if(!completed || status.Status(b.Path).CheckedAt<=bBefore) throw new Exception("Held A blocked healthy B");
await first;
for(var i=0;i<6;i++) await (Task)poll.Invoke(watcher,[CancellationToken.None])!;
if(calls!=1 || disposed!=0) throw new Exception($"Duplicate jobs or premature scope disposal: {calls}/{disposed}");
var old=a;
a=a with {Enabled=false, Version=3}; status.Update(a,false,null);
hold.SetResult(new LibraryRootResult(old with {Online=true,ReviewRequired=false,Version=2},null));
await Task.Delay(100);
await (Task)poll.Invoke(watcher,[CancellationToken.None])!;
status.Update(old with {Online=true,Version=2},true,1);
if(status.IsOnline(a.Path)) throw new Exception("Late recovery overrode disabled status");
var jobs=(System.Collections.IDictionary)type.GetField("recoveries",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(watcher)!;
if(jobs.Count!=0 || disposed!=1) throw new Exception($"Finished recovery scope not cleaned: {jobs.Count}/{disposed}");
var replacement=a with { Id="replacement", CreatedAt=a.CreatedAt.AddSeconds(1), Enabled=true, Version=1 };
status.Update(replacement,true,2);
status.Update(a,false,null);
if(!status.IsOnline(a.Path)) throw new Exception("Old root overrode replacement path status");
Console.WriteLine("PASS held A does not block B; six polls retain one job; disabled root rejects stale result and status; completed job cleaned; replacement status retained");
var legacy=Make("legacy-retry",false) with {VolumeSerial="", ReviewRequired=false};
File.Delete(StorageIdentity.MarkerPath(legacy.Path));
var legacyRepo=DispatchProxy.Create<ILibraryRepository, Fake>(); ((Fake)(object)legacyRepo).Handler=(m,args)=>m.Name=="RootsAsync" ? Task.FromResult(ImmutableArray.Create(legacy)) : throw new Exception(m.Name);
var attempts=0;
var legacyServices=new ServiceCollection().AddSingleton(legacyRepo).AddScoped<ILibraryPlacement>(_ => {
 var obj=DispatchProxy.Create<ILibraryPlacement, Fake>(); ((Fake)(object)obj).Handler=(m,args)=> { Interlocked.Increment(ref attempts); return Task.FromResult(new LibraryRootResult(null,null)); }; return obj;
}).BuildServiceProvider();
var legacyStatus=new StorageStatus(); legacyStatus.Update(legacy,false,null);
var legacyWatcher=Activator.CreateInstance(type,legacyServices.GetRequiredService<IServiceScopeFactory>(),legacyStatus,null,null,logger)!;
for(var i=0;i<8;i++) { await (Task)poll.Invoke(legacyWatcher,[CancellationToken.None])!; await Task.Delay(50); }
if(attempts<2) throw new Exception($"Legacy failed check did not retry: {attempts}");
Console.WriteLine("PASS failed legacy bootstrap is retried on later polls");
var removedRoot=Make("removed",false);
var included=true;
var removedRepo=DispatchProxy.Create<ILibraryRepository, Fake>(); ((Fake)(object)removedRepo).Handler=(m,args)=>m.Name=="RootsAsync" ? Task.FromResult(included ? ImmutableArray.Create(removedRoot) : ImmutableArray<StorageRootRow>.Empty) : throw new Exception(m.Name);
var fault=new TaskCompletionSource<LibraryRootResult>(TaskCreationOptions.RunContinuationsAsynchronously);
var removedDisposed=0;
var removedServices=new ServiceCollection().AddSingleton(removedRepo).AddScoped<ILibraryPlacement>(_ => {
 var obj=DispatchProxy.Create<ILibraryPlacement, Fake>(); var fake=(Fake)(object)obj; fake.OnDispose=()=>Interlocked.Increment(ref removedDisposed); fake.Handler=(m,args)=>fault.Task; return obj;
}).BuildServiceProvider();
var removedStatus=new StorageStatus();
var removedWatcher=Activator.CreateInstance(type,removedServices.GetRequiredService<IServiceScopeFactory>(),removedStatus,null,null,logger)!;
await (Task)poll.Invoke(removedWatcher,[CancellationToken.None])!;
included=false; fault.SetException(new IOException("generated failure")); await Task.Delay(100);
await (Task)poll.Invoke(removedWatcher,[CancellationToken.None])!;
var removedJobs=(System.Collections.IDictionary)type.GetField("recoveries",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(removedWatcher)!;
if(removedJobs.Count!=0 || removedDisposed!=1) throw new Exception("Removed faulted recovery or scope was not cleaned");
Console.WriteLine("PASS removed faulted recovery is observed and scoped service disposed");
public class Fake : DispatchProxy, IDisposable { public Func<MethodInfo,object?[]?,object?> Handler = null!; public Action? OnDispose; public void Dispose()=>OnDispose?.Invoke(); protected override object? Invoke(MethodInfo? method,object?[]? args)=>Handler(method!,args); }
