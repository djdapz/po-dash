---
title: Soft Braun + Nordic Plum Visual Redesign & UX Audit Fixes
status: done
priority: high
created: 2026-12-28
---

# Soft Braun + Nordic Plum Visual Redesign & UX Audit Fixes

## Goal

Eliminate the nested-rounded-box "AI dashboard" aesthetic on Siena's PO Feeding Dashboard (`apps/web/src/`) by adopting a **Soft Braun + Nordic Plum** visual language (warm stone + aubergine ink, sentence-case `Plus Jakarta Sans` paired with regular/medium `IBM Plex Mono`) while fixing every P0–P3 UX, mobile ergonomics, data-safety, and WCAG 2.1 AA accessibility issue identified in the live audit of `https://djdapz.github.io/po-dash/` (2026-12-28).

All palette and radius tokens remain isolated in `:root` CSS custom properties so they can be tweaked later without touching component layout or markup.

## Top 4 User Workflows (Audit Context)

1. **Glance at Today's Intake & Prep the Next Bottle** *(highest frequency — every 2–3 hrs)*  
   Open dashboard → check `Today's Intake (7 AM Cycle)` status & remaining volume → read `Next Feed` time window + suggested bottle (`−5`/`+5` tweak) → tap `Log This Feed (135 mL) →`.
2. **Log a Completed Feed (with Optional Scale Tare or Carry-Over)** *(highest interaction density)*  
   Enter `#/log` → confirm/adjust bottle volume, leftover amount (or `+ Bottle (g)` gross scale weight + leftover disposition), emesis, and `Time Started` → optionally expand `Additions & note` or `Current Settings` → submit via `Log Feed`.
3. **Review, Edit, or Correct Recent & Historical Feeds**  
   Inspect `Today's Feeds` or expand a day in `Daily Feeding Summary` → `Edit` / `Delete` (with undo) or dismiss `Log Check` duplicate alerts.
4. **Track Trends, Growth & Care-Team Analysis**  
   Switch `7D | 14D | All` and `mL | oz` → review `Usual Intake by Time of Day`, `Daily Intake vs. Goal`, `Weight & Growth` (log/edit weigh-ins), `Emesis & % Held Down`, `Goals & Assumptions`, `Archival & Care Team Analysis` (5 clinical tools), or `Export CSV`.

## Visual Direction: Soft Braun + Nordic Plum

- **Surfaces & Geometry**
  - Warm stone canvas (`#F1F0EE` light / `#131115` dark), crisp white panels (`#FFFFFF` / `#1B191E`), subtle fills (`#E7E5E1` / `#242129`), architectural `1px` hairline rules (`#DBD9D5` / `#302C36`).
  - **Soft Braun corners:** `6px` panel radius (`--radius-md`), `4px–6px` control/chip radius (`--radius-sm`), tunable globally in `:root` (no bubbly pill soup, no card drop shadows).
  - **Hard rule: max 1 container layer.** No nested bordered boxes inside cards.
  - Flush hardware-joined compound controls (`[ −5 | 135 mL | +5 ]`), flat full-width primary CTAs (`6px` radius), and open hairline-ruled ledgers for feeds and weigh-ins.
- **Typography — Soft Braun (Two-Font System)**
  - **Primary UI, headings, labels & buttons:** `Plus Jakarta Sans` (sentence-case, weight `500`/`600`, avoiding shouty ALL-CAPS) with crisp system sans fallback (`-apple-system, BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif`).
  - **Measurements, timestamps, steppers & table columns:** `IBM Plex Mono` (regular `400` / medium `500`, `font-variant-numeric: tabular-nums`, avoiding chunky bold `700`) with `ui-monospace` fallback.
