# TorrentFlow documentation

Updated 5 December 2026 against installed release **0.4.7** (`v0.4.7`, product commit `a2eba43d8a543f4731b981a6a1788009259d4bad`). Documentation-only follow-up commits do not change that executable.

## Current reference

| Document | Covers |
|---|---|
| [Current app state](current-state.md) | Every main screen, implemented features, removed features, source-only work and evidence limits |
| [Architecture](architecture.md) | Frontend, modules, data ownership, background workers, read/command flows and expensive boundaries |
| [API guide](api.md) | Registered API families, roles, state-changing calls, errors and compatibility routes |
| [Development](development.md) | Current source, build/run commands, isolation, testing and release procedure |
| [Operations](operations.md) | First setup, settings, data/secrets, backups, diagnostics, updates and network exposure |
| [Download lifecycle](download-lifecycle-current.md) | Piece verification, completion, recovery, deletion and returning drives |
| [Remote access](remote-access.md) | Cloudflare Access, local/LAN trust, roles and listener configuration |
| [Windows](windows-install.md) / [Docker](docker.md) | Platform-specific installation and hosting |
| [Sources](sources.md) | Metadata/indexer configuration and provider-specific behavior; verify detailed old implementation names against current source |
| [Notifications](notifications.md) / [Scheduling](scheduling.md) | Current notification and queue/automation contracts |
| [Requests removal](requests.md) | Retired title requests and remaining read-only sharing |
| [Release verification](release-0.4.7-verification.md) | What was actually built, tested, published, installed and preserved |
| [Documentation audit](app-documentation-audit-20261205.md) | App-wide coverage, corrected obsolete claims and validation limits |

## Requirements, work in progress and history

[Owner rules](rules.md) are requirements and authority boundaries, not a list of already shipped UI features. [Todo](todo-list.md) separates current delivery from dated checkpoints. Design-system studies and the proposed single-Watchlist navigation are not the installed interface merely because a mock exists.

The workspace's main `app/` checkout contains uncommitted work on `codex/performance-audit` (base `6bd79ba`); the released fixes are in `audit-runtime/deletion-performance` on `codex/release-0.4.7`. Do not treat either branch name or a local version property as proof of the installed build. Use the release tag and `/api/health` for that.

`rebuild-plan.md`, `behaviour-inventory.md`, `AGENT-GUIDE.md`, architecture proposals, dated plans, audits and proof directories preserve their original scope. They may describe older Next.js/`server/` implementations, unshipped work or synthetic tests. Their age-specific claims do not supersede the current reference above. Historical evidence remains useful; it is not permission to operate on real media or to rerun installations.

Treat files named `*plan*`, dated `*audit*`/`*proof*`/research/review/checkpoint records and archived agent instructions as their stated historical/source scope unless this index identifies a current reference. `design-system.md` and owner requirements remain design authority, not implementation acceptance. A current release-verification document is delivery evidence, not a guarantee of every app integration.

No documentation update itself re-tests every integration. Distinguish source inspection, controlled regression tests, real isolated app flows and installed observations; the release record lists the limits.
