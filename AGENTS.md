# AGENTS.md — Siena PO Feeding Overview

Context and invariants for coding agents working on this dashboard.

## 1. Project Overview & Architecture

- **Purpose & Audience:** Mobile-first clinical feeding dashboard tracking infant oral feeding (`%PO`), digested volume, emesis/spit-ups, and milk fortification for parents (often tired, viewing on phones) and Siena's medical care team.
- **Stack:** Zero-build, zero-bundler static site — `index.html`, `log.html`, `styles.css`, `app.js`, `log.js` + Chart.js 4.4.7 via CDN (`chart.umd.min.js`) + Google Fonts (`Inter`).
- **Deployment:** GitHub Pages from `main` branch (`https://github.com/djdapz/po-dash` → `https://djdapz.github.io/po-dash/` and bookmarkable `https://djdapz.github.io/po-dash/log.html`).
- **Local Preview:** Open `index.html` or `log.html` directly via `file://` (works via JSONP fallback) or run `python3 -m http.server 8080`.
- **Tests & Verification:** Run `npm test` (zero-dependency Node `node:test` suite in `tests/dashboard.test.js` + `node --check app.js` + `node --check log.js`) after edits, and `npm run test:live` to also run the live Google Sheet smoke test. Avoid ad-hoc one-off `node -e` scripts; add regressions to `tests/dashboard.test.js`.

### Code Map (`app.js`)
- **Config, State & Theme:** Sheet IDs, `CANONICAL_SLOTS`, `state` (including `volUnit` `'ml' | 'oz'` persisted in `localStorage('po-vol-unit')`, `intakeUnit` `'vol' | 'kcal'`, `archiveDirty`), volume display helpers (`toVol`, `formatVolNum`, `formatVol`, `formatVolRange` at clinical `30 mL/oz`), `getPalette()` (light/dark tokens).
- **Parsing & Normalization:** RFC-4180 `parseCSV()`, UTC-serial date utilities (`parseDateParts`, `buildDateInfo`, `serialToDateInfo`), `normalizeSlot()`, `parseFortification()`, `gvizTableToRows()`.
- **Core Pipeline (`processRows`):** Header matching, chronological sorting, change-column carry-forward, per-feed & daily aggregation (including `totalDigestedKcal`, `dreamDigestedMl`/`Oz`, `dreamCleared`), weighted linear regression for 100% PO projection.
- **Chart.js Plugins:** `singleTooltipPlugin`, `crosshairPlugin`, `goalLinesPlugin` (80% line), `targetRangeBandPlugin` (AAP daily goal range), `fortBarLabelsPlugin`, `emesisEpisodeLabelsPlugin`.
- **KPIs, Feeds & Core Charts:** `computeRollingStats()`, `renderKPIs()`, `renderTodayFeeds()`, `renderDigestedChart()` (`Daily Intake vs. Goal`), `renderEmesisHeldChart()`.
- **Archival / Care Team Analysis (lazily rendered when `#archive-drawer` opens):** `renderTrialDials()`, `computeFortificationGroups()` / `renderFortificationAnalysis()`, `renderPoRangesChart()`, `renderEmesisBySlotChart()`, `computeBreakdownGroups()` / `renderBreakdown()`.
- **Table, Alerts & Controls:** `parseAdditionsAndNote()`, `renderExpandedFeedsHtml()`, `renderTable()`, `computeMissingDataWarnings()` / `renderWarnings()`, `renderArchival()`, `renderAll()`, `fetchViaCSV()`, `fetchViaJSONP()`, `fetchSheetData()`, `loadData()`, `initControls()`.

---

## 2. Google Sheets Data Contract & Quirks

- **Source:** Public link-viewable Google Sheet (`SHEET_ID = '1GkyOyF334sP27ZbtpILwU3AFTpuj61q2iMQ41uSXr1g'`, `RESPONSES_GID = '873090269'`, tab `Form Responses 1`).
- **Endpoints & CORS:**
  - `http(s):` fetches `.../gviz/tq?tqx=out:csv&gid=873090269` and falls back to JSONP (`fetchViaJSONP`) on error.
  - `file://` sends `Origin: null` (blocked by Sheets CORS), so it uses `fetchViaJSONP()` directly. Preserve both paths.
