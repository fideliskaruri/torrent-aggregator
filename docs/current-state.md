# Current state of the whole app

**As of 5 December 2026.** This describes shipped **TorrentFlow 0.4.7**, tag `v0.4.7`, product commit `a2eba43d8a543f4731b981a6a1788009259d4bad`. [Release evidence](release-0.4.7-verification.md) confirms installation, startup and preservation. Feature descriptions below are grounded in that source; they are not a claim that every path received a fresh live end-to-end test during documentation work.

## Product and platform

TorrentFlow is a title-first media acquisition and local-library application for films, series and anime. The active runtime is .NET 10/ASP.NET Core with EF Core SQLite and MonoTorrent 3.0.2, serving a React 19/TypeScript/Vite SPA. `app/**/page.tsx` is a directory convention, not a Next.js runtime. The old root solution and `server/` tree are legacy tooling/code.

The Windows published application adds a tray, autostart and checksum-verified in-app updates. Container/server builds use the same acquisition backend without Windows desktop actions. There is no TorrentFlow video player or media streaming endpoint; completed-file Open launches a player on the server computer. Optional Jellyfin integration is separate.

## Screens and route behavior

Routes are declared in [the SPA router](../web/src/router.tsx), with host redirects in [Program](../backend/src/Api/Program.cs). A route declaration does not imply a primary navigation entry or permission for every role.

| Route | Shipped behavior |
|---|---|
| `/` | Browse films, series and anime; shelves, media/genre filters and title links. Metadata and release eligibility determine available actions. |
| `/search` | Durable entry to the shared search overlay, including `q` and category. The route opens the overlay rather than rendering a second search interface. Closing uses its entry/return context. |
| `/everything` | Compatibility redirect into title-first discovery/search; not a second raw-torrent home. |
| `/title/:workKey` | Title identity, metadata, release availability, seasons/episodes, transfer progress, owned copies, monitoring and source actions. |
| `/library` | Managed Library: follows/monitoring, owned or acquiring titles, per-title controls and automation. The implementation file is still named `app/watchlist/page.tsx`. |
| `/watchlist` | Legacy Library URL; redirects to `/library` while preserving query/hash. |
| `/watch-later` | Separate saved Watchlist, grouped by derived availability/download/library state. Saving alone is not a download. |
| `/downloads` | Grouped series and film/raw transfers, searching/waiting items, live progress, filters/sort/selection and permitted commands. Series details open a dialog. |
| `/notifications` | User-scoped actionable inbox with unread state and title/download links. |
| `/settings` | Downloads/storage, quality/language, sources, Jellyfin, remote access and App settings. |
| `/settings/library` | Scan/import existing files and review/adopt candidates; not a blanket automatic catalog match. |
| `/rules` | Existing auto-download rule editor and explicit run controls; not a primary navigation peer. |
| `/about` | Application/about information. |
| `/client` | Direct host entry redirects to `/downloads`; SPA compatibility route also remains. |
| `/activity` | Host redirects to Notifications. Legacy SPA/API compatibility still exists; no new Activity product is implied. |
| `/history` | Residual SPA route renders the old log view, without a primary navigation entry. This remains in source despite the owner's removal requirement; it is not evidence that the proposed cleanup is fully applied. |
| `/requests/*` | Redirects home. Request submission/inbox/review functionality was removed in 0.4.6. |
| `/watch/*` | Legacy redirect home. Unknown paths render Not found. |

**Important shipped/design distinction:** Library and saved Watchlist are still separate in 0.4.7. The requested combined Watchlist, unified poster refinements and broader new design system exist as requirements and source/preview work; do not document them as an installed redesign.

## Browse and search

Browse uses metadata-provider rails and stable title identities. Search merges title results across enabled movie/series/anime providers, supports aliases/normalization/ranking, and keeps provider identity rather than treating a release name as a catalog title. Partial provider failure and no results are different outcomes. Optional TMDB credentials enhance metadata; keyless providers remain available. Provider outages can still affect title search/detail.

Clicking a title opens its detail context. Search has a shared overlay and may expose scoped download controls according to the current component and capability. The release does not guarantee that every proposed preview interaction has been integrated. Requested resolutions, release dates, episode mappings, safe torrent contents and file ownership still constrain acquisition.

## Title, seasons and sources

Series details load the selected season while preserving title context. Progress polling is separate from rich metadata reads. The season-switch correction is included in the release lineage; it is not a full navigation reload by design. Film, season and episode actions preserve their scope; a season/pack is not interchangeable with an arbitrary episode.

Source picking is owner-only. The picker searches title/scoped release candidates and submits a protected, expiring choice token; displayed seed counts and language labels are provider evidence, not proof of actual audio or a healthy swarm. The backend also supports finished-file replacement/find-another and explicit keep-new/keep-both decisions. Never delete the existing owned copy merely because a replacement was requested. Source-only refinements to completed-source menus, return focus and preview components are not automatically shipped UI acceptance.

