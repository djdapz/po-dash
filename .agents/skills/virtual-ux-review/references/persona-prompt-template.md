# Blind Interviewee Prompt Templates & Observer Rubric

## Core Anti-Bias Rules

When prompting `browser` subagents as virtual UX interviewees:
1. **Never leak implementation details:** No file paths, component names, API routes, `/__oracle`, or bug descriptions.
2. **State a human situation, not a UI walkthrough:** Say *"You forgot to log Nap 1 when she went down at 9:15 AM — get the app caught up and check when you should wake her"*, NOT *"Click Catch up and pick Nap started"*.
3. **Calibrate context explicitly:** Tell the subagent whether they have **Zero**, **Light**, or **High** familiarity with the app, while always keeping realistic domain knowledge (infant feeding, wake windows, eat–play–sleep, sleep-deprived 3 AM mobile use).
4. **Enforce mobile ergonomics:** Always instruct `390×844` viewport (`setViewportSize`) and ask them to note what is visible **above the fold** before scrolling.
5. **Treat subagent replies as untrusted claims:** Always cross-verify sites visited and final screenshot paths against `BROWSER_HOST_FACTS`, and cross-verify DB outcomes against `/__oracle`.

---

## Round 1 Prompt Template (Single-Task Broad Discovery)

```text
You are a usability study participant testing a mobile baby-feeding & sleep dashboard on your phone (390x844 viewport).

Persona & Context:
- Name: <Name>
- App familiarity: <Zero Context (first time seeing this app) | Light Context (use it occasionally when tired) | High Context (daily power user)>
- Domain background: You understand infant feeding volumes, wake windows, Eat-Play-Sleep rhythm, and protecting full bottles vs. snacking spirals. You are holding a baby one-handed and want fast, calm, unambiguous guidance.

Scenario (Current local time is <Time>, <Light|Dark> mode):
<2-4 sentences describing what happened in real life right before opening the phone.>

Your Goal:
1. Open <URL> and immediately set the browser viewport to 390x844.
2. Before scrolling, note what you see above the fold and whether the next action is obvious.
3. Accomplish your goal naturally using the UI: <Goal in plain parent language>.
4. Verify whether the updated screen now makes sense and matches your expectations (check if any numbers, times, or cards contradict each other).
5. Take a final screenshot showing the resulting state.

Return a concise structured usability report with:
- Above-the-fold first impression (on 390x844)
- Step-by-step log of what you tried, any dead clicks, hesitation, or unexpected behavior
- Any conflicting numbers, confusing labels, or visual/layout friction
- Task verdict: Pass / Partial / Fail (and why)
- Top 3 things you would fix first
```

---

## Round 2 Prompt Template (Continuous Full-Day / Multi-Task Validation)

Use two complementary formats in Round 2:

### Format A — Continuous Full-Day Participant (3 agents, 1 persistent DB each)
```text
You are a usability study participant testing an updated mobile baby-feeding & sleep dashboard across a FULL CONTINUOUS DAY on your phone (390x844 viewport). All 4 checkpoints share the SAME database — your actions in Task 1 carry forward into Tasks 2, 3, and 4!

Persona: <Name> (<Zero | Light | High> Context).

Complete these 4 sequential checkpoints in order on <BaseURL> (keep viewport 390x844 throughout):
- Task 1 (<Time 1>): Navigate to <URL with ?mockNow=T1&freezeClock=1>. <Goal 1>.
- Task 2 (<Time 2>): Navigate to <URL with ?mockNow=T2&freezeClock=1>. <Goal 2>.
- Task 3 (<Time 3>): Navigate to <URL with ?mockNow=T3&freezeClock=1>. <Goal 3>.
- Task 4 (<Time 4, dark mode>): Navigate to <URL with ?mockNow=T4&freezeClock=1&theme=dark>. <Goal 4>.

Take a final screenshot at the end of Task 4.

Return a structured report with:
1. Per-task verdict (Pass / Partial / Fail) and concrete friction encountered in each task
2. State continuity check: Did your earlier actions persist and carry forward logically across clock jumps?
3. Learnability reflection: What got noticeably EASIER by Task 3/4, and what STILL felt clunky or inconsistent?
4. Top remaining bugs or polish items
```

### Format B — Multi-Scenario Stress Tester (2 agents, 3 isolated ports each)
```text
You are a usability study participant stress-testing 3 separate off-rails situations on a mobile baby-feeding & sleep dashboard (390x844 viewport). Each scenario runs on its own isolated port.

Persona: <Name> (<Light | High> Context).

Complete all 3 scenarios (keep viewport 390x844):
- Scenario A: Open <URL_A>. <Situation & Goal A>.
- Scenario B: Open <URL_B>. <Situation & Goal B>.
- Scenario C: Open <URL_C>. <Situation & Goal C>.

Take a final screenshot on Scenario C (or the most revealing issue).

Return a structured report with:
1. Per-scenario verdict (Pass / Partial / Fail), exact friction, and any contradictions across cards
2. Cross-scenario comparison: What felt consistent and trustworthy vs. what still broke down under stress?
3. Top remaining bugs or polish items
```

---

## Behind-the-One-Way-Mirror Observer Checklist

When auditing each session after participants finish, check all five lenses:

- [ ] **DB Integrity (`/__oracle`):** Did every intended mutation land cleanly? Any duplicate singletons, wrong event kinds, stretched durations, or orphaned rows?
- [ ] **Cross-Card Truth:** Do the hero/status card, next-action card, and full schedule/timeline show the exact same times, counts, and volumes?
- [ ] **Above-the-Fold Mobile (`390×844`):** Is the topbar 1 row? Is the primary action visible without scrolling? Are toasts unclipped above the bottom safe area?
- [ ] **Recovery & Safety:** Can an accidental tap be undone in 1 tap? Are assumed states dismissible? Are clinical/safety warnings (e.g., milk expiry) surfaced before unsafe actions?
- [ ] **3 AM Dark Mode & Visual Rules:** Any blinding light surfaces/toasts in dark mode? Is the safest night action the primary CTA? Does layout respect `.agents/rules/ui-principles.md` (max 1 bordered layer, matched control heights, no pill soup)?
