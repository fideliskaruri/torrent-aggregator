using System.Collections.Immutable;

namespace TorrentFlow.Domain;
/// <summary>In: release or path name. Out: normalized parse/hash. Never: I/O, catalog lookup, ranking or state writes.</summary>
public interface IParser
{
    ParsedRelease Parse(string releaseName);
    string? NormalizeInfoHash(string hashOrMagnet);
}

/// <summary>In: work, targets, pool, ownership, blocks and parsed file metadata. Out: assignments and every rejection. Never: I/O, search, probe, add or persist.</summary>
public interface IPlan
{
    PlanShortlist Shortlist(PlanInput input);
    PlanResult Choose(PlanInput input);
}

/// <summary>In: provider identity/query and catalog refresh commands. Out: labelled work, seasons, dates and catalog rows. Never: torrents, guesses from release names or filesystem writes.</summary>
public interface IMetadata
{
    Task<MetadataResult> ResolveAsync(MetadataQuery query, CancellationToken cancellationToken);
    Task<MetadataResult> GetWorkAsync(string workId, bool refresh, CancellationToken cancellationToken);
    Task<CatalogResult> SearchAsync(CatalogQuery query, CancellationToken cancellationToken);
    Task<BrowseResult> BrowseAsync(BrowseQuery query, CancellationToken cancellationToken);
    Task<MetadataExtras?> ExtrasAsync(MetadataQuery query, int? season, CancellationToken cancellationToken);
    Task<BrowseRail?> RecommendAsync(ImmutableArray<string> seedWorkIds, CancellationToken cancellationToken);
    Task<MetadataResult> ChangeLinkAsync(LinkCommand command, CancellationToken cancellationToken);
    Task RefreshAsync(DateTimeOffset now, CancellationToken cancellationToken);
}

/// <summary>In: source settings, raw query/category/identity, lane and deadline. Out: source listings and explicit outcome. Never: episode parsing, health, ranking, tracker scraping or inline retries.</summary>
public interface ISources
{
    Task<SourceResult> SearchAsync(SourceSettings source, SourceQuery query, CancellationToken cancellationToken);
    Task<SourceResult> TestAsync(SourceSettings source, CancellationToken cancellationToken);
    Task<SourceAudioEvidence?> ReadAudioAsync(SourceSettings source, string sourceItemId, string hash,
        PriorityLane lane, CancellationToken cancellationToken) => Task.FromResult<SourceAudioEvidence?>(null);
}

/// <summary>In: work/scope/policy and coordinator coverage feedback. Out: hash-deduped incremental candidate pools. Never: rank releases, call Engine or own Target state.</summary>
public interface IFind
{
    Task<ImmutableArray<Candidate>> EnrichAudioAsync(SearchRequest request, ImmutableArray<Candidate> candidates,
        CancellationToken cancellationToken) => Task.FromResult(candidates);
    Task<CandidateBatch> SelectAsync(SearchRequest request, string hash, CancellationToken cancellationToken,
        bool ownerPick = false);
    IAsyncEnumerable<CandidateBatch> SearchAsync(SearchRequest request,
        IAsyncEnumerable<SearchFeedback> feedback, CancellationToken cancellationToken);
    Task<RawSearchResult> SearchRawAsync(RawSearchQuery query, CancellationToken cancellationToken);
}

/// <summary>In: probe capabilities, bound paths, durable selections and Run/Stop decisions. Out: exact live files and released file handles. Never: admission policy, work lookup, naming or Target writes.</summary>
public interface IEngine
{
    Task<ProbeAttachment> AttachProbeAsync(Candidate candidate, CancellationToken cancellationToken);
    Task<ImmutableArray<TorrentFile>?> MetadataAsync(string hash, CancellationToken cancellationToken);
    Task ReleaseProbeAsync(ProbeHandle handle, CancellationToken cancellationToken);
    Task<EngineResult> ClaimAdmissionAsync(EngineAdmissionClaim claim, CancellationToken cancellationToken);
    Task ReleaseAdmissionClaimAsync(string token, CancellationToken cancellationToken);
    Task<EngineResult> AdmitFromProbeAsync(ProbeHandle handle, EngineAdmission admission, CancellationToken cancellationToken);
    Task<EngineResult> StartAsync(EngineAdmission admission, CancellationToken cancellationToken);
    Task<EngineResult> SetIntentAsync(string downloadId, bool run, CancellationToken cancellationToken);
    Task<EngineResult> SelectAsync(string downloadId, ImmutableArray<FileBinding> files, CancellationToken cancellationToken);
    Task<EngineDrainResult> StopAndReleaseFilesAsync(string downloadId, CancellationToken cancellationToken);
    // Publication-only drain: retains the completed download's leases for TakeVerifiedLeasesAsync.
    Task<EngineDrainResult> StopForHandoffAsync(string downloadId, CancellationToken cancellationToken)
        => StopAndReleaseFilesAsync(downloadId, cancellationToken);
    // Returns the held leases only when the engine's own verification proof is complete and continuous; null means use the guarded verifier.
    Task<ImmutableDictionary<int, IPayloadLease>?> TakeVerifiedLeasesAsync(string downloadId,
        ImmutableArray<FileBinding> files, CancellationToken cancellationToken) => Task.FromResult<ImmutableDictionary<int, IPayloadLease>?>(null);
    // Releases only leases still owned by the engine for this download; transferred leases remain caller-owned.
    Task ReleaseVerifiedLeasesAsync(string downloadId, CancellationToken cancellationToken) => Task.CompletedTask;
    Task<ImmutableArray<VerifiedPayload>> VerifyFilesAsync(string hash, ImmutableArray<FileBinding> bindings,
        CancellationToken cancellationToken, IReadOnlyDictionary<int, Stream>? openedFiles = null) => throw new NotSupportedException("Read-only completion verification is required.");
    Task DeleteTorrentAsync(string downloadId, CancellationToken cancellationToken);
    Task ApplyQueueAsync(EngineQueuePolicy policy, CancellationToken cancellationToken);
    Task UpdateSettingsAsync(EngineSettings settings, CancellationToken cancellationToken);
    Task<ImmutableArray<EngineEvent>> ReadEventsAsync(CancellationToken cancellationToken);
    Task<ImmutableArray<EngineSnapshot>> SnapshotAsync(CancellationToken cancellationToken);
    // Observation for read APIs; implementations must not drive stop/flush or queue transitions.
    Task<ImmutableArray<EngineSnapshot>> ReadSnapshotAsync(CancellationToken cancellationToken)
        => SnapshotAsync(cancellationToken);
    async Task<EngineSnapshot?> ReadDownloadAsync(string downloadId, CancellationToken cancellationToken)
        => (await ReadSnapshotAsync(cancellationToken)).SingleOrDefault(s => s.DownloadId == downloadId);
    Task RecoverAsync(ImmutableArray<DownloadRow> downloads, ImmutableArray<DownloadFileRow> files, CancellationToken cancellationToken);
}

