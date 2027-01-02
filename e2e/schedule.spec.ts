import { expect, test } from '@playwright/test';
import { resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('tracks naps with single She Woke Up CTA, auto-surfaces early-wake advice on short nap, and persists across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Pin to 1:00 PM Chicago so daytime nap wake-cap & early-wake detection are deterministic at any hour
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const onePmMs = Date.parse(`${todayChicago}T13:00:00-06:00`);
  await page.clock.setFixedTime(new Date(onePmMs));

  const wakeRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'day_wake',
      startedAt: new Date(onePmMs - 120 * 60_000).toISOString(),
    },
  });
  expect(wakeRes.ok()).toBe(true);

  await page.goto('/');
  const rightNow = page.getByLabel('Right now sleep and wake status');
  await expect(rightNow).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Woke early?' })).toHaveCount(0);

  // Unified schedule card is visible with Full Day / Feeds Only filter
  const scheduleCard = page.getByLabel("Today's schedule");
  await expect(scheduleCard).toBeVisible();
  await expect(scheduleCard.getByRole('button', { name: 'Full Day' })).toBeVisible();
  await expect(scheduleCard.getByRole('button', { name: 'Feeds Only' })).toBeVisible();

  // Feeds Only hides the Eat · Play · Sleep rhythm strip; Full Day restores it
  await expect(scheduleCard.locator('.sched-strip-wrap')).toBeVisible();
  await scheduleCard.getByRole('button', { name: 'Feeds Only' }).click();
  await expect(scheduleCard.locator('.sched-strip-wrap')).toHaveCount(0);
  await scheduleCard.getByRole('button', { name: 'Full Day' }).click();
  await expect(scheduleCard.locator('.sched-strip-wrap')).toBeVisible();

  // Start Nap 30m ago via Log sleep
  await scheduleCard.getByRole('button', { name: 'Log sleep' }).click();
  await scheduleCard.getByRole('button', { name: 'Started nap', exact: true }).click();
  await scheduleCard.getByRole('button', { name: '30m ago', exact: true }).click();
  await scheduleCard.getByRole('button', { name: 'Save', exact: true }).click();

  // Now sleeping: Wake by cap + single consolidated "She Woke Up" CTA (no separate "Woke early?" button!)
  await expect(rightNow.getByText(/Wake by/)).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'She Woke Up' })).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Woke early?' })).toHaveCount(0);

  // Confirm She Woke Up after 30m nap -> automatically opens early-wake guidance!
  await rightNow.getByRole('button', { name: 'She Woke Up' }).click();
  await rightNow.getByRole('button', { name: 'Confirm woke up' }).click();
  const earlyCard = page.getByLabel('Early wake guidance');
  await expect(earlyCard).toBeVisible();
  await earlyCard.getByRole('button', { name: 'Done' }).click();
  await expect(earlyCard).toHaveCount(0);

  await page.reload();
  await expect(scheduleCard.getByText('Nap', { exact: true }).first()).toBeVisible();
  await expect(scheduleCard.getByText('Short nap')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('edits and persists schedule targets on /#/settings with live preview', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Schedule Settings' })).toBeVisible();
  await expect(page.getByText('Live Ideal Day Preview')).toBeVisible();

  // Default constants shown (8:00 AM wake, 7:30 PM last feed, 8:00 PM asleep)
  await expect(page.getByText('8:00 AM').first()).toBeVisible();
  await expect(page.getByText('7:30 PM').first()).toBeVisible();
  await expect(page.getByText('8:00 PM').first()).toBeVisible();

  // Adjust base wake window 90m -> 95m and switch to Flat curve
  await page.getByRole('button', { name: 'Longer wake window' }).click();
  await expect(page.getByText('95m', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Flat (95m)' }).click();
  await page.getByRole('button', { name: 'Save Targets' }).click();

  await expect(page.getByLabel("Today's schedule")).toBeVisible();
  await expect(page.getByLabel("Today's schedule").getByText('95m flat')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Today's schedule").getByText('95m flat')).toBeVisible();
});

test('omits PO and bottle hardware text from unified Today\'s Schedule rows', async ({ page }) => {
  const r = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      bottleMl: 120,
      notFinishedMl: 10,
      emesisMl: 10,
      fortificationKcal: 24,
      bottleType: 'Narrow',
      nippleType: 'T',
    },
  });
  expect(r.ok()).toBe(true);

  await page.goto('/');
  const scheduleCard = page.getByLabel("Today's schedule");
  await expect(scheduleCard.getByText('100 mL', { exact: true })).toBeVisible();
  await expect(scheduleCard.getByText(/Narrow/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/\bPO\b/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/kcal/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/emesis/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/of 120 mL/)).toHaveCount(0);
});

