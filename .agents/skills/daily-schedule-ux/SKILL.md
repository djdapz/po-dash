---
name: daily-schedule-ux
description: >-
  Product context, parenting constraints, and UX/domain rules for Siena's Daily
  Schedule GPS, nap/wake/bedtime tracking, progressive wake windows, wake-by
  caps, and the "Woke up early — what now?" decision helper (backlog #2 /
  f8117bbc). Load whenever working on daily schedules, naps, sleep tracking,
  wake windows, eat-play-sleep rhythm, bedtime rerouting, or early-wake
  guidance.
---

# Daily Schedule GPS — UX & Domain Context

Before designing, modifying, or implementing anything related to Siena's daily schedule, naps, wake windows, bedtime, or early wake-ups, read the full living spec at [docs/plans/daily-schedule-gps.md](../../../docs/plans/daily-schedule-gps.md) and follow `.agents/rules/ui-principles.md`.

## Non-Negotiable Mental Model

1. **Daily GPS, not a rigid schedule:** Never make parents feel "behind" or "broken" when reality drifts. Always reroute dynamically from *right now* toward two finish lines: **Daily PO Volume Goal** and **Target Bedtime (`~7:30 PM`, flex `±30m`)**.
2. **Protect the full bottle:** Siena (~3 months, DOB `2026-10-01`) struggles with short 30–45m naps and early hunger. Avoid pushing tiny snacking spirals that ruin the next full bottle.
3. **3-State Day/Night Machine:**
   - **`Night Sleep`** (after **`Start Bedtime`**, before **`Woke for the Day`**): Quiet mode, zero nap/wake-window noise. Feeds here (`12 AM`, `4 AM`, or a **`6 AM` snooze feed**) are Eat → straight back to sleep and never derail tomorrow's schedule.
   - **`Awake`** (daytime): Live wake-window countdown + gentle wind-down nudge in the last ~15m + 1-tap `Start Nap` (or `Start Bedtime` on the final window) with retroactive time nudges (`Now | 10m | 20m | 30m | 45m` + `±5/±15`).
   - **`Napping`**: Live nap timer + explicit **`Wake by X:XX PM`** cap **with reason** + single consolidated **`She Woke Up`** button (automatically opens early-wake "what next" guidance when she woke way early compared to the expected wake cap).
4. **Progressive Wake Windows from ONE Base Knob:** Default `90m` base automatically curves to **`75m` first window / `90m` mid-day / `105m` pre-bedtime** (with optional `Flat` toggle) so scaling as she grows takes one tap.
5. **The 3 "Wake Her By" Caps (earliest wins, always state *why*):**
   - `2h` max single nap (protects night sleep & daytime volume)
   - `3h` max daytime feed gap since last feed (protects daily volume)
   - `Bedtime − Final Wake Window` last-nap cutoff (protects bedtime sleep pressure)
6. **"Woke Up Early — What Now?" 3-Tier Verdict:** Uses *time since last feed*, *actual volume of last feed* (full vs. small `< 75%`), *active carryover*, and *time to bedtime* to give a zero-guilt verdict — **🟢 Safe to feed now** / **🟡 Borderline (Plan A protect bottle vs. Plan B bridge bottle)** / **🔴 Too soon (resettle/play first)** — always showing the **exact bedtime & volume impact** of each choice.
7. **Placement:** Keep on the main Dashboard for now — brief **Now & Next** up top (live sleep/wake status + synced `Next Feed`) and the full **`Today's Schedule`** card below (with collapsible inline Ideal Blueprint settings drawer).
