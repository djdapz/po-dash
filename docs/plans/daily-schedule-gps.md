---
title: Daily Schedule GPS, Nap/Wake Tracking & Early-Wake Decision Helper
status: in_progress
priority: high
created: 2026-12-29
backlog_id: f8117bbc-531c-45b3-b37f-6efce8d8073c
---

# Daily Schedule GPS — Product Context, UX Model & Spec

> **Backlog Origin (`#2` · `f8117bbc`):** *"How hard would it be to do an ideal schedule for the day — Incorporate naps, feed times and amounts; Rhythm should be eat play sleep; Wake windows of 90 or so min for now."*

This document captures the full product philosophy, real-world parenting context, infant sleep/feeding domain rules, and UX decisions iterated with Devon so any future agent can continue seamlessly without losing nuance.

---

## 1. Core Philosophy: A Daily GPS, Not a Rigid Schedule

Rigid baby schedules fail parents of short-napping 3-month-olds and **increase** stress the moment reality drifts.

Siena's two top daily priorities are:
1. **Clinical Priority #1 — Daily Intake Volume (`PO`):** Protect full bottles and hit her daily intake goal (`mlMin–mlMax`).
2. **Parent Sanity Priority #2 — Naps & Bedtime:** Siena currently struggles with napping and often wakes early / gets hungry early. Parents need clear, low-stress nudges on **when to put her down**, **when to wake her**, and **how to get back on track for bedtime no matter how weird the day started**.

Therefore, the feature must behave as **both**:
- **A Live Daily GPS:** Anchored to what actually happened today (logged feeds + logged wake/naps), dynamically rerouting the rest of the day toward **Daily Volume Goal + Target Bedtime (`~7:30 PM`)**.
- **An Editable Ideal Blueprint:** Clean inline settings (`Base wake window`, `Curve`, `Bedtime`, caps) that define the target rhythm and can be tweaked as Siena grows.

---

## 2. The Two Real-World Scenarios That Must Feel Effortless

### Scenario A — Off-Track Morning (`6:00 AM` Snooze Feed → `9:30 AM` Morning Wake)
- **What happened in real life:** Siena woke at `6:00 AM` to eat, then went straight back to sleep until `9:30 AM`. Static `7:30 AM` schedules made Devon feel 2 hours behind and totally derailed (even though sleeping until 9:30 was necessary to survive and feeding at 6:00 was non-negotiable).
- **How the GPS solves it:**
  - `6:00 AM` occurs during **Night Sleep** (before `Woke for the Day`) → automatically treated as a **snooze feed** (Eat → straight back to sleep), never derailing the daytime plan.
  - Tapping **`Woke for the Day`** at `9:30 AM` starts the daytime clock cleanly with 10 hours remaining until `7:30 PM`.
  - Because it has been `3h 30m` since `6:00 AM`, she eats right at `9:30 AM`, and the GPS fits **4 daytime cycles + a `7:30 PM` bedtime top-off feed** (a shorter ~2h gap before bedtime is normal and helps hit daily volume), projecting both **daily goal met** and **on-time bedtime** with zero guilt.

### Scenario B — Short Nap & Early Hunger (*"She woke up early, WTF do I do?"*)
- **The tension:** At ~3 months (`DOB 2026-10-01`, ~13 weeks as of Dec 2026), 30–45m naps are developmentally common. When Siena wakes early, parents are stuck wondering: *"If I feed her right now, am I going to trigger a snacking spiral and ruin the next full bottle? Or is it fine?"*
- **User preference:** **Protect the full bottle**, while offering an explicit, calm, zero-guilt decision helper that tells them straight up whether feeding now will ruin the rhythm/bottle or is totally fine — and shows the exact impact on bedtime and daily volume.

---

## 3. The 3-State Day/Night Sleep Machine

Devon explicitly wants **true morning wake** (`Woke for the Day`) and **true bedtime** (`Start Bedtime`) tracked alongside **naps** because daytime and nighttime phases behave completely differently:

