---
title: Precision Swiss / Braun Visual Redesign & UX Audit Fixes
status: ready
priority: high
created: 2026-12-28
---

# Precision Swiss / Braun Visual Redesign & UX Audit Fixes

## Goal

Eliminate the nested-rounded-box "AI dashboard" aesthetic on Siena's PO Feeding Dashboard (`apps/web/src/`) by adopting a **Precision Swiss / Braun Instrument** visual language while fixing every P0–P3 UX, mobile ergonomics, data-safety, and WCAG 2.1 AA accessibility issue identified in the live audit of `https://djdapz.github.io/po-dash/` (2026-12-28).

All accent and signal colors are isolated in `:root` CSS custom properties so they can be tweaked later without touching component layout or markup.

## Top 4 User Workflows (Audit Context)

1. **Glance at Today's Intake & Prep the Next Bottle** *(highest frequency — every 2–3 hrs)*  
   Open dashboard → check `Today's Intake (7 AM Cycle)` status & remaining volume → read `Next Feed` time window + suggested bottle (`−5`/`+5` tweak) → tap `Log This Feed (135 mL) →`.
2. **Log a Completed Feed (with Optional Scale Tare or Carry-Over)** *(highest interaction density)*  
   Enter `#/log` → confirm/adjust bottle volume, leftover amount (or `+ Bottle (g)` gross scale weight + leftover disposition), emesis, and `Time Started` → optionally expand `Additions & note` or `Current Settings` → submit via `Log Feed`.
3. **Review, Edit, or Correct Recent & Historical Feeds**  
   Inspect `Today's Feeds` or expand a day in `Daily Feeding Summary` → `Edit` / `Delete` (with undo) or dismiss `Log Check` duplicate alerts.
4. **Track Trends, Growth & Care-Team Analysis**  
   Switch `7D | 14D | All` and `mL | oz` → review `Usual Intake by Time of Day`, `Daily Intake vs. Goal`, `Weight & Growth` (log/edit weigh-ins), `Emesis & % Held Down`, `Goals & Assumptions`, `Archival & Care Team Analysis` (5 clinical tools), or `Export CSV`.

## Visual Direction: Precision Swiss / Braun Instrument

- **Surfaces & Geometry**
  - Paper-bone canvas (`#F2F1EC` light / `#111213` dark), crisp white panels (`#FFFFFF` / `#191A1C`), subtle fills (`#E8E6DE` / `#232528`), architectural `1px` hairline rules (`#D8D5CC` / `#313438`).
  - Tight `2px–4px` corner radii everywhere (no bubbly pill soup, no card drop shadows).
  - **Hard rule: max 1 container layer.** No nested bordered boxes inside cards.
  - Flush hardware-joined compound controls (`[ −5 | 135 mL | +5 ]`), flat full-width primary CTAs (`2px` radius), and open hairline-ruled ledgers for feeds and weigh-ins.
- **Typography**
  - Tight neo-grotesk (`IBM Plex Sans` with crisp system sans fallback) paired with **monospace tabular numerals** (`IBM Plex Mono` / `ui-monospace`, `font-variant-numeric: tabular-nums`) for every measurement, timestamp, and table column.
  - Uppercase tracked section kickers (`0.06em–0.08em`), strictly `≥ 12px`.
- **Color System (Decoupled — Easy to Tweak Later)**
  - High-contrast neutral graphite primary (`#1B1C1E` light / `#EBEAE4` dark, inverse text `#FFFFFF` / `#111213`).
  - Disciplined WCAG-AA signal tokens:
    - Goal / On Track: spruce (`#1E6B4B` light / `#58C292` dark)
    - Emesis / Alerts: Braun vermilion (`#C44522` light / `#EC7654` dark)
    - Discarded / Fortification Bonus: deep amber (`#8F590A` light / `#E3AF54` dark)
    - Muted Ink: `#5D5D58` light / `#8E8E88` dark
  - Defined strictly in `:root` in `apps/web/src/styles/base.css` and mirrored in `getChartPalette()` in `apps/web/src/lib/dashboardMath.ts`.

## Constraints

- Preserve all clinical math invariants (`AGENTS.md` / `@po/shared`), PostgreSQL sync & offline behavior, `mL | oz` switching, and light/dark mode parity.
- Keep color tokens fully decoupled from layout so colors can be tuned later in one edit.
- Never render any visible text below `12px` (`--text-xs`).
- All normal text and status badges must meet **WCAG 2.1 AA (`≥ 4.5:1`)** in both light and dark modes.
- Primary mobile interactive targets must be **`≥ 44×44 px`** on touch viewports (`@media (pointer: coarse)` / `< 640px`).
- Max **1 level** of container framing across cards and lists (replace nested sub-cards with hairline rules and spacing).

## Ordered Steps

