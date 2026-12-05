# TorrentFlow agent entry point

## Read before every user message

Read `docs/rules.md`, including follow-ups and status questions. In the shared workspace the root entry point designates `app/docs/rules.md` as canonical; that current owner instruction overrides older worktree copies. Follow the latest explicit owner scope, then this repository guidance. Keep `docs/todo-list.md` truthful.

Start technical orientation with `docs/README.md`, `docs/current-state.md` and `docs/architecture.md`. They distinguish installed 0.4.7 from the dirty main checkout, released source and preview work. A mock, a branch name, a version property, a historical proof or an old authorization is not current deployment/permission evidence.

## Protect the owner environment

- Use the environment authorized for this task. Installed 3940, original databases/media and other active instances are not disposable test environments. Do not restart/install/migrate, issue transfer actions or touch original files without applicable explicit authority.
- The 5 December 0.4.7 installation is completed, not standing approval for another install. Default host/launcher/Compose ports are configuration facts, not permission to use an instance.
- Use generated data, explicit unused ports and disposable media. A copied database with paths pointing at real media is not isolated. Disabling the scheduler does not disable every worker.
- Preserve unrelated dirty files, feedback tabs and the side panel. No new delegation without current authorization; completed delegated output needs coordinator source review and independent evidence.
- Never publish private backups, credentials, JWTs, raw installed databases, identifying diagnostic dumps or media. Local artifacts are not automatically safe to stage. Commit paths explicitly.

## UI work

Start from the existing product, user flow and shared design system. Use the workspace's canonical `app/skills/flow-first-ui/SKILL.md` and `docs/rules.md`; resume valid gates and reopen those invalidated by feedback. Do not code before flow/source/research/reuse/information-contract critique. Do not replace established functionality merely to match a mock.

Use `docs/design-system.md` and applicable owner rule IDs. Verify changed UI at 390/768/1280, state/action transitions, return/cancel/error/focus and actual screenshots. Browser verification uses dedicated headless **Playwright MCP**, preserving feedback tabs; no ad-hoc browser-driver scripts. Static text, type-checks and a returned HTML shell are not full interaction proof.

Owner-required future design and installed behavior differ: Library/saved Watchlist remain separate in 0.4.7; Requests is removed. Main-checkout UI and additional feature work are not automatically shipped by the download-system release. Use the current-state matrix before making claims.

## Source and validation

Active code is `backend/src/` + `web/`, with `backend/TorrentFlow.Backend.slnx`. The root solution, `server/`, root `run.sh`, GrabService/WantedQueue and old Next.js guidance are historical. Actual routes come from `web/src/router.tsx` and API registrations; directory names are not product names.

Build/type-check from the current checkout with pinned tools:

```powershell
corepack pnpm@12.4.2 --dir web install --frozen-lockfile
corepack pnpm@12.4.2 --dir web run typecheck
corepack pnpm@12.4.2 --dir web run build
dotnet build backend/TorrentFlow.Backend.slnx -c Release
```

Choose meaningful affected checks from `docs/development.md`. A successful `dotnet test` with no discovered tests is not an end-to-end pass. Fresh builds must succeed before running their executable. Use separate outputs when a running host holds an earlier build. Record skipped/unavailable dependency audits separately from build success.

For bugs, keep the session bug record where available: root cause unconfirmed until reproduced/source-proven, verified false until actual affected behavior passes. Do not invent a session database or mutate installed records just to satisfy tracking. For a season-pack planner fixture use **Scorpion**. Distinguish generated seeders/providers, real process-kill recovery, native files, browser flows and physical hardware.

Parser contracts: unqualified structural titles remain Movie unless coordinates, pack intent or explicit non-feature markers establish another kind; Unsafe is independent. Audio codecs MP3/FLAC/AAC with video evidence are not themselves OST/music markers. Do not infer parser kind from familiarity with a title. Protect these corpus rules when changing parsing/policy.

Existing Graphify output is historical; query for orientation, then verify current source. A manual Mermaid/source map is not a new extraction. Source inspection, tests and installation are separate evidence levels.

## Reporting and docs

Include a Task / Status / Description progress table; status values are started, not started, complete or blocked. No completion claim without observed verification appropriate to the change. Keep limitations explicit and concise.

Update current-state, relevant API/architecture/module docs, tests and the checklist when behavior changes. Keep dated proof historical; do not overwrite it to manufacture acceptance. Original per-page/agent contracts are preserved under `docs/history/agent-instructions-before-20261205.md`; resolve requirements against current owner rules rather than treating obsolete class names, request flows or proof ports as operating instructions.
