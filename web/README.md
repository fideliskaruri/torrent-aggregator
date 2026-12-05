# TorrentFlow web

React 19 + TypeScript + Vite SPA, served by the active ASP.NET Core host in `backend/src/Api`. `src/app/**/page.tsx` is a retained directory convention, not Next.js. Routes are declared in `src/router.tsx`; navigation/capabilities and server authorization are separate concerns.

[Current app state](../docs/current-state.md) distinguishes installed 0.4.7 from uncommitted main-checkout UI work. In 0.4.7 Library and saved Watchlist remain separate, Requests is disabled and some legacy route declarations remain. Do not copy a proposed navigation map into documentation as if it shipped.

From the repository root:

```powershell
corepack pnpm@12.4.2 --dir web install --frozen-lockfile
corepack pnpm@12.4.2 --dir web run typecheck
corepack pnpm@12.4.2 --dir web run build
$env:VITE_API_PROXY = 'http://127.0.0.1:3988' # your assigned disposable backend
corepack pnpm@12.4.2 --dir web run dev
```

Vite development binds loopback 5173, preview 4173; the default API proxy target is 5100. Set the actual assigned backend explicitly. Do not proxy a UI audit to the installed app or mount original media just because the browser is isolated.

The build type-checks and writes `web/dist`; the host serves that build or published adjacent `wwwroot`. Source edits do not change an already published/installed SPA. Root `run.ps1` only builds web when its index is missing, so explicitly rebuild after changes.

Query/mutation hooks own page identity, pending/error/last-good state and polling. Rich title metadata, progress and optional Jellyfin state are separate reads. Search is a shared overlay with durable `/search` entry/return handling. An owner requester-preview changes rendered capabilities only; it never raises the server session's authority.

UI work follows the workspace owner rules, existing design system and required flow/visual review. Browser verification uses a dedicated headless Playwright MCP session and real control-to-state assertions; preserve feedback tabs. A successful type-check or HTTP index response is not a rendered flow test. [Development and verification](../docs/development.md).