### Phase 1 — Swiss Design Tokens, Typography, Contrast & Accessibility Foundation
- [ ] Load optional `IBM Plex Sans` + `IBM Plex Mono` in `apps/web/index.html` with clean system/monospace fallbacks (zero layout shift if blocked/offline).
- [ ] Replace slate/rounded tokens in `apps/web/src/styles/base.css` with Swiss paper-bone surfaces, `1px` architectural hairlines, `2px–4px` radii, flat elevation (`box-shadow: none`), and monospace numeral utility classes.
- [ ] Fix all WCAG 2.1 AA contrast failures in `apps/web/src/styles/base.css` (Light: `--text-muted` `#7c8691` → `#5d5d58`, `--status-warn` `#b97714` → `#8f590a`, `--gold` `#c68716` → `#9b650e`, `--status-danger` `#c2463a` → `#c44522` / `#b0382d` verified `≥ 4.5:1` on soft tint; Dark: `--text-muted` `#6e7782` → `#8e8e88`).
- [ ] Add a unified global `:focus-visible` ring (`2px solid var(--accent)`, `outline-offset: 2px`) in `apps/web/src/styles/base.css` and remove `outline: none` overrides on `.log-num-input` and `.fort-num`.
- [ ] Scope `user-select: none` off `body` strictly to interactive tap controls (`.seg-btn`, `.log-chip`, `.log-step-btn`) so parents and clinicians can copy KPI totals and weigh-ins (`apps/web/src/styles/base.css`).
- [ ] Upgrade mobile touch targets (`@media (pointer: coarse)` / `< 640px`) to `≥ 44px` on `.nav-pill-btn`, `.icon-btn`, `.next-feed-cta`, `.seg-btn`, `.log-chip`, `.next-feed-step-btn`, and `.feed-action-btn` (`apps/web/src/styles/base.css`, `apps/web/src/styles/feeds.css`).
- [ ] Bump all 11 sub-12px selectors (`10.5px` `.next-feed-vol-kicker`; `11px` `.web-chip`, `.backlog-rank-badge`, `.chart-fixed-legend`, `.growth-stat-label`, `.growth-stat-sub`, `.growth-chart-legend-note`, `.hourly-readout-kicker`, `.hourly-readout-sub`, `.kpi-hero-goal-label`, `.refresh-strip`) to `≥ 12px` (`var(--text-xs)`) in `apps/web/src/styles/hero-charts.css` and `apps/web/src/styles/feeds.css`.
- [ ] Sync `getChartPalette()` in `apps/web/src/lib/dashboardMath.ts` with the Swiss tokens and shift Emesis bars from olive-green to vermilion/terracotta so emesis reads intuitively as caution.

### Phase 2 — Dashboard Cockpit Overhaul (De-Nesting, Above-the-Fold & Reconciliation)
- [ ] Reconcile the conflicting "Left to Daily Min" figures between `apps/web/src/components/HeroIntakeCard.tsx` (`~258 mL @ 22 cal`) and `apps/web/src/components/NextFeedCard.tsx` (`284 mL left to daily min`): show one consistent fortification-aware remaining volume across both (or explicitly label `eq` if displaying 20-cal equivalents).
- [ ] De-nest and compact `apps/web/src/components/HeroIntakeCard.tsx` + `apps/web/src/styles/hero-charts.css`: remove inner gray bordered boxes (`Left to Daily Min`, `DAILY GOAL`), fold goal range cleanly under the bar, simplify progress bar to 1 active yesterday pace marker (`Yest. cal` when fortified, `Yest. vol` when unfortified), promote card title to `<h2>`, and reclaim ~`90px` vertically on `390×844`.
- [ ] De-nest `apps/web/src/components/NextFeedCard.tsx` + `apps/web/src/styles/hero-charts.css`: delete `.next-feed-vol-box` wrapper, join `−5 / 135 mL / +5` into one flush hardware-style segmented control `[ −5 | 135 mL | +5 ]`, de-pill `Feed 4 of 5` and `in 1h 23m` into crisp mono header text, promote title to `<h2>`, and style the `44px` full-width `Log Feed (135 mL) →` CTA (`2px` radius) so it sits **above the fold on `390×844`**.
- [ ] Join `Today's Intake` and `Next Feed` cleanly on desktop (`≥ 900px`) in a 2-column top grid (`apps/web/src/pages/DashboardPage.tsx`, `apps/web/src/styles/hero-charts.css`).
- [ ] Flatten and de-pill `apps/web/src/components/TodayFeedsCard.tsx` + `apps/web/src/styles/feeds.css`: replace nested per-feed sub-cards with an open hairline-ruled ledger (`03 · Entries Today`), render routine attributes (`22 CAL · NARROW · NIPPLE 1`) as quiet inline mono text, keep tinted/bold callouts strictly for clinical exceptions (`emesis`, `carry-over`, `unused`), and remove the redundant `+ Log` header button.
- [ ] Refine `apps/web/src/components/Topbar.tsx`: apply crisp bottom rule (`1px solid var(--text-primary)` / Swiss header styling) and hide the unlabeled `Export CSV` icon on `< 640px` (remains visible on desktop and in footer).

