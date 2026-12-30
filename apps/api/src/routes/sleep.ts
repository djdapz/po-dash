import { Hono } from 'hono';
import { CreateSleepInputSchema, UpdateSleepInputSchema } from '@po/shared';
import { HttpError } from '../repositories/index.js';
import { assertUuid, type RouteContext } from './context.js';

export function createSleepRoutes({
  repo,
  resolveChild,
  getCached,
  setCached,
  invalidateReadCache,
}: RouteContext): Hono {
  const router = new Hono();

  router.get('/sleep', async (c) => {
    c.header('Cache-Control', 'no-store');
    const rawDays = Number(c.req.query('days') ?? '14');
    const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, Math.floor(rawDays))) : 14;
    const cacheKey = `sleep:${days}`;
    const cached = getCached<Record<string, unknown>>(cacheKey);
    if (cached) {
      c.header('X-Cache', 'HIT');
      return c.json(cached);
    }
    const child = await resolveChild();
    const sleepLogs = await repo.listSleepLogs(child.id, days);
    const payload = { sleepLogs };
    setCached(cacheKey, payload);
    c.header('X-Cache', 'MISS');
    return c.json(payload);
  });

  router.post('/sleep', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = CreateSleepInputSchema.parse(body);
    const sleepLog = await repo.createSleepLog(child, input);
    invalidateReadCache();
    return c.json({ sleepLog }, 201);
  });

  router.patch('/sleep/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'sleep log');
    const child = await resolveChild();
    const body = await c.req.json();
    const input = UpdateSleepInputSchema.parse(body);
    const sleepLog = await repo.updateSleepLog(child, id, input);
    if (!sleepLog) {
      throw new HttpError(404, 'Sleep log not found');
    }
    invalidateReadCache();
    return c.json({ sleepLog });
  });

  router.delete('/sleep/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'sleep log');
    const child = await resolveChild();
    const sleepLog = await repo.softDeleteSleepLog(child.id, id);
    if (!sleepLog) {
      throw new HttpError(404, 'Sleep log not found');
    }
    invalidateReadCache();
    return c.json({ sleepLog });
  });

  router.post('/sleep/:id/restore', async (c) => {
    const id = assertUuid(c.req.param('id'), 'sleep log');
    const child = await resolveChild();
    const sleepLog = await repo.restoreSleepLog(child.id, id);
    if (!sleepLog) {
      throw new HttpError(404, 'Sleep log not found');
    }
    invalidateReadCache();
    return c.json({ sleepLog });
  });

  return router;
}
