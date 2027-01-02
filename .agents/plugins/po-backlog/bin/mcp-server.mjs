#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP server for Siena's PO Dashboard issue backlog (/api/issues).
 * Uses PO_API_URL env var (defaults to the live Cloud Run API).
 *
 * Protocol: JSON-RPC 2.0 over newline-delimited stdin/stdout.
 * Never write non-protocol output to stdout; use stderr for diagnostics.
 */
import readline from 'node:readline';

const API_BASE = (process.env.PO_API_URL || 'https://po-dashboard-api-r7fyqp2eaa-uc.a.run.app').replace(
  /\/+$/,
  ''
);
const REQUEST_TIMEOUT_MS = 15_000;
const VALID_STATUSES = new Set(['new', 'in_flight', 'pushed', 'verified']);
const VALID_CATEGORIES = new Set(['bug', 'ui', 'idea']);
const VALID_PRIORITIES = new Set(['P0', 'P1', 'P2']);

function normalizeStatus(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/-/g, '_');
  if (s === 'in_flight' || s === 'inflight') return 'in_flight';
  if (VALID_STATUSES.has(s)) return s;
  throw new Error(`Invalid status "${raw}". Expected one of: new, in_flight, pushed, verified`);
}

function normalizeCategory(raw) {
  const c = String(raw || 'bug').trim().toLowerCase();
  if (VALID_CATEGORIES.has(c)) return c;
  throw new Error(`Invalid category "${raw}". Expected one of: bug, ui, idea`);
}

function normalizePriority(raw, fallback = null) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (fallback !== null) return fallback;
    throw new Error('Missing priority. Expected one of: P0, P1, P2');
  }
  const cleaned = String(raw).trim().toUpperCase();
  const normalized = cleaned === '0' || cleaned === '1' || cleaned === '2' ? `P${cleaned}` : cleaned;
  if (VALID_PRIORITIES.has(normalized)) return normalized;
  throw new Error(`Invalid priority "${raw}". Expected one of: P0, P1, P2`);
}

function isArchivedStatus(status) {
  return status === 'verified' || status === 'done';
}

async function apiFetch(path, init = {}) {
  const headers = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers || {}),
  };
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg = json?.error || text || `HTTP ${res.status}`;
    throw new Error(`${init.method || 'GET'} ${path} failed (${res.status}): ${msg}`);
  }
  return json;
}

