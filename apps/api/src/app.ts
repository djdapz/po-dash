import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ZodError } from 'zod';
import type { ChildProfile } from '@po/shared';
import { HttpError, type PoRepository } from './repositories/index.js';
import type { RouteContext } from './routes/context.js';
import { createFeedsRoutes } from './routes/feeds.js';
import { createIssuesRoutes } from './routes/issues.js';
import { createProfileRoutes } from './routes/profile.js';
import { createSleepRoutes } from './routes/sleep.js';

export interface CreateAppOptions {
  repo: PoRepository;
  corsOrigins: string[];
  defaultChildSlug: string;
  readCacheTtlMs?: number;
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

  const ctx: RouteContext = {
    repo,
    resolveChild,
    getCached,
    setCached,
    invalidateReadCache,
  };

  app.route('/api', createProfileRoutes(ctx));
  app.route('/api', createFeedsRoutes(ctx));
  app.route('/api', createIssuesRoutes(ctx));
  app.route('/api', createSleepRoutes(ctx));

  return app;
}
