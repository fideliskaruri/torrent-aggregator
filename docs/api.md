# Current API guide

Source-backed overview for **0.4.7**, 5 December 2026. Paths below describe the tagged ASP.NET implementation, not the old `server/` controllers or a full generated OpenAPI specification. [Current state](current-state.md) describes the product; [architecture](architecture.md) identifies owners.

## Common behavior

- Use the running instance's base URL. Desktop defaults to `http://127.0.0.1:3940`; an audit must use its assigned isolated port/data. Port 3000 belongs to the Docker default, not every installation.
- `/api/health` returns process/database readiness and exact informational build version. An HTTP 200 HTML SPA fallback is not evidence that an API route exists: unknown API paths explicitly return JSON 404.
- There is **no general `GET /api/settings`**. Use the typed settings routes below.
- Capability checks are server-side. Local owner, tunnel owner and tunnel shared reader are not interchangeable. Desktop update/settings and remote-access mutations require the local listener; file opening is unavailable through the tunnel/in containers.
- State-changing browser calls enforce origin/site checks. Do not replay guessed mutation endpoints against installed data to document or test them.
- JSON/error shapes are adapter-specific. Some return `error`/`message`, others `failure: {code,message}` or a typed action result. Root operations return `{root,failure}`; a parser must not assume every 400 has a top-level `message`.
- Optimistic version conflicts require rereading current state, not blindly repeating an old body. A successful acquisition response means intent was accepted, not that transfer or file publication completed.

## Session and catalog

Owner: [AccessModule](../backend/src/Api/Access/AccessModule.cs), [CatalogEndpoints](../backend/src/Api/Catalog/CatalogEndpoints.cs), [TitleReleases](../backend/src/Api/Catalog/TitleReleases.cs).

| Methods | Path | Purpose |
|---|---|---|
| GET | `/api/me` | Role, local/tunnel access, identity and unread notifications. `pendingRequests` is compatibility data, not an active inbox. |
| GET | `/api/features` | Container/open-folder capabilities and display-path mapping metadata. |
| GET | `/api/search/titles`, `/api/suggest` | Title search and suggestions. |
| GET | `/api/browse`, `/api/recommendations` | Browse rails and recommendations. |
| POST | `/api/artwork` | Artwork request/resolution; presence of POST does not grant general management authority. |
| GET | `/api/title/{workKey}` | Rich title detail and the requested season/context. |
| GET | `/api/title/{workKey}/extras`, `/progress`, `/links` | Optional/richer detail, live progress and linked identities. |
| DELETE | `/api/title/{workKey}/links/{provider}/{externalId}` | Owner identity-link management. |
| GET | `/api/title/{workKey}/releases`, `/releases/previous` | Owner source search/previous-source evidence. |
| POST | `/api/title/{workKey}/releases` | Submit a scoped protected release choice. Not arbitrary unvalidated source admission. |
| POST | `/api/title/{workKey}` | Owner film/season/episode acquisition. Exact body is `TitleDownload` in DownloadEndpoints. |
| PUT | `/api/title/{workKey}/quality`, `/api/targets/{targetId}/quality` | Persist work/target quality constraints through Targets. |

## Transfers and files

Owner: [DownloadEndpoints](../backend/src/Api/DownloadEndpoints.cs), [ReleaseReplacementEndpoints](../backend/src/Api/ReleaseReplacementEndpoints.cs), [FolderEndpoints](../backend/src/Api/Desktop/FolderEndpoints.cs).

| Methods | Path | Purpose |
|---|---|---|
| GET | `/api/client/torrents` | Transfer/read projection, not a raw database table dump. |
| POST | `/api/client/torrents` | Pause/resume/force/remove/delete selected downloads according to the action contract. File deletion is actual guarded disk work. |
| GET | `/api/wanted` | Searching/waiting acquisition projection. |
| POST | `/api/downloads/{transferId}/find-another` | Change an eligible active target's source; not the same as completed-file replacement. |
| POST | `/api/downloads/{transferId}/keep` | Existing explicit keep action; consult its state preconditions. |
| POST | `/api/downloads/{transferId}/open` | `{mode:"open"}` or `{mode:"reveal"}`; native server player/file manager after ownership/presence checks. |
| POST | `/api/torrent/send` | Advanced torrent/external-client intake adapter. Do not bypass normal authorization or ownership checks. |
| GET | `/api/settings/browse-folders` | Browse server folders. Browser/phone paths are not server paths. |
| POST | `/api/settings/open-folder` | Native server folder/reveal action. |

Selection scope, shared-pack siblings, kept files, paused/removed intent, stale list state and physical file errors matter. Do not document “remove record, keep files” as physical deletion. See [download lifecycle](download-lifecycle-current.md).

## Library, saved Watchlist and replacement

Owner: [LibraryEndpoints](../backend/src/Api/LibraryEndpoints.cs), [WatchLaterEndpoints](../backend/src/Api/WatchLaterEndpoints.cs), [CatalogEndpoints](../backend/src/Api/Catalog/CatalogEndpoints.cs).

