# PO Dashboard Backlog (MCP Plugin)

Zero-dependency stdio MCP server exposing Siena's PO Feeding Dashboard issue backlog (`/api/issues`) as native Antigravity tools, eliminating repeated shell approval prompts when triaging or updating issues.

## Tools

| Tool | Purpose |
| --- | --- |
| `backlog_list` | List active issues in top-down priority order (supports `include_verified`, `status`, `priority`, `format: "compact" \| "json"`). |
| `backlog_show` | Inspect full metadata (`id`, `priority`, timestamps, `sortOrder`, `pagePath`, `userAgent`) for one issue. |
| `backlog_set_status` | Move an issue between `new`, `in_flight`, `pushed`, and `verified`. |
| `backlog_set_priority` | Bucket an issue into `P0`, `P1`, or `P2`. |
| `backlog_add` | Create a new issue (`title`, optional `details`, `category`, `priority` defaulting to `P2`, `page_path`). |
| `backlog_reorder` | Reorder active issues top-down in priority order. |
| `backlog_delete` | Soft-delete an issue. |

All target parameters accept a full UUID, a unique UUID prefix (e.g. `dbf7705e`), `#rank` (e.g. `#1`), or a plain rank number.

## Configuration

- `PO_API_URL` (optional): overrides the default Cloud Run API URL (`https://po-dashboard-api-r7fyqp2eaa-uc.a.run.app`).