1. **`Night Sleep`** *(after `Start Bedtime`, before `Woke for the Day`)*
   - Quiet, low-noise mode — **no wake-window countdowns or nap nudges**.
   - Any feed logged here (`12:00 AM`, `4:00 AM`, or a `6:00 AM` snooze feed) is treated as **Eat → right back to sleep**.
   - Primary CTA: **`Woke for the Day`** (supports retroactive time tweak like `Now | 5m | 10m | 15m ago` or custom time; gracefully falls back if forgotten and a daytime feed is logged).
2. **`Awake` (Daytime)** *(after `Woke for the Day` or after a nap ends)*
   - Shows live elapsed wake time + countdown to next put-down: e.g., `Awake 55m / 90m · Nap 2 in 35m (~11:00 AM)`.
   - Gentle wind-down nudge in the final ~15 minutes (`Wind down soon · target 11:00 AM`) to actively help parents get her down before overtiredness hits.
   - Primary CTA: **`Start Nap`** (switches to **`Start Bedtime`** on the final wake window of the day), with inline retroactive time nudge (`Now | 5m | 10m | 15m ago`).
   - Quiet **`Early wake?`** trigger reachable anytime while awake before a feed is due.
3. **`Napping`** *(daytime nap in progress)*
   - Shows live nap timer + exact **`Wake by X:XX PM`** cap **and why** (see Section 4).
   - Primary CTA: **`She Woke Up`** (with retroactive time tweak).
   - If she wakes early (short nap and/or early relative to last feed), immediately surfaces the **"Woke up early — what now?"** verdict panel.

---

## 4. Sleep & Feeding Domain Rules

### Progressive Wake Windows from ONE Base Knob
- **Biology:** It is normal and healthy for babies to have shorter morning wake windows (residual sleep pressure) and longer pre-bedtime wake windows (accumulated sleep drive for night sleep). Do **not** force flat identical wake windows by default.
- **UX:** Keep **one primary `Base Wake Window` setting (`90m` default)** so parents don't juggle 4–5 sliders, and gently curve the day automatically:
  - **First wake window (after morning wake):** `base − 15m` (`75m` at 90m base)
  - **Mid-day wake windows:** `base` (`90m`)
  - **Final wake window (before bedtime):** `base + 15m` (`105m`)
  - Include an optional toggle (`Progressive | Flat`) so parents can flatten or customize if desired. Bumping `90m → 105m` as she grows scales the whole day automatically.

### The 3 "Wake Her By" Caps (Earliest Wins — Always Show *Why*)
While a nap is active (or projected), `wakeBy` is the **earliest** of:
1. **Max single nap cap (`2h 00m`)** — protects overnight sleep pressure & daytime calories.
2. **Daytime feed gap cap (`3h 00m` since last feed)** — prevents a long nap from stealing a daytime bottle.
3. **Last-nap bedtime cutoff (`Target Bedtime − Final Wake Window`, e.g. `5:45 PM` for `7:30 PM` bedtime with `105m` final window)** — protects bedtime sleep pressure.

### Rhythm & Rerouting Rules
- **Daytime cycles:** **Eat → Play → Sleep** (the wake window *includes* feeding time, e.g., ~25–35m Eat + ~55–65m Play = 90m awake).
- **Bedtime (`~7:30 PM`) & Overnight (`12 AM`, `4 AM`, `6 AM` snooze):** **Eat → Sleep** (no play).
- **Bedtime flex (`±30m`, e.g. `7:00 – 8:00 PM`):** On rough short-nap days, the GPS automatically decides between inserting a short afternoon catnap (`~30m`) vs. pulling bedtime up by up to 30m (`7:00 PM`) if it's too late for a catnap.
- **Projected bottle amounts:** Reuse existing hourly volume intelligence (`packages/shared/src/hourlyIntake.ts` + `nextFeed.ts` + `computeIntakeGuideline`), summing logged + projected feeds into a live **Projected Day Total** (`~XXX mL · ✓ In Goal`).

---

## 5. "Woke Up Early — What Now?" (3-Tier Verdict Helper)

