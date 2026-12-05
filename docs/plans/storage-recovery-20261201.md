# Connected-drive recovery correction — 1 December 2026

## Goal, boundaries and evidence

Normal reconnect of a known drive must recover automatically, without pressing a trust/confirmation command. Missing media is a per-file problem, not proof that the whole drive was replaced. Keep protection against an actually different drive/folder. Preserve priority, folders, budgets, Jellyfin, guest restrictions, downloads and existing design. Source edits and generated isolated tests only; no installed mutation, marker rewrite on owner drives, media/DB edits, deployment or release. Read-only installed health/roots, native volume IDs and two marker files were used to diagnose this report.

Baseline: installed0.4.6+a9da544. Implementation checkout audit-runtime/deletion-performance, HEAD6677318 plus intentional uncommitted download changes. Do not reset them. Read rules/AGENTS from main app, then current owning source.

Observed on1December: installed D root has reviewRequired, LastError says109 missing files. Its marker root ID matches API root ID, marker serial matches current Windows volume. C configured folder exists but its marker is absent; API has generic review error. Both UI rows unconditionally claim another drive is mounted. Stored DB volume identity was not read directly; D evidence is marker/native/API association, not an assertion that every hidden DB field is known.

## Verified current source / human flow

Settings StorageRow -> onConfirm -> updateStorageRoot(confirmIdentity:true) -> ConfigureRootAsync rewrites marker and clears review. This is a trust-changing command, NOT a recheck.
Watcher Probe -> identity check -> ReviewRequired short-circuit. Valid matching identity cannot clear a previous review. CheckRootAsync also latches root.ReviewRequired, turns >20 or >10% missing records into root-level review/offline, and therefore does not distinguish connectivity from inventory gaps. describe() maps every review to a different disk.

Graphify existing backend/src/graphify-out graph queried, then owning source read; graph is historical, source is authority. Current bridge: StorageWatcher/PollAsync -> LibraryPlacement.CheckRootAsync -> repository.SaveRootCheckAsync + StorageStatus -> ImportEndpoints.RootView -> storage API -> StorageRow. Known-online wake uses TargetPipeline.StorageRootOnlineAsync/WakeStorageWaits and Jellyfin request sync. Keep wake proportional to actual recovery.

```mermaid
flowchart TD
  Poll[Background probe / explicit recheck] --> Exists{Folder accessible?}
  Exists -->|No or transient read failure| Offline[Offline; preserve identity and retry]
  Exists -->|Yes| Identity{Saved volume and root marker match?}
  Identity -->|Yes| Online[Online automatically; clear stale hold]
  Online --> Inventory[Present/missing facts per file; never hold whole drive for missing files]
  Identity -->|Missing or mismatched identity| Review[Needs confirmation; truthful reason]
  Review -->|Known original identity returns| Poll
  Review -->|Explicit Confirm location| Trust[Validate current folder, record identity, save version]
  Trust --> Online
  Review -->|Leave/Cancel| Keep[No trust change; return remains usable]
```

## Ordered implementation slices / checklist

5 December reconciliation: the original unchecked list below is superseded by these evidence-scoped results. Historical sequence is preserved rather than retrospectively asserting every case was run red before editing.

- [x] Matching-drive baseline failure reproduced (`baseline.log`); final real placement audit proves recovery with 24 missing files and rejects missing/wrong identities.
- [x] Root identity/presence correction, truthful review cause and transient-error handling implemented and freshly verified against SQLite/native files.
- [x] Independent watcher recovery jobs, guarded versions, disabled/replaced-root cache protection, legacy retry and scoped cleanup implemented; focused real-watcher harness passed on 5 December.
- [x] Existing Settings inline confirmation, pending/focus/guest behavior and 390/768/1280 screenshots verified on 1 December. No subsequent UI changes; TypeScript check passed again on 5 December.
- [x] Final generated real host on 3991: initial automatic recovery; folder offline/return; wrong marker refusal/original return; healthy version stable. Both returns approximately 4.2 seconds, no confirmation, 24 missing records retained as per-file facts.
- [x] Coordinator reviewed source and independently reran storage, writer, process-kill managed/raw recovery, final publication/HTTP deletion and substituted-file refusal. Evidence: `../handoffs/coordinator-verification-20261205.md`.
- [x] Reproduced initial confirmation/save conflict fixed with an offline checkpoint, preserved prior identity, live-operation exclusion and safe marker replacement; final native and real-HTTP conflict/failure/retry checks passed. The same initial-save protection covers Add and default-root changes. See the final confirmation section of the coordinator handoff.
- [x] Subsequently authorized delivery: 0.4.7 published and installed through the updater on 5 December; exact installed build, startup and preserved downloads/settings verified. See `../release-0.4.7-verification.md`.
- [ ] Physical USB/power-loss/non-Windows testing is not performed or claimed.

