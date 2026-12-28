import { Hono } from 'hono';
import {
  computeFeedAndDailyMetrics,
  CreateFeedInputSchema,
  UpdateFeedInputSchema,
} from '@po/shared';
import { serializeFeedsToCsv } from '../csv.js';
import { HttpError } from '../repositories/index.js';
import { assertUuid, type RouteContext } from './context.js';

function parseDaysParam(raw: string | undefined): number | null {
  if (!raw || raw === 'all') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > 3650) {
    throw new HttpError(400, 'Query param "days" must be a positive integer or "all"');
  }
  return n;
}

export function createFeedsRoutes({
  repo,
  resolveChild,
  getCached,
  setCached,
  invalidateReadCache,
}: RouteContext): Hono {
  const router = new Hono();

  router.get('/feeds', async (c) => {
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

  router.post('/feeds', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = CreateFeedInputSchema.parse(body);
    const result = await repo.createFeed(child, input);
    invalidateReadCache();
    return c.json(result, result.created ? 201 : 200);
  });

  router.patch('/feeds/:id', async (c) => {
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

  router.delete('/feeds/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'feed');
    const child = await resolveChild();
    const feed = await repo.softDeleteFeed(child.id, id);
    if (!feed) {
      throw new HttpError(404, 'Feed not found');
    }
    invalidateReadCache();
    return c.json({ feed });
  });

  router.post('/feeds/:id/restore', async (c) => {
    const id = assertUuid(c.req.param('id'), 'feed');
    const child = await resolveChild();
    const feed = await repo.restoreFeed(child.id, id);
    if (!feed) {
      throw new HttpError(404, 'Feed not found');
    }
    invalidateReadCache();
    return c.json({ feed });
  });

  router.get('/export.csv', async (c) => {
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

  return router;
}
