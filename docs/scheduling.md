# Queue, monitoring and automation

Current release: 0.4.7. Targets owns durable accepted intent and transfer orchestration. There is no current standalone WantedQueue/WaitReasonService implementation matching the older `server/` guides.

## Queue and state

`TargetQueue` orders eligible transfers by accepted/created time and deterministic identity; Download now supplies the explicit override. Raw intents and target-backed downloads share that ordering. Persisted enums retain historical priority names, but they do not prove a separate requester-priority product lane. Title Requests is removed.

The engine applies the configured maximum-active limit and download-window/time-zone policy. New defaults include 4 active downloads; saved owner settings override defaults. Visible episode counts can exceed manager/slot counts because a torrent may contain several selected files.

Target states: Wanted → Searching → Fetching → Filing → Done, with Waiting/reason/resume and Removed intent. Paused is represented through intent/wait policy. Common waits distinguish metadata/release/source/seed/mapping issues, cap/window, storage, busy files, owner pick and filing/removal failure. Waiting is not proof that a transfer is actively downloading, and a due retry is not a completion ETA.

`PipelineWorker` ticks every 500 ms after recovery, but it does not promise a provider search or OS file operation finishes in that time. Search concurrency, retries, source cooldown and integrity I/O are independently bounded. Cancellation/removal must preserve durable owner intent; a recovered orphan must not revive an already removed item.

## Monitoring and rules

Hunter automation handles enabled rules/follows and uses Targets for accepted acquisition. Scope, air/release eligibility, existing ownership, quality/language, seed evidence and pauses/removals remain constraints. The named `Requests` assembly still hosts this code; that is not an active request-approval flow.

The current Hunter scheduler defaults to a 15-minute host-configured interval, clamped to 1–1440 minutes. Typed scheduler settings and the pipeline's own tick/concurrency are separate controls; do not confuse an old one-minute defaults row with the Hunter worker's timer. Explicit Run automation can acquire work; Refresh just rereads a view. Source: `Requests/Hunter.cs`, `Targets/TargetPipelineRun.cs`, `Targets/TargetQueue.cs`.

Rules are available at `/rules`, with `/api/rules` and `/api/rules/run`; follows use `/api/follows` and `/api/follows/{workKey}`. `/api/automation/run` is an explicit action. Removing a rule does not rewrite the origin of targets already accepted. Owned-file replacement is not automatically permitted by a quality preference change.

## Recovery and visibility

Startup replays persisted bindings/intent rather than inventing new downloads. Failed flush, changed/recovered bytes and lost ownership take guarded verification. Per-root availability can wake eligible storage waits, while a slow root does not block polling other locations. Completion does not wait for optional Jellyfin indexing.

Source owners: [TargetQueue](../backend/src/Targets/TargetQueue.cs), [TargetPipelineRun](../backend/src/Targets/TargetPipelineRun.cs), [Hunter](../backend/src/Requests/Hunter.cs), [AutomationEndpoints](../backend/src/Api/Automation/AutomationEndpoints.cs). [Lifecycle details](download-lifecycle-current.md), [current state](current-state.md). Generated timing tests are not an SLA for public swarms, powered-off disks or providers.
