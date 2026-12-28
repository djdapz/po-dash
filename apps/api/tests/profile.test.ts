import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { makeTestApp } from './helpers.js';

describe('@po/api config', () => {
  it('supports DATABASE_URL, Cloud SQL Unix socket, and local fallback', () => {
    const urlCfg = loadConfig({ DATABASE_URL: 'postgresql://u:p@host/db' });
    assert.equal(urlCfg.db.connectionString, 'postgresql://u:p@host/db');

    const sqlCfg = loadConfig({
      CLOUD_SQL_INSTANCE: 'proj:us-central1:inst',
      DB_NAME: 'siena_po',
      DB_USER: 'app',
      DB_PASSWORD: 'secret',
    });
    assert.equal(sqlCfg.db.host, '/cloudsql/proj:us-central1:inst');
    assert.equal(sqlCfg.db.database, 'siena_po');

    const localCfg = loadConfig({});
    assert.equal(localCfg.db.host, '127.0.0.1');
    assert.equal(localCfg.db.port, 5432);
  });
});

describe('@po/api profile endpoints', () => {
  it('serves health, CORS headers, and bootstrap profile', async () => {
    const { app } = makeTestApp();
    const health = await app.request('/api/health', {
      headers: { Origin: 'https://djdapz.github.io' },
    });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('access-control-allow-origin'), 'https://djdapz.github.io');
    assert.deepEqual(await health.json(), { ok: true, db: 'ok' });

    const blocked = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(blocked.headers.get('access-control-allow-origin'), null);

    const boot = await app.request('/api/bootstrap');
    assert.equal(boot.status, 200);
    const body = (await boot.json()) as {
      child: { slug: string };
      latestWeight: { weightGrams: number };
      bottleTares: { label: string }[];
    };
    assert.equal(body.child.slug, 'siena');
    assert.equal(body.latestWeight.weightGrams, 4624);
    assert.equal(body.bottleTares.length, 2);
  });

  it('serves cached reads for /api/bootstrap and /api/feeds and invalidates on writes', async () => {
    const { app } = makeTestApp();

    const b1 = await app.request('/api/bootstrap');
    assert.equal(b1.status, 200);
    assert.equal(b1.headers.get('X-Cache'), 'MISS');

    const b2 = await app.request('/api/bootstrap');
    assert.equal(b2.status, 200);
    assert.equal(b2.headers.get('X-Cache'), 'HIT');

    const f1 = await app.request('/api/feeds?days=all');
    assert.equal(f1.status, 200);
    assert.equal(f1.headers.get('X-Cache'), 'MISS');

    const f2 = await app.request('/api/feeds?days=all');
    assert.equal(f2.status, 200);
    assert.equal(f2.headers.get('X-Cache'), 'HIT');

    // Any write invalidates the read cache immediately
    const sRes = await app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overnightFeedsPlanned: 1 }),
    });
    assert.equal(sRes.status, 200);

    const b3 = await app.request('/api/bootstrap');
    assert.equal(b3.status, 200);
    assert.equal(b3.headers.get('X-Cache'), 'MISS');
    const b3Body = (await b3.json()) as { child: { overnightFeedsPlanned: number } };
    assert.equal(b3Body.child.overnightFeedsPlanned, 1);

    const f3 = await app.request('/api/feeds?days=all');
    assert.equal(f3.headers.get('X-Cache'), 'MISS');
  });

  it('handles weights, settings, bottle tares, dismissed warnings, and validation errors', async () => {
    const { app } = makeTestApp();

    // Weights CRUD
    const wPost = await app.request('/api/weights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weightGrams: 4700, source: 'clinic' }),
    });
    assert.equal(wPost.status, 201);
    const createdW = ((await wPost.json()) as { weight: { id: string } }).weight;

    const wPatch = await app.request(`/api/weights/${createdW.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weightGrams: 4755,
        measuredAt: '2026-12-21T12:00:00.000Z',
        source: 'home_scale',
        note: 'Updated weigh-in',
      }),
    });
    assert.equal(wPatch.status, 200);
    const patchedW = ((await wPatch.json()) as {
      weight: { weightGrams: number; source: string | null; note: string | null; measuredAt: string };
    }).weight;
    assert.equal(patchedW.weightGrams, 4755);
    assert.equal(patchedW.source, 'home_scale');
    assert.equal(patchedW.note, 'Updated weigh-in');
    assert.equal(patchedW.measuredAt, '2026-12-21T12:00:00.000Z');

    const wMissing = await app.request('/api/weights/00000000-0000-4000-8000-000000000099', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weightGrams: 4800 }),
    });
    assert.equal(wMissing.status, 404);

    const wDel = await app.request(`/api/weights/${createdW.id}`, { method: 'DELETE' });
    assert.equal(wDel.status, 200);

    // Settings
    const sPatch = await app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overnightFeedsPlanned: 1, nicuDailyGoalMl: 820 }),
    });
    assert.equal(sPatch.status, 200);
    const sBody = (await sPatch.json()) as {
      child: { overnightFeedsPlanned: number; nicuDailyGoalMl: number };
    };
    assert.equal(sBody.child.overnightFeedsPlanned, 1);
    assert.equal(sBody.child.nicuDailyGoalMl, 820);

    // Bottle tares replace
    const tPut = await app.request('/api/bottle-tares', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tares: [{ label: 'Tall Glass', tareGrams: 172.5 }] }),
    });
    assert.equal(tPut.status, 200);
    const tBody = (await tPut.json()) as { bottleTares: { label: string }[] };
    assert.equal(tBody.bottleTares.length, 1);
    assert.equal(tBody.bottleTares[0].label, 'Tall Glass');

    // Dismissed warnings
    const key = encodeURIComponent('missing-day:2026-12-10');
    assert.equal((await app.request(`/api/dismissed-warnings/${key}`, { method: 'PUT' })).status, 200);
    let boot = (await (await app.request('/api/bootstrap')).json()) as { dismissedWarnings: string[] };
    assert.deepEqual(boot.dismissedWarnings, ['missing-day:2026-12-10']);
    assert.equal((await app.request(`/api/dismissed-warnings/${key}`, { method: 'DELETE' })).status, 200);
    assert.equal((await app.request(`/api/dismissed-warnings/${key}`, { method: 'PUT' })).status, 200);
    assert.equal((await app.request('/api/dismissed-warnings', { method: 'DELETE' })).status, 200);
    boot = (await (await app.request('/api/bootstrap')).json()) as { dismissedWarnings: string[] };
    assert.deepEqual(boot.dismissedWarnings, []);

    // Error handling
    assert.equal((await app.request('/api/feeds/not-a-uuid', { method: 'DELETE' })).status, 400);
    assert.equal(
      (await app.request('/api/feeds/99999999-9999-4999-8999-999999999999', { method: 'DELETE' }))
        .status,
      404
    );
    assert.equal((await app.request('/api/feeds?days=abc')).status, 400);
    assert.equal(
      (
        await app.request('/api/feeds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bottleMl: -5 }),
        })
      ).status,
      400
    );
  });
});
