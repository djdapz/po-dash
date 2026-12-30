import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createInMemoryRepository } from './inMemory/index.js';

describe('@po/api sleep endpoints & schedule settings', () => {
  it('creates nap/night/day_wake logs, auto-closes open sleep timers, edits, soft-deletes, and restores', async () => {
    const repo = createInMemoryRepository();
    const app = createApp({
      repo,
      corsOrigins: ['http://localhost:5173'],
      defaultChildSlug: 'siena',
      readCacheTtlMs: 30_000,
    });

    // 1. Start a nap
    const napRes = await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'nap',
        startedAt: new Date(Date.now() - 60 * 60_000).toISOString(),
      }),
    });
    assert.equal(napRes.status, 201);
    const { sleepLog: nap } = (await napRes.json()) as { sleepLog: { id: string; endedAt: string | null } };
    assert.equal(nap.endedAt, null);

    // 2. Starting night sleep auto-closes the open nap
    const nightStart = new Date(Date.now() - 20 * 60_000).toISOString();
    const nightRes = await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'night',
        startedAt: nightStart,
      }),
    });
    assert.equal(nightRes.status, 201);
    const { sleepLog: night } = (await nightRes.json()) as { sleepLog: { id: string; endedAt: string | null } };

    // 3. day_wake auto-closes night sleep
    const wakeAt = new Date(Date.now() - 5 * 60_000).toISOString();
    const wakeRes = await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'day_wake',
        startedAt: wakeAt,
      }),
    });
    assert.equal(wakeRes.status, 201);

    const listRes = await app.request('/api/sleep?days=7');
    assert.equal(listRes.status, 200);
    const { sleepLogs } = (await listRes.json()) as {
      sleepLogs: Array<{ id: string; kind: string; endedAt: string | null }>;
    };
    assert.equal(sleepLogs.length, 3);
    assert.equal(sleepLogs.find((s) => s.id === nap.id)?.endedAt, nightStart);
    assert.equal(sleepLogs.find((s) => s.id === night.id)?.endedAt, wakeAt);

    // 4. PATCH note & soft-delete + restore
    const patchRes = await app.request(`/api/sleep/${nap.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Short nap' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(((await patchRes.json()) as { sleepLog: { note: string } }).sleepLog.note, 'Short nap');

    const delRes = await app.request(`/api/sleep/${nap.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterDel = (await (await app.request('/api/sleep?days=7')).json()) as { sleepLogs: unknown[] };
    assert.equal(afterDel.sleepLogs.length, 2);

    const restoreRes = await app.request(`/api/sleep/${nap.id}/restore`, { method: 'POST' });
    assert.equal(restoreRes.status, 200);
    const afterRestore = (await (await app.request('/api/sleep?days=7')).json()) as { sleepLogs: unknown[] };
    assert.equal(afterRestore.sleepLogs.length, 3);

    // 5. Update schedule settings via PATCH /api/settings
    const setRes = await app.request('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scheduleWakeMin: 480,
        scheduleLastFeedMin: 1170,
        scheduleAsleepMin: 1200,
        scheduleBaseWakeWindowMin: 95,
        scheduleWakeCurve: 'flat',
      }),
    });
    assert.equal(setRes.status, 200);
    const { child } = (await setRes.json()) as {
      child: { scheduleBaseWakeWindowMin: number; scheduleWakeCurve: string };
    };
    assert.equal(child.scheduleBaseWakeWindowMin, 95);
    assert.equal(child.scheduleWakeCurve, 'flat');
  });

  it('caps forgotten open naps to 90m when auto-closed >3h later and deduplicates day_wake per cycle', async () => {
    const repo = createInMemoryRepository();
    const app = createApp({
      repo,
      corsOrigins: ['http://localhost:5173'],
      defaultChildSlug: 'siena',
      readCacheTtlMs: 0,
    });

    const napStart = new Date(Date.now() - 11 * 3600_000).toISOString();
    const napRes = await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'nap', startedAt: napStart }),
    });
    const { sleepLog: forgottenNap } = (await napRes.json()) as { sleepLog: { id: string } };

    // Logging night sleep 11 hours later caps forgotten nap to 90m instead of 11h
    const nightStart = new Date().toISOString();
    await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'night', startedAt: nightStart }),
    });
    const list1 = (await (await app.request('/api/sleep?days=7')).json()) as {
      sleepLogs: Array<{ id: string; startedAt: string; endedAt: string | null }>;
    };
    const closedNap = list1.sleepLogs.find((s) => s.id === forgottenNap.id);
    assert.equal(
      closedNap?.endedAt,
      new Date(Date.parse(napStart) + 90 * 60_000).toISOString()
    );

    // Logging a second day_wake on the same cycle deduplicates the first
    const w1 = new Date(Date.now() - 60 * 60_000).toISOString();
    const w2 = new Date(Date.now() - 30 * 60_000).toISOString();
    await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'day_wake', startedAt: w1 }),
    });
    await app.request('/api/sleep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'day_wake', startedAt: w2 }),
    });
    const list2 = (await (await app.request('/api/sleep?days=7')).json()) as {
      sleepLogs: Array<{ kind: string; startedAt: string }>;
    };
    const dayWakes = list2.sleepLogs.filter((s) => s.kind === 'day_wake');
    assert.equal(dayWakes.length, 1);
    assert.equal(dayWakes[0].startedAt, w2);
  });
});
