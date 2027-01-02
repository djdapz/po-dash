#!/usr/bin/env node
/**
 * Zero-dependency CLI helper for Siena's PO Dashboard issue backlog.
 * Uses PO_API_URL env var (defaults to the live Cloud Run API).
 */

const API_BASE = (process.env.PO_API_URL || 'https://po-dashboard-api-r7fyqp2eaa-uc.a.run.app').replace(
  /\/+$/,
  ''
);

const VALID_STATUSES = new Set(['new', 'in_flight', 'pushed', 'verified']);
const VALID_CATEGORIES = new Set(['bug', 'ui', 'idea']);
const VALID_PRIORITIES = new Set(['P0', 'P1', 'P2']);

function normalizeStatus(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/-/g, '_');
  if (s === 'in_flight' || s === 'inflight') return 'in_flight';
  if (VALID_STATUSES.has(s)) return s;
  throw new Error(`Invalid status "${raw}". Expected one of: new, in_flight, pushed, verified`);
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
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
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
  if (!raw) throw new Error('Missing issue target (UUID, prefix, or #rank)');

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

function parseFlags(args) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'all' || key === 'json') {
        flags[key] = true;
      } else {
        flags[key] = args[++i] ?? '';
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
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

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(
      [
        `PO Dashboard Backlog CLI (${API_BASE})`,
        'Usage:',
        '  backlog.mjs list [--all] [--status <status>] [--priority P0|P1|P2] [--json]',
        '  backlog.mjs show <id|prefix|#rank> [--json]',
        '  backlog.mjs status <id|prefix|#rank> <new|in_flight|pushed|verified>',
        '  backlog.mjs priority <id|prefix|#rank> <P0|P1|P2>',
        '  backlog.mjs add "<title>" [--details "..."] [--category bug|ui|idea] [--priority P0|P1|P2] [--page "..."]',
        '  backlog.mjs reorder <id|prefix|#rank> <id|prefix|#rank> ...',
        '  backlog.mjs delete <id|prefix|#rank>',
      ].join('\n')
    );
    return;
  }

  if (cmd === 'list') {
    const statusFilter = flags.status ? normalizeStatus(flags.status) : null;
    const priorityFilter = flags.priority ? normalizePriority(flags.priority) : null;
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (priorityFilter) params.set('priority', priorityFilter);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await apiFetch(`/api/issues${qs}`);
    let items = data?.issues ?? [];
    if (!flags.all && !statusFilter) {
      items = items.filter((i) => !isArchivedStatus(i.status));
    }
    if (flags.json) {
      console.log(JSON.stringify(items, null, 2));
      return;
    }
    if (items.length === 0) {
      const filters = [
        statusFilter ? `status "${statusFilter}"` : null,
        priorityFilter ? `priority "${priorityFilter}"` : null,
      ].filter(Boolean);
      console.log(
        filters.length > 0 ? `No issues with ${filters.join(' and ')}.` : 'No active backlog issues.'
      );
      return;
    }
    let activeRank = 0;
    for (const issue of items) {
      const rankLabel = isArchivedStatus(issue.status) ? '' : `#${++activeRank}`;
      console.log(formatIssueLine(issue, rankLabel));
    }
    return;
  }

  if (cmd === 'show') {
    const [target] = positional;
    if (!target) throw new Error('Usage: backlog.mjs show <id|prefix|#rank> [--json]');
    const { issues } = await apiFetch('/api/issues');
    const id = resolveTargetId(target, issues);
    const issue = issues.find((i) => i.id === id);
    if (!issue) throw new Error(`No issue found matching "${target}"`);
    if (flags.json) {
      console.log(JSON.stringify(issue, null, 2));
      return;
    }
    const lines = [
      `id:        ${issue.id}`,
      `priority:  ${issue.priority || 'P2'}`,
      `status:    ${issue.status}`,
      `category:  ${issue.category}`,
      `sortOrder: ${issue.sortOrder}`,
      `title:     ${issue.title}`,
    ];
    if (issue.details) lines.push(`details:   ${issue.details}`);
    if (issue.pagePath) lines.push(`pagePath:  ${issue.pagePath}`);
    lines.push(`createdAt: ${issue.createdAt}`);
    lines.push(`updatedAt: ${issue.updatedAt}`);
    if (issue.resolvedAt) lines.push(`resolvedAt: ${issue.resolvedAt}`);
    if (issue.userAgent) lines.push(`userAgent: ${issue.userAgent}`);
    if (issue.screenshotDataUrl) {
      lines.push(
        `photo:     attached (~${Math.max(1, Math.round((issue.screenshotDataUrl.length * 0.75) / 1024))} KB)`
      );
    }
    console.log(lines.join('\n'));
    return;
  }

  if (cmd === 'status') {
    const [target, rawStatus] = positional;
    if (!target || !rawStatus) {
      throw new Error('Usage: backlog.mjs status <id|prefix|#rank> <new|in_flight|pushed|verified>');
    }
    const nextStatus = normalizeStatus(rawStatus);
    const { issues } = await apiFetch('/api/issues');
    const id = resolveTargetId(target, issues);
    const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    console.log(`Updated ${formatIssueLine(issue, '')}`);
    return;
  }

  if (cmd === 'priority') {
    const [target, rawPriority] = positional;
    if (!target || !rawPriority) {
      throw new Error('Usage: backlog.mjs priority <id|prefix|#rank> <P0|P1|P2>');
    }
    const nextPriority = normalizePriority(rawPriority);
    const { issues } = await apiFetch('/api/issues');
    const id = resolveTargetId(target, issues);
    const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ priority: nextPriority }),
    });
    console.log(`Updated ${formatIssueLine(issue, '')}`);
    return;
  }

  if (cmd === 'add') {
    const title = positional.join(' ').trim();
    if (!title) {
      throw new Error(
        'Usage: backlog.mjs add "<title>" [--details "..."] [--category bug|ui|idea] [--priority P0|P1|P2]'
      );
    }
    const category = flags.category ? String(flags.category).toLowerCase() : 'bug';
    if (!VALID_CATEGORIES.has(category)) {
      throw new Error(`Invalid category "${category}". Expected one of: bug, ui, idea`);
    }
    const priority = normalizePriority(flags.priority, 'P2');
    const { issue } = await apiFetch('/api/issues', {
      method: 'POST',
      body: JSON.stringify({
        title,
        details: flags.details || null,
        category,
        priority,
        pagePath: flags.page || 'cli',
      }),
    });
    console.log(`Created ${formatIssueLine(issue, '')}`);
    return;
  }

  if (cmd === 'reorder') {
    if (positional.length === 0) {
      throw new Error('Usage: backlog.mjs reorder <id|prefix|#rank> ...');
    }
    const { issues } = await apiFetch('/api/issues');
    const issueIds = positional.map((t) => resolveTargetId(t, issues));
    const { issues: reordered } = await apiFetch('/api/issues/reorder', {
      method: 'PUT',
      body: JSON.stringify({ issueIds }),
    });
    let activeRank = 0;
    for (const issue of reordered.filter((i) => !isArchivedStatus(i.status))) {
      console.log(formatIssueLine(issue, `#${++activeRank}`));
    }
    return;
  }

  if (cmd === 'delete') {
    const [target] = positional;
    if (!target) throw new Error('Usage: backlog.mjs delete <id|prefix|#rank>');
    const { issues } = await apiFetch('/api/issues');
    const id = resolveTargetId(target, issues);
    const { issue } = await apiFetch(`/api/issues/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    console.log(`Deleted [${issue.id.slice(0, 8)}] ${issue.title}`);
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "backlog.mjs help" for usage.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
