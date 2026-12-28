# Scoped Plans (`docs/plans/`)

This directory holds **scoped engineering initiatives, refactors, and multi-step feature specs** that are too large for a 1-line mobile issue on `/backlog`, ready to be picked up whenever we have bandwidth or finish higher-priority backlog items.

## How Agents Use This Directory

- When the user asks **"what's next?"**, **"what should we work on?"**, or finishes a task with no new instruction, check **both**:
  1. **Live reported feedback / bugs:** `node .agents/skills/po-backlog/scripts/backlog.mjs list` (via the `po-backlog` skill)
  2. **Scoped plans here:** any `docs/plans/*.md` file (excluding `README.md`) with `status: ready` or `status: in_progress`
- Present the top options from both so either user-reported feedback or planned engineering work keeps moving forward.
- When starting a plan, flip its frontmatter `status` to `in_progress` and check off `[x]` items as each milestone lands. When finished, set `status: done` (keep completed plans here as reference or move to `docs/plans/archive/`).

## File Naming & Frontmatter Convention

Name files `<short-kebab-slug>.md` (e.g. `modularize-app.md`, `material-3-migration.md`) and include YAML frontmatter at the top so agents can scan status in one grep:

```markdown
---
title: Short descriptive title
status: ready          # ready | in_progress | done | parked
priority: medium       # high | medium | low
created: YYYY-MM-DD
---

# Title

## Goal
One or two sentences explaining the problem and desired outcome.

## Constraints
- Any non-negotiables, invariants, or explicit non-goals.

## Ordered Steps
### Step 1 — ...
- [ ] Concrete deliverable (`path/to/file.ts`)

## Verification
- Exact commands (`npm run typecheck && npm run build && npm test`, `test:integration`, `test:e2e`).

## Done When
- Clear completion criteria.
```