test('confirms assumed Night Sleep as open bedtime with editable time (never creates a nap)', async ({ page }) => {
  // Set today to 10:15 PM Chicago regardless of when CI runs
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const tenFifteenPm = new Date(`${todayChicago}T22:15:00-06:00`);
  await page.clock.setFixedTime(tenFifteenPm);

  await page.goto('/');
  const rightNow = page.getByLabel('Right now sleep and wake status');
  await expect(rightNow.getByText('Asleep for the night')).toBeVisible();
  await expect(rightNow.getByText('Assumed', { exact: true })).toBeVisible();

  // Open assumed Night Sleep row in Today's Schedule, shift −15m, and confirm asleep
  const scheduleCard = page.getByLabel("Today's schedule");
  await scheduleCard.getByRole('button', { name: /Night Sleep/ }).click();
  await expect(scheduleCard.getByText('Fell asleep at')).toBeVisible();
  await scheduleCard.getByRole('button', { name: '15 minutes earlier' }).click();
  await scheduleCard.getByRole('button', { name: 'Confirm asleep' }).click();

  // Remains Asleep for the night, Assumed tag clears, and backend has 1 open night sleep (zero naps)
  await expect(rightNow.getByText('Asleep for the night')).toBeVisible();
  await expect(rightNow.getByText('Assumed', { exact: true })).toHaveCount(0);

  const sleepRes = await page.request.get('/api/sleep?days=7');
  expect(sleepRes.ok()).toBe(true);
  const { sleepLogs } = (await sleepRes.json()) as {
    sleepLogs: Array<{ kind: string; endedAt: string | null }>;
  };
  expect(sleepLogs.length).toBe(1);
  expect(sleepLogs[0].kind).toBe('night');
  expect(sleepLogs[0].endedAt).toBeNull();
});

test('leads wake-up with active Feed row inside live Awake span when feeding time is due', async ({ page }) => {
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const onePm = new Date(`${todayChicago}T13:00:00-06:00`);
  await page.clock.setFixedTime(onePm);

  const wakeRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'day_wake',
      startedAt: new Date(`${todayChicago}T08:00:00-06:00`).toISOString(),
    },
  });
  expect(wakeRes.ok()).toBe(true);

  const feedRes = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(`${todayChicago}T10:00:00-06:00`).toISOString(),
      bottleMl: 120,
      notFinishedMl: 0,
    },
  });
  expect(feedRes.ok()).toBe(true);

  const napRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'nap',
      startedAt: new Date(`${todayChicago}T11:30:00-06:00`).toISOString(),
      endedAt: new Date(`${todayChicago}T12:55:00-06:00`).toISOString(),
    },
  });
  expect(napRes.ok()).toBe(true);

  await page.goto('/');
  const scheduleCard = page.getByLabel("Today's schedule");
  await expect(scheduleCard).toBeVisible();
  await expect(scheduleCard.locator('.sched-tl-row').filter({ hasText: /Due now/ })).toBeVisible();

  // Standalone Play rows are collapsed into Awake rails (no separate "Awake X of Y" row)
  await expect(scheduleCard.locator('.sched-tl-row').filter({ hasText: 'Awake ' })).toHaveCount(0);
  await expect(scheduleCard.locator('.sched-tl-row').filter({ hasText: /^Play$/ })).toHaveCount(0);

  // The active Feed 2 sits inside a live Awake span right after the 11:30 AM Nap
  const liveAwake = scheduleCard.getByTestId('awake-span').filter({ hasText: /Due now/ });
  await expect(liveAwake).toBeVisible();
  await expect(liveAwake.locator('.sched-state-head')).toContainText('Awake');
  const rows = await scheduleCard.locator('.sched-tl-row').allTextContents();
  const feedIdx = rows.findIndex((t) => t.includes('Feed 2') && t.includes('1:00 PM') && /Due now/.test(t));
  expect(feedIdx).toBeGreaterThanOrEqual(0);
  const afterLiveAwake = liveAwake.locator('+ [data-testid="sleep-span"]');
  await expect(afterLiveAwake).toContainText('Nap');
});

