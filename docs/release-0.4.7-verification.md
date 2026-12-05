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
- [ ] Exact versioned package build and disposable startup check.
- [ ] Published installer/checksum verification.
- [ ] Install through existing in-app updater.
- [ ] Installed exact version/health plus preserved IDs and settings verified.
