# Operations and settings

Current reference for release **0.4.7**, updated 5 December 2026. See [current app state](current-state.md) for screens/features and [release verification](release-0.4.7-verification.md) for the actual installed result.

## First setup

Open Settings → Downloads and add an absolute server storage folder before accepting a download. Storage location order determines placement preference, subject to media kind, capacity/reserve, online identity and any saved override. Select quality/language policy and configure optional sources or Jellyfin. Cloudflare and Jellyfin are optional; they do not need to be configured for a local download to finish.

Adding a root is not scanning/importing every existing file. Use Import a folder or Import existing downloads when existing media should enter inventory. Confirm ambiguous scan results instead of assuming directory names prove the exact catalog work/episode.

## Data, files and secrets

| Environment | Executable/web | Data |
|---|---|---|
| Published Windows install | `%LOCALAPPDATA%\Programs\TorrentFlow` and adjacent `wwwroot` | Normally `%LOCALAPPDATA%\TorrentFlow` |
| Portable marker beside executable | Executable directory | Its `data` folder, unless explicitly overridden |
| macOS host | Chosen executable/deployment path | Normally `~/Library/Application Support/TorrentFlow` |
| Linux host | Chosen executable/deployment path | XDG data home or `~/.local/share/TorrentFlow` |
| Root source launcher | Checkout build outputs | Defaults to checkout `backend/data` |
| Docker | `/app` | Explicit `/data`; media defaults/suggestions use `/media` |

Explicit `TorrentFlow:DataDirectory` wins. `HostPaths` also detects an incompatible old database and sets it aside with engine state; do not use that as an unplanned migration procedure. A root `.env` is not automatically the host configuration.

Data contains `torrentflow.db`, schema/settings, catalog and acquisition state, engine metadata/resume state, protected secrets/keys, logs and updater artifacts. Media roots are separate. SQLite stores versioned JSON settings; `SecretReference` points to protected files. Back up the entire application-data material needed to decrypt credentials, not only a settings export or the database file.

Never copy a live SQLite main file alone and assume it includes WAL transactions. Either stop the app gracefully and copy its data directory consistently, or use SQLite's online backup facility for a consistent database plus a coordinated backup of other data. Keep media backups separately. Do not start a diagnostic database copy against original media paths. Restore onto a deliberate compatible deployment, preserve keys and review root identity; no blind downgrade of a migrated database is documented here.

## Storage behavior

- Folder paths mean paths on the computer/container running TorrentFlow. A phone cannot supply its own filesystem path as the server's download folder.
- Reordering locations changes future eligible placement; it does not migrate existing files. Budget/reserve limits and live committed/reserved bytes constrain admission.
- Returning known roots recover without clicking a trust command. The matching volume/root marker is required; path existence alone does not identify a drive.
- Missing media remains an inventory fact. It does not by itself mean a whole drive was exchanged. Offline, missing, full and needs-confirmation are different conditions.
- Confirm location explicitly trusts the currently presented storage identity. It is not Refresh. New root/identity changes use an offline checkpoint and guarded finalization; canceled or failed work remains conservative.
- If Add reports that a location was saved but needs confirmation, close the dialog and use that row's Confirm location action. Repeating Add is not the same operation.
- Disabled locations remain disabled even when a stale background result arrives. Removing a location is refused when its ownership/bindings or last-root rules prohibit removal; it is not a media deletion command.

The [download lifecycle](download-lifecycle-current.md) describes exact safety/recovery boundaries. Physical USB and power-loss behavior are not certified by the generated reconnection tests.

## Downloads and background work

The shared maximum-active control governs transfer slots. File/episode groups can share a torrent, so the number of visible episode rows is not the number of managers or database Download records. Search, queue, transfer, publication and optional Jellyfin indexing are distinct waits.