Evaluates **4 live signals**:
1. **Time elapsed since last feed**
2. **How much she actually took last feed** (full bottle vs. small `< 75%` feed completely changes the answer!)
3. **Any active carry-over leftover milk** (and expiry window)
4. **Remaining time to bedtime + remaining daily volume goal**

Produces one of **3 crystal-clear verdicts** (always showing the **concrete bedtime & volume impact** of each choice so parents know whether feeding will actually break the day):

- **🟢 Safe to feed now** *(≥ `2h 15m` since last feed, OR last feed was small `< 75%` of usual)*
  - Message: Won't hurt appetite — she's ready for a real bottle. Offer smart-sized bottle now and reset Eat–Play–Sleep.
  - Shows rerouted rest-of-day impact (e.g. `Bedtime still lands ~7:30 PM`).
  - Primary CTA: `Log Feed (~XXX mL)`.
- **🟡 Borderline — protect the bottle if you can** *(`1h 45m – 2h 15m` since a full feed)*
  - Message: Feeding right now risks a half-bottle snack since she took a full bottle recently.
  - **Plan A (Best — Protect Bottle):** Try `10m` of resettling/contact rescue, or play `15–25m` until `~2h 15m` mark, then offer a full bottle (shows exact schedule result, e.g., stays on 3 naps → `7:30 PM` bedtime).
  - **Plan B (Fallback — If Melting Down):** Offer a smaller bridge bottle (`Hungry now` sizing) — explicitly reassures *"won't ruin the day"* and shows exact reroute (e.g., adds a `30m` afternoon catnap to still land `7:30 PM`).
- **🔴 Too soon — try resettle / play first** *(`< 1h 45m` since a full feed)*
  - Message: She just had a full bottle — almost certainly still tired, not hungry. Feeding now will likely cause a snack spiral and throw off the next full bottle.
  - Recommendation: Try saving the nap for `10–15 min`; if wide awake, play until `~2h–2h 15m` mark before offering a full bottle (override available if unmistakably hungry).

---

## 6. Layout & UX Placement Decisions

- **Keep on the main Dashboard for now** (a dedicated `/schedule` tab can be added later if needed):
  1. **Top Cockpit ("Now & Next"):** Compact **`Right Now`** sleep/wake status strip (current phase, live wake-window or nap wake-by progress bar, 1-tap state action + `Early wake?` helper) paired with `Hero Intake` and synced `Next Feed`.
  2. **Full `Today's Schedule` Card below the Cockpit:** Slim proportional day-rhythm strip + Swiss-ledger hairline timeline (`Actuals so far` → crisp `NOW` divider → `Dynamically rerouted rest of day` with projected times, bottle amounts, put-down & wake-by caps → `Projected Day Total & Bedtime` footer), plus a collapsible inline **Settings / Ideal Blueprint** drawer.
- **Open UX Choice (Being Tested in Interactive Mockup):**
  - **Option A — Unified Timeline:** Merge `Today's Feeds` + naps + projected schedule into one `Today's Schedule` card with a flush `[ Full Day | Feeds Only ]` segmented toggle.
  - **Option B — Separate Cards:** Keep `Today's Feeds` as its own clean clinical feed log card right below `Today's Schedule`.
- **Visual Guardrails:** Strictly follow `.agents/rules/ui-principles.md` (**Soft Braun + Nordic Plum**):
  - Flat containment (max 1 bordered layer — zero nested boxes inside cards; separate inline confirm trays, settings drawers, and early-wake panels with `1px solid var(--border-subtle)` hairlines).
  - `3px` left semantic accent bars for status/verdicts (never dashed borders or heavy tinted boxes).
  - Clean mode transitions (opening an inline confirm tray replaces the trigger row cleanly; `Cancel` left + `Confirm` `flex: 1` right).
  - Flush-joined segmented controls (`--radius-sm: 4px`) for `Now | 5m | 10m | 15m`, `[ −5 | 90m | +5 ]`, `[ Progressive | Flat ]`.
  - `Plus Jakarta Sans` + `IBM Plex Mono` (`tabular-nums`, `400/500`), `≥ 12px` floor, `≥ 44px` mobile touch targets, Light & 3 AM Dark modes.

---

## 7. Existing Codebase Foundations