Per-download manual destination under an advanced/three-dot action was requested and exercised in the main preview/source work, but is **not shipped by the 0.4.7 title acquisition contract**: its `TitleDownload` body has season, episode, resolution and catalog identity fields, not a destination override. Folder-creation and completed-source-picker refinements also belong to that separate work. Related-title components exist in the release, while later recommendation/focus refinements and their scoped tests remain tracked in the main checkout. None is certified as a complete released UI rollout by the 0.4.7 download-system tests.

## Acquisition and language selection

The owner accepts intent; Targets persists scopes/targets and runs discovery asynchronously. Acceptance does not mean bytes have started. Metadata resolves work/episode identity; Find gathers configured-source candidates; Parser classifies releases/files; Plan checks identity, mapping, quality, language, safety and existing ownership; Engine obtains torrent metadata and transfer evidence. Accepted candidates receive reserved file paths and durable bindings before payload transfer.

The minimum resolution is a hard floor. Unknown or lower quality is not silently accepted as equivalent. Source totals/advertised seeds do not independently prove availability. Failed/partial searches and unresolved evidence produce waits/retries, not a fabricated claim that all alternatives were exhausted.

For English-first anime, English audio is preferred across the bounded enabled-source/alias search. English subtitles are not English audio. Generic `MULTi`/dual labels alone are insufficient; provider detail/category/description evidence can identify incompatible languages. Japanese fallback must follow the eligible English search/evidence policy rather than winning simply through higher reported seeds. See [the audio acquisition record](anime-english-acquisition.md) and its later regression records; initial 0.4.1 label tests were not the final real-audio proof.

Actual tracks can be learned later through Jellyfin indexing. Pre-download source evidence cannot guarantee the contents of every third-party upload. Any-language and explicitly chosen language preferences remain distinct. No new ffmpeg/payload audio scan is part of 0.4.7.

## Downloads, completion and deletion

Download groups are projections over persisted targets, bindings and engine snapshots; a group count is not the number of underlying `Download` rows. State is derived from actual work: searching, waiting/queued, transferring, filing, paused, ready or needs attention. Unknown progress and missing/offline files must not become Ready merely because a torrent previously completed.

Target states are `Wanted`, `Searching`, `Fetching`, `Filing`, `Done`, `Waiting`, `Removed`; pause is a wait/intent policy rather than a separate target enum. Raw transfers have their own `Fetching`, `Paused`, `Publishing`, `Done`, `Removed` states. Common waits include release/metadata/source/seed availability, cap/windows, drive space/offline, mapping, file busy, owner pick and filing/removal failure.

The engine verifies received pieces. Normal eligible Windows completion hands continuously owned native handles to publication instead of rereading whole files for a second checksum. Lost continuity, restored/resumed data, capacity fallback and crash recovery retain guarded integrity checks. Per-file ordering isolates unrelated I/O, and per-download publication exclusion does not serialize every healthy publication behind a held legacy verifier. See [the complete lifecycle](download-lifecycle-current.md).

Explicit deletion cancels/removes the selected work as applicable, drains writes, checks captured ownership and removes the selected physical objects. Recorded native identity can avoid a full-file digest for an explicit owner deletion; unattended cleanup remains strict. A substituted file, even with identical bytes, is not silently adopted and deleted. Shared-pack selections and previously kept files remain distinct. A failed deletion reports an actionable failure; it is not success because a row disappeared. There is no mandatory post-deletion audit/acknowledgement ceremony.

## Library, Watchlist and automation

Library composes monitoring/follow intent with owned/acquiring work. Presence, saved intent, monitoring and a running transfer are separate facts. The saved Watchlist is a separate collection in this release; saving does not itself start acquisition. Turning monitoring off, removing a saved entry, canceling work, keeping files and deleting files have different consequences—read the chosen command rather than inferring semantics from its label.

The backend retains rules, follows and scheduled Hunter work. Explicit Run automation can accept new downloads; Refresh only reloads a view. Requested-series scope, released episodes, existing files, quality/destination preferences and persisted pauses/removals constrain work. Removing a rule does not rewrite already accepted target provenance. Retired request-origin enum/table values are compatibility data, not an active Requests feature.

## Settings

| Area | Implemented responsibilities |
|---|---|
| Downloads | App data path, import entry, ordered storage locations, add/configure/remove, root identity/availability, per-root allowance/reserve, library-kind folders and shared simultaneous-download control. |
| Quality/language | Preferred minimum resolution and audio policy. These are not a promise that mislabeled third-party media has the expected tracks. |
| Sources | Metadata providers and optional TMDB credential; indexer enablement, tiers, priority, timeouts/concurrency/spacing, category and credential options/tests. |
| Jellyfin | Server/credential or sign-in, users, path mappings and verification, library sync, public URL and related watch/NextUp suggestions. |
| Remote access | Cloudflare team/AUD/owners, allowed shared readers and separate tunnel listener, setup check and restart requirements. |
| App | Published Windows version, autostart, automatic update checks, Check now and checksum-verified installation. |

