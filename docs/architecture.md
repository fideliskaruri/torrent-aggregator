# Current architecture

Updated 5 December 2026 against released 0.4.7, product commit `a2eba43d8a543f4731b981a6a1788009259d4bad`. This is a source-backed ownership map, not a claim that every edge was freshly exercised. See [current state](current-state.md) for shipped/source-only distinctions and [release verification](release-0.4.7-verification.md) for measured evidence.

## Runtime and source

- Active host: [Api/Program.cs](../backend/src/Api/Program.cs), ASP.NET Core/.NET 10.
- Current solution: [backend/TorrentFlow.Backend.slnx](../backend/TorrentFlow.Backend.slnx).
- UI: React 19, TypeScript, Vite, React Router; [router](../web/src/router.tsx), [web configuration](../web/vite.config.ts).
- Persistence: EF Core SQLite, WAL, schema migrations, typed settings and separate protected secret material.
- Payload: pinned MonoTorrent 3.0.2, Library placement/ownership and Targets lifecycle.
- Legacy `server/`, root `TorrentFlow.slnx`, old Next.js and names such as GrabService/WantedQueue do not define the current acquisition implementation.

```mermaid
flowchart TD
  UI[React pages, overlays and query hooks] --> API[Api routes and access guards]
  API --> READ[Local projections / metadata reads]
  API --> TARGETS[Targets commands]
  API --> AUTO[Automation / follows]
  API --> SETTINGS[Typed settings / integrations]
  READ --> STORE[(Store / SQLite)]
  TARGETS --> STORE
  AUTO --> TARGETS
  WORKER[PipelineWorker] -. ticks .-> TARGETS
  TARGETS --> DISC[DiscoveryPlan]
  DISC --> FIND[Find / Sources / Parser]
  DISC --> PLAN[Plan eligibility and mapping]
  DISC --> ENGINE[Engine metadata and payload]
  TARGETS --> LIB[Library placement and ownership]
  LIB --> STORE
  LIB --> DISK[Server filesystem]
  ENGINE --> DISK
  ENGINE --> SWARM[Peers / trackers / DHT]
  SETTINGS --> JF[Jellyfin adapters and jobs]
  JF --> STORE
  JF --> REMOTE[Optional Jellyfin server]
  WATCH[Per-root StorageWatcher jobs] --> LIB
  STORE -. committed events .-> NOTIFY[NotificationWorker]
  NOTIFY --> STORE
```

## Module ownership

| Module | Responsibility |
|---|---|
| Domain | Shared records/enums/contracts, intent, ownership and error vocabulary. |
| Parser | Structural release/file parsing and safety facts; does not decide catalog identity from title familiarity. |
| Plan | Work/episode identity, scope, mapping, quality/language/content eligibility and allocation decisions. |
| Metadata | Catalog providers, aliases, work keys, seasons/episodes, browse/search caches and mappings. |
| Sources | Bounded indexer adapters and source outcomes, including partial/failed/cooling-down responses. |
| Find | Candidate search/fanout, pooled evidence and source selection interfaces. |
| Engine | Torrent metadata, piece hashes, managers, bindings, queue application, snapshots, resume and handoff. |
| Library | Root identity/capacity, placement, inventory, import/adoption, file guards, publication/deletion primitives, local file launching and Jellyfin watch adapters. |
| Store | SQLite schema/repositories, optimistic versions, transactional row changes, path claims, settings and events. |
| Targets | Durable accepted intent/scopes, discovery, transfer orchestration, raw/managed publication, recovery, cancellation, replacement and deletion. |
| Requests | Historical assembly name retained for Hunter automation, notification workers and compatibility records. It does not mean title Requests remains enabled. |
| Api | Access, routes, read projections, composition, desktop/updater, import/integration orchestration and wire compatibility. EF access is present; the API is not a completely policy-free transport layer. |

Actual project references come from each `.csproj` and [Directory.Build.targets](../backend/Directory.Build.targets). `Check` is not a current standalone implementation/project in the active solution. Do not infer it from an old graph node or README.

## Principal read and command flows

| Surface | Owner/path | Important boundary |
|---|---|---|
| Browse/search/title | [CatalogEndpoints](../backend/src/Api/Catalog/CatalogEndpoints.cs), Metadata | Rich metadata may call providers; cached/local projections differ from a provider test. |
| Downloads | [DownloadEndpoints](../backend/src/Api/DownloadEndpoints.cs) → Targets read projections | Global queue facts and engine snapshots; a GET is not permission to perform lifecycle mutation. |
| Wanted | Same API owner, `/api/wanted` | Unbound searching/waiting targets and pending scopes. |
| Library | [LibraryEndpoints](../backend/src/Api/LibraryEndpoints.cs), `/api/watchlist` | Inventory/monitoring projection; API name differs from visible Library route. |
| Saved Watchlist | [WatchLaterEndpoints](../backend/src/Api/WatchLaterEndpoints.cs) → WatchLaterReadService | Saved intent and optional derived library/Jellyfin facts. |
| Accept Download | `/api/title/{workKey}` → Targets | Persist scope/intent, then background discovery. Acceptance is not proof of transfer. |
| Pick/re-pick release | [TitleReleases](../backend/src/Api/Catalog/TitleReleases.cs), replacement endpoints | Owner identity, scoped protected choice and existing-file ownership. |
| Pause/resume/remove/delete | `/api/client/torrents` → Targets | Captured selection/version, shared-pack dependencies, drain and real filesystem outcome. |
| Storage/import | [ImportEndpoints](../backend/src/Api/ImportEndpoints.cs) → Library | Versioned roots, actual identity, explicit import confirmation and per-file presence. |
| Automation | [AutomationEndpoints](../backend/src/Api/Automation/AutomationEndpoints.cs) → Hunter → Targets | Running automation may accept downloads; refreshing does not. |
| Notifications | [NotificationEndpoints](../backend/src/Api/Notifications/NotificationEndpoints.cs) | User-scoped reads/actions/counts; no caller-supplied recipient. |
| Open/reveal | [FolderEndpoints](../backend/src/Api/Desktop/FolderEndpoints.cs) → Library.LocalFiles | Native launch on the server, role/origin/container/remote restrictions. |
| App update | [DesktopEndpoints](../backend/src/Api/Desktop/DesktopEndpoints.cs) → UpdateChecker/UpdateInstaller | Published Windows only; trusted URL, size and checksum, shutdown/relaunch. |