test('shows simplified Assumed napping? card with Confirm nap and Still awake actions', async ({ page }) => {
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const tenFifteenAm = new Date(`${todayChicago}T10:15:00-06:00`);
  await page.clock.setFixedTime(tenFifteenAm);

  const wakeRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'day_wake',
      startedAt: new Date(`${todayChicago}T08:00:00-06:00`).toISOString(),
    },
  });
  expect(wakeRes.ok()).toBe(true);

  await page.goto('/');
  const rightNow = page.getByLabel('Right now sleep and wake status');
  await expect(rightNow.getByText('Assumed napping?')).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Confirm nap', exact: true })).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Still awake', exact: true })).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Already woke up? Log wake time' })).toBeVisible();

  // Confirm nap opens prefilled start_nap tray and persists a real open nap
  await rightNow.getByRole('button', { name: 'Confirm nap', exact: true }).click();
  await rightNow.getByRole('button', { name: 'Confirm nap start', exact: true }).click();
  await expect(rightNow.getByRole('button', { name: 'She Woke Up', exact: true })).toBeVisible();
  await expect(rightNow.getByText('Assumed', { exact: true })).toHaveCount(0);
});

test('shows 3 AM safety guardrail on Woke for the Day during night sleep but not at 7:15 AM', async ({ page }) => {
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const threeAmMs = Date.parse(`${todayChicago}T03:00:00-06:00`);
  const nightStartMs = threeAmMs - 7 * 60 * 60_000;

  const sleepRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'night',
      startedAt: new Date(nightStartMs).toISOString(),
    },
  });
  expect(sleepRes.ok()).toBe(true);

  await page.clock.setFixedTime(new Date(threeAmMs));
  await page.goto('/');
  const rightNow = page.getByLabel('Right now sleep and wake status');
  await expect(rightNow.getByRole('button', { name: 'Log Night Feed', exact: true })).toBeVisible();
  await rightNow.getByRole('button', { name: 'Woke for the Day', exact: true }).click();
  await expect(rightNow.getByText(/did you mean Log Night Feed\?/)).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'End night sleep anyway', exact: true })).toBeVisible();
  await rightNow.getByRole('button', { name: 'Log Night Feed instead', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();

  // At 7:15 AM, normal morning confirmation appears without the middle-of-night warning
  await page.clock.setFixedTime(new Date(`${todayChicago}T07:15:00-06:00`));
  await page.goto('/');
  const morningRightNow = page.getByLabel('Right now sleep and wake status');
  await morningRightNow.getByRole('button', { name: 'Woke for the Day', exact: true }).click();
  await expect(morningRightNow.getByText(/did you mean Log Night Feed\?/)).toHaveCount(0);
  await expect(morningRightNow.getByRole('button', { name: 'Start today’s plan', exact: true })).toBeVisible();
});

test('wraps Night Sleep and overnight feeds in a continuous purple rail without redundant row labels', async ({ page }) => {
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const nowMs = Date.parse(`${todayChicago}T21:41:00-06:00`);
  const feedRes = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(`${todayChicago}T19:58:00-06:00`).toISOString(),
      bottleMl: 125,
      notFinishedMl: 15,
      fortificationKcal: 24,
    },
  });
  expect(feedRes.ok()).toBe(true);
  const napRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'nap',
      startedAt: new Date(`${todayChicago}T11:30:00-06:00`).toISOString(),
      endedAt: new Date(`${todayChicago}T12:45:00-06:00`).toISOString(),
    },
  });
  expect(napRes.ok()).toBe(true);
  const sleepRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'night',
      startedAt: new Date(`${todayChicago}T20:15:00-06:00`).toISOString(),
    },
  });
  expect(sleepRes.ok()).toBe(true);

  await page.clock.setFixedTime(new Date(nowMs));
  await page.goto('/');

  const scheduleCard = page.getByLabel("Today's schedule");
  const timeline = scheduleCard.locator('.sched-timeline');
  const nightSpan = timeline.getByTestId('night-sleep-span');
  await expect(nightSpan).toBeVisible();

  // During Night Sleep, daytime rows collapse behind "Earlier today" so Night Sleep & overnight feeds lead
  const earlierBtn = timeline.getByRole('button', { name: /Earlier today/ });
  await expect(earlierBtn).toBeVisible();
  await expect(timeline.getByTestId('awake-span')).toHaveCount(0);
  await expect(nightSpan.getByText('Night Sleep', { exact: true })).toBeVisible();
  await expect(nightSpan.getByText('NOW · 9:41 PM')).toBeVisible();
  await expect(nightSpan.getByText('Overnight feed')).toHaveCount(2);

  // Expanding Earlier today reveals Awake spans, unnumbered Nap, and numbered daytime feeds
  await earlierBtn.click();
  await expect(timeline.getByTestId('awake-span').first().locator('.sched-state-head')).toContainText('Awake');
  await expect(timeline.locator('.sched-tl-title', { hasText: /^Play$/ })).toHaveCount(0);
  const napHeader = timeline.getByTestId('sleep-span').locator('.sched-state-head');
  await expect(napHeader.getByText('Nap', { exact: true })).toBeVisible();
  await expect(napHeader.getByText('11:30 AM–12:45 PM')).toHaveCount(1);
  await expect(timeline.getByText(/Nap \d+/)).toHaveCount(0);

  // Daytime feeds are numbered; overnight feeds stay unnumbered
  await expect(timeline.getByText('Feed 1', { exact: true })).toBeVisible();
  await expect(nightSpan.getByText(/Overnight feed \d+/)).toHaveCount(0);

  // Feed before bedtime stays outside the night-sleep rail and shows only volume drank
  await expect(nightSpan.getByText('110 mL', { exact: true })).toHaveCount(0);
  await expect(timeline.getByText('110 mL', { exact: true })).toBeVisible();
  await expect(scheduleCard.getByText(/kcal/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/of 125 mL/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/emesis/)).toHaveCount(0);
  await expect(scheduleCard.getByText('Short nap')).toHaveCount(0);

  // Redundant noise copy is removed from timeline rows and footer
  await expect(timeline.getByText(/Since 8:15 PM/)).toHaveCount(0);
  await expect(timeline.getByText(/Back to sleep/)).toHaveCount(0);
  await expect(timeline.getByText('Logged', { exact: true })).toHaveCount(0);
  await expect(timeline.getByText('Sleeping', { exact: true })).toHaveCount(0);
  await expect(timeline.getByText('Eat', { exact: true })).toHaveCount(0);
  const footer = scheduleCard.locator('.sched-footer');
  await expect(footer.getByText(/Projected:/)).toBeVisible();
  await expect(footer.getByText(/Asleep/)).toHaveCount(0);

  // Tapping Night Sleep still opens the inline editor cleanly inside the rail
  await nightSpan.getByRole('button', { name: /Night Sleep/ }).click();
  await expect(nightSpan.getByText('Fell asleep at')).toBeVisible();
});