### Original slice ordering (historical planning record)

- [x] Read current rules, installed read-only evidence, graph and owning source. Preserve existing storage UI/system; no replacement direction.
- [ ] FIRST failing generated regressions: matching identity + latched review does not recover; >20/>10% missing files takes valid root offline; wrong/missing marker remains refused. Use real LibraryPlacement and repository, not only a rewritten helper.
- [ ] Root checking: derive physical usability from current trustworthy identity, not old ReviewRequired. Missing media updates per-file presence without revoking root identity/online status or deleting records. Do not promote file absence or a transient I/O failure to an asserted different-volume diagnosis. Legacy empty-identity root migration must remain compatible.
- [ ] Watcher: automatically recheck stale review when current saved identity is positively valid; normal unplug/replug restores online/wakes intended waits once, no confirmation. Preserve two-failure offline debounce, bounded probe tasks and deadlines, stale-version rejection, disabled roots and no per-poll full inventory scanning. Never rewrite missing/mismatched identity automatically for already identified roots.
- [ ] Truthful recovery: explicit ConfirmIdentity still required when current identity cannot be established, and never presented as refresh. Never auto-accept replaced volume, another root's marker, malformed marker or missing marker merely because path exists or sizes match. Distinguish unreadable transient marker from definite mismatch where source permits; use existing error/state owners rather than parallel persisted state.
- [ ] Bounded UI correction using existing tokens/StorageRow/INLINE_ACTION: stop describing every review as a different disk. Show actual concise cause/fallback from server. Surface Confirm location inline only in genuine review state so rare recovery is discoverable; keep ordinary reconnect automatic. Reuse existing action/error/version handling; keep pending/double-submit and focus safe. Do not add a new modal or general redesign. Avoid duplicate confirm controls in the overflow if moved inline. Preserve reorder/edit/remove/toggle/budgets/Jellyfin and phone alternatives.
- [ ] Generated actual host/background watcher + Settings flow at390/768/1280, screenshots inspected; failure/pending/Cancel or leave/return, version conflict, keyboard and guest denial checks as applicable. No installed writes. Record simulation versus real native/DB/browser proof.
- [ ] Coordinator code review and fresh affected checks against both changes together.

G0-G5/G8: bounded correction contracts above. G6/G7 reused existing design/components because no new visual pattern or style decision; do not create a research board for a status copy/inline existing action correction. G9-G11 required for affected controls and real backend watcher path. G12 is owner review after coordinator QA, not approval to install.

## Critique and rejected shortcuts

Do not remove disk identity protection or auto-write markers to make warnings disappear. A reused drive letter is not identity. Do not preserve an irreversible root hold for a valid returning drive. Do not interpret all missing inventory as a drive change or make user audit109 files to resume normal use. Do not infer physical USB proof from a fixture; do not disconnect owner's drives for tests. Never re-download/remove existing items on recovery or wake unrelated removed/paused/disabled intentions. Version races and unreadable markers must fail safely without overwriting identities.

## Ownership / Terra deliverables

Storage worker owns only Api/StorageWatcher.cs, Library/LibraryPlacement.Roots.cs, StorageIdentity.cs if necessary, Api/ImportEndpoints.cs RootView projection, web storage-locations.tsx/storage API types if needed, and NEW tools/StorageRecoveryAudit plus storage-only fixtures/docs. NO Engine, Targets, Domain lease/intent, existing download audits, Store proof migrations, or shared todo edits (coordinator owns). Request before expanding files.

Use fresh artifacts/storage-recovery-20261201 build/data; separate loopback port3987 (verify free). Other Terra owns seeder3989. No commits/releases/install. Build must succeed before running new binaries. Report baseline failure, root cause, changed files, exact checks/timing, screenshots and remaining limits in docs/handoffs/terra-storage-recovery-20261201.md. Coordinator reviews code personally.
