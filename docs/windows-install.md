# Windows installation, tray and updates

Current shipped release: **0.4.7**, verified installed on 5 December 2026. The published self-contained `TorrentFlow.exe` adds desktop behavior; `dotnet run` and container/non-Windows hosts do not gain the tray/updater merely by serving the SPA.

## Install or update a release

Download the Windows installer from [GitHub Releases](https://github.com/fideliskaruri/torrent-aggregator/releases). For an existing installation use **Settings → App → Check now → Update**. Installation and updates change the machine; a documentation/build task is not permission to run them on an owner's installation.

The per-user installer normally places files in `%LOCALAPPDATA%\Programs\TorrentFlow`, with adjacent `wwwroot`. Application data is normally `%LOCALAPPDATA%\TorrentFlow`, separate from installed files. It includes SQLite, engine state, protected secrets, logs and updater artifacts; media roots are separate. Explicit DataDirectory and portable mode can override defaults.

The installer uses the per-user Inno Setup identity, can add shortcuts/autostart, and keeps application data on ordinary update/uninstall unless a separate explicit removal action is chosen. Updating clears/replaces installed web assets, not the configured media folders. One previous generation of hashed web chunks is retained for an existing tab to recover across updates.

## Tray and startup

The published app runs in the tray. `--background` avoids opening a browser; `--no-browser` suppresses browser launch. Start with Windows controls the current user's Run entry. A normal in-app update uses `/UPDATE=1` and does not overwrite a saved autostart choice. Stop gracefully so managers and persistence can drain; do not kill every process named TorrentFlow when several isolated instances exist.

## App settings and updater

GET `/api/desktop` reports desktop support, exact release version, autostart, update availability and installation progress. PUT `/api/desktop/settings` changes `startWithWindows`/`checkForUpdates`; these preferences are stored in the SQLite `desktop` setting section, not the old `desktop.json` contract.

Check now uses POST `/api/desktop/update/check`; Update uses POST `/api/desktop/update/install`. The actual UI controls call those endpoints. They are local-listener desktop operations, not remote-owner conveniences or harmless smoke-test requests.

The updater reads the trusted GitHub release, checks for a Windows installer and a usable SHA256/size, downloads it into the data directory's `updates` folder and verifies before execution. It starts the installer silently with `/UPDATE=1`, requests app shutdown and lets the installer relaunch in the background. A missing/invalid installer/checksum is not installed; failures are surfaced. The app does not auto-authorize an operator to retry an unrelated destructive operation.

Before an authorized update, retain a consistent backup and record important download IDs/intent and user settings. Afterward verify exact build/readiness and actual UI, compare records/settings and check relevant startup logs. Installer exit alone is insufficient. [0.4.7 evidence](release-0.4.7-verification.md) includes all captured IDs/settings, exact installed executable/index hashes, resumed transfers and a 2,184 ms healthy startup.

## Build/install from source

`scripts/publish-exe.ps1 -Version <version> -Installer` builds web, publishes `backend/src/Api` as the single-file Windows executable with `wwwroot`, and compiles the installer using Inno Setup. Node/.NET/pnpm are needed to build, not to run the packaged self-contained release.

`install.ps1`/`install.cmd` builds, installs/updates and starts the app. It may offer data migration; it is not a read-only development command. Audit its arguments and data targets before using it. The Windows release workflow is the reproduced 0.4.7 packaging path. [Development](development.md) separates build/test from installation authority.

## Networking and file opening

Default owner UI/API is loopback 3940. The Cloudflare listener defaults to separate loopback 3939; a phone/LAN forward is machine configuration, not a default. [Remote access](remote-access.md).

Open launches the default player on this computer; Show in folder launches its file manager after presence/path checks. Jellyfin can supply a separate external playback link when available. TorrentFlow has no built-in streaming/player or ffmpeg dependency. Public file associations, real USB/power loss and extended uptime were not covered by every generated test; see the release's stated evidence limits.