function resolveTargetId(target, allIssues) {
  const raw = String(target || '').trim();
  if (!raw) throw new Error('Missing issue target (UUID, unique prefix, or #rank)');

  const active = allIssues.filter((i) => !isArchivedStatus(i.status));
  const rankMatch = raw.match(/^#?(\d+)$/);
  if (rankMatch) {
    const idx = Number(rankMatch[1]) - 1;
    if (idx < 0 || idx >= active.length) {
      throw new Error(`Rank ${raw} out of range (1..${active.length} active items)`);
    }
    return active[idx].id;
  }

  const exact = allIssues.find((i) => i.id.toLowerCase() === raw.toLowerCase());
  if (exact) return exact.id;

  const prefixMatches = allIssues.filter((i) => i.id.toLowerCase().startsWith(raw.toLowerCase()));
  if (prefixMatches.length === 1) return prefixMatches[0].id;
  if (prefixMatches.length > 1) {
    throw new Error(`Ambiguous ID prefix "${raw}" (${prefixMatches.length} matches)`);
  }
  throw new Error(`No issue found matching "${raw}"`);
}

function formatIssueLine(issue, rankLabel) {
  const shortId = issue.id.slice(0, 8);
  const rankPart = rankLabel ? `${rankLabel} ` : '   ';
  const priority = issue.priority || 'P2';
  const lines = [
    `${rankPart}[${shortId}] [${priority}] [${issue.status}] [${issue.category}] ${issue.title}`,
  ];
  if (issue.details) lines.push(`     details: ${issue.details}`);
  if (issue.pagePath) lines.push(`     page: ${issue.pagePath}`);
  if (issue.screenshotDataUrl) lines.push('     photo: attached');
  return lines.join('\n');
}

const TOOLS = [
  {
    name: 'backlog_list',
    description:
      "List Siena's PO Dashboard backlog issues in top-down priority order. Defaults to active (non-verified) issues.",
    inputSchema: {
      type: 'object',
      properties: {
        include_verified: {
          type: 'boolean',
          description: 'Include verified/archived issues (ignored when status is set).',
        },
        status: {
          type: 'string',
          enum: ['new', 'in_flight', 'pushed', 'verified'],
          description: 'Filter to a single lifecycle status.',
        },
        priority: {
          type: 'string',
          enum: ['P0', 'P1', 'P2'],
          description: 'Filter to a single priority bucket (P0, P1, or P2).',
        },
        format: {
          type: 'string',
          enum: ['compact', 'json'],
          description: 'Output format: compact ranked text (default) or raw JSON.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_show',
    description:
      'Return full metadata (including timestamps, sortOrder, pagePath, and userAgent) for one backlog issue, plus the attached photo/screenshot as an image block when present.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Issue UUID, unique UUID prefix (e.g. dbf7705e), #rank (e.g. #1), or rank number.',
        },
      },
      required: ['target'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_set_status',
    description:
      'Update an issue lifecycle status (new -> in_flight -> pushed -> verified). Never mark pushed or verified for a local-only commit.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Issue UUID, unique UUID prefix, #rank, or rank number.',
        },
        status: {
          type: 'string',
          enum: ['new', 'in_flight', 'pushed', 'verified'],
          description: 'New lifecycle status.',
        },
      },
      required: ['target', 'status'],
      additionalProperties: false,
    },
    annotations: {
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_set_priority',
    description: 'Set an issue priority bucket (P0 = highest, P1 = next, P2 = default).',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Issue UUID, unique UUID prefix, #rank, or rank number.',
        },
        priority: {
          type: 'string',
          enum: ['P0', 'P1', 'P2'],
          description: 'New priority bucket (P0, P1, or P2).',
        },
      },
      required: ['target', 'priority'],
      additionalProperties: false,
    },
    annotations: {
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_add',
    description: "Create a new backlog issue on Siena's PO Dashboard.",
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short, clear issue title.',
        },
        details: {
          type: 'string',
          description: 'Optional extra context or reproduction notes.',
        },
        category: {
          type: 'string',
          enum: ['bug', 'ui', 'idea'],
          description: 'Issue category (defaults to bug).',
        },
        priority: {
          type: 'string',
          enum: ['P0', 'P1', 'P2'],
          description: 'Priority bucket (P0, P1, or P2; defaults to P2).',
        },
        page_path: {
          type: 'string',
          description: 'Optional page path where the issue occurred (defaults to "mcp").',
        },
      },
      required: ['title'],
      additionalProperties: false,
    },
    annotations: {
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_reorder',
    description: 'Reorder active backlog issues top-down in priority order.',
    inputSchema: {
      type: 'object',
      properties: {
        targets: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'Ordered list of UUIDs, unique prefixes, or #ranks from highest to lowest priority.',
        },
      },
      required: ['targets'],
      additionalProperties: false,
    },
    annotations: {
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'backlog_delete',
    description: 'Soft-delete a backlog issue.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Issue UUID, unique UUID prefix, #rank, or rank number.',
        },
      },
      required: ['target'],
      additionalProperties: false,
    },
    annotations: {
      destructiveHint: true,
      openWorldHint: true,
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case 'backlog_list': {
      const statusFilter = args.status ? normalizeStatus(args.status) : null;
      const priorityFilter = args.priority ? normalizePriority(args.priority) : null;
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (priorityFilter) params.set('priority', priorityFilter);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch(`/api/issues${qs}`);
      let items = data?.issues ?? [];
      if (!args.include_verified && !statusFilter) {
        items = items.filter((i) => !isArchivedStatus(i.status));
      }
      if (args.format === 'json') {
        return JSON.stringify(items, null, 2);
      }
      if (items.length === 0) {
        const filters = [
          statusFilter ? `status "${statusFilter}"` : null,
          priorityFilter ? `priority "${priorityFilter}"` : null,
        ].filter(Boolean);
        return filters.length > 0
          ? `No issues with ${filters.join(' and ')}.`
          : 'No active backlog issues.';
      }
      let activeRank = 0;
      return items
        .map((issue) => formatIssueLine(issue, isArchivedStatus(issue.status) ? '' : `#${++activeRank}`))
        .join('\n');
    }

    case 'backlog_show': {
      const { issues } = await apiFetch('/api/issues');
      const id = resolveTargetId(args.target, issues);
      const issue = issues.find((i) => i.id === id);
      if (!issue) throw new Error(`No issue found matching "${args.target}"`);
      const { screenshotDataUrl, ...rest } = issue;
      const imageMatch =
        typeof screenshotDataUrl === 'string'
          ? screenshotDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/)
          : null;
      const metadata = {
        ...rest,
        hasScreenshot: Boolean(screenshotDataUrl),
        ...(imageMatch ? { screenshotBytes: Math.floor((imageMatch[2].length * 3) / 4) } : {}),
      };
      const content = [{ type: 'text', text: JSON.stringify(metadata, null, 2) }];
      if (imageMatch) {
        content.push({ type: 'image', data: imageMatch[2], mimeType: imageMatch[1] });
      }
      return content;
    }

    case 'backlog_set_status': {
      const nextStatus = normalizeStatus(args.status);
      const { issues } = await apiFetch('/api/issues');
      const id = resolveTargetId(args.target, issues);
      const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      return `Updated ${formatIssueLine(issue, '')}`;
    }

    case 'backlog_set_priority': {
      const nextPriority = normalizePriority(args.priority);
      const { issues } = await apiFetch('/api/issues');
      const id = resolveTargetId(args.target, issues);
      const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ priority: nextPriority }),
      });
      return `Updated ${formatIssueLine(issue, '')}`;
    }

    case 'backlog_add': {
      const title = String(args.title || '').trim();
      if (!title) throw new Error('title is required');
      const category = normalizeCategory(args.category);
      const priority = normalizePriority(args.priority, 'P2');
      const details = args.details ? String(args.details) : null;
      const pagePath = args.page_path ? String(args.page_path) : 'mcp';
      const { issue } = await apiFetch('/api/issues', {
        method: 'POST',
        body: JSON.stringify({ title, details, category, priority, pagePath }),
      });
      return `Created ${formatIssueLine(issue, '')}`;
    }

    case 'backlog_reorder': {
      if (!Array.isArray(args.targets) || args.targets.length === 0) {
        throw new Error('targets must be a non-empty array of issue IDs, prefixes, or #ranks');
      }
      const { issues } = await apiFetch('/api/issues');
      const issueIds = args.targets.map((t) => resolveTargetId(t, issues));
      const { issues: reordered } = await apiFetch('/api/issues/reorder', {
        method: 'PUT',
        body: JSON.stringify({ issueIds }),
      });
      let activeRank = 0;
      return reordered
        .filter((i) => !isArchivedStatus(i.status))
        .map((issue) => formatIssueLine(issue, `#${++activeRank}`))
        .join('\n');
    }

    case 'backlog_delete': {
      const { issues } = await apiFetch('/api/issues');
      const id = resolveTargetId(args.target, issues);
      const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return `Deleted [${issue.id.slice(0, 8)}] ${issue.title}`;
    }

    default:
      throw new Error(`Unknown tool "${name}"`);
  }
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications have no id and must not receive a response.
  if (id === undefined || id === null) return;

  switch (method) {
    case 'initialize':
      sendResult(id, {
        protocolVersion: params?.protocolVersion || '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'po-backlog', version: '1.0.0' },
      });
      return;

    case 'ping':
      sendResult(id, {});
      return;

    case 'tools/list':
      sendResult(id, { tools: TOOLS });
      return;

    case 'tools/call': {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        const content = Array.isArray(result) ? result : [{ type: 'text', text: result }];
        sendResult(id, { content });
      } catch (err) {
        sendResult(id, {
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
          isError: true,
        });
      }
      return;
    }

    default:
      sendError(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let pending = 0;
let stdinClosed = false;

function maybeExit() {
  if (stdinClosed && pending === 0) {
    process.exit(0);
  }
}

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  pending += 1;
  handleMessage(msg)
    .catch((err) => {
      process.stderr.write(`po-backlog MCP error: ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
      if (msg?.id !== undefined && msg?.id !== null) {
        sendError(msg.id, -32603, err instanceof Error ? err.message : String(err));
      }
    })
    .finally(() => {
      pending -= 1;
      maybeExit();
    });
});

rl.on('close', () => {
  stdinClosed = true;
  maybeExit();
});
