# TorrentFlow 0.4.7 delivery

Owner explicitly authorized publication and installation through the in-app updater on 5 December 2026, followed by startup and download/settings preservation checks. This supersedes the earlier isolation-only boundary for this delivery only. No destructive operation on original media is part of the update.

## Included fixes

Continuous engine-owned payload handoff avoids redundant full-file verification during normal completion. Per-file writer ordering and bounded parallel I/O prevent one blocked file from holding the metadata lock. Managed/raw publication share per-download exclusion, with a separate bounded legacy verification budget. Cleanup errors cannot strand that budget. Explicit owner deletion uses recorded native identity while strict automatic cleanup retains content verification. Lost continuity and process recovery still reauthenticate original torrent pieces.

Returning known storage locations recover without explicit trust confirmation; missing inventory stays per-file. Per-root retained background jobs prevent a slow inventory check from blocking other roots. Version-aware status rejects stale results after disable/replacement. Confirmation and root configuration save offline checkpoints before marker changes, preserve prior identity on failure, exclude competing live identity operations and use temporary marker replacement. Existing Settings controls/design are preserved.

## Source verification

See `handoffs/coordinator-verification-20261205.md` for fresh builds, 13 writer groups, managed/raw actual process-kill recovery of 14 files each, independent hashes, final managed publication/deletion (1,700/886 ms), substitution refusal, real isolated storage return (~4.2 seconds), conflict/cancellation/write failure and real HTTP settings flows. These generated measurements do not establish physical USB, power-loss or non-Windows behavior.

## Delivery checklist

- [x] Owner authorized this release/update.
- [x] Private consistent installed database backup and before-update API snapshots captured. Before: 152 download records, 1,311 targets, 1,694 file bindings, 957 media records, 18 follows, 17 Watchlist records, 2 storage roots, 10 setting sections. Private data stays under local artifacts and is not committed or uploaded.
- [x] GitHub Windows run 47498170661 passed build, exact-package startup smoke, packaging and publication. Release source/tag: a2eba43d8a543f4731b981a6a1788009259d4bad / v0.4.7.
- [x] Downloaded published ZIP and installer; both match SHA256SUMS and GitHub asset digests. Installer SHA256: `3c7498207964b2da3c2de9d14be80ea51bf535bbc359578faea2a07bdba66480`; ZIP: `1dccec1b6424cedafabe99332174db3cd6729e13f7b518ffbd1afbdcbe19ceb7`.
- [x] Exact published executable started with a disposable directory on 3988, reported ready 0.4.7+a2eba43d8a543f4731b981a6a1788009259d4bad, served Downloads, and was stopped after validation.
- [x] Dedicated isolated headless browser opened installed Settings → App → Check now → Update to TorrentFlow 0.4.7. The existing app downloaded and verified its installer, exited and restarted through the normal updater. No direct replacement of installed files was used.
- [x] Installed health ready at the exact release SHA; executable and web-index hashes exactly match the verified release package. Startup log: ready in 2,184 ms; no error/fatal/unhandled lines in the checked new-process startup segment.
- [x] Consistent after-update snapshot retained every captured ID in downloads, targets, bindings, media, follows, Watchlist and preferences. Counts unchanged: 152 Download rows, 1,311 targets, 1,694 bindings, 957 media, 18 follows, 17 Watchlist, 1 scope, 17 preference rows, 2 roots and 10 setting sections. All user settings match, including source/quality/language/Jellyfin settings; only expected updater check metadata is excluded from comparison. Root paths, identity, enabled state, priority, folders, reserve and allowance values match.
- [x] Target state counts unchanged: 2 fetching, 710 done, 302 removed, 297 waiting. Installed Downloads rendered with the two active transfers and live transfer speed; screenshot personally inspected. Original files were not deleted or redownloaded as part of verification. Physical-drive unplug and long-running reliability are not established by this startup check.

Release: https://github.com/fideliskaruri/torrent-aggregator/releases/tag/v0.4.7

Local private backup, before/after snapshots, startup log and screenshot are under `artifacts/release-0.4.7/`; none were committed or uploaded. Existing unrelated dirty changes remain untouched.