## Completion and storage recovery

Normal eligible Windows completion transfers continuously retained native handles to publication. Interrupted ownership, resumed files and crash ambiguity take the guarded integrity path. Persisted receipt type is not a substitute for rereading untrusted/recovered bytes. Raw and managed publication share per-download exclusion plus a bounded legacy budget. Writer I/O is ordered per file, with bounded shared concurrency and short metadata locks. [The lifecycle reference](download-lifecycle-current.md) defines these boundaries in detail.

Storage probes and inventory recovery jobs are retained per root; one held inventory operation does not stop polling other drives. Cache reads on the watcher path do not query the filesystem. Expected-version/enabled guards and version-aware status reject stale results. Matching known identity can clear a previous review; missing inventory does not revoke a drive's identity. Explicit marker changes use an offline checkpoint, preserved prior identity, live-operation exclusion and temporary replacement.

## Background work

| Worker/service | Purpose |
|---|---|
| PipelineWorker / TargetTransfers | Recover accepted intent, schedule discovery and observe/coordinate transfers/publication. |
| EngineHost and engine maintenance | Initialize/replay managers and resume data; queue/transfer maintenance and snapshots. |
| HunterScheduler | Periodic enabled rules/follows and scheduled acceptance. |
| NotificationWorker | Convert committed target/download transitions to deduplicated notifications. |
| StorageWatcher | Probe roots, update availability and trigger eligible storage-wait recovery. |
| JellyfinLibrarySync / JellyfinJobWorker | Library/track discovery and persisted refresh jobs, independent of local Done. |
| WatchLaterSweepWorker | Periodic saved-Watchlist updates/notifications. |
| OldTorrentHandoff | Compatibility/external-transfer handover; not a second automatic downloader. |
| UpdateChecker / desktop shell | Optional Windows update checking and tray lifecycle. |

See [Program](../backend/src/Api/Program.cs), [LibraryModule](../backend/src/Api/LibraryModule.cs), [EngineModule](../backend/src/Api/EngineModule.cs), [Requests/Module](../backend/src/Requests/Module.cs) and [TargetPipeline](../backend/src/Targets/TargetPipeline.cs) for actual registration. Disabling the acquisition scheduler does not disable every hosted service.

## Persistent facts and expensive edges

Store keeps catalog identities, episodes, targets/scopes, downloads/bindings/claims, roots/media/file operations, follows/Watchlist/preferences, settings, notifications, users and Jellyfin jobs. Retired Requests/RequestItem and enum values can remain for compatibility; do not restore feature endpoints from their existence.

Target mutations use optimistic versions and transactions. Download/file/native guards are separate from database ownership. A local request can still wait for a related write drain, occupied file, database lock, provider call or Jellyfin playback safety check. Bounded concurrency is not a deadline for an unresponsive OS filesystem. Older read-path audits remain dated evidence; they do not prove zero broad materialization or universal latency.

The web uses query/mutation hooks, local pending state, last-good data and page-specific polling. Query keys, route/season identity and response ordering matter; no new global status store is introduced by this documentation. Optional integrations and hidden-page polling have their own cache/deadline policies. Exact intervals must be checked at the current hook, not copied from a dated performance report.

## Access and deployment

Local owner trust is determined by listener routing. The tunnel listener requires Cloudflare Access JWT validation and an owner/shared-reader policy. Same-origin mutation guards and per-module capability checks remain. Requests removal leaves read-only sharing, not remote acquisition permission. See [remote access](remote-access.md).

Default published desktop port is 3940; default dedicated tunnel port is 3939. Source launcher defaults to 3968. Docker uses HTTP 3000, and its Compose tunnel override uses 3940 inside the container. These are different environments, not interchangeable ports for the installed instance. [Operations](operations.md) documents data, backups, LAN trust and update boundaries.

## Maps and confidence

Existing Graphify output is historical. New handoff/watcher changes were traced in source; this document's Mermaid graph is a reviewed ownership map, not a fresh Graphify extraction. The main checkout's `docs/graphs/` also contains unshipped UI bridges; its gates remain separate. [Current state](current-state.md) and [release verification](release-0.4.7-verification.md) separate inspected behavior, isolated tests and installed observations.
