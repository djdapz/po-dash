import { expect, test } from '@playwright/test';
import { dayKeyChicago, resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('shows smooth hourly usual-intake chart for last 7 days with scrubbable time marker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Seed 7 recent cycle days (daysAgo 0..6): 2 PM = 120 mL, 2 AM = 80 mL
  for (let d = 0; d <= 6; d++) {
    const dayStr = dayKeyChicago(d);
    const rPm = await page.request.post('/api/feeds', {
      data: {
        startedAt: `${dayStr}T14:00:00-06:00`,
        cycleDate: dayStr,
        bottleMl: 120,
        notFinishedMl: 0,
      },
    });
    expect(rPm.ok()).toBe(true);

    // 2 AM belongs to the prior 7 AM cycle day (so use dayStr for cycleDate explicitly)
    const nextDay = dayKeyChicago(d - 1);
    const rAm = await page.request.post('/api/feeds', {
      data: {
        startedAt: `${nextDay}T02:00:00-06:00`,
        cycleDate: dayStr,
        bottleMl: 80,
        notFinishedMl: 0,
      },
    });
    expect(rAm.ok()).toBe(true);
  }

  // Seed an 8th older cycle day (10 days ago, 200 mL at 2 PM) that MUST be excluded
  const oldDay = dayKeyChicago(10);
  const rOld = await page.request.post('/api/feeds', {
    data: {
      startedAt: `${oldDay}T14:00:00-06:00`,
      cycleDate: oldDay,
      bottleMl: 200,
      notFinishedMl: 0,
    },
  });
  expect(rOld.ok()).toBe(true);

  await page.goto('/');
  const card = page.locator('#usual-intake-card');
  const canvas = card.getByRole('img', { name: 'Usual intake by time of day chart' });
  await expect(card.getByRole('heading', { name: 'Usual Intake by Time of Day' })).toBeVisible();
  await expect(canvas).toBeVisible();
  await expect(card.getByText(/Last 7 days \(14 feeds\)/)).toBeVisible();
  // Bottom range slider removed in favor of direct scrubbing on the chart
  await expect(card.locator('input[type="range"]')).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-scrubbable', 'true');
  const mountsBeforeScrub = await canvas.getAttribute('data-chart-mounts');
  expect(Number(mountsBeforeScrub)).toBeGreaterThanOrEqual(1);

  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  // Approximate Chart.js plot area left/right bounds inside the canvas on mobile
  const plotLeft = box!.x + 56;
  const plotRight = box!.x + box!.width - 10;
  const yMid = box!.y + box!.height * 0.5;
  const xForSlot = (slot: number) => plotLeft + (slot / 23) * (plotRight - plotLeft);

  // Tap/press at ~2 PM (slot 7): expect ~120 mL (not skewed by 200 mL day-10 feed)
  await page.mouse.move(xForSlot(7), yMid);
  await page.mouse.down();
  await expect(card.locator('.hourly-readout-kicker')).toHaveText(/Around (1|2|3) PM/);
  await expect(card.locator('.hourly-readout-val')).toContainText(/~1(1[5-9]|2[0-5]) mL/);

  // Drag straight across the graph to ~2 AM (slot 19): expect ~80 mL without remounting chart
  await page.mouse.move(xForSlot(19), yMid, { steps: 12 });
  await page.mouse.up();
  await expect(card.locator('.hourly-readout-kicker')).toHaveText(/Around (1|2|3) AM/);
  await expect(card.locator('.hourly-readout-val')).toContainText(/~(7[5-9]|8[0-5]) mL/);

  // Crucial regression (#9): scrubbing NEVER destroys/re-mounts the Chart.js canvas
  await expect(canvas).toHaveAttribute('data-chart-mounts', mountsBeforeScrub!);

  // Reset button jumps back to current local hour
  await card.getByRole('button', { name: /Back to now/ }).click();
  await expect(card.getByText('Now', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('keeps chart Y-axes and legend fixed while horizontally scrolling across 10+ days', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Seed 10 days of feeds so 14D view overflows 390px mobile width
  for (let d = 0; d < 10; d++) {
    const dayStr = dayKeyChicago(d);
    const res = await page.request.post('/api/feeds', {
      data: {
        startedAt: `${dayStr}T12:00:00-06:00`,
        cycleDate: dayStr,
        bottleMl: 120,
        notFinishedMl: 10,
      },
    });
    expect(res.ok()).toBe(true);
  }

  await page.goto('/');
  await page.getByRole('button', { name: '14D' }).click();

  const frame = page.locator('.chart-scroll-frame').first();
  const scrollWrap = frame.locator('.chart-scroll');
  const leftAxis = frame.locator('.chart-axis-overlay.is-left');
  const rightAxis = frame.locator('.chart-axis-overlay.is-right');
  const fixedLegend = page.locator('.chart-fixed-legend').first();

  await expect(leftAxis).toBeVisible();
  await expect(rightAxis).toBeVisible();
  await expect(fixedLegend).toBeVisible();

  const frameBoxBefore = await frame.boundingBox();
  const leftBoxBefore = await leftAxis.boundingBox();
  expect(frameBoxBefore).not.toBeNull();
  expect(leftBoxBefore).not.toBeNull();

  // Scroll all the way left and verify left Y-axis stays pinned to the frame edge
  await scrollWrap.evaluate((el) => {
    el.scrollLeft = 0;
  });
  const leftBoxAfter = await leftAxis.boundingBox();
  expect(leftBoxAfter).not.toBeNull();
  expect(Math.abs(leftBoxAfter!.x - frameBoxBefore!.x)).toBeLessThan(2);
  expect(Math.abs(leftBoxAfter!.x - leftBoxBefore!.x)).toBeLessThan(2);
  expect(errors).toEqual([]);
});
