# Isolated Mock-Time & Oracle Harness Pattern

Keep all scenario servers, oracle dumps, and screenshot capture scripts in `<artifactDir>/scratch/` so the git repository stays clean.

## 1. Built-In Dev Mock Clock (`apps/web/src/lib/clock.ts`)

`po-dashboard` already ships a localhost/dev-only clock override in [apps/web/src/lib/clock.ts](../../../../apps/web/src/lib/clock.ts):

- **Set & freeze clock:** `http://127.0.0.1:4201/?mockNow=2026-12-30T08:10:00-06:00&freezeClock=1`
- **Dark mode toggle:** Append `&theme=dark` (or let the participant toggle in-app if testing theme switching).
- **Advance time on the same persistent DB (Round 2):** Navigate to `http://127.0.0.1:4301/?mockNow=2026-12-30T12:50:00-06:00&freezeClock=1` — `sessionStorage` updates automatically and all prior API mutations remain in memory.
- **Clear override:** `?mockNow=clear`.
- **Safety:** Strictly gated to `import.meta.env.DEV || hostname === 'localhost' || hostname === '127.0.0.1'` (no-op in production).

Always verify new time-sensitive UI reads `getNowMs()` / `getNow()` from `apps/web/src/lib/clock.ts` rather than raw `Date.now()` / `new Date()`.

## 2. Building Before Launching the Harness

```bash
npm run build && npm --workspace @po/api run build:test
```

This produces:
- `apps/web/dist/` — production static bundle served directly
- `apps/api/dist/app.js` — `createApp()` Hono application
- `apps/api/dist-test/tests/inMemory/index.js` — `createInMemoryRepository()` for isolated per-port DBs

## 3. Per-Port Isolated Server Architecture

Spawn one Node `http.createServer` per scenario port (`4201..4212` for Round 1, `4301..4309` for Round 2) on `127.0.0.1`:

```js
// Sketch for <artifactDir>/scratch/interview-server.mjs
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { createApp } = await import(pathToFileURL(path.join(REPO_ROOT, 'apps/api/dist/app.js')).href);
const { createInMemoryRepository } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'apps/api/dist-test/tests/inMemory/index.js')).href
);

// Per scenario:
// 1. Create a fresh `repo = createInMemoryRepository()` and seed baseline prior days
//    + scenario-specific feeds, sleepLogs, carryover, and child settings.
// 2. Wrap `honoApp = createApp({ repo })` and keep `actionLog = []`.
// 3. Route handlers:
//    - GET  /__oracle -> JSON { id, port, mockNow, child, feeds, sleepLogs, actionLog }
//    - POST /__reset  -> re-seed repo & clear actionLog
//    - /api/*         -> forward to honoApp.fetch(Request); append non-GET mutations to actionLog
//    - GET  / (no ?mockNow=) -> 302 redirect to /?mockNow=<scenario.mockNow>&freezeClock=1[&theme=dark]
//    - Static assets  -> serve from apps/web/dist with SPA fallback to index.html
```

### Seeding Tips
- **Seed 2–3 prior days of realistic feeds** (not just today) so rolling averages, usual intake by hour, and yesterday's same-time pace tick behave identically to production.
- **Match timezone offsets explicitly** (e.g., `-06:00`) in both seeded ISO timestamps and `?mockNow=` so day-cycle boundaries (`7:00 AM` reset) match exactly.
- **Record every non-GET request** (`method`, `path`, `status`, parsed JSON `body`) in `actionLog` so you can reconstruct the exact sequence of mutations even if a user deleted or undid an entry.

## 4. Harvesting Oracle Snapshots

After all browser subagents complete, fetch every port's `/__oracle` into `<artifactDir>/scratch/oracle-snapshot.json` via a small Node script (`fetch('http://127.0.0.1:4201/__oracle')`). Inspect:
- Unexpected row counts (e.g., `> 1` `day_wake` in the same cycle)
- Wrong event kinds or timestamps (e.g., `day_wake` logged at 8:40 PM)
- Unclosed or absurdly stretched sleep sessions (`endedAt - startedAt > 3h` on a nap)
- Persisted settings/carryover links vs. what the user thought they saved

## 5. Capturing Clean Matching AFTER Screenshots (Phase 6)

For the final `before-and-after-review.md` artifact, drive the final build with Playwright (`npx playwright` / `playwright` imported from the workspace) against the same isolated scenario ports at `viewport: { width: 390, height: 844 }`, `deviceScaleFactor: 2`:
- Perform the exact user interaction for each showcase scenario (e.g., tap `Still awake`, open `Catch up`, confirm bedtime in dark mode) so the AFTER shots demonstrate live post-action states, not just static initial loads.
- Save PNGs directly into `<artifactDir>/before-after-shots/` so Markdown artifact carousels can embed them via absolute path.
- Always stop the daemon server via `manage_task` (`kill`) immediately after capturing shots.
