import { Hono } from 'hono';
import {
  CreateWeightInputSchema,
  ReplaceBottleTaresInputSchema,
  UpdateSettingsSchema,
  UpdateWeightInputSchema,
} from '@po/shared';
import { HttpError } from '../repositories/index.js';
import { assertUuid, type RouteContext } from './context.js';

export function createProfileRoutes({
  repo,
  resolveChild,
  getCached,
  setCached,
  invalidateReadCache,
}: RouteContext): Hono {
  const router = new Hono();

  router.get('/health', async (c) => {
    try {
      await repo.ping();
      return c.json({ ok: true, db: 'ok' });
    } catch (err) {
      console.error('[api] Health check failed:', err);
      return c.json({ ok: false, db: 'unreachable' }, 503);
    }
  });

  router.get('/bootstrap', async (c) => {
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

  router.get('/weights', async (c) => {
    const child = await resolveChild();
    const weights = await repo.listWeights(child.id);
    return c.json({ weights });
  });

  router.post('/weights', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = CreateWeightInputSchema.parse(body);
    const weight = await repo.createWeight(child.id, input);
    invalidateReadCache();
    return c.json({ weight }, 201);
  });

  router.patch('/weights/:id', async (c) => {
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

  router.delete('/weights/:id', async (c) => {
    const id = assertUuid(c.req.param('id'), 'weight');
    const child = await resolveChild();
    const weight = await repo.softDeleteWeight(child.id, id);
    if (!weight) {
      throw new HttpError(404, 'Weight entry not found');
    }
    invalidateReadCache();
    return c.json({ weight });
  });

  router.patch('/settings', async (c) => {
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

  router.put('/bottle-tares', async (c) => {
    const child = await resolveChild();
    const body = await c.req.json();
    const input = ReplaceBottleTaresInputSchema.parse(body);
    const bottleTares = await repo.replaceBottleTares(child.id, input);
    invalidateReadCache();
    return c.json({ bottleTares });
  });

  router.put('/dismissed-warnings/:key', async (c) => {
    const key = decodeURIComponent(c.req.param('key')).trim();
    if (!key || key.length > 200) {
      throw new HttpError(400, 'Invalid warning key');
    }
    const child = await resolveChild();
    await repo.dismissWarning(child.id, key);
    invalidateReadCache();
    return c.json({ key, dismissed: true });
  });

  router.delete('/dismissed-warnings/:key', async (c) => {
    const key = decodeURIComponent(c.req.param('key')).trim();
    if (!key || key.length > 200) {
      throw new HttpError(400, 'Invalid warning key');
    }
    const child = await resolveChild();
    await repo.restoreWarning(child.id, key);
    invalidateReadCache();
    return c.json({ key, dismissed: false });
  });

  router.delete('/dismissed-warnings', async (c) => {
    const child = await resolveChild();
    await repo.clearDismissedWarnings(child.id);
    invalidateReadCache();
    return c.json({ cleared: true });
  });

  return router;
}
