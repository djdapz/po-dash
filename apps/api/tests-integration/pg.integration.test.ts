import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { serve, type ServerType } from '@hono/node-server';
import { createApp } from '../src/app.js';
import { createPool, type DbPool } from '../src/db.js';
import { createPgRepository } from '../src/repositories/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Compiled location: apps/api/dist-test/tests-integration/pg.integration.test.js
const REPO_ROOT = path.resolve(__dirname, '../../../..');

const DATABASE_URL = process.env.DATABASE_URL;

function makeFixtureCsv(): string {
  const header = [
    'Timestamp',
    'Amount in Bottle ',
    'Amount Not Finished',
    'Time Started',
    'Date to count feed for',
    'Emesis (mL)',
    'Additions',
    'Bottle',
    'Nipple',
    'Note',
    'What was done with the leftovers?',
    'Used Carryover',
    'Milk Fortification',
  ];
  const rows = [
    // Day 1 normal feed with fortification + additions tags
    [
      '12/17/2026 8:45:00',
      '100',
      '10',
      '8:00 AM',
      '12/17/2026',
      '5',
      'Reflux Meds, Veg Oil',
      'Wide',
      'P',
      '',
      'Tubed',
      '',
      'Unfortified',
    ],
    // Day 1 Carry Over (25 mL left) -> chained continuation 60 min later
    [
      '12/17/2026 11:45:00',
      '100',
      '25',
      '11:00 AM',
      '12/17/2026',
      '0',
      '',
      '',
      '',
      '',
      'Carry Over',
      '',
      '24cal',
    ],
    [
      '12/17/2026 12:30:00',
      '65',
      '15',
      '12:00 PM',
      '12/17/2026',
      '0',
      '',
      '',
      '',
      'Finished remainder',
      'Carry Over',
      'Yes',
      '',
    ],
    // Second step of chain: exact-volume leftover 15 mL used 90m later
    [
      '12/17/2026 2:10:00',
      '15',
      '0',
      '1:30 PM',
      '12/17/2026',
      '0',
      '',
      '',
      '',
      '',
      '',
      'Yes',
      '',
    ],
    // Expired unused Carry Over (next feed starts 3h later with blank Used Carryover)
    [
      '12/17/2026 5:45:00',
      '100',
      '30',
      '5:00 PM',
      '12/17/2026',
      '0',
      '',
      '',
      '',
      '',
      'Carry Over',
      '',
      '',
    ],
    [
      '12/17/2026 8:45:00',
      '100',
      '20',
      '8:00 PM',
      '12/17/2026',
      '10',
      'Long historical prose note written inside additions column.',
      '',
      '',
      '',
      'Discarded',
      '',
      '',
    ],
    // Out-of-order backfilled morning feed (< 7 AM rolls onto 12/17 cycle)
    [
      '12/18/2026 9:00:00',
      '',
      '0',
      '4:30 AM',
      '',
      '0',
      '',
      '',
      '',
      'Backfilled overnight',
      '',
      'No',
      '',
    ],
    // Blank Time Started on Day 2 (infers -45m -> 8:15 AM)
    [
      '12/18/2026 9:00:00',
      '105',
      '5',
      '',
      '',
      '0',
      '',
      'Narrow',
      '1',
      '',
      'Tubed',
      '',
      '22cal',
    ],
  ];
  const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

async function resetDatabaseState(pool: DbPool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const childRes = await client.query('SELECT id FROM children WHERE slug = $1 LIMIT 1', [
      'siena',
    ]);
    if (!childRes.rows[0]) {
      throw new Error('Seeded child "siena" missing. Run Flyway migrations before integration tests.');
    }
    const childId = String(childRes.rows[0].id);

    await client.query('DELETE FROM feeds WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM app_issues');
    await client.query('DELETE FROM dismissed_warnings WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM weight_logs WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO weight_logs (child_id, measured_at, weight_grams, source, note)
       VALUES ($1, '2026-12-19T12:00:00Z'::TIMESTAMPTZ, 4624, 'home_scale', 'Initial baseline weight migrated from dashboard default')`,
      [childId]
    );

    await client.query('DELETE FROM bottle_tares WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO bottle_tares (child_id, label, tare_grams, sort_order)
       VALUES
         ($1, 'Glass', 160.00, 1),
         ($1, 'Plastic', 54.54, 2)`,
      [childId]
    );

    await client.query(
      `UPDATE children
       SET nicu_daily_goal_ml = 800,
           overnight_feeds_planned = 2,
           default_bottle_ml = 100,
           default_leftover_action = 'discarded',
           default_fortification_kcal = NULL,
           default_bottle_type = NULL,
           default_nipple_type = NULL
       WHERE id = $1`,
      [childId]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

describe('Real API -> PostgreSQL stack integration', () => {
  let pool: DbPool;
  let server: ServerType;
  let baseUrl = '';

  before(async () => {
    if (!DATABASE_URL) {
      throw new Error(
        'DATABASE_URL must be set to run integration tests (e.g. via "npm run test:stack").'
      );
    }

    pool = createPool({ connectionString: DATABASE_URL });
    await pool.query('SELECT 1');
    await resetDatabaseState(pool);

    const repo = createPgRepository(pool);
    const app = createApp({
      repo,
      corsOrigins: ['https://djdapz.github.io', 'http://localhost:8080'],
      defaultChildSlug: 'siena',
    });

    await new Promise<void>((resolve) => {
      server = serve(
        {
          fetch: app.fetch,
          hostname: '127.0.0.1',
          port: 0,
        },
        (info) => {
          baseUrl = `http://127.0.0.1:${info.port}`;
          resolve();
        }
      );
    });
  });

  after(async () => {
    if (pool) {
      try {
        await resetDatabaseState(pool);
      } finally {
        if (server) {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
        await pool.end();
      }
    }
  });

  it('serves health and Flyway-seeded bootstrap data with exact DATE and NUMERIC types', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://djdapz.github.io' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), 'https://djdapz.github.io');
    assert.deepEqual(await healthRes.json(), { ok: true, db: 'ok' });

    const bootRes = await fetch(`${baseUrl}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      child: { slug: string; dob: string; nicuDailyGoalMl: number; defaultBottleMl: number };
      latestWeight: { weightGrams: number } | null;
      bottleTares: { label: string; tareGrams: number }[];
      dismissedWarnings: string[];
    };

    assert.equal(boot.child.slug, 'siena');
    assert.equal(boot.child.dob, '2026-10-01');
    assert.equal(typeof boot.child.nicuDailyGoalMl, 'number');
    assert.equal(boot.child.nicuDailyGoalMl, 800);
    assert.equal(boot.child.defaultBottleMl, 100);
    assert.equal(boot.latestWeight?.weightGrams, 4624);
    assert.deepEqual(
      boot.bottleTares.map((t) => ({ label: t.label, tareGrams: t.tareGrams })),
      [
        { label: 'Glass', tareGrams: 160 },
        { label: 'Plastic', tareGrams: 54.54 },
      ]
    );
    assert.deepEqual(boot.dismissedWarnings, []);
  });

  it('runs full feed lifecycle against real Postgres (idempotency, defaults, triggers, rollover, CSV, soft-delete/restore)', async () => {
    const id1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const id2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';

    const create1 = await fetch(`${baseUrl}/api/feeds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id1,
        startedAt: '2026-12-18T14:00:00.000Z',
        bottleMl: 105,
        notFinishedMl: 25,
        leftoverAction: 'carry_over',
        fortificationKcal: 24,
        bottleType: 'Narrow',
        nippleType: 'T',
        additions: ['Reflux Meds'],
      }),
    });
    assert.equal(create1.status, 201);
    const body1 = (await create1.json()) as { created: boolean; feed: { cycleDate: string } };
    assert.equal(body1.created, true);
    assert.equal(body1.feed.cycleDate, '2026-12-18');

    // Idempotent duplicate POST with same client UUID returns 200 created: false
    const dup = await fetch(`${baseUrl}/api/feeds`, {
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

    // carry_over must NOT overwrite defaultLeftoverAction ('discarded')
    let boot = (await (await fetch(`${baseUrl}/api/bootstrap`)).json()) as {
      child: {
        defaultBottleMl: number;
        defaultLeftoverAction: string;
        defaultFortificationKcal: number;
        defaultBottleType: string;
        defaultNippleType: string;
      };
    };
    assert.equal(boot.child.defaultBottleMl, 105);
    assert.equal(boot.child.defaultLeftoverAction, 'discarded');
    assert.equal(boot.child.defaultFortificationKcal, 24);
    assert.equal(boot.child.defaultBottleType, 'Narrow');
    assert.equal(boot.child.defaultNippleType, 'T');

    // Continuation feed with usedCarryover=true must NOT overwrite defaultBottleMl (105)
    const create2 = await fetch(`${baseUrl}/api/feeds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id2,
        startedAt: '2026-12-18T15:00:00.000Z',
        bottleMl: 65,
        notFinishedMl: 0,
        leftoverAction: 'tubed',
        parentFeedId: id1,
        usedCarryover: true,
        carryoverUsedMl: 25,
      }),
    });
    assert.equal(create2.status, 201);
    const body2 = (await create2.json()) as { feed: { updatedAt: string } };

    boot = (await (await fetch(`${baseUrl}/api/bootstrap`)).json()) as typeof boot;
    assert.equal(boot.child.defaultBottleMl, 105);
    assert.equal(boot.child.defaultLeftoverAction, 'tubed');

    // Wait briefly so trg_feeds_updated_at produces a strictly later timestamp
    await new Promise((r) => setTimeout(r, 25));

    // Edit with 6:30 AM CST (12:30 UTC on Dec 19) -> must roll cycle_date back to 2026-12-18
    const patchRes = await fetch(`${baseUrl}/api/feeds/${id2}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        emesisMl: 5,
        note: 'real pg edit',
        startedAt: '2026-12-19T12:30:00.000Z',
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = ((await patchRes.json()) as { feed: { cycleDate: string; updatedAt: string } })
      .feed;
    assert.equal(patched.cycleDate, '2026-12-18');
    assert.ok(Date.parse(patched.updatedAt) > Date.parse(body2.feed.updatedAt));

    // Computed daily totals from real Postgres rows
    const feedsRes = await fetch(`${baseUrl}/api/feeds?days=all`);
    assert.equal(feedsRes.status, 200);
    const feedsPayload = (await feedsRes.json()) as {
      daily: { cycleDate: string; totalFed: number; totalDigested: number; emesis: number }[];
    };
    assert.equal(feedsPayload.daily.length, 1);
    assert.equal(feedsPayload.daily[0].cycleDate, '2026-12-18');
    assert.equal(feedsPayload.daily[0].totalFed, 145);
    assert.equal(feedsPayload.daily[0].totalDigested, 140);
    assert.equal(feedsPayload.daily[0].emesis, 5);

    // Export CSV
    const csvRes = await fetch(`${baseUrl}/api/export.csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') ?? '', /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /real pg edit/);

    // Soft-delete + restore (Undo)
    const delRes = await fetch(`${baseUrl}/api/feeds/${id2}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    let list = (await (await fetch(`${baseUrl}/api/feeds`)).json()) as { feeds: unknown[] };
    assert.equal(list.feeds.length, 1);

    const restoreRes = await fetch(`${baseUrl}/api/feeds/${id2}/restore`, { method: 'POST' });
    assert.equal(restoreRes.status, 200);
    list = (await (await fetch(`${baseUrl}/api/feeds`)).json()) as { feeds: unknown[] };
    assert.equal(list.feeds.length, 2);
  });

  it('persists weights, settings, transactional bottle tares, and idempotent dismissed warnings in Postgres', async () => {
    // Weights
    const wPost = await fetch(`${baseUrl}/api/weights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weightGrams: 4720,
        measuredAt: '2026-12-20T12:00:00.000Z',
        source: 'clinic',
      }),
    });
    assert.equal(wPost.status, 201);
    const createdW = ((await wPost.json()) as { weight: { id: string } }).weight;

    let weightsBody = (await (await fetch(`${baseUrl}/api/weights`)).json()) as {
      weights: { id: string; weightGrams: number }[];
    };
    assert.equal(weightsBody.weights[0].weightGrams, 4720);

    const wPatch = await fetch(`${baseUrl}/api/weights/${createdW.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weightGrams: 4780,
        measuredAt: '2026-12-21T12:00:00.000Z',
        source: 'home_scale',
        note: 'Rechecked on home scale',
      }),
    });
    assert.equal(wPatch.status, 200);
    const patchedW = ((await wPatch.json()) as {
      weight: { weightGrams: number; source: string | null; note: string | null };
    }).weight;
    assert.equal(patchedW.weightGrams, 4780);
    assert.equal(patchedW.source, 'home_scale');
    assert.equal(patchedW.note, 'Rechecked on home scale');

    const wNotFound = await fetch(`${baseUrl}/api/weights/00000000-0000-4000-8000-000000000099`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weightGrams: 4800 }),
    });
    assert.equal(wNotFound.status, 404);

    const wDel = await fetch(`${baseUrl}/api/weights/${createdW.id}`, { method: 'DELETE' });
    assert.equal(wDel.status, 200);
    weightsBody = (await (await fetch(`${baseUrl}/api/weights`)).json()) as typeof weightsBody;
    assert.equal(weightsBody.weights.length, 1);

    // Settings
    const sRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overnightFeedsPlanned: 1, nicuDailyGoalMl: 825 }),
    });
    assert.equal(sRes.status, 200);
    const bootAfterSettings = (await (await fetch(`${baseUrl}/api/bootstrap`)).json()) as {
      child: { overnightFeedsPlanned: number; nicuDailyGoalMl: number };
    };
    assert.equal(bootAfterSettings.child.overnightFeedsPlanned, 1);
    assert.equal(bootAfterSettings.child.nicuDailyGoalMl, 825);

    // Bottle tares (transactional replace)
    const tareRes = await fetch(`${baseUrl}/api/bottle-tares`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tares: [
          { label: 'Tall Glass', tareGrams: 172.55, sortOrder: 1 },
          { label: 'Small Plastic', tareGrams: 48.2, sortOrder: 2 },
        ],
      }),
    });
    assert.equal(tareRes.status, 200);
    const tareBody = (await tareRes.json()) as {
      bottleTares: { label: string; tareGrams: number }[];
    };
    assert.deepEqual(
      tareBody.bottleTares.map((t) => ({ label: t.label, tareGrams: t.tareGrams })),
      [
        { label: 'Tall Glass', tareGrams: 172.55 },
        { label: 'Small Plastic', tareGrams: 48.2 },
      ]
    );

    // Dismissed warnings (idempotent upsert, single delete, clear all)
    const key = encodeURIComponent('missing-day:2026-12-10');
    assert.equal(
      (await fetch(`${baseUrl}/api/dismissed-warnings/${key}`, { method: 'PUT' })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/dismissed-warnings/${key}`, { method: 'PUT' })).status,
      200
    );
    let bootWarn = (await (await fetch(`${baseUrl}/api/bootstrap`)).json()) as {
      dismissedWarnings: string[];
    };
    assert.deepEqual(bootWarn.dismissedWarnings, ['missing-day:2026-12-10']);

    assert.equal(
      (await fetch(`${baseUrl}/api/dismissed-warnings/${key}`, { method: 'DELETE' })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/dismissed-warnings/${key}`, { method: 'PUT' })).status,
      200
    );
    assert.equal((await fetch(`${baseUrl}/api/dismissed-warnings`, { method: 'DELETE' })).status, 200);
    bootWarn = (await (await fetch(`${baseUrl}/api/bootstrap`)).json()) as typeof bootWarn;
    assert.deepEqual(bootWarn.dismissedWarnings, []);
  });

  it('persists app backlog issues in Postgres with status filtering, resolved_at, updated_at trigger, and soft-delete', async () => {
    const createRes = await fetch(`${baseUrl}/api/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Add keyboard shortcut for logging',
        details: 'Pressing N on desktop could open log page',
        category: 'idea',
        pagePath: '/#/',
        userAgent: 'IntegrationTest/1.0',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = ((await createRes.json()) as {
      issue: {
        id: string;
        status: string;
        category: string;
        priority: string;
        updatedAt: string;
        resolvedAt: string | null;
      };
    }).issue;
    assert.equal(created.status, 'new');
    assert.equal(created.category, 'idea');
    assert.equal(created.priority, 'P2');
    assert.equal(created.resolvedAt, null);

    const newList = (await (await fetch(`${baseUrl}/api/issues?status=new`)).json()) as {
      issues: { id: string }[];
    };
    assert.equal(newList.issues.length, 1);
    assert.equal(newList.issues[0].id, created.id);

    await new Promise((r) => setTimeout(r, 25));

    for (const nextStatus of ['in_flight', 'pushed'] as const) {
      const stepRes = await fetch(`${baseUrl}/api/issues/${created.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      assert.equal(stepRes.status, 200);
      const stepIssue = ((await stepRes.json()) as {
        issue: { status: string; resolvedAt: string | null };
      }).issue;
      assert.equal(stepIssue.status, nextStatus);
      assert.equal(stepIssue.resolvedAt, null);
    }

    const verifiedRes = await fetch(`${baseUrl}/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'verified' }),
    });
    assert.equal(verifiedRes.status, 200);
    const verifiedIssue = ((await verifiedRes.json()) as {
      issue: { status: string; updatedAt: string; resolvedAt: string | null };
    }).issue;
    assert.equal(verifiedIssue.status, 'verified');
    assert.ok(verifiedIssue.resolvedAt);
    assert.ok(Date.parse(verifiedIssue.updatedAt) > Date.parse(created.updatedAt));

    const verifiedList = (await (await fetch(`${baseUrl}/api/issues?status=verified`)).json()) as {
      issues: { id: string }[];
    };
    assert.equal(verifiedList.issues.length, 1);

    const delRes = await fetch(`${baseUrl}/api/issues/${created.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const allList = (await (await fetch(`${baseUrl}/api/issues`)).json()) as {
      issues: unknown[];
    };
    assert.equal(allList.issues.length, 0);

    // Top-down priority ordering & transactional reorder
    const createIssue = async (title: string) => {
      const r = await fetch(`${baseUrl}/api/issues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      assert.equal(r.status, 201);
      return ((await r.json()) as { issue: { id: string; title: string; sortOrder: number } })
        .issue;
    };
    const first = await createIssue('Priority A');
    const second = await createIssue('Priority B');
    const third = await createIssue('Priority C');
    assert.ok(first.sortOrder < second.sortOrder && second.sortOrder < third.sortOrder);

    const reorderRes = await fetch(`${baseUrl}/api/issues/reorder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueIds: [third.id, first.id, second.id] }),
    });
    assert.equal(reorderRes.status, 200);

    const afterReorder = (await (await fetch(`${baseUrl}/api/issues?status=new`)).json()) as {
      issues: { title: string; sortOrder: number }[];
    };
    assert.deepEqual(
      afterReorder.issues.map((i) => i.title),
      ['Priority C', 'Priority A', 'Priority B']
    );
    assert.deepEqual(
      afterReorder.issues.map((i) => i.sortOrder),
      [10, 20, 30]
    );

    // Priority bucket persistence, sorting (P0 -> P1 -> P2), and ?priority filter
    const promoteRes = await fetch(`${baseUrl}/api/issues/${second.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'P0' }),
    });
    assert.equal(promoteRes.status, 200);
    const promoteP1Res = await fetch(`${baseUrl}/api/issues/${first.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'P1' }),
    });
    assert.equal(promoteP1Res.status, 200);

    const byPriority = (await (await fetch(`${baseUrl}/api/issues?status=new`)).json()) as {
      issues: { title: string; priority: string }[];
    };
    assert.deepEqual(
      byPriority.issues.map((i) => `${i.priority}:${i.title}`),
      ['P0:Priority B', 'P1:Priority A', 'P2:Priority C']
    );

    const onlyP0 = (await (await fetch(`${baseUrl}/api/issues?priority=P0`)).json()) as {
      issues: { title: string }[];
    };
    assert.deepEqual(
      onlyP0.issues.map((i) => i.title),
      ['Priority B']
    );
  });

  it('imports Sheet CSV idempotently into Postgres and passes verify-parity.mjs against live API and DB', async () => {
    await pool.query('DELETE FROM feeds');
    const tmpCsv = path.join(os.tmpdir(), `po-parity-integration-${Date.now()}.csv`);
    fs.writeFileSync(tmpCsv, makeFixtureCsv(), 'utf8');

    try {
      const env = { ...process.env, DATABASE_URL: DATABASE_URL! };

      const run1 = await execFileAsync(
        process.execPath,
        ['scripts/import-sheet.mjs', '--csv', tmpCsv],
        { cwd: REPO_ROOT, env }
      );
      const summary1 = JSON.parse(run1.stdout) as {
        inserted: number;
        skipped: number;
        linkedCarryOvers: number;
      };
      assert.equal(summary1.inserted, 8);
      assert.equal(summary1.skipped, 0);
      assert.equal(summary1.linkedCarryOvers, 2);

      // Second run must skip all 8 rows via partial unique index idx_feeds_legacy_row
      const run2 = await execFileAsync(
        process.execPath,
        ['scripts/import-sheet.mjs', '--csv', tmpCsv],
        { cwd: REPO_ROOT, env }
      );
      const summary2 = JSON.parse(run2.stdout) as { inserted: number; skipped: number };
      assert.equal(summary2.inserted, 0);
      assert.equal(summary2.skipped, 8);

      // Verify parity via live HTTP API
      const apiParityOut = await execFileAsync(
        process.execPath,
        ['scripts/verify-parity.mjs', '--csv', tmpCsv, '--api-url', baseUrl],
        { cwd: REPO_ROOT, env }
      );
      const apiParity = JSON.parse(apiParityOut.stdout) as {
        parityOk: boolean;
        daysCompared: number;
        discrepancyCount: number;
      };
      assert.equal(apiParity.parityOk, true);
      assert.equal(apiParity.daysCompared, 2);
      assert.equal(apiParity.discrepancyCount, 0);

      // Verify parity directly against Postgres
      const dbParityOut = await execFileAsync(
        process.execPath,
        ['scripts/verify-parity.mjs', '--csv', tmpCsv, '--db'],
        { cwd: REPO_ROOT, env }
      );
      const dbParity = JSON.parse(dbParityOut.stdout) as {
        parityOk: boolean;
        daysCompared: number;
        discrepancyCount: number;
      };
      assert.equal(dbParity.parityOk, true);
      assert.equal(dbParity.daysCompared, 2);
      assert.equal(dbParity.discrepancyCount, 0);
    } finally {
      fs.rmSync(tmpCsv, { force: true });
    }
  });

  it('persists sleep_logs lifecycle and schedule_* settings in Postgres', async () => {
    const setRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scheduleWakeMin: 495,
        scheduleLastFeedMin: 1185,
        scheduleAsleepMin: 1215,
        scheduleBaseWakeWindowMin: 95,
        scheduleWakeCurve: 'flat',
      }),
    });
    assert.equal(setRes.status, 200);
    const updated = (await setRes.json()) as {
      child: {
        scheduleWakeMin: number;
        scheduleLastFeedMin: number;
        scheduleAsleepMin: number;
        scheduleBaseWakeWindowMin: number;
        scheduleWakeCurve: string;
      };
    };
    assert.equal(updated.child.scheduleWakeMin, 495);
    assert.equal(updated.child.scheduleLastFeedMin, 1185);
    assert.equal(updated.child.scheduleAsleepMin, 1215);
    assert.equal(updated.child.scheduleBaseWakeWindowMin, 95);
    assert.equal(updated.child.scheduleWakeCurve, 'flat');

    const napRes = await fetch(`${baseUrl}/api/sleep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'nap',
        startedAt: new Date(Date.now() - 50 * 60_000).toISOString(),
      }),
    });
    assert.equal(napRes.status, 201);
    const { sleepLog: nap } = (await napRes.json()) as { sleepLog: { id: string; endedAt: string | null } };
    assert.equal(nap.endedAt, null);

    const wakeAt = new Date(Date.now() - 10 * 60_000).toISOString();
    const wakeRes = await fetch(`${baseUrl}/api/sleep`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'day_wake', startedAt: wakeAt }),
    });
    assert.equal(wakeRes.status, 201);

    const listRes = await fetch(`${baseUrl}/api/sleep?days=7`);
    assert.equal(listRes.status, 200);
    const { sleepLogs } = (await listRes.json()) as {
      sleepLogs: Array<{ id: string; endedAt: string | null }>;
    };
    assert.equal(sleepLogs.find((s) => s.id === nap.id)?.endedAt, wakeAt);

    assert.equal((await fetch(`${baseUrl}/api/sleep/${nap.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/sleep/${nap.id}/restore`, { method: 'POST' })).status, 200);
  });
});
