---
title: Modularize App for Lower Merge Conflicts & Parallel Agent Work
status: in_progress
priority: medium
created: 2026-12-28
---

# Modularize App for Lower Merge Conflicts & Parallel Agent Work

## Goal

Break up the shared "magnet" files and large monoliths across `apps/web`, `apps/api`, `packages/shared`, and `e2e/` along clean domain boundaries (`feeds`, `dashboard/charts`, `profile`, `backlog/issues`). This keeps the codebase easier to navigate and dramatically reduces merge conflicts whenever multiple agents (or PRs) run concurrently.

## Constraints

- **Zero behavioral regressions:** Pure structural refactors; all existing unit, Postgres integration, and Playwright E2E tests must stay green after every step.
- **Keep Flyway strict (`outOfOrder=false`):** Do **not** enable `-outOfOrder=true`. Keep sequential `V6`, `V7`, … migrations and resolve any parallel migration number collisions via rebase.
- **No Tailwind:** Keep Nordic-Clinical CSS tokens from `apps/web/src/styles/base.css`; co-located CSS files are fine (and easy to retire during Phase 4 Material Design migration).
- **Do not touch legacy root files** (`index.html`, `log.html`, `styles.css`, `app.js`, `log.js`, `tests/dashboard.test.js`).

---

## Ordered Steps (Highest ROI First)

Each step can be landed independently as its own commit (or PR).

### Step 1 — Eliminate the Every-PR Append-Only Magnets (~20 min, ~75% of conflicts)

- [x] **Split Playwright E2E suite (`e2e/`):**
  - Extract `resetDb()` into `e2e/helpers/db.ts`.
  - Split `e2e/app.spec.ts` into feature-focused specs:
    - `e2e/dashboard.spec.ts` (hero pacer, fortification, unit/theme toggle, weight)
    - `e2e/logging.spec.ts` (log feed, carry-over flow, scale tare, time preview, edit/delete/undo)
    - `e2e/charts.spec.ts` (daily charts, horizontal scroll, archival drawer)
    - `e2e/backlog.spec.ts` (report issue modal, `/backlog`, 4-stage status workflow, drag-and-drop)
- [x] **Split `apps/web/src/styles/app-additions.css` (~680 lines) by feature:**
  - Replace the single global append file with feature stylesheets imported directly by their components (bundled automatically by Vite):
    - `apps/web/src/styles/modals-toast.css` (`.modal-*`, `.undo-toast*`, `.btn-*`)
    - `apps/web/src/styles/feeds.css` (`.web-feed-*`, `.feed-action-*`, `.summary-table`, `.expanded-day-*`)
    - `apps/web/src/styles/hero-charts.css` (`.hero-*`, `.weight-*`, `.chart-scroll*`)
    - `apps/web/src/styles/backlog.css` (`.footer-issue-btn`, `.backlog-*`)

### Step 2 — Break Up `LogFeedPage.tsx` (~1,275 lines → ~200-line shell)

Directly unblocks cleaner work on logging backlog items (form reset, first-class bottle taring on both Bottle and Leftover fields).

- [x] Move into `apps/web/src/features/log/`:
  - `LogFeedPage.tsx` (state, submit orchestration, top-level layout)
  - `logMath.ts` (pure helpers: presets, time resolution, scale/tare calculations)
  - `BottleMaterialBar.tsx` (first-class Glass/Plastic bottle tare bar & editor)
  - `BottleAmountField.tsx` (bottle volume + opt-in carry-over chip & expiry guard)
  - `LeftoverField.tsx` (Amount Not Finished + optional `Scale (g)` tare calculator + disposition)
  - `EmesisField.tsx` (emesis chips + input)
  - `TimeStartedField.tsx` (presets + slider + custom picker + resolved clock preview)
  - `AdditionsNoteField.tsx` (collapsible additions chips + note)
  - `CurrentSettingsCard.tsx` (collapsible sticky defaults)
  - `RecentFeedsCard.tsx` (recent feeds list + edit/delete triggers)

### Step 3 — Split Remaining Web Monoliths & Data Layer

- [x] **Split `apps/web/src/lib/api.ts` & `apps/web/src/lib/queries.ts` by domain:**
  - `apps/web/src/lib/http.ts` (`API_BASE`, `apiJson`, `QUERY_KEYS`)
  - `apps/web/src/features/feeds/{api,queries}.ts`
  - `apps/web/src/features/profile/{api,queries}.ts` (bootstrap, weights, settings, bottle tares, dismissed warnings)
  - `apps/web/src/features/backlog/{api,queries}.ts`
- [x] **Break up `apps/web/src/components/ArchivalDrawer.tsx` (~860 lines):**
  - Extract `TrialDialsCard.tsx`, `FortificationCard.tsx`, `PoRangesCard.tsx`, `EmesisBySlotCard.tsx`, `BreakdownCard.tsx`.
- [x] **Slim down `apps/web/src/components/HeroIntakeCard.tsx` (~220 lines):**
  - Extracted `HeroProgressTrack.tsx` (`HeroDrawers` was already extracted to `AssumptionsCard.tsx`).

### Step 4 — Slice Backend & Shared by Domain (`feeds`, `profile`, `issues`)

- [ ] **`packages/shared/src/schemas/`:** Split `schemas.ts` into `common.ts`, `feeds.ts`, `profile.ts`, `issues.ts`, re-exported via `packages/shared/src/index.ts` (no consumer import changes).
- [ ] **`apps/api/src/repositories/`:** Split `poRepository.ts` (~700 lines) into `feedsRepo.ts`, `profileRepo.ts` (children/weights/tares/warnings), and `issuesRepo.ts`, composed by a thin `index.ts` (`createPgRepository`). Mirror the split for `apps/api/tests/inMemoryRepository.ts`.
- [ ] **`apps/api/src/routes/`:** Split `app.ts` (~315 lines) into Hono sub-routers (`feeds.ts`, `profile.ts`, `issues.ts`) mounted in `app.ts`, and split `apps/api/tests/api.test.ts` into `feeds.test.ts`, `profile.test.ts`, and `issues.test.ts`.

---

## Parallel Work Policy (Only When Needed)

- **Single agent (default):** Work directly on `main` (linear history, no branch/PR ceremony).
- **Automatic concurrency check:** Before editing `main`, run `git status --porcelain`. If the working tree is dirty from edits this session didn't make (or >1 `git worktree` is active, or another session's `in_flight` backlog item overlaps), do **not** edit on `main` and do **not** `git checkout -b` inside the dirty directory — pause and ask, or use an isolated `git worktree` (`git worktree add ../po-dashboard-<task> -b feat/<task> HEAD`) + PR branch.
- **CI note:** `.github/workflows/ci.yml` already runs Stage 1 (`verify`) on `pull_request` and restricts Stages 2–4 (`build` → `deploy` → `deploy_web`) to `main`, so PRs work out of the box whenever parallel work is needed.

---

## Verification

After each step:
```bash
npm run typecheck && npm run build && npm test
DATABASE_URL=postgresql://siena_po_app:localdev@127.0.0.1:5432/siena_po npm run test:integration
DATABASE_URL=postgresql://siena_po_app:localdev@127.0.0.1:5432/siena_po npm run test:e2e
```

## Done When

- All 4 steps above are checked off, all unit/integration/E2E tests pass, and `status` in frontmatter is updated to `done`.
