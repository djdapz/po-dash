import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestApp } from './helpers.js';

describe('@po/api issues endpoints', () => {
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
        priority: string;
        status: string;
        pagePath: string;
        resolvedAt: string | null;
      };
    }).issue;
    assert.equal(created.title, 'Chart legend is cramped');
    assert.equal(created.category, 'ui');
    assert.equal(created.priority, 'P2');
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
    const reopened = ((await reopenRes.json()) as {
      issue: { status: string; resolvedAt: string | null };
    }).issue;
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

  it('defaults new issues to P2, sorts P0 -> P1 -> P2, filters by priority, and updates priority', async () => {
    const { app } = makeTestApp();
    const create = async (title: string, priority?: string) => {
      const res = await app.request('/api/issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(priority ? { title, priority } : { title }),
      });
      return res;
    };

    const p2Res = await create('Default bucket story');
    assert.equal(p2Res.status, 201);
    const p2 = ((await p2Res.json()) as { issue: { id: string; title: string; priority: string } })
      .issue;
    assert.equal(p2.priority, 'P2');

    const p1Res = await create('Important story', 'P1');
    assert.equal(p1Res.status, 201);
    const p1 = ((await p1Res.json()) as { issue: { id: string; title: string; priority: string } })
      .issue;
    assert.equal(p1.priority, 'P1');

    const p0Res = await create('Urgent story', 'P0');
    assert.equal(p0Res.status, 201);
    const p0 = ((await p0Res.json()) as { issue: { id: string; title: string; priority: string } })
      .issue;
    assert.equal(p0.priority, 'P0');

    // Invalid priority rejected
    assert.equal((await create('Bad priority', 'P3')).status, 400);
    assert.equal((await app.request('/api/issues?priority=P9')).status, 400);

    // Listing sorts P0 -> P1 -> P2
    const all = ((await (await app.request('/api/issues')).json()) as {
      issues: { title: string; priority: string }[];
    }).issues;
    assert.deepEqual(
      all.map((i) => `${i.priority}:${i.title}`),
      ['P0:Urgent story', 'P1:Important story', 'P2:Default bucket story']
    );

    // Priority filter (case-insensitive query param)
    const p0Only = ((await (await app.request('/api/issues?priority=p0')).json()) as {
      issues: { id: string }[];
    }).issues;
    assert.deepEqual(
      p0Only.map((i) => i.id),
      [p0.id]
    );

    // Reprioritizing P2 -> P0 moves it into P0 ahead of P1
    const patchRes = await app.request(`/api/issues/${p2.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priority: 'P0' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = ((await patchRes.json()) as { issue: { priority: string } }).issue;
    assert.equal(patched.priority, 'P0');

    const afterPatch = ((await (await app.request('/api/issues')).json()) as {
      issues: { title: string; priority: string }[];
    }).issues;
    assert.deepEqual(
      afterPatch.map((i) => `${i.priority}:${i.title}`),
      ['P0:Default bucket story', 'P0:Urgent story', 'P1:Important story']
    );
  });

  it('stores valid screenshot data URLs and rejects invalid payloads', async () => {
    const { app } = makeTestApp();
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    const okRes = await app.request('/api/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Screenshot attached',
        screenshotDataUrl: tinyPng,
      }),
    });
    assert.equal(okRes.status, 201);
    const created = ((await okRes.json()) as {
      issue: { screenshotDataUrl: string | null };
    }).issue;
    assert.equal(created.screenshotDataUrl, tinyPng);

    const badRes = await app.request('/api/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Bad attachment',
        screenshotDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
      }),
    });
    assert.equal(badRes.status, 400);
  });

  it('attaches, preserves, replaces, clears, and validates screenshotDataUrl on PATCH', async () => {
    const { app } = makeTestApp();
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const altPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

    const createdRes = await app.request('/api/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'No photo yet' }),
    });
    assert.equal(createdRes.status, 201);
    const created = ((await createdRes.json()) as {
      issue: { id: string; screenshotDataUrl: string | null };
    }).issue;
    assert.equal(created.screenshotDataUrl, null);

    // Attach photo via PATCH
    const attachRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screenshotDataUrl: tinyPng }),
    });
    assert.equal(attachRes.status, 200);
    assert.equal(
      ((await attachRes.json()) as { issue: { screenshotDataUrl: string | null } }).issue
        .screenshotDataUrl,
      tinyPng
    );

    // Omitting screenshotDataUrl preserves it
    const renameRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed' }),
    });
    assert.equal(renameRes.status, 200);
    const renamed = ((await renameRes.json()) as {
      issue: { title: string; screenshotDataUrl: string | null };
    }).issue;
    assert.equal(renamed.title, 'Renamed');
    assert.equal(renamed.screenshotDataUrl, tinyPng);

    // Replace photo
    const replaceRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screenshotDataUrl: altPng }),
    });
    assert.equal(replaceRes.status, 200);
    assert.equal(
      ((await replaceRes.json()) as { issue: { screenshotDataUrl: string | null } }).issue
        .screenshotDataUrl,
      altPng
    );

    // Clear photo with null
    const clearRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screenshotDataUrl: null }),
    });
    assert.equal(clearRes.status, 200);
    assert.equal(
      ((await clearRes.json()) as { issue: { screenshotDataUrl: string | null } }).issue
        .screenshotDataUrl,
      null
    );

    // Reject invalid photo on PATCH
    const badPatchRes = await app.request(`/api/issues/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screenshotDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }),
    });
    assert.equal(badPatchRes.status, 400);
  });
});