- [packages/shared/src/nextFeed.ts](../../packages/shared/src/nextFeed.ts) — existing daytime pacing (`5` feeds, `2.5–3h` gaps toward `7:30 PM`), overnight slots (`12 AM`, `4 AM`), and `Hungry now` early-feed bottle sizing.
- [packages/shared/src/hourlyIntake.ts](../../packages/shared/src/hourlyIntake.ts) — 7-day hourly usual & 80th-percentile bottle volume model.
- [apps/web/src/components/NextFeedCard.tsx](../../apps/web/src/components/NextFeedCard.tsx) — current Next Feed cockpit card.
- [apps/web/src/pages/DashboardPage.tsx](../../apps/web/src/pages/DashboardPage.tsx) — dashboard composition (`CarryOverBanner` → `HeroIntakeCard` + `NextFeedCard` → `TodayFeedsCard` → charts).

---

## 8. Ordered Implementation Plan (Post-Mockup Sign-Off)

### Phase 0 — UX Alignment & Interactive Prototype
- [x] Align on mental model (Daily GPS, 3-state Day/Night machine, progressive wake windows, 3 wake-by caps, 3-tier Early Wake helper)
- [ ] Review interactive 390px mobile HTML prototype (`schedule-prototype.html`) with Devon and lock:
  - Option A (Unified Timeline) vs. Option B (Separate `Today's Schedule` + `Today's Feeds`)
  - Exact copy/thresholds for 🟢/🟡/🔴 Early Wake verdicts and bedtime flex behavior
  - Whether night sleep duration / nap history analytics are needed in v1 or v2

### Phase 1 — Schema & Persistence (`migrations/`, `packages/shared/`, `apps/api/`)
- [ ] Add Flyway migration for `sleep_sessions` (`kind` = `'nap' | 'night'`, `started_at`, `ended_at`, `cycle_date`, `note`, soft-delete `deleted_at`) and child schedule settings (`base_wake_window_min` default `90`, `wake_window_curve` default `'progressive'`, `target_bedtime_min` default `1170` [7:30 PM], `max_nap_min` default `120`, `max_feed_gap_min` default `180`).
- [ ] Add Zod schemas and CRUD endpoints (`/api/sleep`, schedule settings in `/api/profile`, included in `/api/bootstrap` with cache invalidation).

### Phase 2 — Pure Schedule GPS & Early-Wake Engine (`packages/shared/`)
- [ ] Build pure deterministic `computeDailySchedule(...)` and `evaluateEarlyWake(...)` functions in `packages/shared/src/dailySchedule.ts` integrating live feeds, live sleep sessions, hourly bottle predictions, and daily intake guidelines.
- [ ] Add thorough unit tests covering: normal day, `6:00 AM` snooze → `9:30 AM` morning wake, short 35m nap (🟢/🟡/🔴 verdicts), all 3 wake-by caps, bedtime flex (`±30m`), progressive vs. flat wake windows, and `America/Chicago` timezone/DST boundaries.

### Phase 3 — Dashboard UI (`apps/web/`)
- [ ] Build `RightNowSleepCard` (or integrated Now & Next strip) with 1-tap `Woke for the Day` / `Start Nap` / `She Woke Up` / `Start Bedtime` + inline retroactive time tray + `Early Wake — What Now?` panel.
- [ ] Sync `NextFeedCard` with live sleep/wake state.
- [ ] Build `TodayScheduleCard` with proportional day strip, hairline timeline ledger, projected day total, and collapsible Ideal Blueprint settings drawer.
- [ ] Visual sanity check on mobile (`390×844`) + desktop + 3 AM Dark mode per `.agents/rules/ui-principles.md`.

### Phase 4 — Verification & Release
- [ ] `npm run typecheck && npm run build && npm test` (including `TZ=UTC` checks)
- [ ] `npm run test:integration` and `npm run test:e2e` (add Playwright E2E coverage for full wake → nap → early-wake → bedtime flow)
- [ ] Commit locally on `main` (never `git push`) and update backlog item `f8117bbc` lifecycle status per `po-backlog` skill.