### Phase 3 — Log Feed Workflow & Mobile Ergonomics (`apps/web/src/features/log/`)
- [ ] Replace hardcoded `BOTTLE_PRESETS` (`85–110 mL`) in `apps/web/src/features/log/BottleAmountField.tsx` / `apps/web/src/features/log/logMath.ts` with 6 dynamic quick-pick chips centered around Siena's current default & suggested bottle (plus a 1-tap `Suggested` chip when it differs from default).
- [ ] Fix mobile `#/log` header wrapping in `apps/web/src/components/Topbar.tsx` / `apps/web/src/styles/feeds.css` so the dark-mode icon never orphans onto a second row at `390px`.
- [ ] Add `padding-bottom: 96px` and a crisp hairline-bordered background to the sticky `Log Feed` bar in `apps/web/src/features/log/LogFeedPage.tsx` / `apps/web/src/styles/feeds.css` so `Emesis` chips and `Recent Feeds` are never sliced or occluded.
- [ ] Streamline scale tare mode in `apps/web/src/features/log/BottleMaterialBar.tsx` and `apps/web/src/features/log/LeftoverField.tsx`: compact or auto-reveal the `Glass · 160g / Plastic · 54.54g` bar when either `+ Bottle (g)` toggle is enabled (reclaiming ~`95px` above the fold for standard `mL` logging); add clear active/exit affordance (`Incl. Glass (g) ×`); show an explicit prompt (`Enter gross weight ≥ 160g`) in the live preview when empty instead of stale `PO: 125 mL`.
- [ ] Fix lowercase `(ml)` → `formatVolUnitLabel(volUnit)` (`(mL)`) in `apps/web/src/features/log/LeftoverField.tsx` and keep `(mL)` inline (`white-space: nowrap`) on `390px`.
- [ ] Enlarge `Time Started` slider hit height to `40px` and position tick labels (`5m`, `30m`, `1h`, `1h 30m`, `2h`) proportionally along the `5–120` track in `apps/web/src/features/log/TimeStartedField.tsx`.
- [ ] Add lightweight `<h2>` section landmarks and apply flat Swiss hairline-ruled styling to `apps/web/src/features/log/CurrentSettingsCard.tsx` and `apps/web/src/features/log/RecentFeedsCard.tsx`.

### Phase 4 — Growth, Goals & Data Safety
- [ ] Remove the duplicate weigh-in history list and instant unconfirmed `Remove` buttons from `apps/web/src/components/AssumptionsCard.tsx`, replacing them with a single `Manage weigh-ins ↑` jump link to `GrowthChartCard`.
- [ ] Fix live `lb oz` conversion readout in `apps/web/src/components/AssumptionsCard.tsx` to compute from `draftGrams` instead of `latestWeightGrams`.
- [ ] Protect weigh-in deletion in `apps/web/src/components/GrowthChartCard.tsx` with inline confirmation or `UndoToast` + clear destructive styling.
- [ ] Flatten `Weigh-in History` rows in `apps/web/src/components/GrowthChartCard.tsx` from nested bordered boxes + 3 pills into crisp hairline-ruled ledger rows with neatly aligned notes.

### Phase 5 — Charts, Summary Table & Archival Polish
- [ ] Clean up the right-hand `kcal` axis ticks in `apps/web/src/components/DailyCharts.tsx` so intervals round cleanly (removing the awkward `676` top tick).
- [ ] Add top headroom (`max: 105` with ticks capped at `100%`) on `Emesis & % Held Down` in `apps/web/src/components/DailyCharts.tsx` so `100%` data points are never half-clipped.
- [ ] Add a subtle right-edge horizontal scroll fade indicator on `.table-scroll` in `apps/web/src/components/DailySummaryTable.tsx` when columns overflow on narrow screens, and align table styling with flat Swiss rules.
- [ ] Apply Swiss `2px–3px` corners, hairline dividers, and monospace tabular measurements consistently across `apps/web/src/components/ArchivalDrawer.tsx` and `apps/web/src/components/LogCheckWarnings.tsx`.

## Verification

- Run workspace checks from repo root / `apps/web`:
  - `npm run typecheck && npm run build && npm test`
  - Playwright E2E checks (`npm run test:e2e` / `e2e/`).
- Perform live visual & DOM audit on both `390×844` (mobile) and `1280×800` (desktop) in Light and Dark modes across Dashboard and `#/log`:
  - Verify `0` horizontal page overflow.
  - Verify `0` WCAG 2.1 AA contrast failures (`≥ 4.5:1`).
  - Verify `0` visible text nodes `< 12px`.
  - Verify primary mobile touch targets `≥ 44px`.
  - Verify `Log Feed` / `Log This Feed` CTA is visible above the `844px` mobile fold on Dashboard.

## Done When

- Zero nested bordered boxes inside cards anywhere on Dashboard or `#/log`.
- All P0–P3 findings from the 2026-12-28 UX audit are resolved (reconciled remaining volume, safe weigh-in deletion, dynamic bottle chips, sticky bar clearance, `(mL)` casing, WCAG AA contrast, `:focus-visible`, text selection, chart tick/clipping polish, table scroll cue).
- Precision Swiss / Braun aesthetic is consistent across Light and Dark modes with all colors cleanly centralized in CSS variables for easy future tuning.
- All typecheck, build, unit, and E2E checks pass.
