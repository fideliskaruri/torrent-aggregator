using System.Collections.Immutable;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;
using TorrentFlow.Domain;
using TorrentFlow.Library;
using TorrentFlow.Store;

var root=Path.GetFullPath(Path.Combine("artifacts","storage-recovery-20261201","fixture-"+Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(root);File.WriteAllText(Path.Combine(root,"AUDIT-ONLY"),"generated data only");
Console.WriteLine($"AUDIT_FIXTURE={root}");
var services=new ServiceCollection().AddLogging().AddStore(Path.Combine(root,"torrentflow.db"));
services.AddSingleton<IStorageStatus,StorageStatus>();
services.AddScoped<ILibraryPlacement>(sp=>new LibraryPlacement(sp.GetRequiredService<ILibraryRepository>(),sp.GetRequiredService<IStorageStatus>()));
await using var provider=services.BuildServiceProvider();await using var scope=provider.CreateAsyncScope();
await scope.ServiceProvider.GetRequiredService<StoreDatabase>().InitializeAsync(null,true);
var db=scope.ServiceProvider.GetRequiredService<TorrentFlowDbContext>();
var repo=scope.ServiceProvider.GetRequiredService<ILibraryRepository>();
var placement=scope.ServiceProvider.GetRequiredService<ILibraryPlacement>();
var now=DateTimeOffset.UtcNow;
var folder=Path.Combine(root,"drive");Directory.CreateDirectory(folder);
var serial=LibraryPaths.Volume(folder);
var row=new StorageRootRow{Id="drive",Path=folder,PhysicalKey=LibraryPaths.PhysicalKey(folder),Kinds=[LibraryKind.TV],LibraryFolders=new("Movies","TV","Anime","AnimeMovies"),VolumeSerial=serial,Priority=0,ReserveBytes=0,Enabled=true,Online=false,ReviewRequired=true,LastError="Check needed. 109 files are missing. Confirm the location after checking the drive.",CreatedAt=now,UpdatedAt=now,Version=1};
db.StorageRoots.Add(row);
db.Works.Add(new WorkRow{Id="work",WorkKey="generated",Kind=WorkKind.Series,Format=WorkFormat.Series,Genres=[],ReleasePrecision=DatePrecision.Unknown,CreatedAt=now,UpdatedAt=now,Version=1});
for(var i=0;i<25;i++) {var path=Path.Combine(folder,$"episode-{i}.mkv");if(i==0)File.WriteAllBytes(path,[1,2,3]);db.MediaFiles.Add(new MediaFileRow{Id=$"media-{i}",WorkId="work",RootId="drive",Path=path,PhysicalKey=LibraryPaths.PhysicalKey(path),Role=FileRole.Video,Bytes=3,MtimeUtc=now,Tracks=[],Origin=MediaOrigin.Imported,AddedAt=now,Status=FilePresence.Present,Version=1});}
StorageIdentity.WriteMarker(folder,row.Id,serial);await db.SaveChangesAsync();db.ChangeTracker.Clear();
var check=await placement.CheckRootAsync("drive",CancellationToken.None);
Console.WriteLine($"MATCHING_MARKER result: online={check.Root?.Online} review={check.Root?.ReviewRequired} error={check.Root?.LastError}");
var media=await repo.MediaAsync(null,CancellationToken.None);
Console.WriteLine($"inventory present={media.Count(x=>x.Status==FilePresence.Present)} missing={media.Count(x=>x.Status==FilePresence.Missing)} offline={media.Count(x=>x.Status==FilePresence.Offline)}");
if(check.Root?.Online!=true || check.Root.ReviewRequired || media.Count(x=>x.Status==FilePresence.Missing)!=24)throw new Exception("Matching drive with missing files failed to recover");
Console.WriteLine("PASS matching identity automatically online; missing inventory stays per-file");


if(media.Any(x=>x.MissingConfirmedAt is not null))throw new Exception("Recovery confirmed missing records");
var stored=check.Root!;
File.Delete(StorageIdentity.MarkerPath(folder));
var missing=await placement.CheckRootAsync("drive",CancellationToken.None);
if(missing.Root is not {Online:false,ReviewRequired:true} || File.Exists(StorageIdentity.MarkerPath(folder)))throw new Exception("Missing marker was accepted or recreated");
Console.WriteLine("PASS missing identity requires explicit confirmation; marker remains absent");
StorageIdentity.WriteMarker(folder,"different-root",serial);
var wrong=await placement.CheckRootAsync("drive",CancellationToken.None);
if(wrong.Root is not {Online:false,ReviewRequired:true})throw new Exception("Different root marker accepted");
Console.WriteLine("PASS different root marker remains blocked");
StorageIdentity.WriteMarker(folder,"drive",serial);
var again=await placement.CheckRootAsync("drive",CancellationToken.None);
if(again.Root is not {Online:true,ReviewRequired:false})throw new Exception("Known original marker did not clear stale review");
var stale=new LibraryRootConfiguration(again.Root.Priority,again.Root.ReserveBytes,again.Root.Enabled,again.Root.Kinds,again.Root.Version-1,ConfirmIdentity:true);
var conflict=await placement.ConfigureRootAsync("drive",stale,CancellationToken.None);
if(conflict.Failure is null || File.ReadAllText(StorageIdentity.MarkerPath(folder))!=StorageIdentity.MarkerContents("drive",serial))throw new Exception("Stale confirm changed identity");
Console.WriteLine("PASS original identity recovers automatically; stale confirmation does not rewrite marker");
StorageIdentity.WriteMarker(folder,"drive","different-volume");
var otherVolume=await placement.CheckRootAsync("drive",CancellationToken.None);
if(otherVolume.Root is not {Online:false,ReviewRequired:true})throw new Exception("Different volume marker accepted");
Console.WriteLine("PASS wrong volume marker blocked");

// A healthy drive with many missing files must stay online independently of any prior review latch.
var current=otherVolume.Root!;
StorageIdentity.WriteMarker(folder,"drive",serial);
var healthy=current with {Online=true,ReviewRequired=false,LastError=null,Version=current.Version+1};
if(!await repo.SaveRootAsync(healthy,current.Version,CancellationToken.None))throw new Exception("Fixture update conflicted");
var noLatch=await placement.CheckRootAsync("drive",CancellationToken.None);
if(noLatch.Root is not {Online:true,ReviewRequired:false})throw new Exception("Missing files falsely took a healthy disk offline");
Console.WriteLine("PASS more than 20 missing files do not take a previously healthy drive offline");
var legacyFolder=Path.Combine(root,"legacy");Directory.CreateDirectory(legacyFolder);
var legacy=noLatch.Root! with {Id="legacy",Path=legacyFolder,PhysicalKey=LibraryPaths.PhysicalKey(legacyFolder),VolumeSerial="",Online=false,ReviewRequired=false,Version=1};
if(!await repo.SaveRootAsync(legacy,null,CancellationToken.None))throw new Exception("Cannot seed legacy root");
var initialized=await placement.CheckRootAsync("legacy",CancellationToken.None);
if(initialized.Root is not {Online:true,ReviewRequired:false} || !StorageIdentity.MarkerMatches(legacyFolder,"legacy",LibraryPaths.Volume(legacyFolder)))throw new Exception("Legacy root initialization failed");
Console.WriteLine("PASS legacy root initializes only when identity was never recorded");
var saved=initialized.Root!;
var wrongSerial=saved with {VolumeSerial="12345678",Online=true,Version=saved.Version+1};
if(!await repo.SaveRootAsync(wrongSerial,saved.Version,CancellationToken.None))throw new Exception("Fixture conflict");
var mismatch=await placement.CheckRootAsync("legacy",CancellationToken.None);
if(mismatch.Root is not {Online:false,ReviewRequired:true})throw new Exception("Stored native volume mismatch accepted");
Console.WriteLine("PASS saved native-volume mismatch requires confirmation");
File.WriteAllText(StorageIdentity.MarkerPath(legacyFolder),"not valid identity");
var malformed=await placement.CheckRootAsync("legacy",CancellationToken.None);
if(malformed.Root is not {Online:false,ReviewRequired:true})throw new Exception("Malformed marker accepted");
Console.WriteLine("PASS malformed marker requires confirmation");

var restored=await placement.CheckRootAsync("drive",CancellationToken.None);
using(var held=new FileStream(StorageIdentity.MarkerPath(folder),FileMode.Open,FileAccess.ReadWrite,FileShare.None))
{
    var unreadable=await placement.CheckRootAsync("drive",CancellationToken.None);
    if(unreadable.Root is not {Online:false,ReviewRequired:false} || unreadable.Root.LastError?.Contains("offline")!=true)
        throw new Exception("Unreadable marker was incorrectly declared a replacement drive");
}
Console.WriteLine("PASS temporarily unreadable marker treated as offline and retryable");

// Force an optimistic-commit failure after initial version check, using only generated marker/DB.
var beforeConflict=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
var rejecting=System.Reflection.DispatchProxy.Create<ILibraryRepository, RejectRootSave>();
((RejectRootSave)(object)rejecting).Inner=repo;
var testPlacement=new LibraryPlacement(rejecting,scope.ServiceProvider.GetRequiredService<IStorageStatus>());
var input=new LibraryRootConfiguration(beforeConflict.Priority,beforeConflict.ReserveBytes,beforeConflict.Enabled,beforeConflict.Kinds,beforeConflict.Version,ConfirmIdentity:true);
var markerBeforeConflict=File.ReadAllText(StorageIdentity.MarkerPath(legacyFolder));
var blocked=await testPlacement.ConfigureRootAsync("legacy",input,CancellationToken.None);
var afterConflict=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
if(blocked.Failure?.Code!="RootConflict" || afterConflict.Version!=beforeConflict.Version)throw new Exception("Injected commit failure was not reported");
if(File.ReadAllText(StorageIdentity.MarkerPath(legacyFolder))!=markerBeforeConflict)throw new Exception("Losing initial confirmation CAS changed marker");
Console.WriteLine("PASS failed initial confirmation CAS leaves marker and stored version untouched");
var beforeWriteFailure=File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder));
using(var held=new FileStream(StorageIdentity.MarkerPath(legacyFolder),FileMode.Open,FileAccess.ReadWrite,FileShare.None))
{
    var writeFailure=await placement.ConfigureRootAsync("legacy",input,CancellationToken.None);
    var checkpoint=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
    if(writeFailure.Failure is null || checkpoint is not {Online:false,ReviewRequired:true} ||
        checkpoint.VolumeSerial != beforeConflict.VolumeSerial ||
        scope.ServiceProvider.GetRequiredService<IStorageStatus>().IsOnline(legacyFolder))
        throw new Exception("Marker write failure left storage usable");
}
if(!File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder)).SequenceEqual(beforeWriteFailure) || Directory.GetFiles(legacyFolder,".torrentflow-root.*.tmp").Length!=0)
    throw new Exception("Failed marker replacement modified old marker or left temporary file");
