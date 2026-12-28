---
name: po-backlog
description: >-
  Reads, triages, prioritizes, and updates reported feedback and backlog items on
  Siena's PO Feeding Dashboard Cloud Run API (/api/issues). Use whenever the user
  asks about feedback, backlog items, reported issues, "what's next", working
  through #1/#2/etc., or marking items in-flight, pushed, or verified.
---

# PO Dashboard Backlog Workflow

Use [backlog.mjs](./scripts/backlog.mjs) to talk directly to the live Cloud Run API (`https://po-dashboard-api-r7fyqp2eaa-uc.a.run.app`, overridable via `PO_API_URL`). **Always use `backlog.mjs` — never raw `curl` — to read, inspect, or update `/api/issues`** (use `list --all --json` or `show <target>` whenever you need raw timestamps, `userAgent`, or full JSON fields). Because it hits the live HTTPS endpoint, run it with `BypassSandbox: true`.

## 4-Stage Lifecycle Rules

Every item moves through:

1. **`new`** — Freshly reported from the app's footer button (or added via CLI).
2. **`in_flight`** — Picked up for work, or implemented & committed **locally** on `main` (not yet pushed to `origin/main`). **Never mark `pushed` or `verified` on a local commit.**
3. **`pushed`** — After the user has run `git push` and CI has deployed the change. Ready for the user to verify on their phone.
4. **`verified`** — After the user confirms the fix works live (moves out of the active queue into `Verified`).

## Commands

Targets accept a full UUID, a unique UUID prefix (e.g. `dbf7705e`), or an active priority rank (e.g. `#1`).

- **List active backlog (top-down priority order):**
  `node .agents/skills/po-backlog/scripts/backlog.mjs list`
- **Include verified items, filter by stage, or inspect raw JSON:**
  `node .agents/skills/po-backlog/scripts/backlog.mjs list --all`
  `node .agents/skills/po-backlog/scripts/backlog.mjs list --all --json`
  `node .agents/skills/po-backlog/scripts/backlog.mjs list --status pushed`
- **Inspect full metadata for a single issue (accepts `--json`):**
  `node .agents/skills/po-backlog/scripts/backlog.mjs show #1`
  `node .agents/skills/po-backlog/scripts/backlog.mjs show dbf7705e --json`
- **Move an item's status:**
  `node .agents/skills/po-backlog/scripts/backlog.mjs status #1 in_flight`
  `node .agents/skills/po-backlog/scripts/backlog.mjs status dbf7705e pushed`
  `node .agents/skills/po-backlog/scripts/backlog.mjs status dbf7705e verified`
- **Add an item:**
  `node .agents/skills/po-backlog/scripts/backlog.mjs add "Short title" --category ui --details "Optional context"`
- **Reorder top-down:**
  `node .agents/skills/po-backlog/scripts/backlog.mjs reorder <id1> <id2> <id3>`
- **Soft-delete an item:**
  `node .agents/skills/po-backlog/scripts/backlog.mjs delete <target>`

## Standard Workflow When Working Backlog Items

1. Run `backlog.mjs list` and work top-down (`#1`, `#2`, …) unless the user picks a subset.
2. When the user asks *"what's next?"* or the active backlog is empty/caught up, also scan `docs/plans/*.md` for frontmatter `status: ready` or `status: in_progress` (see `docs/plans/README.md`) and suggest top items from both sources.
3. When starting an item, mark it `in_flight` (`backlog.mjs status <id> in_flight`).
4. Follow repo rules in `AGENTS.md`: check `git status --porcelain` before editing `main` (use a separate `git worktree` or pause if dirty from another agent), linear history only, run `npm run typecheck && npm run build && npm test` (and relevant integration/E2E tests), commit locally, and **do not run `git push`**.
5. Leave the item as `in_flight` until the user confirms they pushed — once pushed, move it to `pushed`; once they confirm it works live, move it to `verified`.