- **Header Matching (case-insensitive substring/exact in `processRows`):**
  - `timestamp` (`includes('timestamp')`), `bottle` (`includes('amount in bottle')` — note trailing space in sheet `"Amount in Bottle "`), `notFinished` (`includes('amount not finished') || includes('amount tubed')` — renamed from `Amount Tubed`), `timeStarted` (`includes('time started')`), `feedDate` (`includes('date to count')`), `emesis` (`includes('emesis')`), `additions` (`includes('additions')`), `bottleType` (`=== 'bottle'`), `nipple` (`=== 'nipple'`), `note` (`=== 'note'`), `leftoverAction` (`includes('leftover')`), `fortification` (`includes('fortification')`), `editUrl` (`includes('edit url') || includes('edit link') || includes('edit response') || h === 'edit'`, sanitized strictly to `https://docs.google.com/forms/`).
- **Change (Carry-Forward) vs. Event (One-Off) Columns — CRITICAL RULE:**
  - Feeds MUST be sorted chronologically by `(serial ASC, slotOrder ASC, cycleMinutes ASC, timestamp ASC, rowIndex ASC)` **before** propagating Change columns so backfilled entries (e.g., logging yesterday's 8 PM feed the next night) inherit prior state and never corrupt later days.
  - **Change (carry-forward):** `Bottle`, `Nipple`, `What was done with the leftovers?` (except **`Carry Over`**, which is a one-off event and never overwrites the sticky `Tubed`/`Discarded` baseline), `Milk Fortification`, and `Amount in Bottle` (only when blank).
  - **Event (one-off, NEVER carried forward):** `Timestamp`, `Amount Not Finished` (blank → `0`), `Carry Over` leftover selection, `Time Started`, `Date to count feed for` (blank → `Timestamp` date), `Emesis (mL)` (blank → `0`), `Additions`, `Note`, `Edit URL`.
  - **NEVER hardcode baseline sheet assumptions** (e.g., do NOT default blank fortification to `24 kcal` or blank leftovers to `"Tubed"` display labels). Carry-forward starts empty (`''`); the user maintains baselines directly in the spreadsheet.
- **Morning 7:00 AM Feeding Cycle & Parsing Gotchas:**
  - **7:00 AM Cycle Reset (`DAY_START_HOUR = 7`, applied across ALL historical & new days):** Every feeding day runs `7:00 AM → 6:59 AM` the following calendar morning. Feeds starting `< 7:00 AM` (`12:00–6:59 AM`, or legacy numbered slots `1 (12/2 AM)` & `2 (4/5 AM)`) roll onto the prior cycle day (`serial - 1`) via `applyMorningCycleDay()`. `CANONICAL_SLOTS` is ordered morning-first: `3 (8 AM)` → `4 (11 AM)` → `5 (2 PM)` → `6 (5 PM)` → `7 (8 PM)` → `8 (11 PM)` → `1 (12/2 AM)` → `2 (4/5 AM)`.
  - Historical rows stored free-text notes in `Additions` before the `Note` column existed; `parseAdditionsAndNote()` splits short comma lists into tag chips and renders longer prose as notes.
  - Slot names shifted slightly over time (e.g., `1 (12 AM)` vs `1 (2 AM)`, `2 (4 AM)` vs `2 (5 AM)`), and cue-based feeding leaves `Time Started` blank (or uses an explicit clock time like `2:15 PM`). `resolveFeedTimeAndSlot()` handles all three: explicit legacy numbered slots (`1..8`), explicit clock times, and blank `Time Started` → infers **`Timestamp − 45 min`** (rolling calendar date back if `12:00–12:44 AM`, then applying the 7:00 AM cycle shift), mapping every feed into the nearest 3-hour `CANONICAL_SLOTS` window.
  - Always use UTC day serials (`Math.floor(Date.UTC(y, m - 1, d) / 86400000)`) to avoid DST/timezone drift.
- **Google Form Write Path (`log.html` / `log.js`) & Edit URLs (`scripts/save-edit-urls.gs`):**
  - Posts directly via `fetch(..., { method: 'POST', mode: 'no-cors' })` to `https://docs.google.com/forms/d/e/1FAIpQLSd7hI4-FfxtLaFMZrb_bhxlwq01pvSZ1WyAer2pO9F1rXIaBQ/formResponse` (Responder view set to *Anyone with the link*, no sign-in).
  - Entry IDs: `entry.1618481668` (`Amount Not Finished`, **required** — always send `'0'` when finished), `entry.119176846` (`Time Started`, Short answer — omitted on default `~45m ago` auto mode), `entry.1586879875_{year,month,day}` (`Date to count feed for`, Date field — omitted for today, auto-populated on midnight rollover or custom date), `entry.514873401` (`Emesis (mL)`), `entry.2027744043` (`Additions`, checkboxes: `Reflux Meds`, `Veg Oil`, `Multivitamin`), `entry.399260580` (`Note`), and carry-forward settings `entry.321561029` (`Amount in Bottle `), `entry.282581093` (`Leftovers`: `Tubed` | `Discarded` | `Carry Over`), `entry.2072098879` (`Milk Fortification`: `None` | `22cal` | `24cal`), `entry.1658844666` (`Bottle`: `Wide` | `Narrow`), `entry.129447274` (`Nipple`: `P` | `T` | `1`).
  - Carry-forward settings are auto-loaded from the live sheet (cached in `localStorage('po-log-defaults')` for instant load) and **omitted from POST unless changed** from the live sheet baseline. When a feed logs `Carry Over` leftovers (`> 0 mL`), `log.js` prefills the next feed's `Amount in Bottle` with the carried-over remainder (showing a banner + `Use normal X mL` override), preserves Siena's normal sticky bottle size (`sheetDefaults.bottleAmount`) while tracking `sheetLastBottleAmount` / `sheetLastLeftoverAction` so both the follow-up feed and the subsequent snap-back feed write exact `entry.321561029` / `entry.282581093` values. Submission is verified by re-fetching the live sheet ~1.4s later to confirm row count increased.
  - **Editing previous submissions:** Because browser CORS prevents reading Google Forms' `/formResponse` HTML (`edit2` link) directly, `scripts/save-edit-urls.gs` provides a 1-click **`setup()`** function that programmatically installs the `onFormSubmit` spreadsheet trigger (cleaning up duplicates, with 1-second propagation retry) and runs `backfillAllEditUrls()` to save every response's `getEditResponseUrl()` into `Edit URL` on `Form Responses 1`. Both `index.html` (`Today's Feeds` + expanded daily rows) and `log.html` (`Recent Feeds` card + post-submit confirmation banner) render 1-tap `Edit ↗` links whenever that column is populated.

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
  - **Daily `%PO`:** `totalPO / totalFed` (volume-weighted); **`avgPct`:** mean of per-feed `pctPO` (skipping `null` pure-carry-over rows; used by archival `%PO Ranges` & regression).
  - **`pctTargetDigested`:** `totalDigested / totalFed` (reflects both discarded leftovers and emesis).
  - **`pctHeldDown`:** `Math.max(0, totalEntered - emesis) / totalEntered` (reflects pure emesis tolerance of milk that entered the stomach).
  - **Daily Calories & Dream Feed Fields:** Each day tracks `hasKcal`, `totalDigestedKcal`, `totalDigestedPOKcal`, `totalDigestedTubedKcal`, `totalEmesisKcal`, plus `dreamDigestedMl`, `dreamDigestedOz` (clinical `30 mL/oz`), and `dreamCleared` (`>= 300 mL`).
  - **9 AM–Midnight Dream Feed Threshold (`computeDreamFeedStatus`):** Net digested volume (`amountDigested`) across feeds starting in `[9:00 AM, 12:00 AM)` (`120 <= sortMinutes < 1020` in the 7 AM cycle), evaluated at clinical **`30 mL/oz`** against **`10 oz` (`300 mL`)**. Tracks linear 15-hour pace (`On Track · No Dream Feed` / `Close · Watch Dream Feed` / `Behind · Dream Feed Likely`) and highlights **`✓ 10 oz Cleared · No Dream Feed`** once `>= 300 mL` digested.
- **Fortification & Net Calories (`parseFortification`, `computeFortificationGroups`):**
  - `None` / `Unfortified` / `0` / `20` → `20 kcal/oz`; numeric `15–35` (e.g., `24`, `24 kcal`) → `${kcal} kcal/oz`; blank → `Unrecorded` (`kcalPerOz = null`).
  - `digestedKcal = amountDigested * (kcalPerOz / 29.5735)`. Evaluated across **all feeds** (not clipped to 7D) to preserve sample size.
  - **Day-Share Normalization & Between-Feed Emesis:** To avoid confounding bottle-size/schedule changes (e.g. `7 × 108 mL/day` vs. `8 × 95 mL/day`), each feed is weighted by its share of its day's full volume (`amountEffectiveBottle / dayFullMl`, using the latest completed day's `totalFed` for partial days), yielding `dayEquivalents` projected onto Siena's latest completed daily volume (`refDailyMl`). User-adjustable between-feed (outside-window) emesis estimates (`state.extraEmesis`, persisted in `localStorage('po-extra-emesis')`, defaulting to **`7 mL/day`** unfortified and **`40 mL/day`** fortified) are added as a distinct stacked segment (`Emesis (Between-Feed)`) so `pctDigested + pctEmesisStack + pctExtraEmesisStack + pctDiscarded === 1` strictly.
  - **Age & Weight Intake Guideline (`computeIntakeGuideline`, `targetRangeBandPlugin`):** Based on Siena's DOB **`10/1/2026`** and user-adjustable weight in grams (`state.weightGrams`, persisted in `localStorage('po-weight-g')`, defaulting to **`4624 g`** / `10 lb 3.1 oz` / `4.62 kg`, accessible directly from the Hero weight pill with live `lb`/`oz` conversion and `▲`/`▼` 10 g arrows), applies AAP age-bracketed daily targets (`0–3 mo`: `100–120 kcal/kg/d`, `140–160 mL/kg/d`; `3–6 mo`: `90–110 kcal/kg/d`, `130–150 mL/kg/d`; `6–9 mo`: `80–100 kcal/kg/d`, `110–140 mL/kg/d`; `9–12 mo`: `80–95 kcal/kg/d`, `100–125 mL/kg/d`; `12+ mo`: `75–95 kcal/kg/d`, `90–115 mL/kg/d`) shaded directly behind both the core **`Daily Intake vs. Goal`** chart (`kcal` & `mL`) and archival **`Fortification Impact`** chart.
