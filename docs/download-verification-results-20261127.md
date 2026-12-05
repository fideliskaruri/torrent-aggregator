# Download verification simplification: implementation and evidence

27 November 2026. Release checkout `audit-runtime/deletion-performance`, branch `fix/deletion-performance`, base runtime a9da544 (0.4.6), documentation HEAD 6677318. Changes remain source-only; no release, installation, original-data mutation or public-torrent test in this assignment. Main UI checkout and feedback tabs preserved.

## What changed

- Windows engine payload writes now use the existing native ownership guard through a Domain factory/interface, rather than a second Win32 implementation or new package. The piece writer serializes handle lifetime with asynchronous I/O, honors zero/unlimited and lowered handle limits, bounds retained handoffs, rejects unexpected file lengths and refuses overwrite/link paths.
- MonoTorrent 3.0.2 closes payloads in DownloadMode before emitting Seeding. Preserve eligible continuously owned verified objects at that actual close boundary. Flush, stop and hand them to managed/raw publication without closing/reopening. Record typed `engine_owned_pieces_v1` receipt plus native identity; nullable digest alone is never proof.
- Ordinary fresh completion no longer rereads the whole payload for another piece check/SHA256. Header inspection, claims, binding/intent revalidation, no-overwrite rename and durable inventory/receipt commits remain.
- Explicit API deletion may unlink the recorded native object without hashing, including same-object edits. Byte-identical replacement objects are refused. Legacy/no-identity data retains its old guarded digest behavior. Pending/Verified receipts cannot authorize deletion of completed managed inventory.
- Strict automatic cleanup never uses identity alone as unchanged-content proof. Typed no-digest receipts require original-torrent verification against held selected files and correct boundary bindings. Missing metadata/verifier refuses cleanup. Legacy digests remain supported.
- Across crash/restart, lost leases cannot be recreated from a durable marker. Verify original touching pieces again. Null/null inventory digests are not accepted as equivalent content. Restored manager bits are ineligible for the fresh fast path.
- Failed flushes invalidate existing resume artifacts and cannot create trusted ones; shutdown retains the unclean marker while an entry has failed flush state. A fresh verification is still required before trusting its bytes.
- Nullable FileOperation verificationKind migration tested through populated legacy upgrade and rollback. Its raw SQLite DROP COLUMN avoids a missing target model in the preceding hand-authored migration.

## Measurements and tests

All files generated under artifacts; native Windows/loopback tests, not external-drive benchmarks. Individual samples, not statistical medians. Independent output hashes are test oracles; they are not product-side hashing.

| Evidence | Observed result |
|---|---|
| coordinator-final-ownership.log | 13 initial cases passed, including 512 MiB explicit deletion 46 ms/0 hash bytes; strict 491 ms/536870912 hash bytes; legacy 429 ms/full hash; 2 GiB explicit 206 ms/0 hash bytes |
| coordinator-final-ownership-typed.log | 13 cases passed including additional typed-marker/no-verifier strict refusal; large-file case runs separately |
| coordinator-owned-writer.log | Six focused groups: actual read/write/flush; external writer/rename denial; consumed-once handoff and rename identity; eviction/bounds; concurrent write/close; wrong-length preservation; flush-failure eligibility refusal; actual native handle closure |
| coordinator-owned-full-flow.log | Private playable download: 61223967 bytes, 14 files Done, independently correct hashes; publication 1128 ms, engineHandoffFiles14, zero verifyReadBytes/shaBytes; real API deletion 564 ms/0 hash bytes |
| coordinator-owned-raw-flow.log | Actual raw publication Done and independently correct payloads; explicit removal 290 ms/0 hash bytes/14 files |
| coordinator-owned-regression-1..4.log | Strict original-torrent cleanup; same-object edit refused with siblings retained; corrupted detached data not published; selective pure-v2 real download/publication/deletion passed |
| coordinator-final-regression-1..5.log | Interrupted rename recovery, failed drain, pause/remove during legacy verification and supported V1/V1-padding/hybrid/V2 including empty/short files passed |
| coordinator-final-sparse-boundary.log | Sparse boundary allowed only when required bytes authenticate; corrupt/missing boundary refused |
| coordinator-crash-recover-False.log | Actual process termination after first rename/before inventory, then new process: all14 episodes Done/readable, independent hashes correct, no seeder |
| coordinator-crash-recover-True.log | Bytes altered while stopped: original-torrent verification refused typed receipt; files retained |
| coordinator-raw-crash-recover.log | Mixed renamed/partial raw recovery in new process:14 independently correct files, no seeder |
| coordinator-failed-flush-resume.log | Deterministically injected failed-flush entry invalidates old resume, refuses handoff, then guarded publication completes14 correct files. Writer flush-throw test separately verifies the actual writer failure branch |
| coordinator-active-owned-{subset,kept,locked}.log | New writer enabled: cancel14 of16 active episodes while survivors finish correctly; kept files retained; locked-file hold/retry settles. HTTP samples789/729/888 ms. Unconsumed survivor handoff explicitly released before independent external reading. |
| coordinator-ui-host.log | Isolated real host3964/headless browser:14 Ready; episode Open HTTP200/178 ms, VLC launched with exact generated path; Cancel kept14 files; browser confirmation removed14 physical files and all Download/DownloadFile/MediaFile/FileOperation rows. Delete HTTP953 ms, payload removal126 ms, 0 hash bytes |
| downloads-mobile-ready.png | Headless390x844:14 Ready/Open actions, no page overflow; desktop1280x900 confirm/cancel flow also exercised |