- **Color System — Nordic Plum (WCAG 2.1 AA, Decoupled in `:root`)**
  - **Light (Day):**
    - Canvas `#F1F0EE` · Surface `#FFFFFF` · Subtle `#E7E5E1` · Hairline `#DBD9D5`
    - Text `#211C23` · Secondary `#56505A` · Muted `#625C66`
    - Primary / Accent (Aubergine Ink) `#43314A` (fg `#FFFFFF`, soft `rgba(67, 49, 74, 0.09)`)
    - Goal / On Track (Eucalyptus) `#256B55` (soft `rgba(37, 107, 85, 0.10)`)
    - Emesis / Alerts (Muted Rust) `#B8442C` (soft `rgba(184, 68, 44, 0.10)`)
    - Bonus / Discarded (Deep Amber) `#9A6814` (soft `rgba(154, 104, 20, 0.12)`)
  - **Dark (3 AM):**
    - Canvas `#131115` · Surface `#1B191E` · Subtle `#242129` · Hairline `#302C36`
    - Text `#EEEBF0` · Secondary `#ACA5B3` · Muted `#918999`
    - Primary / Accent (Soft Plum) `#C9A4D8` (fg `#131115`, soft `rgba(201, 164, 216, 0.15)`)
    - Goal / On Track `#5AC29E` (soft `rgba(90, 194, 158, 0.15)`)
    - Emesis / Alerts `#E87F68` (soft `rgba(232, 127, 104, 0.16)`)
    - Bonus / Discarded `#E3AF54` (soft `rgba(227, 175, 84, 0.16)`)
  - Defined strictly in `:root` in `apps/web/src/styles/base.css` and mirrored in `getChartPalette()` in `apps/web/src/lib/dashboardMath.ts`.

## Constraints

- Preserve all clinical math invariants (`AGENTS.md` / `@po/shared`), PostgreSQL sync & offline behavior, `mL | oz` switching, and light/dark mode parity.
- Keep color tokens fully decoupled from layout so colors can be tuned later in one edit.
- Never render any visible text below `12px` (`--text-xs`).
- All normal text and status badges must meet **WCAG 2.1 AA (`≥ 4.5:1`)** in both light and dark modes.
- Primary mobile interactive targets must be **`≥ 44×44 px`** on touch viewports (`@media (pointer: coarse)` / `< 640px`).
- Max **1 level** of container framing across cards and lists (replace nested sub-cards with hairline rules and spacing).

## Ordered Steps

### Phase 1 — Soft Braun + Nordic Plum Tokens, Typography, Contrast & Accessibility Foundation
- [x] Load `Plus Jakarta Sans` (400/500/600/700) + `IBM Plex Mono` (400/500) in `apps/web/index.html` with clean system sans/monospace fallbacks (zero layout shift if blocked/offline).
- [x] Replace slate/rounded tokens in `apps/web/src/styles/base.css` with **Nordic Plum** surfaces & ink (Light `#F1F0EE` / `#FFFFFF` / `#E7E5E1` / `#DBD9D5` / `#211C23` / `#56505A` / `#43314A`; Dark `#131115` / `#1B191E` / `#242129` / `#302C36` / `#EEEBF0` / `#ACA5B3` / `#C9A4D8`), Soft Braun `6px` panel / `4px–6px` control radii, flat elevation (`box-shadow: none`), and regular/medium `IBM Plex Mono` numeral utility classes.
- [x] Fix all WCAG 2.1 AA contrast failures in `apps/web/src/styles/base.css` using the Nordic Plum tokens (Light: `--text-muted` `#625C66`, `--status-good` `#256B55`, `--status-warn` `#9A6814`, `--gold` `#9A6814`, `--status-danger` `#B8442C`, all verified `≥ 4.5:1` on surface/soft tints; Dark: `--text-muted` `#918999`, `--status-good` `#5AC29E`, `--status-warn` `#E3AF54`, `--gold` `#E3AF54`, `--status-danger` `#E87F68`).
- [x] Add a unified global `:focus-visible` ring (`2px solid var(--accent)`, `outline-offset: 2px`) in `apps/web/src/styles/base.css` and remove `outline: none` overrides on `.log-num-input` and `.fort-num`.
- [x] Scope `user-select: none` off `body` strictly to interactive tap controls (`.seg-btn`, `.log-chip`, `.log-step-btn`) so parents and clinicians can copy KPI totals and weigh-ins (`apps/web/src/styles/base.css`).
- [x] Upgrade mobile touch targets (`@media (pointer: coarse)` / `< 640px`) to `≥ 44px` on `.nav-pill-btn`, `.icon-btn`, `.next-feed-cta`, `.seg-btn`, `.log-chip`, `.next-feed-step-btn`, and `.feed-action-btn` (`apps/web/src/styles/base.css`, `apps/web/src/styles/feeds.css`).
- [x] Bump all 11 sub-12px selectors (`10.5px` `.next-feed-vol-kicker`; `11px` `.web-chip`, `.backlog-rank-badge`, `.chart-fixed-legend`, `.growth-stat-label`, `.growth-stat-sub`, `.growth-chart-legend-note`, `.hourly-readout-kicker`, `.hourly-readout-sub`, `.kpi-hero-goal-label`, `.refresh-strip`) to `≥ 12px` (`var(--text-xs)`) in `apps/web/src/styles/hero-charts.css` and `apps/web/src/styles/feeds.css`.
- [x] Sync `getChartPalette()` in `apps/web/src/lib/dashboardMath.ts` with Nordic Plum tokens: Aubergine Ink `#43314A` / Soft Plum `#C9A4D8` for digested volume, Eucalyptus `#256B55` / `#5AC29E` for goal band, Deep Amber `#9A6814` / `#E3AF54` for fortification bonus, and Muted Rust `#B8442C` / `#E87F68` for emesis bars (replacing olive-green so emesis reads intuitively as caution).