var retry=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
var confirmed=await placement.ConfigureRootAsync("legacy",input with {ExpectedVersion=retry.Version},CancellationToken.None);
if(confirmed.Root is not {Online:true,ReviewRequired:false} || !StorageIdentity.MarkerMatches(legacyFolder,"legacy",LibraryPaths.Volume(legacyFolder)))
    throw new Exception("Confirmation retry did not recover checkpoint");
Console.WriteLine("PASS failed marker write leaves offline review checkpoint; explicit retry restores identity");

// Make the legacy fixture the only priority-zero root for path-change guard testing.
var otherRoot=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="drive");
if(!await repo.SaveRootAsync(otherRoot with {Priority=1,Version=otherRoot.Version+1},otherRoot.Version,CancellationToken.None)) throw new Exception("Priority fixture conflict");

// Pause immediately after the checkpoint save and invoke the real guarded check.
var interleave=System.Reflection.DispatchProxy.Create<ILibraryRepository, CheckpointProxy>();
var hooks=(CheckpointProxy)(object)interleave; hooks.Inner=repo;
var interleavedPlacement=new LibraryPlacement(interleave,scope.ServiceProvider.GetRequiredService<IStorageStatus>());
hooks.AfterFirstSave=async () => {
    var cp=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
    var markerBefore=File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder));
    var removing=await placement.RemoveRootAsync("legacy",CancellationToken.None);
    var moving=await ((LibraryPlacement)placement).SetDownloadRootAsync(legacyFolder,null,CancellationToken.None);
    if(removing.Failure?.Code!="RootConflict" || moving.Failure?.Code!="RootConflict" ||
        !File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder)).SequenceEqual(markerBefore))
        throw new Exception("Live confirmation allowed removal/path marker change");
    var competing=await placement.CheckRootAsync("legacy",cp.Version,CancellationToken.None);
    var explicitCheck=await placement.CheckRootAsync("legacy",CancellationToken.None);
    var after=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
    if(competing.Failure?.Code!="RootConflict" || explicitCheck.Failure?.Code!="RootConflict" || after.Version!=cp.Version) throw new Exception("Live confirmation allowed watcher to consume checkpoint");
};
var beforeInterleave=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
var interleaveInput=input with {ExpectedVersion=beforeInterleave.Version};
var interleaveResult=await interleavedPlacement.ConfigureRootAsync("legacy",interleaveInput,CancellationToken.None);
if(interleaveResult.Root is not {Online:true,ReviewRequired:false} || hooks.Saves!=2) throw new Exception("Confirmation failed after guarded interleaving");
Console.WriteLine("PASS live confirmation rejects guarded/unversioned checks, removal and marker/path change");

