import { expect, test } from '@playwright/test';
import { resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('tracks naps, hides early-wake button while awake, and persists across reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  // Seed a recent day_wake so the initial Awake state is deterministic at every hour (including 10 PM / mid-nap windows)
  const wakeRes = await page.request.post('/api/sleep', {
    data: {
      kind: 'day_wake',
      startedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    },
  });
  expect(wakeRes.ok()).toBe(true);

  await page.goto('/');
  const rightNow = page.getByLabel('Right now sleep and wake status');
  await expect(rightNow).toBeVisible();
  // Awake state must NOT expose "Woke early?"
  await expect(rightNow.getByRole('button', { name: 'Woke early?' })).toHaveCount(0);

  // Unified schedule card is visible with Full Day / Feeds Only filter
  const scheduleCard = page.getByLabel("Today's schedule");
  await expect(scheduleCard).toBeVisible();
  await expect(scheduleCard.getByRole('button', { name: 'Full Day' })).toBeVisible();
  await expect(scheduleCard.getByRole('button', { name: 'Feeds Only' })).toBeVisible();

  // Start Nap via Catch up
  await scheduleCard.getByRole('button', { name: 'Catch up' }).click();
  await scheduleCard.getByRole('button', { name: 'Started nap', exact: true }).click();
  await scheduleCard.getByRole('button', { name: 'Save', exact: true }).click();

  // Now sleeping: Wake by cap + Woke early? button appear
  await expect(rightNow.getByText(/Wake by/)).toBeVisible();
  await expect(rightNow.getByRole('button', { name: 'Woke early?' })).toBeVisible();

  // Open Early Wake verdict panel -> shows wake-time picker (20m preset available, never blind "now"), then close
  await rightNow.getByRole('button', { name: 'Woke early?' }).click();
  const earlyCard = page.getByLabel('Early wake guidance');
  await expect(earlyCard).toBeVisible();
  await expect(earlyCard.getByRole('button', { name: '20m', exact: true })).toBeVisible();
  await earlyCard.getByRole('button', { name: 'Done' }).click();
  await expect(earlyCard).toHaveCount(0);

  // Confirm She Woke Up persists after reload
  await rightNow.getByRole('button', { name: 'She Woke Up' }).click();
  await rightNow.getByRole('button', { name: 'Confirm woke up' }).click();
  await expect(rightNow.getByRole('button', { name: 'Woke early?' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel("Today's schedule").getByText('Nap 1')).toBeVisible();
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
      notFinishedMl: 0,
      bottleType: 'Narrow',
      nippleType: 'T',
    },
  });
  expect(r.ok()).toBe(true);

  await page.goto('/');
  const scheduleCard = page.getByLabel("Today's schedule");
  await expect(scheduleCard.getByText('120 mL digested', { exact: true })).toBeVisible();
  await expect(scheduleCard.getByText(/Narrow/)).toHaveCount(0);
  await expect(scheduleCard.getByText(/\bPO\b/)).toHaveCount(0);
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