### Phase 2 — Dashboard Cockpit Overhaul (De-Nesting, Above-the-Fold & Reconciliation)
- [x] Reconcile the conflicting "Left to Daily Min" figures between `apps/web/src/components/HeroIntakeCard.tsx` (`~258 mL @ 22 cal`) and `apps/web/src/components/NextFeedCard.tsx` (`284 mL left to daily min`): show one consistent fortification-aware remaining volume across both (or explicitly label `eq` if displaying 20-cal equivalents).
- [x] De-nest and compact `apps/web/src/components/HeroIntakeCard.tsx` + `apps/web/src/styles/hero-charts.css`: remove inner gray bordered boxes (`Left to Daily Min`, `DAILY GOAL`), fold goal range cleanly under the bar, simplify progress bar to 1 active yesterday pace marker (`Yest. cal` when fortified, `Yest. vol` when unfortified), promote card title to `<h2>`, and reclaim ~`90px` vertically on `390×844`.
- [x] De-nest `apps/web/src/components/NextFeedCard.tsx` + `apps/web/src/styles/hero-charts.css`: delete `.next-feed-vol-box` wrapper, join `−5 / 135 mL / +5` into one flush hardware-style segmented control `[ −5 | 135 mL | +5 ]`, de-pill `Feed 4 of 5` and `in 1h 23m` into quiet sentence-case / light-mono header text, promote title to `<h2>`, and style the `44px` full-width `Log this feed · 135 mL →` CTA (`6px` Soft Braun radius) so it sits **above the fold on `390×844`**.
- [x] Join `Today's Intake` and `Next Feed` cleanly on desktop (`≥ 900px`) in a 2-column top grid (`apps/web/src/pages/DashboardPage.tsx`, `apps/web/src/styles/hero-charts.css`).
- [x] Flatten and de-pill `apps/web/src/components/TodayFeedsCard.tsx` + `apps/web/src/styles/feeds.css`: replace nested per-feed sub-cards with an open hairline-ruled ledger (`Today's feeds`, sentence-case), render routine attributes (`22 cal · Narrow · Nipple 1`) as quiet inline text, keep tinted callouts strictly for clinical exceptions (`emesis`, `carry-over`, `unused`), and remove the redundant `+ Log` header button.
- [x] Refine `apps/web/src/components/Topbar.tsx`: apply crisp bottom rule (`1px solid var(--border-strong)` / Soft Braun sentence-case header styling) and hide the unlabeled `Export CSV` icon on `< 640px` (remains visible on desktop and in footer).