SQLite `Setting` rows contain typed versioned JSON. Credentials are opaque protected-file references, not plaintext returned by settings reads. Storage roots, preferences, file associations, engine state and protected credentials are separate persistent facts. Internal compatibility sections such as `requests` can remain in storage without exposing a feature.

## Storage and import

New placement uses configured priority, allowed media kind, allocation/reservations and usable free space. A per-title/root override can constrain that choice; higher-priority full/offline roots are not silently treated as available. Paths belong to the server/container filesystem, not the phone/browser filesystem.

Known drives return automatically when folder, saved marker and native volume identity match. Missing inventory is a per-file fact, not proof the whole drive was replaced. Missing/mismatched identity still needs explicit confirmation. Per-root recovery does not block polling other roots, stale status cannot override newer disable/configuration, and healthy drives are not fully rescanned every poll. Confirmation/checkpoint/cancellation rules are in the lifecycle document.

Import scans existing paths and presents confident/needs-pick/unmatched candidates. Confirmation uses catalog and file evidence; ambiguous files are not guessed from the directory name alone. Import does not mean moving or redownloading every existing file. Existing-client handover and raw torrent intake are separate advanced paths; they retain their ownership, metadata and confirmation checks.

## Jellyfin and opening files

Local inventory/completion does not wait for Jellyfin to finish indexing. Persisted jobs request library updates and later read item/track evidence. Read-only watched/in-progress/NextUp state is optional, bounded and matched by provider IDs or verified paths; missing/offline integration must not turn cached guesses into a playable item. Path mappings translate TorrentFlow and Jellyfin filesystem views.

Windows/local Open uses the computer's default player; Show in folder uses its file manager after path/presence checks. Title actions can separately offer Play in Jellyfin as an external link when a usable Jellyfin play URL exists. Through the Cloudflare listener and in a container native desktop actions are refused or reduced to path guidance. A phone does not acquire a TorrentFlow streaming player by accessing the web UI. Jellyfin playback safety is also consulted by relevant destructive actions; an unavailable safety check is not evidence that nobody is watching.

## Sharing, networking and notifications

The local listener grants owner authority. Default desktop HTTP is loopback `127.0.0.1:3940`; Remote access defaults to separate loopback tunnel port `3939`. Exposing the owner listener on a LAN grants that network owner-level access; it is not Cloudflare authentication. A manually configured forwarding port is machine configuration, not a portable application default.

Cloudflare Tunnel routes to the dedicated tunnel listener. TorrentFlow validates the Access JWT, owner allow-list and shared-reader policy there. Spoofed Cloudflare headers on the owner listener are rejected. Non-owner signed-in readers retain catalog/library/own-notification access permitted by the allow-list; they cannot download, manage files/settings or submit title requests. The internal role name remains `requester`. Owner preview changes rendered capabilities, not server authority.

Notifications are user-scoped and persisted, with unread-count/read/read-all/unread/clear operations. Current workers produce download-ready and owner-pick-needed notices and Watchlist-related updates. Request approval/decline/fulfillment notices are not a current workflow. Legacy activity compatibility is not a new audit/history product.

## Deployment, data and evidence

Windows installs executable/web assets under `%LOCALAPPDATA%\Programs\TorrentFlow`; data normally lives separately under `%LOCALAPPDATA%\TorrentFlow`. Explicit `TorrentFlow:DataDirectory` and portable mode can change this. Linux/macOS application-data paths and Docker `/data` are separate environments. Back up a consistent database plus engine/protected-secret material and media; the release update did not reset or adopt another database.

The normal updater downloads a trusted GitHub installer, validates its size/checksum, starts `/UPDATE=1`, shuts down and relaunches. Existing user settings and media are retained. Release 0.4.7 was verified through that path, with all captured download/library IDs and settings preserved and both active transfers still represented/running afterward.

| Evidence | Meaning |
|---|---|
| Source inspected | A handler/component/guard exists in the release; not a new live integration test. |
| Isolated generated regression | Controlled transfers/files/providers/failures; never proof of every public swarm or physical device. |
| Real isolated app/package | Actual host/browser/API or published executable with disposable data. |
| Installed observation | Exact version/hash, healthy startup, retained record IDs/settings and rendered Downloads after the authorized update. |
| Not established | Physical USB swap/power loss, all platforms/devices, sustained performance, every provider and fresh live Jellyfin/Cloudflare integration. |

## Unshipped work and documentation boundaries

The main workspace checkout is based on `6bd79ba` with uncommitted performance/UI work; it is not the source of the installed 0.4.7 executable. Its router already aliases more saved-collection routes together and still contains older Requests UI source. Neither fact changes the released product above. The broader UI/design-system rollout, component polish, manual-destination refinements and related-title work retain their own gate records and scoped fixture results.

Do not mark the whole app defect-free from the 0.4.7 download tests. Do not treat proposed UX, old proof ports or a previous installation authorization as current authority to mutate the owner's app. [Development](development.md), [API](api.md), [operations](operations.md) and [architecture](architecture.md) provide the matching current references.