// Reject only the final CAS; preserve checkpoint and retry using its new version.
var rejectFinal=System.Reflection.DispatchProxy.Create<ILibraryRepository, CheckpointProxy>();
var finalHooks=(CheckpointProxy)(object)rejectFinal; finalHooks.Inner=repo; finalHooks.RejectFinal=true;
var finalPlacement=new LibraryPlacement(rejectFinal,scope.ServiceProvider.GetRequiredService<IStorageStatus>());
var beforeFinal=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
var finalInput=input with {ExpectedVersion=beforeFinal.Version};
var finalFailure=await finalPlacement.ConfigureRootAsync("legacy",finalInput,CancellationToken.None);
var finalCheckpoint=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
if(finalFailure.Failure?.Code!="RootConflict" || finalCheckpoint is not {Online:false,ReviewRequired:true} || finalCheckpoint.VolumeSerial!=beforeFinal.VolumeSerial) throw new Exception("Final conflict did not retain offline prior identity");
var finalRetry=await placement.ConfigureRootAsync("legacy",finalInput with {ExpectedVersion=finalCheckpoint.Version},CancellationToken.None);
if(finalRetry.Root is not {Online:true,ReviewRequired:false}) throw new Exception("Final conflict retry failed");
Console.WriteLine("PASS final CAS conflict retains prior identity and explicit retry succeeds");

