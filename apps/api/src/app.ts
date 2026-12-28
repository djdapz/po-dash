import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import {
  computeFeedAndDailyMetrics,
  CreateFeedInputSchema,
  CreateIssueInputSchema,
  CreateWeightInputSchema,
  IssueStatusSchema,
  ReorderIssuesInputSchema,
  ReplaceBottleTaresInputSchema,
  UpdateFeedInputSchema,
  UpdateIssueInputSchema,
  UpdateSettingsSchema,
  UpdateWeightInputSchema,
  type ChildProfile,
} from '@po/shared';
import { serializeFeedsToCsv } from './csv.js';
import { HttpError, type PoRepository } from './repositories/poRepository.js';

export interface CreateAppOptions {
  repo: PoRepository;
  corsOrigins: string[];
  defaultChildSlug: string;
  readCacheTtlMs?: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(id: string, label: string): string {
  if (!UUID_RE.test(id)) {
    throw new HttpError(400, `Invalid ${label} UUID`);
  }
  return id;
}

function isAllowedOrigin(origin: string, allowed: string[]): boolean {
  if (!origin) return false;
  if (allowed.includes('*') || allowed.includes(origin)) return true;
  // Allow localhost / 127.0.0.1 on any port when any localhost origin is configured
  const allowsLocalhost = allowed.some((o) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o));
  if (allowsLocalhost && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return true;
  }
  return false;
}

function parseDaysParam(raw: string | undefined): number | null {
  if (!raw || raw === 'all') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > 3650) {
    throw new HttpError(400, 'Query param "days" must be a positive integer or "all"');
  }
  return n;
}

