# AGENTS.md — Siena PO Feeding Overview

Context and invariants for coding agents working on this dashboard.

## 1. Project Overview & Architecture

- **Purpose & Audience:** Mobile-first clinical feeding dashboard tracking infant oral feeding (`%PO`), digested volume, emesis/spit-ups, and milk fortification for parents (often tired, viewing on phones) and Siena's medical care team.
- **Stack:** Zero-build, zero-bundler static site — `index.html`, `log.html`, `styles.css`, `app.js`, `log.js` + Chart.js 4.4.7 via CDN (`chart.umd.min.js`) + Google Fonts (`Inter`).
- **Deployment:** GitHub Pages from `main` branch (`https://github.com/djdapz/po-dash` → `https://djdapz.github.io/po-dash/` and bookmarkable `https://djdapz.github.io/po-dash/log.html`).
- **Local Preview:** Open `index.html` or `log.html` directly via `file://` (works via JSONP fallback) or run `python3 -m http.server 8080`.
- **Tests & Verification:** Run `npm test` (zero-dependency Node `node:test` suite in `tests/dashboard.test.js` + `node --check app.js` + `node --check log.js`) after edits, and `npm run test:live` to also run the live Google Sheet smoke test. Avoid ad-hoc one-off `node -e` scripts; add regressions to `tests/dashboard.test.js`.

### Code Map (`app.js`)
- **Config, State & Theme (lines 1–94):** Sheet IDs, `CANONICAL_SLOTS`, `state`, `getPalette()` (light/dark tokens).
- **Parsing & Normalization (lines 95–343):** RFC-4180 `parseCSV()`, UTC-serial date utilities (`parseDateParts`, `buildDateInfo`, `serialToDateInfo`), `normalizeSlot()`, `parseFortification()`, `gvizTableToRows()`.
- **Core Pipeline (`processRows`, lines 344–627):** Header matching, chronological sorting, change-column carry-forward, per-feed & daily aggregation, weighted linear regression for 100% PO projection.
- **Chart.js Plugins (lines 648–915):** `singleTooltipPlugin`, `crosshairPlugin`, `slotTrendPlugin`, `goalLinesPlugin` (80% line), `emesisEpisodeLabelsPlugin`.
- **KPIs & Charts (lines 917–2165):** `computeRollingStats()`, `renderKPIs()`, `renderPoRangesChart()`, `renderDigestedChart()`, `computeFortificationGroups()` / `renderFortificationAnalysis()`, `renderEmesisHeldChart()`, `renderByDateSlotChart()`, `renderBySlotDateChart()`, `renderEmesisBySlotChart()`.
- **Breakdowns, Table & Warnings (lines 2167–2592):** `computeBreakdownGroups()` / `renderBreakdown()`, `parseAdditionsAndNote()`, `renderExpandedFeedsHtml()`, `renderTable()`, `computeMissingDataWarnings()` / `renderWarnings()`, `renderAll()`.
- **Live Fetch & Controls (lines 2594–2818):** `fetchViaCSV()`, `fetchViaJSONP()`, `fetchSheetData()`, `loadData()`, `initControls()`.

---

## 2. Google Sheets Data Contract & Quirks

- **Source:** Public link-viewable Google Sheet (`SHEET_ID = '1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g'`, `RESPONSES_GID = '873090269'`, tab `Form Responses 1`).
- **Endpoints & CORS:**
  - `http(s):` fetches `.../gviz/tq?tqx=out:csv&gid=873090269` and falls back to JSONP (`fetchViaJSONP`) on error.
  - `file://` sends `Origin: null` (blocked by Sheets CORS), so it uses `fetchViaJSONP()` directly. Preserve both paths.
- **Header Matching (case-insensitive substring/exact in `processRows`):**
  - `timestamp` (`includes('timestamp')`), `bottle` (`includes('amount in bottle')` — note trailing space in sheet `"Amount in Bottle "`), `notFinished` (`includes('amount not finished') || includes('amount tubed')` — renamed from `Amount Tubed`), `timeStarted` (`includes('time started')`), `feedDate` (`includes('date to count')`), `emesis` (`includes('emesis')`), `additions` (`includes('additions')`), `bottleType` (`=== 'bottle'`), `nipple` (`=== 'nipple'`), `note` (`=== 'note'`), `leftoverAction` (`includes('leftover')`), `fortification` (`includes('fortification')`).