/// <summary>In: target/file mapping, roots and explicit import/delete confirmations. Out: final/partial bindings, verified inventory and bounded file operations. Never: torrent search/download, selection/ranking policy or Target state writes.</summary>
public interface ILibrary
{
    Task<ImmutableArray<OwnedItem>> OwnedAsync(TargetScope scope, CancellationToken cancellationToken);
    Task<PlacementResult> PlaceAsync(PlacementInput input, CancellationToken cancellationToken);
    Task<ScanResult> ScanAsync(ScanRequest request, CancellationToken cancellationToken);
    Task<DeletionPlan> PreviewDeleteAsync(LibraryCommand command, CancellationToken cancellationToken);
    Task<FilingResult> ExecuteAsync(LibraryCommand command, CancellationToken cancellationToken);
    Task<FolderResult> BrowseFoldersAsync(FolderQuery query, CancellationToken cancellationToken);
    Task<RecoveryResult> RecoveryAsync(RecoveryQuery query, CancellationToken cancellationToken);
    Task<UntrackedFilesResult> UntrackedFilesAsync(UntrackedFilesQuery query, CancellationToken cancellationToken);
    Task<UntrackedDeleteResult> PlanUntrackedDeleteAsync(UntrackedDeleteCommand command, CancellationToken cancellationToken);
    Task<BackfillEstimate> BackfillEstimateAsync(BackfillEstimateInput input, CancellationToken cancellationToken);
}

/// <summary>In: authorized owner/request/rule actions, worker ticks and engine events. Out: accepted intent, one target state and read models. Never: duplicate search/ranking/file algorithms or persisted live progress.</summary>
public interface ITargets
{
    Task<AcceptedAction> AcceptAsync(TargetCommand command, CancellationToken cancellationToken);
    Task<AcceptedAction> AddRawAsync(RawAddCommand command, CancellationToken cancellationToken);
    Task<AcceptedAction> RequestAsync(RequestCommand command, CancellationToken cancellationToken);
    Task<SystemResult> SystemAsync(SystemCommand command, CancellationToken cancellationToken);
    Task<TargetReadModel> ReadAsync(TargetReadQuery query, CancellationToken cancellationToken);
    Task<ReleaseReadResult> ReleasesAsync(ReleaseReadQuery query, CancellationToken cancellationToken);
    Task<ReleaseReadResult> AlternativesAsync(ReleaseReadQuery query, CancellationToken cancellationToken);
    Task<ReleaseReadResult> PlanDryRunAsync(ReleaseReadQuery query, CancellationToken cancellationToken);
    Task<RawSearchResult> SearchRawAsync(RawSearchQuery query, CancellationToken cancellationToken);
    Task<FolderResult> BrowseFoldersAsync(FolderQuery query, CancellationToken cancellationToken);
    Task<RecoveryResult> RecoveryAsync(RecoveryQuery query, CancellationToken cancellationToken);
    Task<UntrackedFilesResult> UntrackedFilesAsync(UntrackedFilesQuery query, CancellationToken cancellationToken);
    Task<UntrackedDeleteResult> DeleteUntrackedAsync(UntrackedDeleteCommand command, CancellationToken cancellationToken);
    Task<BackfillEstimate> BackfillEstimateAsync(BackfillQuery query, CancellationToken cancellationToken);
    Task<FilingResult> LibraryAsync(LibraryCommand command, CancellationToken cancellationToken);
    Task<WorkerResult> TickAsync(WorkerTick tick, CancellationToken cancellationToken);
    Task ObserveAsync(ImmutableArray<EngineSnapshot> snapshots, CancellationToken cancellationToken);
    Task RecoverAsync(CancellationToken cancellationToken);
}

/// <summary>In: validated HTTP call and trusted actor. Out: unchanged captured HTTP status/JSON contract. Never: business decisions, direct SQL/EF, torrent/file logic or trusting caller-supplied role.</summary>
public interface IApi
{
    Task<ApiReply> HandleAsync(ApiCall call, CancellationToken cancellationToken);
}
