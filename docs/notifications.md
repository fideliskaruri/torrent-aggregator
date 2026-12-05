# Notifications

Current release: 0.4.7. The bell opens `/notifications`; read state belongs to the authenticated user in SQLite. Owner sessions share local-owner notifications, while admitted shared readers only access their own user-scoped entries.

`NotificationWorker` consumes committed target/download events. Current notices include a completed download and a target requiring an owner source pick; the saved-Watchlist sweep can publish its own availability updates. Dedupe keys prevent repeated copies of the same event. Approval/decline/request-fulfillment notifications are not a current Requests workflow; that feature was removed.

Notification links resolve to a title or a download. Posters are hydrated from local work/download association, not fetched by assuming every hash is a title. The unread badge uses its dedicated count endpoint; the inbox page is capped at 100 items while total unread/read-all scope can include older entries.

## API

- GET `/api/notifications?limit=100`: items plus unread count, with handler clamping.
- GET `/api/notifications/unread-count`: lightweight count for the current user.
- POST `/api/notifications/read/{id}`, `/read-all`, `/unread/{id}`: own read state; another user's ID is not writable as yours.
- DELETE `/api/notifications`: clear the current user's inbox. This does not remove downloads or media.
- GET `/api/me`: also includes own unread count; retired request count is not an inbox.

No endpoint accepts an arbitrary notification recipient from the caller. Owner preview changes rendering, not actual server identity. Legacy `/api/activity` and `/api/activity/unread` adapters and SPA history/log remnants remain; do not describe them as a newly supported Activity product. [Requests removal](requests.md).

Source: [NotificationEndpoints](../backend/src/Api/Notifications/NotificationEndpoints.cs), [NotificationWorker](../backend/src/Requests/NotificationWorker.cs), [WatchLaterSweepWorker](../backend/src/Api/WatchLaterSweepWorker.cs). Shared counts/roles/poster cases have scoped test evidence; no fresh end-to-end push-delivery claim is made. Frontend polling follows its current hook/visibility policy rather than guaranteeing a universal fixed delay.