- **Change (Carry-Forward) vs. Event (One-Off) Columns — CRITICAL RULE:**
  - Feeds MUST be sorted chronologically by `(serial ASC, slotOrder ASC, cycleMinutes ASC, timestamp ASC, rowIndex ASC)` **before** propagating Change columns so backfilled entries (e.g., logging yesterday's 8 PM feed the next night) inherit prior state and never corrupt later days.
  - **Change (carry-forward):** `Bottle`, `Nipple`, `What was done with the leftovers?` (except **`Carry Over`**, which is a one-off event and never overwrites the sticky `Tubed`/`Discarded` baseline), `Milk Fortification`, and `Amount in Bottle` (only when blank).
  - **Event (one-off, NEVER carried forward):** `Timestamp`, `Amount Not Finished` (blank → `0`), `Carry Over` leftover selection, `Time Started`, `Date to count feed for` (blank → `Timestamp` date), `Emesis (mL)` (blank → `0`), `Additions`, `Note`.
  - **NEVER hardcode baseline sheet assumptions** (e.g., do NOT default blank fortification to `24 kcal` or blank leftovers to `"Tubed"` display labels). Carry-forward starts empty (`''`); the user maintains baselines directly in the spreadsheet.
- **Morning 7:00 AM Feeding Cycle & Parsing Gotchas:**
  - **7:00 AM Cycle Reset (`DAY_START_HOUR = 7`, applied across ALL historical & new days):** Every feeding day runs `7:00 AM → 6:59 AM` the following calendar morning. Feeds starting `< 7:00 AM` (`12:00–6:59 AM`, or legacy numbered slots `1 (12/2 AM)` & `2 (4/5 AM)`) roll onto the prior cycle day (`serial - 1`) via `applyMorningCycleDay()`. `CANONICAL_SLOTS` is ordered morning-first: `3 (8 AM)` → `4 (11 AM)` → `5 (2 PM)` → `6 (5 PM)` → `7 (8 PM)` → `8 (11 PM)` → `1 (12/2 AM)` → `2 (4/5 AM)`.
  - Historical rows stored free-text notes in `Additions` before the `Note` column existed; `parseAdditionsAndNote()` splits short comma lists into tag chips and renders longer prose as notes.
  - Slot names shifted slightly over time (e.g., `1 (12 AM)` vs `1 (2 AM)`, `2 (4 AM)` vs `2 (5 AM)`), and cue-based feeding leaves `Time Started` blank (or uses an explicit clock time like `2:15 PM`). `resolveFeedTimeAndSlot()` handles all three: explicit legacy numbered slots (`1..8`), explicit clock times, and blank `Time Started` → infers **`Timestamp − 45 min`** (rolling calendar date back if `12:00–12:44 AM`, then applying the 7:00 AM cycle shift), mapping every feed into the nearest 3-hour `CANONICAL_SLOTS` window.
  - Always use UTC day serials (`Math.floor(Date.UTC(y, m - 1, d) / 86400000)`) to avoid DST/timezone drift.
- **Google Form Write Path (`log.html` / `log.js`):**
  - Posts directly via `fetch(..., { method: 'POST', mode: 'no-cors' })` to `https://docs.google.com/forms/d/e/1FAIpQLSd7hI4-FfxtLaFMZrb_bhxlwq01pvSZ1WyAer2pO9F1rXIaBQ/formResponse` (Responder view set to *Anyone with the link*, no sign-in).
  - Entry IDs: `entry.1618481668` (`Amount Not Finished`, **required** — always send `'0'` when finished), `entry.119176846` (`Time Started`, Short answer — omitted on default `~45m ago` auto mode), `entry.1586879875_{year,month,day}` (`Date to count feed for`, Date field — omitted for today, auto-populated on midnight rollover or custom date), `entry.514873401` (`Emesis (mL)`), `entry.2027744043` (`Additions`, checkboxes: `Reflux Meds`, `Veg Oil`, `Multivitamin`), `entry.399260580` (`Note`), and carry-forward settings `entry.321561029` (`Amount in Bottle `), `entry.282581093` (`Leftovers`: `Tubed` | `Discarded` | `Carry Over`), `entry.2072098879` (`Milk Fortification`: `None` | `22cal` | `24cal`), `entry.1658844666` (`Bottle`: `Wide` | `Narrow`), `entry.129447274` (`Nipple`: `T` | `P`).
  - Carry-forward settings are auto-loaded from the live sheet (cached in `localStorage('po-log-defaults')` for instant load) and **omitted from POST unless changed** from the live sheet baseline. When a feed logs `Carry Over` leftovers (`> 0 mL`), `log.js` prefills the next feed's `Amount in Bottle` with the carried-over remainder (showing a banner + `Use normal X mL` override), preserves Siena's normal sticky bottle size (`sheetDefaults.bottleAmount`) while tracking `sheetLastBottleAmount` / `sheetLastLeftoverAction` so both the follow-up feed and the subsequent snap-back feed write exact `entry.321561029` / `entry.282581093` values. Submission is verified by re-fetching the live sheet ~1.4s later to confirm row count increased.

---

## 3. Clinical & Metric Definitions

- **Per-Feed Volumes:**
  - `isCarriedOver = leftoverAction.toLowerCase().includes('carry')`; `isDiscarded = !isCarriedOver && leftoverAction.toLowerCase().includes('discard')`.
  - `amountCarriedOver = isCarriedOver ? amountNotFinished : 0`; `amountDiscarded = isDiscarded ? amountNotFinished : 0`; `amountTubed = (!isCarriedOver && !isDiscarded) ? amountNotFinished : 0`.
  - **`amountEffectiveBottle = Math.max(0, amountBottle - amountCarriedOver)`** — carried-over milk will be offered again on the next discrete feed, so it is excluded from offered volume, `%PO` denominator, discarded waste, and daily totals (zero double-counting).
  - `amountPO = amountBottle - amountNotFinished`; `pctPO = amountEffectiveBottle > 0 ? amountPO / amountEffectiveBottle : null` (`null` if entire bottle was carried over; excluded from unweighted `avgPct`).
  - **`amountDigested = Math.max(0, amountEffectiveBottle - amountDiscarded - emesis)`** — confirmed formula. Tubed leftovers enter the stomach and are **never** subtracted; never subtract discarded milk twice.
  - `amountEntered = Math.max(0, amountEffectiveBottle - amountDiscarded)` (`= amountPO + amountTubed`).
  - Proportional PO/Tube split of digested volume (always sums strictly to `amountDigested`): `digestedPO = amountDigested * (max(0, amountPO) / amountEntered)`, `digestedTubed = amountDigested - digestedPO`.
- **Daily Aggregations:**
  - **Daily Target:** `totalFed = sum(amountEffectiveBottle)` (net offered volume across the 7 AM–7 AM cycle, excluding carried-over milk; `totalCarriedOver` tracked separately).
  - **Daily `%PO`:** `totalPO / totalFed` (volume-weighted); **`avgPct`:** mean of per-feed `pctPO` (skipping `null` pure-carry-over rows; used by `%PO Ranges` & regression).
  - **`pctTargetDigested`:** `totalDigested / totalFed` (reflects both discarded leftovers and emesis).
  - **`pctHeldDown`:** `Math.max(0, totalEntered - emesis) / totalEntered` (reflects pure emesis tolerance of milk that entered the stomach).
- **Fortification & Net Calories (`parseFortification`, `computeFortificationGroups`):**
  - `None` / `Unfortified` / `0` / `20` → `20 kcal/oz`; numeric `15–35` (e.g., `24`, `24 kcal`) → `${kcal} kcal/oz`; blank → `Unrecorded` (`kcalPerOz = null`).
  - `digestedKcal = amountDigested * (kcalPerOz / 29.5735)`. Evaluated across **all feeds** (not clipped to 7D) to preserve sample size.
  - **Day-Share Normalization & Between-Feed Emesis:** To avoid confounding bottle-size/schedule changes (e.g. `7 × 108 mL/day` vs. `8 × 95 mL/day`), each feed is weighted by its share of its day's full volume (`amountEffectiveBottle / dayFullMl`, using the latest completed day's `totalFed` for partial days), yielding `dayEquivalents` projected onto Siena's latest completed daily volume (`refDailyMl`). User-adjustable between-feed (outside-window) emesis estimates (`state.extraEmesis`, persisted in `localStorage('po-extra-emesis')`, defaulting to **`7 mL/day`** unfortified and **`40 mL/day`** fortified) are added as a distinct stacked segment (`Emesis (Between-Feed)`) so `pctDigested + pctEmesisStack + pctExtraEmesisStack + pctDiscarded === 1` strictly.
  - **Age & Weight Intake Guideline (`computeIntakeGuideline`, `targetRangeBandPlugin`):** Based on Siena's DOB **`10/1/2026`** and user-adjustable weight in grams (`state.weightGrams`, persisted in `localStorage('po-weight-g')`, defaulting to **`4624 g`** / `10 lb 3.1 oz` / `4.62 kg`, with live `lb`/`oz` conversion shown below and `▲`/`▼` 10 g arrows), applies AAP age-bracketed daily targets (`0–3 mo`: `100–120 kcal/kg/d`, `140–160 mL/kg/d`; `3–6 mo`: `90–110 kcal/kg/d`, `130–150 mL/kg/d`; `6–9 mo`: `80–100 kcal/kg/d`, `110–140 mL/kg/d`; `9–12 mo`: `80–95 kcal/kg/d`, `100–125 mL/kg/d`; `12+ mo`: `75–95 kcal/kg/d`, `90–115 mL/kg/d`) shaded directly behind the Fortification Impact bars in both `kcal/day` and `% Offered` modes.