// Cancel immediately after checkpoint, then prove another guarded check can enter.
using(var cancel=new CancellationTokenSource()) {
    var cancelling=System.Reflection.DispatchProxy.Create<ILibraryRepository, CheckpointProxy>();
    var cancelHooks=(CheckpointProxy)(object)cancelling; cancelHooks.Inner=repo; cancelHooks.AfterFirstSave=()=>{cancel.Cancel(); return Task.CompletedTask;};
    var cancelPlacement=new LibraryPlacement(cancelling,scope.ServiceProvider.GetRequiredService<IStorageStatus>());
    var beforeCancel=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
    try { await cancelPlacement.ConfigureRootAsync("legacy",input with {ExpectedVersion=beforeCancel.Version},cancel.Token); throw new Exception("Expected cancellation"); }
    catch(OperationCanceledException) { }
    var cp=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
    if(cp.VolumeSerial!=beforeCancel.VolumeSerial || cp is not {Online:false,ReviewRequired:true}) throw new Exception("Cancellation damaged prior identity");
    var afterCancel=await placement.CheckRootAsync("legacy",cp.Version,CancellationToken.None);
    if(afterCancel.Root is not {Online:true,ReviewRequired:false}) throw new Exception("Cancellation leaked confirmation guard");
}
Console.WriteLine("PASS cancellation releases live guard and original identity automatically recovers");

// The other root writers use disposable folders only.
var rejectedDir=Path.Combine(root,"add-rejected"); Directory.CreateDirectory(rejectedDir);
var addInput=new LibraryRootInput(rejectedDir,[LibraryKind.TV],0,0);
var rootCount=(await repo.RootsAsync(CancellationToken.None)).Length;
var rejectedAdd=await testPlacement.AddRootAsync(addInput,CancellationToken.None);
if(rejectedAdd.Failure?.Code!="RootConflict" || File.Exists(StorageIdentity.MarkerPath(rejectedDir)) || (await repo.RootsAsync(CancellationToken.None)).Length!=rootCount)
    throw new Exception("Rejected initial add saved a root or touched marker");
Console.WriteLine("PASS rejected initial Add saves no root or marker");
var addedDir=Path.Combine(root,"add-success"); Directory.CreateDirectory(addedDir);
var added=await placement.AddRootAsync(addInput with {Path=addedDir},CancellationToken.None);
if(added.Root is not {Version:2, Online:true, ReviewRequired:false} || !StorageIdentity.MarkerMatches(addedDir,added.Root.Id,LibraryPaths.Volume(addedDir)))
    throw new Exception("Add did not finalize identity at version 2");
