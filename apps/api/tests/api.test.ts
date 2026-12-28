import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createInMemoryRepository } from './inMemoryRepository.js';

function makeTestApp() {
  const repo = createInMemoryRepository();
  const app = createApp({
    repo,
    corsOrigins: ['https://djdapz.github.io', 'http://localhost:8080'],
    defaultChildSlug: 'siena',
  });
  return { app, repo };
}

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

describe('@po/api HTTP endpoints', () => {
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

  it('creates idempotent feeds, preserves sticky defaults on carry-over, edits, soft-deletes, and restores', async () => {
    const { app } = makeTestApp();
    const id1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const id2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';

    const r1 = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id1,
        startedAt: '2026-12-18T14:00:00.000Z',
        bottleMl: 105,
        notFinishedMl: 25,
        leftoverAction: 'carry_over',
        fortificationKcal: 22,
        bottleType: 'Narrow',
        nippleType: 'T',
      }),
    });
    assert.equal(r1.status, 201);
    assert.equal(((await r1.json()) as { created: boolean }).created, true);

    // Duplicate client UUID returns 200 created:false
    const dup = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id1,
        startedAt: '2026-12-18T14:00:00.000Z',
        bottleMl: 105,
      }),
    });
    assert.equal(dup.status, 200);
    assert.equal(((await dup.json()) as { created: boolean }).created, false);

    // Verify carry_over did NOT overwrite defaultLeftoverAction ('discarded')
    let boot = (await (await app.request('/api/bootstrap')).json()) as {
      child: { defaultBottleMl: number; defaultLeftoverAction: string; defaultFortificationKcal: number };
    };
    assert.equal(boot.child.defaultBottleMl, 105);
    assert.equal(boot.child.defaultLeftoverAction, 'discarded');
    assert.equal(boot.child.defaultFortificationKcal, 22);

    // Continuation feed with usedCarryover=true should NOT overwrite defaultBottleMl (105)
    const r2 = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id2,
        startedAt: '2026-12-18T15:00:00.000Z',
        bottleMl: 60,
        notFinishedMl: 0,
        leftoverAction: 'tubed',
        parentFeedId: id1,
        usedCarryover: true,
        carryoverUsedMl: 25,
      }),
    });
    assert.equal(r2.status, 201);

    boot = (await (await app.request('/api/bootstrap')).json()) as typeof boot;
    assert.equal(boot.child.defaultBottleMl, 105); // preserved!
    assert.equal(boot.child.defaultLeftoverAction, 'tubed');

    // Edit feed
    const patch = await app.request(`/api/feeds/${id2}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emesisMl: 5, note: 'small spit-up' }),
    });
    assert.equal(patch.status, 200);

    // Check computed daily totals
    const list1 = (await (await app.request('/api/feeds?days=7')).json()) as {
      daily: { totalFed: number; totalDigested: number; emesis: number }[];
    };
    assert.equal(list1.daily.length, 1);
    assert.equal(list1.daily[0].totalFed, 140); // (105 - 25) + 60
    assert.equal(list1.daily[0].totalDigested, 135);
    assert.equal(list1.daily[0].emesis, 5);

    // CSV export includes note and computed metrics
    const csvRes = await app.request('/api/export.csv');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') ?? '', /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /small spit-up/);

    // Soft-delete + restore (Undo)
    const del = await app.request(`/api/feeds/${id2}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const afterDel = (await (await app.request('/api/feeds')).json()) as { feeds: unknown[] };
    assert.equal(afterDel.feeds.length, 1);

    const restore = await app.request(`/api/feeds/${id2}/restore`, { method: 'POST' });
    assert.equal(restore.status, 200);
    const afterRestore = (await (await app.request('/api/feeds')).json()) as { feeds: unknown[] };
    assert.equal(afterRestore.feeds.length, 2);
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

  it('creates, lists, filters, updates, and soft-deletes app backlog issues', async () => {
    const { app } = makeTestApp();

    const createdRes = await app.request('/api/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Chart legend is cramped',
        details: 'On iPhone Safari it wraps awkwardly',
        category: 'ui',
        pagePath: '/#/',
        userAgent: 'TestAgent/1.0',
      }),
    });
    assert.equal(createdRes.status, 201);
    const created = ((await createdRes.json()) as {
      issue: {
        id: string;
        title: string;
        category: string;
        status: string;
        pagePath: string;
        resolvedAt: string | null;
      };
    }).issue;
    assert.equal(created.title, 'Chart legend is cramped');
    assert.equal(created.category, 'ui');
    assert.equal(created.status, 'new');
    assert.equal(created.pagePath, '/#/');
    assert.equal(created.resolvedAt, null);

    // List & filter
    const allRes = await app.request('/api/issues');
    assert.equal(allRes.status, 200);
    assert.equal(((await allRes.json()) as { issues: unknown[] }).issues.length, 1);

    const newRes = await app.request('/api/issues?status=new');
    assert.equal(newRes.status, 200);
    assert.equal(((await newRes.json()) as { issues: unknown[] }).issues.length, 1);

    const invalidFilter = await app.request('/api/issues?status=invalid');
    assert.equal(invalidFilter.status, 400);

    // Transition new -> in_flight -> pushed -> verified
    const inFlightRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_flight' }),
    });
    assert.equal(inFlightRes.status, 200);
    assert.equal(
      ((await inFlightRes.json()) as { issue: { status: string; resolvedAt: string | null } }).issue
        .status,
      'in_flight'
    );

    const pushedRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pushed' }),
    });
    assert.equal(pushedRes.status, 200);
    const pushedIssue = ((await pushedRes.json()) as {
      issue: { status: string; resolvedAt: string | null };
    }).issue;
    assert.equal(pushedIssue.status, 'pushed');
    assert.equal(pushedIssue.resolvedAt, null);

    const verifiedRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified' }),
    });
    assert.equal(verifiedRes.status, 200);
    const verifiedIssue = ((await verifiedRes.json()) as {
      issue: { status: string; resolvedAt: string | null };
    }).issue;
    assert.equal(verifiedIssue.status, 'verified');
    assert.ok(verifiedIssue.resolvedAt);

    // Moving back to new clears resolvedAt
    const reopenRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'new' }),
    });
    assert.equal(reopenRes.status, 200);
    const reopened = ((await reopenRes.json()) as { issue: { status: string; resolvedAt: string | null } }).issue;
    assert.equal(reopened.status, 'new');
    assert.equal(reopened.resolvedAt, null);

    // Soft-delete
    const delRes = await app.request(`/api/issues/${created.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterDel = (await (await app.request('/api/issues')).json()) as { issues: unknown[] };
    assert.equal(afterDel.issues.length, 0);

    // Error handling
    assert.equal((await app.request('/api/issues/not-a-uuid', { method: 'DELETE' })).status, 400);
    assert.equal(
      (await app.request('/api/issues/99999999-9999-4999-8999-999999999999', { method: 'DELETE' }))
        .status,
      404
    );
    assert.equal(
      (
        await app.request('/api/issues', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: '   ' }),
        })
      ).status,
      400
    );
  });

  it('reorders app backlog issues top-down and rejects invalid reorder payloads', async () => {
    const { app } = makeTestApp();
    const create = async (title: string) => {
      const res = await app.request('/api/issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { issue: { id: string; title: string; sortOrder: number } })
        .issue;
    };

    const a = await create('First');
    const b = await create('Second');
    const c = await create('Third');
    assert.ok(a.sortOrder < b.sortOrder && b.sortOrder < c.sortOrder);

    const reorderRes = await app.request('/api/issues/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueIds: [c.id, a.id, b.id] }),
    });
    assert.equal(reorderRes.status, 200);
    const reordered = ((await reorderRes.json()) as { issues: { id: string; title: string }[] })
      .issues;
    assert.deepEqual(
      reordered.map((i) => i.title),
      ['Third', 'First', 'Second']
    );

    const listRes = await app.request('/api/issues');
    const listed = ((await listRes.json()) as { issues: { title: string }[] }).issues;
    assert.deepEqual(
      listed.map((i) => i.title),
      ['Third', 'First', 'Second']
    );

    assert.equal(
      (
        await app.request('/api/issues/reorder', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ issueIds: [] }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await app.request('/api/issues/reorder', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ issueIds: [a.id, a.id] }),
        })
      ).status,
      400
    );
  });
});
