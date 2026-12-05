using System.Collections.Immutable;
using System.Diagnostics;
using System.Security.Cryptography;
using TorrentFlow.Domain;
using TorrentFlow.Library;

// Generated-only executable audit for DownloadFiling.DeletePayloadAsync ownership intent.
// Run from the repository root: dotnet run --project tools/DeletionOwnershipAudit
const long MiB = 1024 * 1024;
var artifacts = Path.GetFullPath("artifacts");
var root = Path.Combine(artifacts, "agent-delete", "fixtures", Guid.NewGuid().ToString("N"));
if (!root.StartsWith(artifacts + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
    throw new InvalidOperationException("Unsafe fixture root.");
Directory.CreateDirectory(root);
await File.WriteAllTextAsync(Path.Combine(root, "AUDIT-ONLY"), "Generated files only; no installed data or real media.");

var results = new List<string>();
var failures = 0;

string Folder(string name)
{
    var directory = Path.Combine(root, name);
    Directory.CreateDirectory(directory);
    return directory;
}

async Task Case(string name, Func<Task<string>> body)
{
    try { results.Add($"PASS {name}: {await body()}"); }
    catch (Exception ex) { failures++; results.Add($"FAIL {name}: {ex.GetType().Name}: {ex.Message}"); }
}

void Expect(bool condition, string message)
{
    if (!condition) throw new Exception(message);
}

async Task<(long Sha, double Ms, long IdentityOnly)> Delete(IReadOnlyList<Entry> entries, string folder, DeletionIntent intent)
{
    var (bindings, media, operations) = Build(entries);
    using var measurement = new DeletionMeasurement();
    var timer = Stopwatch.StartNew();
    await DownloadFiling.DeletePayloadAsync(bindings, folder, "audit", media, CancellationToken.None, operations, intent);
    timer.Stop();
    return (measurement.Counters.GetValueOrDefault("shaBytes"), timer.Elapsed.TotalMilliseconds,
        measurement.Counters.GetValueOrDefault("identityOnlyFiles"));
}

async Task<string> Refused<T>(Func<Task<T>> action)
{
    try { await action(); }
    catch (Exception ex) when (ex is IOException or ArgumentException) { return ex.GetType().Name; }
    throw new Exception("Expected refusal, but deletion completed.");
}

try {
await Case("512MiB explicit recorded identity deletes with zero payload digest bytes", async () =>
{
    var source = Path.Combine(Folder("s1-source"), "source.bin");
    WriteRandom(source, 512 * MiB);
    var digest = await DigestOf(source);
    var dir = Folder("s1-identity");
    var path = Path.Combine(dir, "payload.bin");
    File.Copy(source, path);
    var identity = IdentityOf(path);
    var (sha, ms, identityOnly) = await Delete([new Entry(path, 512 * MiB, digest, [identity])], dir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(path), "Explicit identity deletion left the payload.");
    Expect(sha == 0 && identityOnly == 1, $"Expected zero digest bytes, got {sha}.");
    return $"shaBytes={sha} identityOnlyFiles={identityOnly} elapsedMs={ms:F0}";
});

await Case("512MiB strict recorded identity still rereads the full payload", async () =>
{
    var source = Path.Combine(Folder("s1-source"), "source.bin");
    var digest = await DigestOf(source);
    var dir = Folder("s1-strict");
    var path = Path.Combine(dir, "payload.bin");
    File.Copy(source, path);
    var (sha, ms, _) = await Delete([new Entry(path, 512 * MiB, digest, [IdentityOf(path)])], dir, DeletionIntent.Strict);
    Expect(!File.Exists(path), "Strict deletion left the payload.");
    Expect(sha == 512 * MiB, $"Expected full digest, got {sha}.");
    return $"shaBytes={sha} elapsedMs={ms:F0}";
});

await Case("512MiB legacy record without receipt keeps full guarded digest on explicit delete", async () =>
{
    var source = Path.Combine(Folder("s1-source"), "source.bin");
    var digest = await DigestOf(source);
    var dir = Folder("s1-legacy");
    var path = Path.Combine(dir, "payload.bin");
    File.Copy(source, path);
    var (sha, ms, identityOnly) = await Delete([new Entry(path, 512 * MiB, digest, [])], dir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(path), "Legacy deletion left the payload.");
    Expect(sha == 512 * MiB && identityOnly == 0, $"Expected full digest, got {sha}.");
    return $"shaBytes={sha} identityOnlyFiles={identityOnly} elapsedMs={ms:F0}";
});

await Case("restored-mtime in-place edit: explicit deletes both, strict refuses and keeps both", async () =>
{
    var strictDir = Folder("s2-strict");
    var strictEntries = await TwoOwned(strictDir, 16 * MiB, MiB);
    EditInPlace(Path.Combine(strictDir, "a.bin"));
    var reason = await Refused(() => Delete(strictEntries, strictDir, DeletionIntent.Strict));
    Expect(File.Exists(Path.Combine(strictDir, "a.bin")) && File.Exists(Path.Combine(strictDir, "b.bin")),
        "Strict refusal removed a sibling.");

    var explicitDir = Folder("s2-explicit");
    var explicitEntries = await TwoOwned(explicitDir, 16 * MiB, MiB);
    EditInPlace(Path.Combine(explicitDir, "a.bin"));
    var (sha, _, identityOnly) = await Delete(explicitEntries, explicitDir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(Path.Combine(explicitDir, "a.bin")) && !File.Exists(Path.Combine(explicitDir, "b.bin")),
        "Explicit delete kept an edited owned file.");
    Expect(sha == 0 && identityOnly == 2, $"Expected identity-only for both files, got {sha}/{identityOnly}.");
    return $"strict={reason} explicit=removed shaBytes={sha} identityOnlyFiles={identityOnly}";
});

await Case("substituted object refused under explicit and strict, including identical bytes", async () =>
{
    var dir = Folder("s3-substitute");
    var a = Path.Combine(dir, "a.bin");
    var b = Path.Combine(dir, "b.bin");
    WriteRandom(a, MiB);
    WriteRandom(b, MiB);
    var originalIdentity = IdentityOf(a);
    var entries = new[] { new Entry(a, MiB, await DigestOf(a), [originalIdentity]),
        new Entry(b, MiB, await DigestOf(b), [IdentityOf(b)]) };
    var scratch = Path.Combine(Folder("s3-scratch"), "copy.bin");
    File.Copy(a, scratch, true);
    File.Delete(a);
    File.Copy(scratch, a);
    Expect(IdentityOf(a) != originalIdentity, "Fixture reused the original object identity; substitution untested.");
    var sameBytes = await Refused(() => Delete(entries, dir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(a) && File.Exists(b), "Refused identical-byte substitution removed a sibling.");
    var strictSame = await Refused(() => Delete(entries, dir, DeletionIntent.Strict));
    File.Delete(a);
    WriteRandom(a, MiB);
    var differentBytes = await Refused(() => Delete(entries, dir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(a) && File.Exists(b), "Refused different-byte substitution removed a sibling.");
    return $"sameBytes={sameBytes} strictSameBytes={strictSame} differentBytes={differentBytes}";
});

await Case("legacy and unauthenticated receipts fall back to full digest", async () =>
{
    var legacyDir = Folder("s4-legacy");
    var legacy = Path.Combine(legacyDir, "payload.bin");
    WriteRandom(legacy, 4 * MiB);
    var (sha, _, _) = await Delete([new Entry(legacy, 4 * MiB, await DigestOf(legacy), [])], legacyDir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(legacy) && sha == 4 * MiB, $"Legacy unchanged explicit delete did not hash fully ({sha}).");

    var editedDir = Folder("s4-edited-legacy");
    var edited = Path.Combine(editedDir, "payload.bin");
    WriteRandom(edited, 4 * MiB);
    var editedEntries = new[] { new Entry(edited, 4 * MiB, await DigestOf(edited), []) };
    EditInPlace(edited);
    var legacyRefused = await Refused(() => Delete(editedEntries, editedDir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(edited), "Edited legacy file was removed.");

    var sessionDir = Folder("s4-session");
    var session = Path.Combine(sessionDir, "payload.bin");
    WriteRandom(session, 4 * MiB);
    var sessionEntries = new[] { new Entry(session, 4 * MiB, await DigestOf(session), ["session:0123456789abcdef"]) };
    EditInPlace(session);
    var sessionRefused = await Refused(() => Delete(sessionEntries, sessionDir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(session), "Session-scoped identity authenticated an edited file.");

    var ambiguousDir = Folder("s4-ambiguous");
    var ambiguous = Path.Combine(ambiguousDir, "payload.bin");
    WriteRandom(ambiguous, 4 * MiB);
    var identity = IdentityOf(ambiguous);
    var ambiguousEntries = new[] { new Entry(ambiguous, 4 * MiB, await DigestOf(ambiguous),
        [identity, "win:0000000F:0000000000000001:00000000:00000002"]) };
    EditInPlace(ambiguous);
    var ambiguousRefused = await Refused(() => Delete(ambiguousEntries, ambiguousDir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(ambiguous), "Ambiguous receipts authenticated an edited file.");
    return $"legacyUnchangedShaBytes={sha} legacyEdited={legacyRefused} session={sessionRefused} ambiguous={ambiguousRefused}";
});

await Case("locked sibling keeps the whole explicit batch and retry settles it", async () =>
{
    var dir = Folder("s5-locked");
    var entries = await TwoOwned(dir, MiB, MiB);
    var a = Path.Combine(dir, "a.bin");
    var b = Path.Combine(dir, "b.bin");
    string reason;
    using (var locked = new FileStream(b, FileMode.Open, FileAccess.Read, FileShare.None))
        reason = await Refused(() => Delete(entries, dir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(a) && File.Exists(b), "A locked batch removed a sibling before validation finished.");
    await Delete(entries, dir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(a) && !File.Exists(b), "Retry did not settle the batch.");
    return $"locked={reason} retry=removed";
});

await Case("junction ancestor refused while sibling and linked target are preserved", async () =>
{
    if (!OperatingSystem.IsWindows()) return "SKIPPED non-Windows host";
    var dir = Folder("s6-junction");
    var real = Path.Combine(dir, "real");
    Directory.CreateDirectory(real);
    var payload = Path.Combine(real, "payload.bin");
    var sibling = Path.Combine(dir, "sibling.bin");
    WriteRandom(payload, MiB);
    WriteRandom(sibling, MiB);
    var link = Path.Combine(dir, "link");
    Junction(link, real);
    var linked = Path.Combine(link, "payload.bin");
    var entries = new[] { new Entry(sibling, MiB, await DigestOf(sibling), [IdentityOf(sibling)]),
        new Entry(linked, MiB, await DigestOf(payload), [IdentityOf(payload)]) };
    var reason = await Refused(() => Delete(entries, dir, DeletionIntent.OwnerExplicit));
    Expect(File.Exists(sibling) && File.Exists(payload), "Junction refusal removed a sibling or the linked target.");
    return $"refused={reason} siblingAndTargetKept=true";
});

await Case("missing owned file settles idempotently and survivors are removed in the same explicit batch", async () =>
{
    var dir = Folder("s7-missing");
    var present = Path.Combine(dir, "present.bin");
    WriteRandom(present, MiB);
    var missing = Path.Combine(dir, "gone.bin");
    var entries = new[] { new Entry(missing, MiB, null, []), new Entry(present, MiB, null, [IdentityOf(present)]) };
    var (sha, _, identityOnly) = await Delete(entries, dir, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(present), "Present sibling survived an explicit batch with a missing member.");
    await Delete([new Entry(missing, MiB, null, [])], dir, DeletionIntent.OwnerExplicit);
    return $"removed=present shaBytes={sha} identityOnlyFiles={identityOnly} retryMissing=ok";
});

await Case("unfinished receipt cannot authorize no-digest explicit deletion", async () =>
{
    var dir=Folder("receipt-state");var path=Path.Combine(dir,"payload.bin");WriteRandom(path,MiB);
    var identity=IdentityOf(path);
    foreach(var state in new[]{FileOperationState.Pending,FileOperationState.Verified}) {
        await Refused(()=>Delete([new Entry(path,MiB,null,[identity],state)],dir,DeletionIntent.OwnerExplicit));
        Expect(File.Exists(path),"Unfinished receipt authorized explicit deletion");
    }
    return "Pending and Verified rejected; file retained";
});

await Case("cancellation before unlink keeps all files and releases guards", async () =>
{
    var dir=Folder("cancelled");var paths=new[]{Path.Combine(dir,"a.bin"),Path.Combine(dir,"b.bin")};
    foreach(var path in paths)WriteRandom(path,MiB);
    var entries=paths.Select(path=>new Entry(path,MiB,null,[IdentityOf(path)])).ToArray();
    var (bindings,media,receipts)=Build(entries);using var cancelled=new CancellationTokenSource();cancelled.Cancel();
    try {await DownloadFiling.DeletePayloadAsync(bindings,dir,"audit",media,cancelled.Token,receipts,DeletionIntent.OwnerExplicit);throw new Exception("Cancellation was ignored");}
    catch(OperationCanceledException) { }
    foreach(var path in paths){Expect(File.Exists(path),"Cancellation removed a payload");using var writable=File.Open(path,FileMode.Open,FileAccess.ReadWrite,FileShare.None);}
    return "all retained; guards released";
});

await Case("mid-unlink failure is recoverable without deleting an unrelated sibling", async () =>
{
    var dir=Folder("mid-unlink");var paths=new[]{Path.Combine(dir,"a.bin"),Path.Combine(dir,"b.bin"),Path.Combine(dir,"c.bin")};
    foreach(var path in paths)WriteRandom(path,MiB);
    var survivor=Path.Combine(dir,"unselected.bin");WriteRandom(survivor,MiB);
    var entries=paths.Select(path=>new Entry(path,MiB,null,[IdentityOf(path)])).ToArray();
    File.SetAttributes(paths[1],FileAttributes.ReadOnly);
    try {
        await Refused(()=>Delete(entries,dir,DeletionIntent.OwnerExplicit));
        Expect(!File.Exists(paths[0]) && File.Exists(paths[1]) && File.Exists(paths[2]),"Fixture did not reach the expected mid-unlink failure");
    } finally {if(File.Exists(paths[1]))File.SetAttributes(paths[1],FileAttributes.Normal);}
    await Delete(entries,dir,DeletionIntent.OwnerExplicit);
    Expect(paths.All(path=>!File.Exists(path)) && File.Exists(survivor),"Retry deleted wrong files or failed to settle selected members");
    return "first removed before failure; retry settled remaining; unselected preserved";
});

await Case("typed torrent proof never permits identity-only automatic cleanup", async () =>
{
    var dir = Folder("typed-proof");
    var path = Path.Combine(dir, "payload.bin");
    WriteRandom(path, MiB);
    var (bindings, media, operations) = Build([new Entry(path, MiB, null, [IdentityOf(path)])]);
    operations = operations.Select(o => o with { VerificationKind = PayloadVerificationKinds.EngineOwnedPiecesV1 }).ToImmutableArray();
    var refused = await Refused(async () =>
    {
        await DownloadFiling.DeletePayloadAsync(bindings, dir, "audit", media, CancellationToken.None, operations);
        return true;
    });
    Expect(File.Exists(path), "Strict cleanup trusted a durable marker without verifying original pieces");
    await DownloadFiling.DeletePayloadAsync(bindings, dir, "audit", media, CancellationToken.None, operations, DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(path), "Explicit owner removal of the recorded object failed");
    return $"strict={refused}; explicit removal succeeds";
});

if(args.Contains("--large")) await Case("2GiB identity-backed deletion does not read the payload", async () =>
{
    var dir=Folder("large");var path=Path.Combine(dir,"payload.bin");WriteRandom(path,2048*MiB);
    var (sha,ms,identities)=await Delete([new Entry(path,2048*MiB,null,[IdentityOf(path)])],dir,DeletionIntent.OwnerExplicit);
    Expect(!File.Exists(path) && sha==0 && identities==1,"Large identity-backed file was reread or retained");
    return $"bytes={2048*MiB} shaBytes={sha} elapsedMs={ms:F0}";
});

foreach (var line in results) Console.WriteLine(line);
Console.WriteLine($"Result: {results.Count - failures} passed, {failures} failed.");
} finally {
var junctionLink = Path.Combine(root, "s6-junction", "link");
if (Directory.Exists(junctionLink)) Directory.Delete(junctionLink);
Directory.Delete(root, true);
}
return failures == 0 ? 0 : 1;

void WriteRandom(string path, long bytes)
{
    using var output = File.Create(path);
    var chunk = RandomNumberGenerator.GetBytes((int)MiB);
    for (long written = 0; written < bytes; written += chunk.Length)
        output.Write(chunk, 0, (int)Math.Min(chunk.Length, bytes - written));
}

async Task<string> DigestOf(string path)
{
    using var stream = File.OpenRead(path);
    return Convert.ToHexString(await SHA256.HashDataAsync(stream));
}

string IdentityOf(string path)
{
    using var held = new PayloadFile(path);
    return held.Identity;
}

void EditInPlace(string path)
{
    var stamp = File.GetLastWriteTimeUtc(path);
    using (var stream = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.Read))
    {
        stream.Position = 4096;
        var value = stream.ReadByte();
        stream.Position = 4096;
        stream.WriteByte((byte)(value ^ 0xFF));
    }
    File.SetLastWriteTimeUtc(path, stamp);
}

async Task<IReadOnlyList<Entry>> TwoOwned(string dir, long bytesA, long bytesB)
{
    var a = Path.Combine(dir, "a.bin");
    var b = Path.Combine(dir, "b.bin");
    WriteRandom(a, bytesA);
    WriteRandom(b, bytesB);
    return [new Entry(a, bytesA, await DigestOf(a), [IdentityOf(a)]),
        new Entry(b, bytesB, await DigestOf(b), [IdentityOf(b)])];
}

void Junction(string link, string target)
{
    var start = new ProcessStartInfo("cmd.exe") { UseShellExecute = false, CreateNoWindow = true };
    foreach (var argument in new[] { "/c", "mklink", "/J", link, target }) start.ArgumentList.Add(argument);
    using var process = Process.Start(start)!;
    process.WaitForExit();
    if (process.ExitCode != 0) throw new Exception("Junction fixture could not be created.");
}

static (ImmutableArray<DownloadFileRow> Bindings, ImmutableArray<MediaFileRow> Media, ImmutableArray<FileOperationRow> Operations)
    Build(IReadOnlyList<Entry> entries)
{
    var now = DateTimeOffset.UtcNow;
    var bindings = ImmutableArray.CreateBuilder<DownloadFileRow>();
    var media = ImmutableArray.CreateBuilder<MediaFileRow>();
    var operations = ImmutableArray.CreateBuilder<FileOperationRow>();
    for (var i = 0; i < entries.Count; i++)
    {
        var entry = entries[i];
        var mediaId = $"media-{i}";
        media.Add(new MediaFileRow
        {
            Id = mediaId, WorkId = "work-audit", Path = entry.Path, PhysicalKey = LibraryPaths.PhysicalKey(entry.Path),
            Role = FileRole.Video, Bytes = entry.Bytes, MtimeUtc = now, Tracks = [], Origin = MediaOrigin.Downloaded,
            DownloadId = "dl-audit", FileIndex = i, AddedAt = now, Status = FilePresence.Present,
            ContentDigest = entry.Digest, Version = 1,
        });
        bindings.Add(new DownloadFileRow
        {
            Id = $"binding-{i}", DownloadId = "dl-audit", FileIndex = i, Selected = false, FinalPath = entry.Path,
            PhysicalKey = LibraryPaths.PhysicalKey(entry.Path), MediaFileId = mediaId, Role = FileRole.Video,
            ExpectedBytes = entry.Bytes, EnginePath = entry.Path, Filed = true,
        });
        for (var r = 0; r < entry.Receipts.Length; r++)
            operations.Add(new FileOperationRow
            {
                Id = $"receipt-{i}-{r}", Kind = FileOperationKind.Rename, DownloadId = "dl-audit", MediaFileId = mediaId,
                SourcePath = entry.Path + ".partial", DestinationPath = entry.Path, State = entry.ReceiptState,
                DeleteSource = false, Attempts = 1, CreatedAt = now, UpdatedAt = now, SourceIdentity = entry.Receipts[r],
            });
    }
    return (bindings.ToImmutable(), media.ToImmutable(), operations.ToImmutable());
}

sealed record Entry(string Path, long Bytes, string? Digest, string[] Receipts,
    FileOperationState ReceiptState = FileOperationState.Done);