test('removes a past assumed nap and adds/deletes a nap using direct start and end times', async ({ page }) => {
  const todayChicago = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const wakeRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'day_wake',
      startedAt: new Date(`${todayChicago}T08:00:00-06:00`).toISOString(),
    },
  });
  expect(wakeRes.ok()).toBe(true);
  const feedRes = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(`${todayChicago}T10:00:00-06:00`).toISOString(),
      bottleMl: 120,
      notFinishedMl: 0,
    },
  });
  expect(feedRes.ok()).toBe(true);

  await page.clock.setFixedTime(new Date(`${todayChicago}T13:00:00-06:00`));
  await page.goto('/');

  const scheduleCard = page.getByLabel("Today's schedule");
  const timeline = scheduleCard.locator('.sched-timeline');

  // Remove the past assumed nap at 9:15 AM, test Undo, then remove again
  const assumedNapBtn = timeline.getByRole('button', { name: /Nap.*Assumed.*9:15/ });
  await expect(assumedNapBtn).toBeVisible();
  await assumedNapBtn.click();
  await timeline.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Removed assumed nap')).toBeVisible();
  await expect(timeline.getByRole('button', { name: /Nap.*Assumed.*9:15/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(assumedNapBtn).toBeVisible();
  await assumedNapBtn.click();
  await timeline.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(timeline.getByRole('button', { name: /Nap.*Assumed.*9:15/ })).toHaveCount(0);

  // Add a past nap (10:30 AM–11:15 AM) inline inside the Awake span (no initial overlap warning!)
  const targetAwake = timeline.getByTestId('awake-span').first();
  await targetAwake.getByRole('button', { name: /Add nap between/ }).click();
  const tray = targetAwake.getByLabel('Log sleep');
  await expect(tray).toBeVisible();
  await expect(tray.getByText(/Overlaps logged feed/)).toHaveCount(0);
  await tray.locator('#sched-nap-start').fill('10:30');
  await tray.locator('#sched-nap-end').fill('11:15');
  await expect(tray.getByText('45m', { exact: true }).first()).toBeVisible();
  await tray.getByRole('button', { name: 'Save', exact: true }).click();

  const loggedNapBtn = timeline.getByRole('button', { name: /Nap.*10:30.*45m/ });
  await expect(loggedNapBtn).toBeVisible();

  // Delete the logged nap
  await loggedNapBtn.click();
  await timeline.getByRole('button', { name: 'Delete nap', exact: true }).click();
  await expect(timeline.getByRole('button', { name: /Nap.*10:30.*45m/ })).toHaveCount(0);
});