Artifact logs are local under artifacts/system-latency and not committed media/private data. The final acceptance runs after resume-safety changes (coordinator-acceptance-1..4.log) passed: fresh managed publication14 owned handoffs/0 reread bytes, API delete584 ms; raw delete293 ms; unrelated command23 ms during held drain; Downloads read140 ms during held engine gate. Browser console connection refusals started only after the isolated host was intentionally stopped; they are not counted as in-flow success errors.

## Background workers and review disposition

Assignments and test matrix live in docs/handoffs/verification-*.md. Go Haiku supplied explicit-deletion implementation and independent test/review findings. Muse was unavailable without changing privacy settings, which was not done. Go reached its rolling quota; no paid overage was enabled. Free Nemotron/Mimo were used afterward. Their broad ownership implementation was incomplete/unsafe; stopped those runs and completed/reviewed the engine/publication integration directly. No incomplete worker output was installed.

Accepted review items: receipt association/Done state, actual publication-to-API deletion proof, raw explicit-delete wiring, cancellation/mid-unlink tests, cap0 semantics, retained overflow and async acquire/close race. Fixed and tested.

Rejected review items: (1) proposed strict identity-only automatic cleanup; (2) relaxing continuous ownership after eviction; (3) persisting in-memory handoff as if it proves unchanged bytes after restart; (4) claimed FileStream native handle leak. The SafeFileHandle constructor boolean is isAsync, not ownsHandle. Runtime reflection and IsClosed assertion confirm actual disposal. Do not implement those suggestions.

Coordinator discovered/fixed the pinned engine's pre-Seeding close boundary, the migration rollback issue and failed-flush resume gap. Independent agent statements alone were not acceptance evidence.

## Limits / remaining delivery

Delivery update — 5 December: the isolated checkpoint below was subsequently reviewed, extended and shipped in 0.4.7. The in-app update, exact installed build, startup and preserved downloads/settings passed; see `release-0.4.7-verification.md`. Current behavior is in `download-lifecycle-current.md`. The older no-publication statement below describes 27 November only.

- Windows native-lease optimization only. Other platforms deliberately retain the existing verifier; no physical Linux/macOS, phone, screen-reader or USB-unplug test claimed.
- Broken lease continuity, restored resume bits, capacity fallback and crash ambiguity still require real integrity reads. This is intentional, not a claim of zero disk I/O everywhere.
- Old/unbound imported inventory has no new ownership receipt and remains conservative; do not silently fast-delete it.
- This is the verification/deletion simplification, not proof that every possible acquisition, audio, provider, UI or external-drive defect is fixed.
- No commit, publication or installed update in this assignment. Delivery remains separate from these isolated tests.