export function createApp({
  repo,
  corsOrigins,
  defaultChildSlug,
  readCacheTtlMs = 30_000,
}: CreateAppOptions): Hono {
  const app = new Hono();

  app.use(
    '/api/*',
    cors({
      origin: (origin) => (isAllowedOrigin(origin, corsOrigins) ? origin : null),
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    })
  );

  app.onError((err, c) => {
    if (err instanceof ZodError) {
      return c.json(
        {
          error: 'Validation failed',
          issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        400
      );
    }
    if (err instanceof HttpError) {
      return c.json({ error: err.message }, err.status as 400 | 404 | 409 | 500 | 503);
    }
    if (err instanceof SyntaxError) {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    console.error('[api] Unexpected error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  // Lightweight per-instance in-memory read cache (invalidated immediately on any write)
  const readCache = new Map<string, { payload: unknown; expiresAt: number }>();

  function getCached<T>(key: string): T | null {
    if (readCacheTtlMs <= 0) return null;
    const entry = readCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      readCache.delete(key);
      return null;
    }
    return entry.payload as T;
  }

  function setCached(key: string, payload: unknown): void {
    if (readCacheTtlMs <= 0) return;
    readCache.set(key, { payload, expiresAt: Date.now() + readCacheTtlMs });
  }

  function invalidateReadCache(): void {
    readCache.clear();
  }

  async function resolveChild(): Promise<ChildProfile> {
    const child = await repo.getChildBySlug(defaultChildSlug);
    if (!child) {
      throw new HttpError(404, `Child profile "${defaultChildSlug}" not found`);
    }
    return child;
  }

  app.get('/api/health', async (c) => {
    try {
      await repo.ping();
      return c.json({ ok: true, db: 'ok' });
    } catch (err) {
      console.error('[api] Health check failed:', err);
      return c.json({ ok: false, db: 'unreachable' }, 503);
    }
  });

  app.get('/api/bootstrap', async (c) => {
    c.header('Cache-Control', 'no-store');
    const cached = getCached<Record<string, unknown>>('bootstrap');
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json(cached);
    }
    const child = await resolveChild();
    const [weights, bottleTares, dismissedWarnings] = await Promise.all([
      repo.listWeights(child.id),
      repo.listBottleTares(child.id),
      repo.listDismissedWarnings(child.id),
    ]);
    const payload = {
      child,
      latestWeight: weights[0] ?? null,
      weights,
      bottleTares,
      dismissedWarnings,
    };
    setCached('bootstrap', payload);
    c.header('X-Cache', 'MISS');
    return c.json(payload);
  });

  app.get('/api/feeds', async (c) => {
    c.header('Cache-Control', 'no-store');
    const daysParam = parseDaysParam(c.req.query('days'));
    const cacheKey = `feeds:${daysParam === null ? 'all' : daysParam}`;
    const cached = getCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json(cached);
    }
    const child = await resolveChild();
    const rawFeeds = await repo.listFeeds(child.id);
    // Compute across all active feeds first so cross-day carry-overs remain exact before slicing
    const computed = computeFeedAndDailyMetrics(rawFeeds);

    const payload =
      daysParam === null
        ? {
            childSlug: child.slug,
            range: 'all',
            feeds: computed.feeds,
            daily: computed.daily,
          }
        : (() => {
            const daily = computed.daily.slice(-daysParam);
            const allowedDates = new Set(daily.map((d) => d.cycleDate));
            const feeds = computed.feeds.filter((f) => allowedDates.has(f.cycleDate));
            return {
              childSlug: child.slug,
              range: String(daysParam),
              feeds,
              daily,
            };
          })();

    setCached(cacheKey, payload);
    c.header('X-Cache', 'MISS');
    return c.json(payload);
  });

  app.post('/api/feeds', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = CreateFeedInputSchema.parse(body);
    const result = await repo.createFeed(child, input);
    invalidateReadCache();
    return c.json(result, result.created ? 201 : 200);
  });

  app.patch('/api/feeds/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'feed');
    const child = await resolveChild();
    const body = await c.req.json();
    const input = UpdateFeedInputSchema.parse(body);
    const feed = await repo.updateFeed(child, id, input);
    if (!feed) {
      throw new HttpError(404, 'Feed not found');
    }
    invalidateReadCache();
    return c.json({ feed });
  });

  app.delete('/api/feeds/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'feed');
    const child = await resolveChild();
    const feed = await repo.softDeleteFeed(child.id, id);
    if (!feed) {
      throw new HttpError(404, 'Feed not found');
    }
    invalidateReadCache();
    return c.json({ feed });
  });

  app.post('/api/feeds/:id/restore', async (c) => {
    const id = assertUuid(c.req.param('id'), 'feed');
    const child = await resolveChild();
    const feed = await repo.restoreFeed(child.id, id);
    if (!feed) {
      throw new HttpError(404, 'Feed not found');
    }
    invalidateReadCache();
    return c.json({ feed });
  });

  app.get('/api/weights', async (c) => {
    const child = await resolveChild();
    const weights = await repo.listWeights(child.id);
    return c.json({ weights });
  });

  app.post('/api/weights', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = CreateWeightInputSchema.parse(body);
    const weight = await repo.createWeight(child.id, input);
    invalidateReadCache();
    return c.json({ weight }, 201);
  });

  app.patch('/api/weights/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'weight');
    const child = await resolveChild();
    const body = await c.req.json();
    const input = UpdateWeightInputSchema.parse(body);
    const weight = await repo.updateWeight(child.id, id, input);
    if (!weight) {
      throw new HttpError(404, 'Weight entry not found');
    }
    invalidateReadCache();
    return c.json({ weight });
  });

  app.delete('/api/weights/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'weight');
    const child = await resolveChild();
    const weight = await repo.softDeleteWeight(child.id, id);
    if (!weight) {
      throw new HttpError(404, 'Weight entry not found');
    }
    invalidateReadCache();
    return c.json({ weight });
  });

  app.patch('/api/settings', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = UpdateSettingsSchema.parse(body);
    const updated = await repo.updateSettings(child.id, input);
    if (!updated) {
      throw new HttpError(404, 'Child profile not found');
    }
    invalidateReadCache();
    return c.json({ child: updated });
  });

  app.put('/api/bottle-tares', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = ReplaceBottleTaresInputSchema.parse(body);
    const bottleTares = await repo.replaceBottleTares(child.id, input);
    invalidateReadCache();
    return c.json({ bottleTares });
  });

  app.put('/api/dismissed-warnings/:key', async (c) => {
    const key = decodeURIComponent(c.req.param('key')).trim();
    if (!key || key.length > 200) {
      throw new HttpError(400, 'Invalid warning key');
    }
    const child = await resolveChild();
    await repo.dismissWarning(child.id, key);
    invalidateReadCache();
    return c.json({ key, dismissed: true });
  });

  app.delete('/api/dismissed-warnings/:key', async (c) => {
    const key = decodeURIComponent(c.req.param('key')).trim();
    if (!key || key.length > 200) {
      throw new HttpError(400, 'Invalid warning key');
    }
    const child = await resolveChild();
    await repo.restoreWarning(child.id, key);
    invalidateReadCache();
    return c.json({ key, dismissed: false });
  });

  app.delete('/api/dismissed-warnings', async (c) => {
    const child = await resolveChild();
    await repo.clearDismissedWarnings(child.id);
    invalidateReadCache();
    return c.json({ cleared: true });
  });

  app.get('/api/issues', async (c) => {
    const rawStatus = c.req.query('status');
    const status = rawStatus ? IssueStatusSchema.parse(rawStatus) : undefined;
    const issues = await repo.listIssues(status);
    return c.json({ issues });
  });

  app.post('/api/issues', async (c) => {
    const body = await c.req.json();
    const input = CreateIssueInputSchema.parse(body);
    const issue = await repo.createIssue(input);
    return c.json({ issue }, 201);
  });

  app.put('/api/issues/reorder', async (c) => {
    const body = await c.req.json();
    const input = ReorderIssuesInputSchema.parse(body);
    const issues = await repo.reorderIssues(input.issueIds);
    return c.json({ issues });
  });

  app.patch('/api/issues/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'issue');
    const body = await c.req.json();
    const input = UpdateIssueInputSchema.parse(body);
    const issue = await repo.updateIssue(id, input);
    if (!issue) {
      throw new HttpError(404, 'Issue not found');
    }
    return c.json({ issue });
  });

  app.delete('/api/issues/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'issue');
    const issue = await repo.softDeleteIssue(id);
    if (!issue) {
      throw new HttpError(404, 'Issue not found');
    }
    return c.json({ issue });
  });

  app.get('/api/export.csv', async (c) => {
    const child = await resolveChild();
    const rawFeeds = await repo.listFeeds(child.id);
    const { feeds } = computeFeedAndDailyMetrics(rawFeeds);
    const csv = serializeFeedsToCsv(feeds);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${child.slug}-feeds.csv"`,
      },
    });
  });

  return app;
}