| Methods | Path | Purpose |
|---|---|---|
| GET/POST/PATCH/DELETE | `/api/watchlist` | Historical shared API name: managed Library projection plus save/edit/remove adapters, including saved-for-later rows by their own ID. Request body and intent determine monitoring versus saving; do not infer membership from the URL name alone. |
| GET | `/api/watch-later` | Saved Watchlist projection. |
| GET | `/api/library/cleanup` | Existing cleanup projection; not blanket permission to delete a directory tree. |
| GET/POST | `/api/library/delete` | Exact preview and explicit confirmed removal. |
| POST | `/api/library/ondemand` | Owner on-demand acquisition. |
| POST | `/api/library/files/{mediaFileId}/find-another` | Create eligible replacement work for an owned file. |
| POST | `/api/library/files/{mediaFileId}/keep-new`, `/keep-both` | Explicit completed replacement decisions. |
| GET | `/api/library/watch-state` | Optional Jellyfin state, independent of the core local Library read. |

Saved-title actions and storage/monitoring preferences have additional parameters at their actual owner. Existing component callers are the body contracts; do not revive old request-approved acquisition routes.

## Storage roots and import

Owner: [ImportEndpoints](../backend/src/Api/ImportEndpoints.cs).

| Methods | Path | Purpose |
|---|---|---|
| GET/POST | `/api/library/roots` | List/add enrolled server storage locations. |
| PUT/DELETE | `/api/library/roots/{id}` | Versioned root settings/explicit confirmation or safe removal. |
| PUT | `/api/library/roots/order` | Submit every configured root ID once in the desired priority order. |
| POST | `/api/library/roots/{id}/rescan` | Explicit import/rescan work; not ordinary polling. |
| POST | `/api/library/roots/{id}/jellyfin/sync`, `/jellyfin/remove` | Explicit folder sync/removal in Jellyfin. |
| GET | `/api/library/owned/{workId}` | Owned-file projection for work/episode/film scope. |
| POST | `/api/library/imports/scan` | Start a scan job. |
| GET | `/api/library/imports`, `/imports/{id}` | Review/job state. |
| POST | `/api/library/imports/{id}/confirm`, `/dismiss` | Explicit decisions for scanned candidates. |

`LibraryRootInput`/`LibraryRootConfiguration` define bodies in Domain. Configuration carries `expectedVersion`, priority, enabled state, kinds and reserve/allowance changes; `confirmIdentity` is a trust-changing action. An initial conflict does not rewrite the marker. If Add saves a review checkpoint but cannot finalize its marker, `RootNeedsConfirmation` explains that the location was saved and should be confirmed, not added again. See [the lifecycle](download-lifecycle-current.md).

## Settings, integrations and automation

| Owner | API family | Responsibilities |
|---|---|---|
| DownloadEndpoints | GET/PUT `/api/settings/client` | Setup/client quality/language/capacity/engine preferences exposed to the SPA. |
| SettingsEndpoints | `/api/settings/sources`, `/sources/{id}`, `/sources/{id}/test` | Indexer/provider configuration and explicit tests. |
| SettingsEndpoints | `/api/settings/tmdb`, `/tmdb/test` | Optional protected TMDB credential management/test. |
| JellyfinEndpoints | `/api/settings/jellyfin` and `/signin`, `/users`, `/options`, `/mappings/suggest`, `/mappings/verify`, `/test` | Integration configuration/sign-in/users/options/path verification. Read source for methods and body; secrets are never returned as plaintext settings. |
| JellyfinEndpoints | `/api/jellyfin/suggestions`, `/suggestions/dismiss`, `/orphan-paths` | Recommendations and owner folder maintenance. |
| AccessModule | GET/PUT `/api/settings/remote-access`, GET `/check` | Local-listener configuration and explicit Cloudflare setup check. |
| DesktopEndpoints | GET `/api/desktop`, PUT `/api/desktop/settings` | Published Windows version/update/autostart state. |
| DesktopEndpoints | POST `/api/desktop/update/check`, `/update/install` | Real update check and installation; never harmless test calls. |
| AutomationEndpoints | GET/POST/PATCH/DELETE `/api/rules`, POST `/api/rules/run` | Rule configuration and explicit execution. |
| AutomationEndpoints | GET `/api/follows`, PUT `/api/follows/{workKey}`, POST `/api/automation/run` | Monitoring and automation control. |

Current source owners: [SettingsEndpoints](../backend/src/Api/SettingsEndpoints.cs), [JellyfinEndpoints](../backend/src/Api/JellyfinEndpoints.cs), [AutomationEndpoints](../backend/src/Api/Automation/AutomationEndpoints.cs), [DesktopEndpoints](../backend/src/Api/Desktop/DesktopEndpoints.cs), [AccessModule](../backend/src/Api/Access/AccessModule.cs). Do not use GET `/api/settings` as a smoke test.

## Notifications and compatibility

`/api/notifications` supports GET/DELETE, GET `/unread-count`, POST `/read/{id}`, `/read-all`, `/unread/{id}`. All operate on the authenticated user; clearing the inbox does not delete downloaded media. `[limit]` is bounded by the handler.

`/api/activity` and `/api/activity/unread` remain legacy read adapters. The presence of legacy history routes/records is not approval to rebuild an Activity feature. `/api/requester/library` remains read-only sharing. `/api/requests/{**path}`, `/api/requester/requests/{**path}` and `/api/requester/seasons` are retired and return `410 feature_removed` when reached through the applicable guards; forbidden callers can be refused earlier. `canRequest` and `canReviewRequests` are false in the released frontend.

This guide groups implemented API families. It deliberately does not claim a generated schema, universal error shape, comprehensive live endpoint test or authorization based only on a URL spelling.