- **Rolling Clinical Metrics (`computeRollingStats`):**
  - Computes 3d/7d volume-weighted `%PO` plus full-day `avgDigestedMl`, `avgDigestedKcal`, `avgEmesisMl`, and `avgFeedsPerDay` (excluding the latest day when `latest.weight < 0.9` so partial morning days do not drag down daily averages).
- **Projected 100% PO Date (exact spreadsheet parity, used in archival `%PO Ranges`):**
  - Weighted linear regression on `(serial, avgPct)`. Latest day weight = `Math.min(1, latest.totalFed / avgPriorFed)`; all prior days have weight `1`.
  - `projectedSerial = (1 - intercept) / slope`; date = `serialToDateInfo(Math.floor(projectedSerial))`; `daysRemaining = Math.max(0, Math.floor(projectedSerial) - latestSerial)`.
- **Quiet Log Check (`computeMissingDataWarnings`, `renderWarnings`):**
  - Flags only completely missing days (`missing-day`) and accidental double-submits (`possible-duplicate`, two submissions `<= 5 min` apart that aren't distinct explicit backfilled slots). No `< 8 feeds/day` cue-based false alarms; `#warnings-section` stays `.hidden` whenever clean.

---

## 4. UX & Design Preferences Established

- **Mobile-first home-feeding cockpit + collapsible bottom archive (Volume-First + Global `mL | oz` Toggle):**
  - **Topbar Controls:** `+ Log Feed` CTA, persistent **`mL` | `oz`** segmented toggle (`localStorage('po-vol-unit')`, clinical **`30 mL/oz`** — switches every volume KPI, feed card, chart axis/bar/tooltip, summary table, expanded row, and archival tool cleanly between `mL` and `oz`), **`7D | 14D | All`** range toggle, refresh, and theme switch.
  1. Headline KPIs (`.kpi-grid`, 2-column across mobile/tablet/desktop):
     - **Full-width highlighted Hero card (`Today's Intake (7 AM Cycle)`, `.kpi-hero.card-highlight`)**: volume-first 24-hour intake tracker aligned to the `7:00 AM → 7:00 AM` cycle with an inline collapsible **Weight pill** (`#hero-weight-btn` → `#hero-weight-panel`) and **2 paired status markers** (`On Track · Daily Goal` + `On Track · No Dream Feed` / `✓ 10 oz Cleared · No Dream Feed`) — shows **Digested Today** (`mL` or `oz` primary + `"ahead/behind"` delta vs. linear 24h volume pace), **Calories** (`kcal` secondary), **Needed Before 7 AM Reset** (`mL`/`oz` primary with `~kcal` parenthetical + `Xh Ym left` + `~mL/hr` or `~oz/hr`), full-width labeled horizontal volume bar with inline legend showing **`24h goal: X–Y mL (A–B kcal)`** & neutral clock-pace notch, AND an integrated **9 AM – Midnight 10 oz Check** progress box (`X.X / 10.0 oz`, pace pin, cleared celebration state), live-synced with `state.weightGrams` and `state.volUnit`.
     - **2 equal-width supporting KPI cards directly below**: **`3-Day Avg Intake`** (`mL/d` or `oz/d` primary, `✓ In Goal` badge against AAP volume min, `~kcal/day • feeds/day`, goal range with both volume & kcal + 7d comparison) and **`Latest Day % Held Down`** (emesis in `mL`/`oz` + 3-day full-day avg).
  2. **`Today's Feeds` Card (`#today-feeds-card`)**: Chronological feed-by-feed list for the active 7 AM cycle right beneath the KPIs — shows time started, `9A–12A` badge when inside the 10 oz check window, digested `mL`/`oz` (with day total `kcal` in subtitle), bottle summary, carry-over/leftover/emesis tags, additions/notes, and **1-tap `Edit ↗` links** + `+ Log` button. When milk is carried over into the next feed (`buildDayFeedChainMeta`), continuation feed(s) are visually indented underneath the parent with a teal left accent, curved L-connector (including vertical stem for 3+ step chains), `↳` indicator, `Continued bottle` / `Incl. X carryover` subtitle, and a combined digested total badge (`X mL/oz combined`) on the final feed of the chain (mirrored identically in expanded `Daily Feeding Summary` rows; cross-day continuations stay flush-left with a dashed accent and `From prior day` label).
  3. **Core Daily Trend Charts (2 charts):**
     - **Highlighted Hero Chart (`Daily Intake vs. Goal`, `#chart-digested`)**: single-axis stacked bars (`Digested` teal + conditional `Digested (Tubed)` sky-teal when any day in range had tubed intake + `Emesis` olive-green) against the **shaded green AAP pediatric goal band labeled with both volume and calories (`Goal: 647–740 mL (462–555 kcal)` / `21.6–24.7 oz`)**, with **`mL`/`oz` | `kcal`** header toggle (default volume `'vol'`; `#intake-vol-btn` dynamically reflects `mL` or `oz`) and tooltip showing calories & `9A–12A` oz status.
     - **`Emesis & % Held Down` (`#chart-emesis-held`)**: combined dual-axis chart in `mL` or `oz` (do NOT split back into two redundant charts).
  4. **Promoted `Daily Feeding Summary` Table**: Sleek 6-column volume-first home view (`Date | Feeds | Digested | 9A–12A | Emesis | kcal`, with green `✓ X.X oz` pill on days clearing 10 oz and muted far-right `kcal`), tap any row to inspect individual feeds, linked/indented carry-over chains, chips, notes & 1-tap `Edit ↗` links.
  5. **Quiet `Log Check` Alert (`#warnings-section`)**: Hidden when clean; appears only on missing full days or accidental `<= 5 min` double-submits.
  6. **Collapsible Bottom Drawer (`Archival & Care Team Analysis`, `<details id="archive-drawer">`)**: Collapsed by default so daily view stays fast and quiet; **lazily renders charts on `toggle` when opened** (avoiding `0×0` Chart.js canvases in closed `<details>`). Contains 5 care-team/historical tools (all respecting `mL | oz`):
     - `Trial Decision Dials` (4 SVG gauges anchored to Dec 12 8 AM, live-synced with `state.extraEmesis` & `state.volUnit`)
     - `Fortification Impact: Emesis vs. Digested Intake` (day-share normalized, `kcal/day` | `% Offered`, between-feed emesis sliders, shaded AAP goal band mirroring Hero weight)
     - `%PO Ranges by Day` (tube-weaning history with 80% line & weighted trend)
     - `Emesis by Feed Window` (total mL/oz & episode rate by time of day)
     - `Bottle & Nipple Comparison` (nipple/bottle flow breakdown)
  - **Permanently Stripped:** Redundant `%PO by Date and Time Started`, `%PO by Time Started and Date`, `Latest Day %PO` KPI, `Bottle mL` breakdown, and `< 8 feeds/day` cue-based warning noise.
- **Interaction Invariants (do not regress):**
  - **Global `user-select: none`** on `body` (prevents accidental mobile text highlighting when scrubbing/tapping), with explicit `user-select: text` on numeric text inputs (`.fort-num`).
  - **At most one tooltip open across the entire page** (`singleTooltipPlugin`) + **tap outside any canvas or press `Escape` to dismiss** (`dismissAllTooltips`).
  - **Auto light/dark mode** via `prefers-color-scheme` with manual toggle persisted in `localStorage('po-theme')`.
- **Git Workflow Gotcha:** User's `~/.ssh/id_ed25519` has a passphrase and `gh` CLI is not installed — never run interactive `git push` or hanging `ssh` checks. Commit locally and let the user push (`git push` or IDE `⌘⇧K`).

---

## 5. Recent Changes, Open Items & Gotchas

- **Recently Shipped:**
  - **Threaded Carry-Over Feeds UI (`?v=20261215-3`)** (`app.js`, `styles.css`, `index.html`, `log.html`, `tests/dashboard.test.js`): linked consecutive carry-over feeds in `processRows` + `buildDayFeedChainMeta()` so continuation feed(s) in `Today's Feeds` and expanded `Daily Feeding Summary` rows render indented with a curved teal L-connector (and vertical rail for 3+ step chains), `↓`/`↳` indicators, `Continued bottle` / `Incl. X carryover` / `From prior day` subtitles, and a `combined` digested total pill on the final feed of the chain (all respecting `mL | oz`).
  - **Volume-First Hierarchy + Global `mL | oz` Toggle (`f2398e0`)** (`index.html`, `log.html`, `app.js`, `tests/dashboard.test.js`): shifted primary focus from `kcal/day` to `mL/day` (or `oz/day`) across the Hero card, `3-Day Avg Intake` KPI, `Today's Feeds`, `Daily Intake vs. Goal` default view, and `Daily Feeding Summary` column order while keeping calories visible inside every goal range (Hero bar legend & footer, 3-Day Avg goal, chart shaded target band & tooltip) and secondary readouts; added a persistent topbar **`mL | oz`** toggle (`localStorage('po-vol-unit')`, clinical `30 mL/oz`) that switches every volume readout, chart, table, and archival tool cleanly.
  - **Home-Feeding Cockpit Redesign & Archival Drawer (`7e3f7e8`)**: promoted inline Weight pill to Hero card, replaced `Latest Day %PO` with `3-Day Avg Intake`, added top-level `Today's Feeds` card with `9A–12A` tags and `Edit ↗` links, upgraded daily volume chart to `Daily Intake vs. Goal` + shaded AAP band, streamlined summary table to 6 home columns (`9A–12A` oz pill), quieted `Log Check`, moved 5 weaning/care-team tools into lazy-rendered `#archive-drawer`, stripped redundant per-slot `%PO` charts, added Level `1` nipple support, and added 1-click `setup()` in `scripts/save-edit-urls.gs`.
- **Open / Pending User Setup:**
  - Paste updated `scripts/save-edit-urls.gs` into **Extensions → Apps Script**, select **`setup`**, and click **Run** once (approving Google's unverified-app prompt for your own script) — auto-installs the `onFormSubmit` trigger and backfills the blank `Edit URL`s since Dec 14 6:39 PM.
  - Ensure **`Carry Over`** is added as a 3rd option on *"What was done with the leftovers?"* (`entry.282581093`) in Google Forms if not yet added.
- **Subtle Invariants:** Every `getElementById()` in `app.js` must match `index.html`, and every `getElementById()` in `log.js` must match `log.html` (both verified by `npm test` with strict DOMs returning `null` for missing IDs); **bump the matching `?v=...` query string on `styles.css`, `app.js`, and `log.js` across both `index.html` and `log.html`** whenever changing DOM IDs, JS, or CSS so GitHub Pages' 10-minute browser cache never serves mismatched assets; `renderAll()` must re-render core charts immediately and lazily render archival charts via `renderArchival()` whenever `#archive-drawer` is open without leaking Chart.js instances (`destroyChart`).

---

## 6. Agent Maintenance Rule

Whenever you change Google Sheets column mappings, carry-forward/event classifications, clinical metric formulas, or major chart/UX behavior, **update `AGENTS.md` in the same turn** so it stays accurate. If handing off mid-task, note any in-progress or unverified work in Section 5.
