# Title Requests — removed

Title-request submission, owner inbox, approval/decline/retry and request reconciliation were removed in **0.4.6** and remain removed in **0.4.7**. This supersedes the earlier requester product design.

- SPA `/requests/*` redirects home; no Requests navigation or Request/Review action is enabled.
- `canRequest` and `canReviewRequests` are false for both roles.
- Retired `/api/requests/{**path}`, `/api/requester/requests/{**path}` and `/api/requester/seasons` return `410 feature_removed` when reached. Access guards may refuse a caller earlier.
- Read-only sharing remains, including `/api/requester/library` and permitted browse/title/own-notification reads. The role is still internally called `requester`; the name does not restore request permission.
- `Request`, `RequestItem`, request-origin enums/settings and the `TorrentFlow.Requests` assembly can remain for stored compatibility and automation/notification code. Their presence is not an active title-request workflow.
- Existing downloads, automation, notifications and owner settings were preserved. Requests removal does not authorize deleting old media or user data.

Owners: [retired adapters](../backend/src/Api/Requests/RequestEndpoints.cs), [access allow-list](../backend/src/Api/Access/AccessMiddleware.cs), [frontend capabilities](../web/src/lib/capabilities.ts), [router](../web/src/router.tsx).

The main workspace checkout contains older/uncommitted Requests UI source. It does not describe the shipped 0.4.7 behavior. Historical request plans/proof should not be used to re-enable these actions. [Whole-app state](current-state.md), [sharing](remote-access.md), [release record](release-0.4.7-verification.md).