### Phase 3 — Log Feed Workflow & Mobile Ergonomics (`apps/web/src/features/log/`)
- [x] Replace hardcoded `BOTTLE_PRESETS` (`85–110 mL`) in `apps/web/src/features/log/BottleAmountField.tsx` / `apps/web/src/features/log/logMath.ts` with 6 dynamic quick-pick chips centered around Siena's current default & suggested bottle (plus a 1-tap `Suggested` chip when it differs from default).
- [x] Fix mobile `#/log` header wrapping in `apps/web/src/components/Topbar.tsx` / `apps/web/src/styles/base.css` so the dark-mode icon never orphans onto a second row at `390px`.
- [x] Add `padding-bottom: max(108px, ...)` and a crisp hairline-bordered background to the sticky `Log Feed` bar in `apps/web/src/styles/base.css` so `Emesis` chips and `Recent Feeds` are never sliced or occluded.
- [x] Streamline scale tare mode in `apps/web/src/features/log/BottleMaterialBar.tsx` and `apps/web/src/features/log/LeftoverField.tsx`: compact single-row `Glass · 160g / Plastic · 54.54g` bar (preserving E2E visibility while saving vertical height); add clear active/exit affordance (`Incl. Glass (g) ×`); show an explicit prompt (`Enter gross weight (≥ 160g)`) in the live preview when empty instead of stale `PO: 125 mL`.
- [x] Fix lowercase `(ml)` → `formatVolUnitLabel(volUnit)` (`(mL)`) in `apps/web/src/features/log/LeftoverField.tsx` and keep `(mL)` inline (`white-space: nowrap`) on `390px`.
- [x] Enlarge `Time Started` slider hit height to `40px` and position tick labels (`5m`, `30m`, `1h`, `1h 30m`, `2h`) proportionally along the `5–120` track in `apps/web/src/features/log/TimeStartedField.tsx`.
- [x] Add lightweight `<h2>` section landmarks and apply flat Soft Braun hairline-ruled styling to `apps/web/src/features/log/CurrentSettingsCard.tsx` and `apps/web/src/features/log/RecentFeedsCard.tsx`.

### Phase 4 — Growth, Goals & Data Safety
- [x] Remove the duplicate weigh-in history list and instant unconfirmed `Remove` buttons from `apps/web/src/components/AssumptionsCard.tsx`, replacing them with a single `Manage weigh-ins & growth chart ↑` jump link to `GrowthChartCard`.
- [x] Fix live `lb oz` conversion readout in `apps/web/src/components/AssumptionsCard.tsx` to compute from `draftGrams` instead of `latestWeightGrams`.
- [x] Protect weigh-in deletion in `apps/web/src/components/GrowthChartCard.tsx` with 2-step inline confirmation (`Cancel` / `Confirm delete`) + clear destructive styling.
- [x] Flatten `Weigh-in History` rows in `apps/web/src/components/GrowthChartCard.tsx` from nested bordered boxes + 3 pills into crisp hairline-ruled ledger rows with neatly aligned notes.

### Phase 5 — Charts, Summary Table & Archival Polish
- [x] Clean up the right-hand `kcal` axis ticks in `apps/web/src/components/DailyCharts.tsx` so intervals round cleanly (removing the awkward `676` top tick).
- [x] Add top headroom (`max: 106` with ticks capped at `100%`) on `Emesis & % Held Down` in `apps/web/src/components/DailyCharts.tsx` so `100%` data points are never half-clipped.
- [x] Add a subtle right-edge horizontal scroll fade indicator on `.table-scroll` in `apps/web/src/styles/base.css` when columns overflow on narrow screens, and align table styling with flat Soft Braun rules.
- [x] Apply Soft Braun `6px` panel / `4px–6px` control corners, hairline dividers, and regular/medium `IBM Plex Mono` tabular measurements consistently across `apps/web/src/components/ArchivalDrawer.tsx` and `apps/web/src/components/LogCheckWarnings.tsx`.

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
- Soft Braun + Nordic Plum aesthetic (sentence-case `Plus Jakarta Sans` + regular/medium `IBM Plex Mono`, warm stone & aubergine ink, `4px–6px` corners) is consistent across Light and 3 AM Dark modes with all colors cleanly centralized in CSS variables for easy future tuning.
- All typecheck, build, unit, and E2E checks pass.