Normal authenticated pieces do not need a second whole-file checksum when a continuous Windows file lease is transferred safely. Resume, recovered/crashed or otherwise untrusted files may still be read for integrity. Slow storage can delay real drain/OS operations; deleting a UI row cannot prove those operations completed. Capture the actual phase and logs before assuming every delay is “hashing.”

Pause/resume preserve intent. Download now changes queue eligibility/override; it does not relax language, safety, identity or quality constraints. Refresh does not run automation. Delete with files, remove/keep files, remove a saved title and stop monitoring are not interchangeable. Do not auto-retry failed destructive actions against original media during troubleshooting.

## Optional integrations

**Sources:** metadata and indexer enablement are separate. TMDB is optional; keyless providers remain. Explicit credential/connection tests may make external requests. A provider-reported seed count is not a measured live swarm.

**Jellyfin:** configure a reachable server and protected credential/sign-in, verify users and path mappings, then enable the relevant library options. TorrentFlow may need to translate its stored paths to the Jellyfin server's filesystem. Watch state and track inspection depend on Jellyfin indexing; a scan/refresh request returning success does not mean the item is already indexed. Completion remains local. Relevant destructive actions may require a playback safety check or an explicit owner decision when that check is unavailable.

**External clients:** advanced send/import/handover paths exist, including qBittorrent/Transmission-related metadata discovery. A transfer belonging to another client cannot be Opened as a built-in TorrentFlow transfer merely by changing its ID. These paths do not imply every client/platform was retested in 0.4.7.

## Network modes

| Listener/mode | Default or meaning | Trust |
|---|---|---|
| Published desktop | `127.0.0.1:3940` | Local owner listener |
| Dedicated Cloudflare tunnel | `127.0.0.1:3939`, only enabled/configured as appropriate | Verified Access token and owner/shared-reader policy |
| Root source launcher | `127.0.0.1:3968` | Development default, not installed app |
| Docker HTTP | Internal 3000; ordinary Compose binds host loopback 3000 | Owner listener unless deployed behind the dedicated tunnel path |
| Docker tunnel override | Internal 3940 in the shipped Compose file | Separate from container owner HTTP 3000 |
| Manual LAN bind/forwarding | Machine-specific configuration | Anyone reaching an exposed owner listener has owner authority |

Do not route Cloudflare to the owner listener or assume a LAN URL is authenticated. A phone on the same Wi-Fi needs a reachable bind/forward, firewall/routing and browser connectivity; the app's loopback default does not expose itself automatically. No permanent home IP or forwarding port is a product default. See [remote access](remote-access.md).

## Windows updates

Settings → App shows version, Start with Windows and automatic checks. Check now queries published releases. Update uses the installed app's verified installer path: trusted GitHub asset, expected size/SHA256, installer `/UPDATE=1`, graceful app exit, install and restart. The installer keeps data separate and preserves autostart choice during an update. Existing tabs retain one generation of hashed web assets, and chunk-reload handling can refresh a stale client.

Before an explicitly authorized update, keep a consistent backup and preservation baseline. Afterward check `/api/health` for exact build/readiness, the actual UI, download intent/records and settings—not just “the installer exited.” 0.4.7 passed those checks; that is not standing permission for another update. [Windows details](windows-install.md).

## Diagnostics

Use `/api/health` for readiness/build and local text logs under the actual data directory. `/api/desktop` identifies desktop/updater state; `/api/library/roots` distinguishes storage facts. Unknown `/api/*` routes return JSON 404. GET `/api/settings` does not exist.

Record timestamps, exact build, operation scope and phase; distinguish advertised progress, verified pieces, publication and optional indexing. Modern deletion logs include elapsed time and read/identity counters. Preserve failure detail locally without publishing credentials, JWTs, emails, original database dumps or media paths unnecessarily. A backup/screenshot/fixture stored under local `artifacts` is not automatically safe to commit.

Startup health and a short error-free log do not establish extended reliability. Document the actual reproduction and evidence rather than replacing missing tests with a blanket “works.”
