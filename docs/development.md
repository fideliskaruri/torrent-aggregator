# Development and verification

Updated 5 December 2026 for the .NET 10/Vite implementation and released 0.4.7. Start with [documentation status](README.md), [current state](current-state.md), [architecture](architecture.md), the workspace entry point and owner rules. This guide does not authorize installing or touching original data.

## Choose the correct source

The workspace `app/` checkout is `codex/performance-audit`, base `6bd79ba`, with unrelated uncommitted UI/backend work. The release checkout is `audit-runtime/deletion-performance`, branch `codex/release-0.4.7`; tag `v0.4.7` identifies product commit `a2eba43d8a543f4731b981a6a1788009259d4bad`. Documentation-only commits followed it. Do not reset, merge or deploy one checkout just because another is running.

The active solution is `backend/TorrentFlow.Backend.slnx`. The root `TorrentFlow.slnx`, `server/` and root `run.sh` still target the older implementation. The repository's manually triggered general CI still builds that root solution; Windows release packaging targets the active API. Passing that legacy CI alone is not proof of the new backend.

## Prerequisites and builds

- .NET 10 SDK; actual packages are pinned by the project/central package files and locks.
- Node.js 22.12+ within 22.x; `.nvmrc` pins 22.23.2 in the released source.
- pnpm 12.4.2, pinned in `web/package.json`. Use the pin rather than silently updating dependencies.
- Inno Setup is required only when building the Windows installer, not for ordinary development.

From the repository root:

```powershell
corepack pnpm@12.4.2 --dir web install --frozen-lockfile
corepack pnpm@12.4.2 --dir web run typecheck
corepack pnpm@12.4.2 --dir web run build
dotnet build backend/TorrentFlow.Backend.slnx -c Release
dotnet test backend/TorrentFlow.Backend.slnx -c Release --no-build
```

The last command runs discovered tests; it does not automatically run the custom executable audits or prove a rendered flow. If dependency audit feeds are unavailable, report that separately; disabling an audit lookup for a controlled build is not a security-audit pass.

## Run deliberately

Root `run.ps1` builds/runs the active API at `127.0.0.1:3968` by default and uses `backend/data` unless `TorrentFlow__DataDirectory` is supplied. It rebuilds the web only when its built index is missing. Rebuild after UI edits; do not assume a new browser tab contains new assets.

`backend/run.ps1` has a historical hard-coded data default and defaults to installed port 3940. It is not an isolation recipe. The normal host defaults to the platform TorrentFlow application-data directory and 3940 when configuration is omitted.

For a disposable verification environment, build first and then use explicit unused port, data and web paths. The example paths are placeholders you must replace with a writable authorized disposable workspace:

```powershell
dotnet backend/src/Api/bin/Release/net10.0/TorrentFlow.dll `
  --urls http://127.0.0.1:3988 `
  --TorrentFlow:DataDirectory C:/scratch/torrentflow-audit/data `
  --TorrentFlow:WebRoot C:/path/to/checkout/web/dist `
  --TorrentFlow:Scheduler:Disabled true --background --no-browser
```

Verify the chosen port is unused first. Disabling the scheduler does not stop every worker. Never run a copy of an installed database in an isolated host while its media paths still reference original files: “copied DB” does not isolate those files. Use generated data and disposable roots.

For a standalone frontend, Vite listens on 5173 (preview 4173). Set `VITE_API_PROXY` to the assigned disposable backend; the default is `http://127.0.0.1:5100`. Never proxy audits to installed 3940 by accident. Double underscores map nested .NET environment keys. The host does not automatically load a root `.env` as its configuration.

## Verification by affected behavior

| Change | Minimum meaningful evidence |
|---|---|
| Pure Parser/Plan policy | A failing-before/passing-after case plus affected safety/identity/quality negatives. |
| Download completion/recovery | Real generated transfer, actual publication, independent payload hashes, failure/cancellation and appropriate restart case. |
| Deletion | Actual files gone after the real command; kept/foreign/substituted/shared files retained; elapsed time and actual read counters. |
| Storage | Matching return, wrong/missing/unreadable identity, version/disable races, per-root blocking and safe retry. |
| UI behavior | Dedicated headless Playwright MCP, actual control → rendered next state, return/cancel/error, screenshots and relevant console/network observations. |
| Release | Exact packaged build smoke, published hashes, updater route, installed build and preservation comparison. |

Relevant executable audits include `tools/CompletionHandoffAudit`, `tools/FilingAudit`, `tools/DeletionOwnershipAudit`, `tools/StorageRecoveryAudit` and its `WatcherHarness`, plus scoped audio/parser/provider tools present in the release checkout. Their program arguments and generated-path guards are the authority. Do not indiscriminately run every audit: some own private seeder ports, terminate deliberately, launch a native player or need a specific fixture. A fresh build must succeed before invoking its executable. Use a separate artifacts output if another test host holds a previous build.

Read [the coordinator evidence](handoffs/coordinator-verification-20261205.md) for exact tested boundaries. Headless resized pages are not physical-phone tests; folder renaming is not USB unplugging; engine re-creation is not process-kill recovery; advertised source language is not decoded audio proof.

## Changes, diagrams and documents

Source is authoritative for behavior; owner rules determine what is wanted/allowed. Update `current-state.md`, architecture/API/module docs and the checklist when behavior changes. Preserve dated tests as dated evidence instead of relabeling their old result “current.” Mark Requests/Activity/preview leftovers explicitly. Keep private data, media paths with user context, backups, credentials and raw diagnostic dumps out of commits.

Existing Graphify maps predate parts of the released handoff/storage work and the main checkout's UI changes. Query them for orientation, then inspect source. Do not label a manually reviewed Mermaid/source bridge as a fresh Graphify extraction.

## Release process

`.github/workflows/release-windows.yml` builds the active API, SPA, self-contained executable and Inno installer. Stable `vMAJOR.MINOR.PATCH` tags publish the release assets; the updater requires the trusted installer and checksum metadata. Docker tags are handled separately by `.github/workflows/docker.yml`.

Before any authorized update, capture a consistent private data backup and preservation baseline. Smoke the exact package with an isolated directory, verify checksums, then use Settings → App → Check now → Update. Afterward verify exact build, readiness, web assets, data/settings/intent and the relevant actual screen. Do not replace installed files manually when the requested path is the in-app updater. Do not move a published tag or infer install permission from an old release.
