# Download and storage lifecycle — shipped in 0.4.7

This describes the released 0.4.7 implementation. Source: tag `v0.4.7`, commit `a2eba43d8a543f4731b981a6a1788009259d4bad`. Older proof reports describe their dated checkpoints; they do not override this flow. Installation and preservation results are recorded in [the release verification](release-0.4.7-verification.md).

## Completion and deletion

| Phase | Current behavior | Safety boundary |
|---|---|---|
| Transfer | MonoTorrent authenticates received pieces against the torrent hashes. | Invalid pieces are not accepted as complete. |
| Stop/drain | Await outstanding writes and stream flushing; stop seeding. | A failed flush invalidates handoff and trusted resume eligibility. This is not a power-loss durability guarantee. |
| Normal Windows completion | Transfer continuously retained native file handles to publication, once. | Path, size, selected-piece completion and uninterrupted handle ownership must match. Evicted, overflowed or resumed files cannot use this shortcut. |
| Lost continuity or crash | Use the guarded verifier and original torrent metadata, or check an existing valid legacy digest receipt. | A persisted typed receipt or resume bit is not fresh proof of unchanged bytes. |
| Publication | Persist rename/proof intent, retain file ownership through no-overwrite rename, then commit bindings, inventory, receipts and Done together. | Per-download exclusion spans raw and managed paths. A bounded legacy budget does not hold up an independent eligible owned handoff. |
| Explicit owner deletion | Validate the captured association and recorded native object identity; unlink the selected owned objects without another full-file digest when eligible. | An identical-byte replacement with another native identity is refused. Older or unbound files without the necessary receipt retain conservative verification. |
| Automatic cleanup | Keep strict content/torrent verification where required. | Do not reuse the explicit-owner identity-only policy for unattended cleanup. |

Piece-writer operations are ordered per file and share a bounded I/O budget; metadata locks do not cover disk operations. Retained handles have bounded capacity and single-consumer ownership. Cleanup attempts all sibling handles and always releases an acquired legacy permit, including on failure or cancellation.

Main owners: `Engine/LeasedPieceWriter.cs`, `Engine/CompletionHandoff.cs`, `Targets/DownloadFiling.cs`, `Targets/RawPublication.cs`, `Targets/TargetDownloadDeletion.cs`, `Library/DownloadFiling.cs`, `Library/PayloadFile.cs`. The nullable `FileOperation.verificationKind` migration distinguishes the new receipt; it does not manufacture a digest.

## Storage return and confirmation

Ordinary known-drive return is automatic: accessible folder + matching root marker + matching native volume identity. Stale review clears when identity is positively established. Missing files remain per-file facts and do not take an otherwise identified drive offline. A missing, malformed or mismatched marker still needs explicit confirmation. An unreadable marker is an offline/retry condition rather than proof of a different drive.

The watcher retains at most one probe and one recovery job per root. Recovery owns its own service scope and does not block polling other roots. Repeated polls do not spawn replacements for a held job. Guarded versions, enabled state and version-aware status prevent old results from overriding newer configuration. Healthy roots are not fully inventoried every poll; cache reads on the polling path perform no filesystem fallback.

Explicit identity changes save an offline review checkpoint before replacing a marker. Existing roots retain their previously trusted serial/path until final commit. Live confirmation excludes competing identity checks/removal/path changes; cancellation releases that exclusion. Same-directory temporary marker replacement avoids truncating the old marker on a handled write failure. A failed initial database save leaves the marker untouched. A persisted incomplete new location remains review-only; its error tells the user that it was saved and should be confirmed rather than added again.

Main owners: `Api/StorageWatcher.cs`, `Library/LibraryPlacement.Roots.cs`, `Library/StorageIdentity.cs`, `Library/StorageStatus.cs`, and the existing Settings storage-location component. Complete import scans retain their own missing-file confirmation/pruning rules; ordinary root checking does not confirm or prune missing records.

## Evidence and limits

See [the coordinator verification](handoffs/coordinator-verification-20261205.md) for actual generated transfers, independent hashes, process-kill recovery, failure injection, API deletion, blocked-drive isolation and real-host storage/settings flows. The tests use disposable data. Published package and installed-file checks, startup and before/after record/settings preservation are in the release record. Local private backups and screenshots are not committed or uploaded.

Physical USB swaps, abrupt power loss, non-Windows native behavior and extended uptime are not established by these tests. No filesystem/database atomic transaction or universal zero-I/O guarantee is claimed.
