---
name: po-backlog
description: >-
  Reads, triages, prioritizes, and updates reported feedback and backlog items on
  Siena's PO Feeding Dashboard Cloud Run API (/api/issues). Use whenever the user
  asks about feedback, backlog items, reported issues, "what's next", working
  through #1/#2/etc., or marking items in-flight, pushed, or verified.
---

# PO Dashboard Backlog Workflow

Prefer the **`po-backlog` MCP tools** (`backlog_list`, `backlog_show`, `backlog_set_status`, `backlog_set_priority`, `backlog_add`, `backlog_reorder`, `backlog_delete`) from the workspace plugin at `.agents/plugins/po-backlog/` — they talk directly to the live Cloud Run API (`https://po-dashboard-api-r7fyqp2eaa-uc.a.run.app`, overridable via `PO_API_URL`) with no shell approval prompts.

If the MCP tools are unavailable in a session, fall back to invoking [backlog.mjs](./scripts/backlog.mjs) **directly** (never prefix with `node`, and never use raw `curl` for `/api/issues`). Dropping `node` allows approvals to generalize by script + subcommand. Because it hits the live HTTPS endpoint, run the CLI fallback with `BypassSandbox: true`.

## 4-Stage Lifecycle Rules

Every item moves through:

1. **`new`** — Freshly reported from the app's footer button (or added via MCP/CLI).
2. **`in_flight`** — Picked up for work, or implemented & committed **locally** on `main` (not yet pushed to `origin/main`). **Never mark `pushed` or `verified` on a local commit.**
3. **`pushed`** — After the user has run `git push` and CI has deployed the change. Ready for the user to verify on their phone.
4. **`verified`** — After the user confirms the fix works live (moves out of the active queue into `Verified`).

## MCP Tools (Primary)

Targets accept a full UUID, a unique UUID prefix (e.g. `dbf7705e`), `#rank` (e.g. `#1`), or a plain rank number.

- **`backlog_list`** — List active issues in top-down priority order (`P0` → `P1` → `P2`, then `sortOrder`). Optional: `include_verified` (boolean), `status` (`new` | `in_flight` | `pushed` | `verified`), `priority` (`P0` | `P1` | `P2`), `format` (`compact` | `json`).
- **`backlog_show`** — Full metadata (`id`, `priority`, timestamps, `sortOrder`, `pagePath`, `userAgent`) for one issue (`target`).
- **`backlog_set_status`** — Move an issue's status (`target`, `status`).
- **`backlog_set_priority`** — Bucket an issue into `P0`, `P1`, or `P2` (`target`, `priority`).
- **`backlog_add`** — Create an issue (`title`, optional `details`, `category`: `bug` | `ui` | `idea`, `priority`: `P0` | `P1` | `P2` defaulting to `P2`, `page_path`).
- **`backlog_reorder`** — Reorder active issues top-down (`targets`: ordered array).
- **`backlog_delete`** — Soft-delete an issue (`target`).

## CLI Fallback (Only If MCP Tools Are Unavailable)

Quote `#rank` arguments (e.g. `'#1'`) in zsh so `#` is not treated as a comment.

- **List active backlog (top-down priority order):**
  `./.agents/skills/po-backlog/scripts/backlog.mjs list`
- **Include verified items, filter by stage, or inspect raw JSON:**
  `./.agents/skills/po-backlog/scripts/backlog.mjs list --all`
  `./.agents/skills/po-backlog/scripts/backlog.mjs list --all --json`
  `./.agents/skills/po-backlog/scripts/backlog.mjs list --status pushed`
- **Inspect full metadata for a single issue (accepts `--json`):**
  `./.agents/skills/po-backlog/scripts/backlog.mjs show '#1'`
  `./.agents/skills/po-backlog/scripts/backlog.mjs show dbf7705e --json`
- **Move an item's status or priority bucket:**
  `./.agents/skills/po-backlog/scripts/backlog.mjs status '#1' in_flight`
  `./.agents/skills/po-backlog/scripts/backlog.mjs status dbf7705e pushed`
  `./.agents/skills/po-backlog/scripts/backlog.mjs status dbf7705e verified`
  `./.agents/skills/po-backlog/scripts/backlog.mjs priority '#1' P0`
- **Add an item (defaults to `P2`):**
  `./.agents/skills/po-backlog/scripts/backlog.mjs add "Short title" --category ui --priority P1 --details "Optional context"`
- **Reorder top-down:**
  `./.agents/skills/po-backlog/scripts/backlog.mjs reorder <id1> <id2> <id3>`
- **Soft-delete an item:**
  `./.agents/skills/po-backlog/scripts/backlog.mjs delete <target>`

## Standard Workflow When Working Backlog Items

1. Call `backlog_list` (fallback: `./.agents/skills/po-backlog/scripts/backlog.mjs list`) and work top-down (`#1`, `#2`, …) unless the user picks a subset.
2. When the user asks *"what's next?"* or the active backlog is empty/caught up, also scan `docs/plans/*.md` for frontmatter `status: ready` or `status: in_progress` (see `docs/plans/README.md`) and suggest top items from both sources.
3. When starting an item, mark it `in_flight` (`backlog_set_status`).
4. Follow repo rules in `AGENTS.md`: check `git status --porcelain` before editing `main` (use a separate `git worktree` or pause if dirty from another agent), linear history only, run `npm run typecheck && npm run build && npm test` (and relevant integration/E2E tests), commit locally, and **do not run `git push`**.
5. Leave the item as `in_flight` until the user confirms they pushed — once pushed, move it to `pushed`; once they confirm it works live, move it to `verified`.
