---
name: virtual-ux-review
description: >-
  Repeatable 2-round virtual user interview and UX audit workflow for po-dashboard.
  Spins up isolated mock-time in-memory app servers with hidden /__oracle DB inspection,
  runs blind live mobile (390x844) browser subagent interviews across context levels,
  audits real DB state and screenshots behind a one-way mirror, synthesizes prioritized
  fixes, validates with Round 2 multi-task continuous-day + stress-test sessions, and
  produces a visual Before-and-After review before committing. Use whenever the user
  asks for a UX review, virtual user interviews, usability testing, or structured UX
  iteration on any feature or page.
---

# Virtual UX Review & Iteration Playbook

Run realistic, blind, mobile-first usability studies against isolated local clones of the built app — combining live `browser` subagent sessions with behind-the-one-way-mirror database (`/__oracle`) and screenshot verification.

Always cross-check visual findings against [.agents/rules/ui-principles.md](../../rules/ui-principles.md) (Soft Braun + Nordic Plum, flat containment, 390px 3 AM mobile ergonomics).

## Quick Workflow Overview

1. **Design Scenario Matrix** — Happy paths + off-rails stress cases across times of day, light/dark modes, and a Zero → High context persona gradient.
2. **Spin Up Isolated Harness** — Built web + in-memory API per port (`127.0.0.1:4201+`), frozen `?mockNow=` clock, and hidden `/__oracle` + `/__reset` endpoints.
3. **Round 1 Blind Interviews (8–12 single-task `browser` subagents)** — Live `390×844` interaction with zero code/implementation hints.
4. **One-Way-Mirror Audit & Synthesis** — Cross-check transcripts against `/__oracle` DB mutations and verified screenshots; save `ux-interview-synthesis.md` before coding.
5. **Redesign & Regression Tests** — Fix structural root causes first, add unit/API tests for every oracle-caught bug, and verify build + tests.
6. **Round 2 Multi-Task Validation (5 `browser` subagents)** — 3 continuous full-day participants (advancing `?mockNow=` on one persistent DB) + 2 off-rails stress testers (3 scenarios each, with overlap on the trickiest flow); save `ux-round2-comparison.md` and knock out any remaining surgical polish fixes.
7. **Visual Before-and-After Sign-Off** — Capture matching `390×844` AFTER screenshots in `before-and-after-review.md`, verify unit + E2E tests, kill background servers, and commit cleanly after user approval.

---

## Phase 1 — Scenario Matrix & Harness Setup

1. **Design the scenarios** for the target feature(s):
   - Cover **normal flow** (morning/daytime/evening/3 AM dark mode) AND **recovery/edge cases** (missed logs, retroactive edits, wrong assumptions, safety constraints like expiring carryover, accidental tap + undo, settings persistence).
   - Assign a **persona context gradient**:
     - **Zero Context:** Knows the parenting/clinical domain, has never seen this screen.
     - **Light Context:** Occasional tired user; expects obvious defaults and clear recovery.
     - **High Context:** Power user testing edge cases, edits, and cross-card consistency.
   - Default viewport: **`390×844`** (iPhone mobile). Include at least 2 **dark mode** scenarios for night/3 AM ergonomics.

2. **Build & launch the isolated scenario server:**
   - Build the frontend and API test harness:
     `npm run build && npm --workspace @po/api run build:test`
   - Write the scenario server script in `<artifactDir>/scratch/` (never inside the git repo) following [references/harness-pattern.md](./references/harness-pattern.md).
   - Each scenario gets its own `127.0.0.1:<port>` with an isolated `createInMemoryRepository()`, seeded history, automatic `/?mockNow=<ISO>&freezeClock=1` redirect (via [apps/web/src/lib/clock.ts](../../../apps/web/src/lib/clock.ts)), and observer-only `GET /__oracle` + `POST /__reset` routes.
   - Start the server as a background daemon (`IsDaemon: true`, `WaitMsBeforeAsync: 2000`) and smoke-test one port's `/__oracle` before launching interviewees.

---

## Phase 2 — Round 1 Blind Live-Browser Interviews

- Launch `browser` subagents in parallel (`Model: "flash"`, distinct descriptive `Role` per scenario).
- Follow [references/persona-prompt-template.md](./references/persona-prompt-template.md) strictly:
  - **Keep participants blind:** Give only the scenario URL, realistic human situation, and user goal. Never reveal code, component names, expected bug locations, or `/__oracle`.
  - **Require real interaction:** Set viewport to `390×844`, interact with live controls, verify resulting UI state, and capture a final screenshot.
  - **Structured debrief:** Require each participant to report (1) first above-the-fold impression, (2) step-by-step actions & friction/contradictions, (3) `Pass` / `Partial` / `Fail` verdict, and (4) top 3 concrete issues.
- Wait passively for all subagents to return (do not poll; leave idle browser subagents alone once finished).

---