- **Rolling Clinical Metrics (`computeRollingStats`):**
  - 3d/7d `%PO` is volume-weighted across the last N days.
  - Full-day volume averages (3d avg digested mL/day, avg emesis mL/day) exclude the latest day when `latest.weight < 0.9` so partial morning days do not drag down daily averages.
- **Projected 100% PO Date (exact spreadsheet parity):**
  - Weighted linear regression on `(serial, avgPct)`. Latest day weight = `Math.min(1, latest.totalFed / avgPriorFed)`; all prior days have weight `1`.
  - `projectedSerial = (1 - intercept) / slope`; date = `serialToDateInfo(Math.floor(projectedSerial))`; `daysRemaining = Math.max(0, Math.floor(projectedSerial) - latestSerial)`.
- **Missed Data Warnings (`computeMissingDataWarnings`):**
  - Feed-count based for cue-based feeding (target **`8 feeds/day`**) using the 7:00 AM cycle (`getCurrentCycleWindow()`): flags completely missing days, completed days with `< 8` feeds (exempting legacy full-volume 7-feed scheduled days where `totalFed >= 95%` of reference full day), and possible accidental double-submits (two submissions `<= 5 min` apart that aren't distinct explicit backfilled slots).

---

## 4. UX & Design Preferences Established

- **Mobile-first, single-glance hierarchy:**
  1. Headline KPIs (`.kpi-grid`, 2-column across mobile/tablet/desktop):
     - **Full-width highlighted Hero card (`Today's Calorie Tracker (7 AM Cycle)`, `.kpi-hero.card-highlight`)**: time-based 24-hour calorie tracker aligned to the `7:00 AM → 7:00 AM` cycle — shows **Taken In Today** (`kcal` digested so far + `Xh Ym to 7 AM` pill + `"ahead/behind for this hour"` delta vs. linear 24h pace `guideline.kcalMin * elapsedFraction`), **Digested So Far** (`mL` + prev-day delta + 3 full-day avg), a dedicated callout showing exact **kcal & `~mL` needed before 7 AM reset** (`~kcal/hr`, switching to green `Daily Min Reached` or red `Short Of Min Goal` when met/completed), and a full-width labeled horizontal calorie bar (logged kcal fill, subtle clock-pace notch for the current hour, green goal bracket with min/max tick labels), live-synced with `state.weightGrams`.
     - **2 equal-width supporting KPI cards directly below**: `Latest Day %PO` and `Latest Day % Held Down`.
  2. `Trial Decision Dials` (2×2 on mobile, 4-across at `>= 980px`, `Current Trial` | `All Unfort.` toggle): 4 red/yellow/green SVG gauges tracking the tube-free unfortified trial (explicitly anchored to `Dec 12, 2026` starting at slot `3 (8 AM)`, `TRIAL_START_SLOT_ORDER = 0`, so mid-trial deviations don't reset the window) against decision zones — `Daily Digested Pace` (`<580` red / `580–650` yellow / `≥650 mL/d` green, plus `~kcal/d` pace), `Overall %PO` (`<75%` / `75–85%` / `≥85%`), `Overnight %PO` for `11 PM / 2 AM / 5 AM` (`<65%` / `65–80%` / `≥80%`, or `Waiting` when none logged yet), and `Emesis Rate` (`<5%` green / `5–8%` yellow / `≥8%` red), plus a `.clinical-callout` kept live-synced with `state.extraEmesis`.
  3. Hero 1: `%PO Ranges by Day` (Best/Avg/Worst shaded band, dashed weighted trend + 4-day projection, 80% goal line).
  4. Hero 2 (`.card-highlight` teal accent): `Daily Volume Digested & % of Target` (4-segment bars stacked to full daily offered volume: `Digested (PO)` teal + `Digested (Tubed)` sky-teal + `Emesis` sickly olive-green + `Discarded` light grey, paired with `% of Target` line).
  5. `Fortification Impact: Emesis vs. Digested Intake` (single Y-axis, `animation: false`, shaded green pediatric goal range band drawn behind bars via `targetRangeBandPlugin` based on DOB `10/1/2026` & editable grams weight with `▲`/`▼` 10 g arrows + live `lb`/`oz` conversion underneath, 4-segment stacked bars — `Digested` teal + `Emesis (In-Feed)` olive-green + `Emesis (Between-Feed)` warm amber-olive + `Discarded` light grey — day-share normalized with `kcal/day` | `% Offered` header toggle, synchronized range sliders `0–120` + free numeric inputs `0–300` with `user-select: text`, `Logged only` (`0/0`) & `Reset` (`7/40`) buttons, direct bar labels via `fortBarLabelsPlugin`, normalized stat cards showing day-equivalents, and live comparative verdict banner).
  6. Combined `Emesis & % Held Down` dual-axis chart (do NOT split back into two redundant charts).
  7. `%PO by Date and Time Started` (with per-day horizontal average `%PO` lines + pills via `dayAvgLinePlugin`), `%PO by Time Started and Date` (with per-window `slotTrendPlugin` trend lines + slope pills), `Emesis by Feed Window` (with `episodes/feeds` labels), and `Bottle & Nipple Comparison` (nipple/bottle flow only — `Bottle mL` breakdown removed as unhelpful).
  8. Expandable `Daily Feeding Summary` table (tap row to inspect individual feeds, carry-over badges, chips & notes) + bottom `Data Completeness` warnings.
- **Interaction Invariants (do not regress):**
  - **Global `user-select: none`** on `body` (prevents accidental mobile text highlighting when scrubbing/tapping), with explicit `user-select: text` on numeric text inputs (`.fort-num`).
  - **At most one tooltip open across the entire page** (`singleTooltipPlugin`) + **tap outside any canvas or press `Escape` to dismiss** (`dismissAllTooltips`).
  - **Auto light/dark mode** via `prefers-color-scheme` with manual toggle persisted in `localStorage('po-theme')`.
- **Git Workflow Gotcha:** User's `~/.ssh/id_ed25519` has a passphrase and `gh` CLI is not installed — never run interactive `git push` or hanging `ssh` checks. Commit locally and let the user push (`git push` or IDE `⌘⇧K`).

---

## 5. Recent Changes, Open Items & Gotchas

- **Recently Shipped:**
  - **Carry Over leftovers** (`app.js`, `log.html`, `log.js`, `styles.css`): 3rd inline leftover choice (`Carry Over`) excluded from `%PO`/discarded/double-counting, with automatic next-feed `Amount in Bottle` prefill + normal-bottle snap-back on `log.html`.
  - **7:00 AM feeding cycle** (`DAY_START_HOUR = 7` across all historical & new days, morning-first `CANONICAL_SLOTS`).
  - **Time-based Hero Calorie Tracker** (`Today's Calorie Tracker (7 AM Cycle)` showing taken-in kcal, kcal/`~mL` needed before 7 AM reset, countdown, and linear hour-of-day pace marker).
  - Standalone bookmarkable **Log Feed** page (`log.html` / `log.js` + `+ Log Feed` header button in `index.html`) with front-and-center sticky `Amount in Bottle`, live-sheet carry-forward defaults (`localStorage('po-log-defaults')`), persistent `▶ Start Feed` timer (`localStorage('po-active-feed-start')`), 1-tap start-time offset chips with automatic midnight date rollover, live PO/digested preview, direct Google Form `formResponse` POST, and post-submit sheet verification.
- **Open / Pending Action:**
  - **Google Form option required:** User needs to add **`Carry Over`** (exact spelling/casing) as a 3rd option on the *"What was done with the leftovers?"* radio question (`entry.282581093`) in Google Forms so `Carry Over` submissions are accepted.
  - Confirm whether user wants `Amount Not Finished` to remain an Event (blank = `0`) as implemented, vs. `Amount in Bottle` carrying forward when blank.
- **Subtle Invariants:** Every `getElementById()` in `app.js` must match `index.html`, and every `getElementById()` in `log.js` must match `log.html` (both verified by `npm test` with strict DOMs returning `null` for missing IDs); **bump the matching `?v=...` query string on `styles.css`, `app.js`, and `log.js` across both `index.html` and `log.html`** whenever changing DOM IDs, JS, or CSS so GitHub Pages' 10-minute browser cache never serves mismatched assets; `renderAll()` must re-render all 7 charts cleanly on theme toggle and range (`7D`/`14D`/`All`) switch without leaking Chart.js instances (`destroyChart`).

---

## 6. Agent Maintenance Rule

Whenever you change Google Sheets column mappings, carry-forward/event classifications, clinical metric formulas, or major chart/UX behavior, **update `AGENTS.md` in the same turn** so it stays accurate. If handing off mid-task, note any in-progress or unverified work in Section 5.
