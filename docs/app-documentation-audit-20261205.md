# App-wide documentation reconciliation â€” 5 December 2026

## Scope and authority

Owner requested documentation matching the current state of the entire app. This is documentation/source inspection only: no new installation, download, deletion, media scan, settings mutation or integration test is authorized by that request. Installed observations are the already recorded 0.4.7 delivery results.

Reference product: `v0.4.7`, `a2eba43d8a543f4731b981a6a1788009259d4bad`. Documentation branch: `codex/release-0.4.7`; later documentation commits do not rebuild the executable. Main workspace `app/`: `codex/performance-audit`, base `6bd79ba`, with unrelated dirty UI/backend work. Current docs explicitly distinguish these.

## Coverage

| Area | Inspected owners | Documentation result |
|---|---|---|
| Pages/navigation/search | SPA router, navigation/capabilities, search route/overlay entry and page components | Complete route/state table, durable search, compatibility routes and residual History clearly identified. |
| Browse/title/catalog | CatalogEndpoints, TitleReleases, title actions and metadata contracts | Title/episode/quality/source ownership and provider/evidence boundaries described. |
| Library/Watchlist | LibraryEndpoints, WatchLaterEndpoints/read/page, catalog save routes | Separate shipped Library and saved Watchlist; combined design/source work not claimed shipped. |
| Downloads/raw/replacement | DownloadEndpoints, TargetQueue, TargetTransfers, RawPublication, Library file replacement | State/action distinctions and native/file ownership match the released lifecycle reference. |
| Completion/deletion/drives | 0.4.7 code and final coordinator/native/API evidence | Current verification policy, explicit-versus-strict deletion, reconnect/checkpoint/version protections and limits linked. |
| Audio/providers | Existing acquisition/real-audio records, source settings defaults, scoped contracts | Subtitle/audio distinction, MULTi uncertainty, English-first eligibility, no fresh real-audio claim. |
| Settings/import/secrets | SettingsCatalog, Settings/Import/Jellyfin/Desktop/Access endpoints, LocalFiles | All settings areas, persisted sections, server paths, confirmation, imports and secret/backups described. |
| Jellyfin | Integration endpoints, sync/watch adapters, external play links | Optional indexing/watch state/playback safety, mapping and no TorrentFlow streaming explained. |
| Automation | AutomationEndpoints, Hunter, TargetQueue and pipeline worker | Actual timers/queue ownership; no obsolete standalone WantedQueue/request-priority claim. |
| Notifications/roles | NotificationEndpoints/Worker, Access middleware and catalog guard | User scope, present notice behavior, read APIs and removed Requests recorded. |
| Windows/update | Installer, publish workflow, Desktop endpoints and delivery record | Exact updater behavior, SQLite settings, separate data and preservation checks. |
| Network/container | AccessState/Tokens/Middleware, Dockerfile, Compose, HostPaths | Correct desktop/source/container/tunnel defaults; LAN owner trust; unsafe old DB-adoption instructions removed. |
| Developer/agent guidance | Root/source launchers, active solution/project files, pinned package files, CI/release workflows | Current build scope, legacy CI gap, isolation and evidence levels; obsolete agent/page instructions archived. |

## Important corrections

- Removed obsolete documentation presenting Requests as enabled.
- Corrected desktop owner/tunnel defaults (3940/3939) without confusing Docker's explicit 3000/3940 mapping.
- Replaced old `desktop.json`/`remote-access.json` settings instructions with the actual typed SQLite sections.
- Removed the unsafe claim that `TorrentFlow__DatabasePath=/data/prod.db` automatically adopts the old Next.js database.
- Separated saved Watchlist from managed Library in the shipped route map, including the confusing `/api/watchlist` name.
- Identified residual History/Activity implementation instead of falsely claiming every old declaration is gone.
- Marked per-download destination/new-folder/component refinements as separate source/preview work; `TitleDownload` in the release has no destination override.
- Replaced unconditional repeated-digest descriptions with the actual continuous-handoff/guarded-recovery/explicit-deletion contract.
- Preserved dated plans and original dirty main documentation snapshots instead of turning historical proof into a current test claim.

## Validation checklist

- [x] Every route in the shipped SPA declaration covered in current-state documentation, with host redirects distinguished from SPA routes.
- [x] All six visible Settings groups and the import page covered.
- [x] Active module set and source references inspected; historical Graphify map used only for orientation (5,034 nodes / 13,775 links), not claimed regenerated.
- [x] Current Windows release and installed preservation claims sourced to recorded actual execution, not a new documentation smoke test.
- [x] Local Markdown links/source anchors and pinned tool/route facts checked by the documentation validator.
- [x] Current docs mirrored to the main workspace without overwriting unrelated source changes; previous dirty documents preserved.
- [x] Scoped whitespace/diff review and documentation-only commit/push (`99b56fd`); no product tag or installed build changed.

No fresh full-app runtime, physical-phone, public provider, Cloudflare sign-in, Jellyfin-server, Docker-host or hardware acceptance is claimed. Existing detailed dated integration proofs remain dated and scoped. The app has known source/preview work and residual compatibility code; documentation does not mark every owner requirement implemented.
