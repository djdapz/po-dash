import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestApp } from './helpers.js';

describe('@po/api feeds endpoints', () => {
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
});