## Phase 3 — Behind-the-One-Way-Mirror Audit & Synthesis

Never rely on participant self-reports alone. Triangulate three sources:

1. **Oracle DB & Mutation Audit:** Fetch `GET /__oracle` from every port into `<artifactDir>/scratch/oracle-snapshot.json`. Check for silent corruption that users miss (duplicate singleton rows like `day_wake`, wrong `kind`, unclosed/11h durations, orphaned links, failed writes).
2. **Visual Audit:** Verify each subagent's `BROWSER_HOST_FACTS` screenshot path, copy them into `<artifactDir>/interview-shots/`, and inspect them directly with `read_file`. Flag clipped toasts, wrapped mobile headers, buried above-the-fold CTAs, nested boxes (`.agents/rules/ui-principles.md`), dark-mode glare, and stale/conflicting numbers across cards.
3. **Behavioral Transcript Audit:** Note silent dead clicks (mutating UI offscreen), hesitations, workarounds, and mental-model mismatches.

Write `<artifactDir>/ux-interview-synthesis.md` **before** editing code:
- Executive scorecard table (`Persona`, `Scenario`, `Outcome`, `/__oracle` mutations, `Observer Verdict`)
- Embedded screenshot carousel of highest-signal evidence
- Behind-the-one-way-mirror root causes mapped to exact source files/lines
- Ranked root causes (**Frequency × Severity**) + Expected-vs-Actual matrix
- Concrete redesign plan (stop and align with the user if major product trade-offs arise).

Kill the Round 1 server (`manage_task` `kill`) once oracle snapshots are saved.

---

## Phase 4 — Redesign & Verification

- Fix **structural root causes** before cosmetic polish:
  - Eliminate silent DB corruption and unify competing calculation engines into a single source of truth.
  - Put the active user action above the fold on `390×844` without hiding critical clinical context.
  - Make every destructive or accidental action safely reversible (`Undo` toast + explicit escape hatches).
  - Match night/dark-mode primary CTA hierarchy to what a groggy parent actually needs at 3 AM.
- Add targeted unit/API regression tests for every bug uncovered by `/__oracle`.
- Run `npm run typecheck && npm run build && npm test` (all green before Round 2).

---

## Phase 5 — Round 2 Multi-Task Continuity & Stress-Test Validation

Avoid repeating 12 isolated single-task tests. Instead, test **state continuity, learnability, and worst-case recovery** with **5 blind `browser` subagents** on fresh ports (`4301+`):

- **3 Continuous Full-Day Participants** (Zero, Light, and High context):
  - Each uses **one persistent in-memory DB** and advances `?mockNow=<ISO>&freezeClock=1` across **4 sequential checkpoints** (e.g., morning → midday → afternoon/settings → night/2:30 AM dark mode).
  - Tests state continuity across clock jumps/reloads and reveals what builds muscle memory vs. what still feels clunky by Task #3/#4.
- **2 Multi-Scenario Stress Testers** (Light and High context):
  - Each runs **3 separate isolated off-rails scenarios** on dedicated ports, with at least **one hardest edge-case scenario shared by both** for independent cross-verification.

Repeat the exact same one-way-mirror audit (`/__oracle` + verified screenshots + transcripts) and save `<artifactDir>/ux-round2-comparison.md` containing:
- **Round 1 vs. Round 2 Before-and-After Scorecard** (pass rate, DB corruption rate, layout pass rate, safety/recovery metrics)
- Visual before-vs-after carousel
- **Learnability Synthesis** (what got easier by Task #3/#4 vs. remaining friction)
- Remaining surgical polish list (typically 5–10 small, isolated fixes).

Apply any final surgical polish fixes, add regression tests, and run:
- `npm run typecheck && npm run build && npm test`
- `npm run test:e2e` (updating any E2E selectors intentionally changed by the UX redesign).

---

## Phase 6 — Visual Before-and-After Review & Clean Commit

1. Capture clean, matching `390×844` **AFTER** screenshots (light + dark) for the key flows (via a quick Playwright script in `<artifactDir>/scratch/` against the final build) and copy them into `<artifactDir>/before-after-shots/`.
2. Write `<artifactDir>/before-and-after-review.md` pairing Round 1 BEFORE shots with final AFTER shots, summarizing all changes and test counts, and present it to the user for approval.
3. Ensure all background interview servers are stopped (`manage_task` `list` / `kill`) and `git status --short` shows **zero stray scratch files** inside the repo.
4. Once approved, commit locally on `main` (never `git push` unless explicitly requested).

## Reference Docs

- [references/harness-pattern.md](./references/harness-pattern.md) — Isolated mock-time + in-memory API + `/__oracle` server recipe & Playwright shot capture.
- [references/persona-prompt-template.md](./references/persona-prompt-template.md) — Blind interviewee prompt templates (Round 1 single-task & Round 2 multi-task) and observer rubric.