Console.WriteLine("PASS Add finalizes at version 2 with matching marker");
var failedAddDir=Path.Combine(root,"add-write-failure"); Directory.CreateDirectory(failedAddDir);
Directory.CreateDirectory(StorageIdentity.MarkerPath(failedAddDir));
var failedAdd=await placement.AddRootAsync(addInput with {Path=failedAddDir},CancellationToken.None);
var failedAddRoot=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Path==failedAddDir);
if(failedAdd.Failure?.Code!="RootNeedsConfirmation" || failedAdd.Failure.Message?.Contains("Location saved")!=true ||
    failedAddRoot is not {Version:1,Online:false,ReviewRequired:true}) throw new Exception("Failed Add lacked actionable saved-review result");
Directory.Delete(StorageIdentity.MarkerPath(failedAddDir));
var addRetry=await placement.ConfigureRootAsync(failedAddRoot.Id,new(failedAddRoot.Priority,failedAddRoot.ReserveBytes,failedAddRoot.Enabled,failedAddRoot.Kinds,failedAddRoot.Version,ConfirmIdentity:true),CancellationToken.None);
if(addRetry.Root is not {Online:true,ReviewRequired:false} || !StorageIdentity.MarkerMatches(failedAddDir,failedAddRoot.Id,LibraryPaths.Volume(failedAddDir))) throw new Exception("Failed Add retry did not recover");
Console.WriteLine("PASS failed Add leaves review row and explicit confirmation retries");
var oldSetBytes=File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder));
var primaryBefore=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
var rejectedSet=await testPlacement.SetDownloadRootAsync(legacyFolder,null,CancellationToken.None);
var primaryAfter=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="legacy");
if(rejectedSet.Failure?.Code!="RootConflict" || primaryAfter.Version!=primaryBefore.Version || !File.ReadAllBytes(StorageIdentity.MarkerPath(legacyFolder)).SequenceEqual(oldSetBytes))
    throw new Exception("Rejected Set modified existing identity");
var setResult=await ((LibraryPlacement)placement).SetDownloadRootAsync(legacyFolder,null,CancellationToken.None);
if(setResult.Root is not {Online:true,ReviewRequired:false} || setResult.Root.Version!=primaryBefore.Version+2) throw new Exception("Same-path Set failed");
Console.WriteLine("PASS rejected Set preserves marker and same-path Set succeeds");

var guardedRoot=(await repo.RootsAsync(CancellationToken.None)).Single(x=>x.Id=="drive");
var staleGuard=await placement.CheckRootAsync("drive",guardedRoot.Version-1,CancellationToken.None);
if(staleGuard.Root is not null || staleGuard.Failure?.Code!="RootConflict") throw new Exception("Stale guarded check was accepted");
var disabled=guardedRoot with { Enabled=false, Version=guardedRoot.Version+1 };
if(!await repo.SaveRootAsync(disabled,guardedRoot.Version,CancellationToken.None)) throw new Exception("Disable fixture conflict");
var disabledGuard=await placement.CheckRootAsync("drive",disabled.Version,CancellationToken.None);
if(disabledGuard.Root is not null || disabledGuard.Failure?.Code!="RootConflict") throw new Exception("Disabled guarded check was accepted");
Console.WriteLine("PASS guarded checks reject stale and disabled root before drive access");

public class RejectRootSave : System.Reflection.DispatchProxy
{
    public ILibraryRepository Inner {get;set;} = null!;
    protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args)
    {
        if(method?.Name == nameof(ILibraryRepository.SaveRootAsync))return Task.FromResult(false);
        return method!.Invoke(Inner,args);
    }
}

public class CheckpointProxy : System.Reflection.DispatchProxy
{
    public ILibraryRepository Inner {get;set;} = null!;
    public Func<Task>? AfterFirstSave {get;set;}
    public bool RejectFinal {get;set;}
    public int Saves {get;private set;}
    protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args)
    {
        if(method?.Name == nameof(ILibraryRepository.SaveRootAsync)) return Save(args!);
        return method!.Invoke(Inner,args);
    }
    private async Task<bool> Save(object?[] args)
    {
        Saves++;
        if(RejectFinal && Saves==2) return false;
        var saved=await Inner.SaveRootAsync((StorageRootRow)args[0]!, (long?)args[1], (CancellationToken)args[2]!);
        if(saved && Saves==1 && AfterFirstSave is not null) await AfterFirstSave();
        return saved;
    }
}
