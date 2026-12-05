# TorrentFlow

A title-first app for finding, monitoring and downloading films, series and anime. Finished files open in your player or Jellyfin where available; TorrentFlow itself does not stream or play video.

## Current app and source

The installed Windows release is **0.4.7**, tag `v0.4.7`, product commit `a2eba43d8a543f4731b981a6a1788009259d4bad`. Installation through the in-app updater, exact binary/web assets, healthy startup and preserved downloads/settings were verified on 5 December 2026. [Delivery evidence](docs/release-0.4.7-verification.md).

The active stack is **ASP.NET Core/.NET 10, EF Core SQLite, MonoTorrent 3.0.2, React 19, TypeScript and Vite**. `server/`, the root .NET solution and the old Next.js tree are legacy. The workspace `app/` checkout contains uncommitted work based on `6bd79ba`; released source is in `audit-runtime/deletion-performance` on `codex/release-0.4.7`. A local checkout is not necessarily the installed release.

Start with [the documentation index](docs/README.md), [current whole-app state](docs/current-state.md), [architecture](docs/architecture.md) and [owner rules](docs/rules.md).

| Area | Shipped behavior |
|---|---|
| Browse/search | Title-first discovery across films, series and anime, metadata providers and a shared search overlay |
| Title pages | Film/season/episode scope, quality, progress, monitoring, source choice and owned-file actions |
| Library and Watchlist | Managed Library plus a separate saved Watchlist in 0.4.7; the proposed combined design is not an installed redesign |
| Downloads | Shared/raw transfers, grouped series details, queue/cap controls, guarded completion/recovery and explicit deletion |
| Storage | Priority/budgets, import/review, identity checks and automatic known-drive return |
| Integrations | Optional Jellyfin and Cloudflare authenticated remote access; read-only sharing remains |
| Desktop | Windows tray, autostart and checksum-verified in-app updates |

Title Requests were removed in 0.4.6. Legacy records/types do not re-enable them. Some legacy History/Activity routes remain; they are not primary product navigation. There is no in-app streaming. See [feature and evidence distinctions](docs/current-state.md).

## Build or run deliberately

Prerequisites: .NET 10 SDK, Node 22.12+ within 22.x (pin in [.nvmrc](.nvmrc)), pnpm 12.4.2 (pin in [web/package.json](web/package.json)).

```powershell
corepack pnpm@12.4.2 --dir web install --frozen-lockfile
corepack pnpm@12.4.2 --dir web run build
dotnet build backend/TorrentFlow.Backend.slnx -c Release
```

Root `run.ps1` targets the active backend, defaults to `127.0.0.1:3968` and checkout `backend/data`, and only builds web assets when missing. It is not a read-only command. The normal published host defaults to loopback 3940 and platform application data. Use explicit disposable port/data/media for audits; never reuse the installed instance or copy its database while retaining original media paths.

[Development](docs/development.md) covers explicit isolated commands and tests. The manually triggered general CI still targets the legacy root solution; the Windows release workflow builds `backend/src/Api`. Passing legacy CI alone does not verify the active backend.

## Install, update and host

Use the published Windows installer for a release. In an existing installation use **Settings → App → Check now → Update**. Data normally remains under `%LOCALAPPDATA%\TorrentFlow`, separate from executable/web assets under `%LOCALAPPDATA%\Programs\TorrentFlow`. Back up consistently before an authorized update. `install.ps1` builds/installs from source and starts the app; it is not a harmless build command.

- [Windows installation and updater](docs/windows-install.md)
- [Operations, settings, backup and diagnostics](docs/operations.md)
- [Cloudflare and LAN trust](docs/remote-access.md)
- [Docker hosting](docs/docker.md)
- [API families and compatibility](docs/api.md)
- [Completion, hashing, deletion and drives](docs/download-lifecycle-current.md)

Runtime ownership lives in `backend/src/Api`, `Targets`, `Engine`, `Library`, `Store`, `Metadata`, `Sources`, `Parser`, `Find`, `Plan`, `Domain`; the historical `Requests` assembly still contains automation/notification services. Frontend routes live in `web/src/router.tsx`. Dated plans and mockups remain evidence of their own scope, not proof of current deployment or authority to change the installed app.
