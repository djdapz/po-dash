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

  await page.evaluate(() => document.fonts.ready);
  await canvas.scrollIntoViewIfNeeded();
  const getCanvasOffsetInCard = async () => {
    const [cardBox, canvasBox] = await Promise.all([card.boundingBox(), canvas.boundingBox()]);
    expect(cardBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    return {
      canvasY: canvasBox!.y,
      offset: canvasBox!.y - cardBox!.y,
    };
  };
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const before = await getCanvasOffsetInCard();
  const yBefore = before.canvasY;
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
  const afterPm = await getCanvasOffsetInCard();
  expect(Math.abs(afterPm.canvasY - yBefore)).toBeLessThan(1);
  expect(Math.abs(afterPm.offset - before.offset)).toBeLessThan(1);

  // Drag straight across the graph to ~2 AM (slot 19): expect ~80 mL without remounting chart
  await page.mouse.move(xForSlot(19), yMid, { steps: 12 });
  await page.mouse.up();
  await expect(card.locator('.hourly-readout-kicker')).toHaveText(/Around (1|2|3) AM/);
  await expect(card.locator('.hourly-readout-val')).toContainText(/~(7[5-9]|8[0-5]) mL/);
  const afterAm = await getCanvasOffsetInCard();
  expect(Math.abs(afterAm.canvasY - yBefore)).toBeLessThan(1);
  expect(Math.abs(afterAm.offset - before.offset)).toBeLessThan(1);

  // Crucial regression (#9): scrubbing NEVER destroys/re-mounts the Chart.js canvas
  await expect(canvas).toHaveAttribute('data-chart-mounts', mountsBeforeScrub!);

  // Check an hour with sparse/smoothed copy that is guaranteed not to be "Now"
  // (feeds are seeded at 2 PM = slot 7 and 2 AM = slot 19; slots 10/13/3 and their ±1 neighbors are all sparse)
  const chicagoHour =
    Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        hour: 'numeric',
        hour12: false,
      }).format(new Date())
    ) % 24;
  const currentSlot = (chicagoHour - 7 + 24) % 24;
  const slotDist = (a: number, b: number) => {
    const d = Math.abs(a - b);
    return Math.min(d, 24 - d);
  };
  const sparseSlot = [10, 13, 3].find((s) => slotDist(s, currentSlot) >= 2) ?? 13;

  await page.mouse.move(xForSlot(sparseSlot), yMid);
  await page.mouse.down();
  await page.mouse.up();
  await expect(card.getByText(/Smoothed from neighboring hours/)).toBeVisible();
  const afterSparse = await getCanvasOffsetInCard();
  expect(Math.abs(afterSparse.canvasY - yBefore)).toBeLessThan(1);
  expect(Math.abs(afterSparse.offset - before.offset)).toBeLessThan(1);

  // Reset button jumps back to current local hour without shifting canvas Y
  await card.getByRole('button', { name: /Back to now/ }).click();
  await expect(card.getByText('Now', { exact: true })).toBeVisible();
  const afterReset = await getCanvasOffsetInCard();
  expect(Math.abs(afterReset.canvasY - yBefore)).toBeLessThan(1);
  expect(Math.abs(afterReset.offset - before.offset)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('keeps chart Y-axes and legend fixed while horizontally scrolling across 16+ days', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Seed 16 days of feeds so 7D and 14D both overflow 390px mobile width across all history
  for (let d = 0; d < 16; d++) {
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

  const frame = page.locator('.chart-scroll-frame').first();
  const scrollWrap = frame.locator('.chart-scroll');
  const leftAxis = frame.locator('.chart-axis-fixed.is-left');
  const rightAxis = frame.locator('.chart-axis-fixed.is-right');
  const fixedLegend = page.locator('.chart-fixed-legend').first();

  await expect(leftAxis).toBeVisible();
  await expect(rightAxis).toBeVisible();
  await expect(fixedLegend).toBeVisible();

  // Default 7D mode: still scrolls horizontally across all 16 historical days
  const overflow7d = await scrollWrap.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(overflow7d.scrollWidth).toBeGreaterThan(overflow7d.clientWidth + 40);

  const frameBoxBefore = await frame.boundingBox();
  const leftBoxBefore = await leftAxis.boundingBox();
  const rightBoxBefore = await rightAxis.boundingBox();
  expect(frameBoxBefore).not.toBeNull();
  expect(leftBoxBefore).not.toBeNull();
  expect(rightBoxBefore).not.toBeNull();

  // Scroll all the way left to day 1 and verify both fixed Y-axes stay pinned at exact x
  await scrollWrap.evaluate((el) => {
    el.scrollLeft = 0;
  });
  const scrollLeftAtStart = await scrollWrap.evaluate((el) => el.scrollLeft);
  expect(scrollLeftAtStart).toBe(0);

  const leftBoxAfter = await leftAxis.boundingBox();
  const rightBoxAfter = await rightAxis.boundingBox();
  expect(leftBoxAfter).not.toBeNull();
  expect(rightBoxAfter).not.toBeNull();
  expect(Math.abs(leftBoxAfter!.x - frameBoxBefore!.x)).toBeLessThan(2);
  expect(Math.abs(leftBoxAfter!.x - leftBoxBefore!.x)).toBeLessThan(1);
  expect(Math.abs(rightBoxAfter!.x - rightBoxBefore!.x)).toBeLessThan(1);

  // Switch to 14D: still overflows horizontally on 390px mobile with 16 days
  await page.getByRole('button', { name: '14D' }).click();
  await expect
    .poll(() =>
      scrollWrap.evaluate((el) => el.scrollWidth - el.clientWidth)
    )
    .toBeGreaterThan(20);
  const leftBox14d = await leftAxis.boundingBox();
  const rightBox14d = await rightAxis.boundingBox();
  expect(Math.abs(leftBox14d!.x - leftBoxBefore!.x)).toBeLessThan(2);
  expect(Math.abs(rightBox14d!.x - rightBoxBefore!.x)).toBeLessThan(2);

  // Switch to All: fits all 16 days in viewport without horizontal overflow
  await page.getByRole('button', { name: 'All' }).click();
  await expect
    .poll(() =>
      scrollWrap.evaluate((el) => el.scrollWidth - el.clientWidth)
    )
    .toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('desktop cockpit grid spans cleanly and archival charts fill card width without overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Seed 4 days: 2 unfortified (20 kcal/oz) and 2 fortified (22 kcal/oz with small emesis)
  const seeds = [
    { daysAgo: 3, fortificationKcal: 20, emesisMl: 0 },
    { daysAgo: 2, fortificationKcal: 20, emesisMl: 0 },
    { daysAgo: 1, fortificationKcal: 22, emesisMl: 10 },
    { daysAgo: 0, fortificationKcal: 22, emesisMl: 10 },
  ];
  for (const s of seeds) {
    const dayStr = dayKeyChicago(s.daysAgo);
    const res = await page.request.post('/api/feeds', {
      data: {
        startedAt: `${dayStr}T12:00:00-06:00`,
        cycleDate: dayStr,
        bottleMl: 120,
        notFinishedMl: 0,
        emesisMl: s.emesisMl,
        fortificationKcal: s.fortificationKcal,
      },
    });
    expect(res.ok()).toBe(true);
  }

  // Desktop 1280x800: P0 #7 cockpit grid & P0 #8 archival chart widths
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const rnCard = page.locator('.rn-card');
  const nextFeedCard = page.locator('.next-feed-card');
  const heroCard = page.locator('.kpi-hero');
  await expect(rnCard).toBeVisible();
  await expect(nextFeedCard).toBeVisible();
  await expect(heroCard).toBeVisible();

  const [rnBox, nfBox, heroBox] = await Promise.all([
    rnCard.boundingBox(),
    nextFeedCard.boundingBox(),
    heroCard.boundingBox(),
  ]);
  expect(rnBox).not.toBeNull();
  expect(nfBox).not.toBeNull();
  expect(heroBox).not.toBeNull();

  // RightNowCard and NextFeedCard sit side-by-side at equal top Y; Hero spans full cockpit width
  expect(Math.abs(rnBox!.y - nfBox!.y)).toBeLessThan(4);
  expect(nfBox!.x).toBeGreaterThan(rnBox!.x + rnBox!.width - 2);
  expect(heroBox!.width).toBeGreaterThanOrEqual(rnBox!.width + nfBox!.width - 2);

  // Fluid Digested and Calories stay side-by-side on the same row with visible vertical divider
  const stats = heroCard.locator('.kpi-hero-numbers .kpi-hero-stat');
  await expect(stats).toHaveCount(2);
  const [stat0Box, stat1Box, dividerBox] = await Promise.all([
    stats.nth(0).boundingBox(),
    stats.nth(1).boundingBox(),
    heroCard.locator('.kpi-hero-divider').boundingBox(),
  ]);
  expect(stat0Box).not.toBeNull();
  expect(stat1Box).not.toBeNull();
  expect(dividerBox).not.toBeNull();
  expect(stat1Box!.x).toBeGreaterThan(stat0Box!.x + stat0Box!.width - 2);
  expect(dividerBox!.height).toBeGreaterThan(10);

  // Expand Archival & Care Team Analysis and verify chart canvases fill card width (>= 80%)
  await page.getByText('Archival & Care Team Analysis').click();
  for (const label of ['Fortification comparison chart', '%PO Ranges by Day chart']) {
    const canvas = page.getByRole('img', { name: label });
    await expect(canvas).toBeVisible();
    await canvas.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        canvas.evaluate((el) => {
          const card = el.closest('.card');
          if (!card) return 0;
          const canvasW = el.getBoundingClientRect().width;
          const cardW = card.getBoundingClientRect().width;
          return cardW > 0 ? canvasW / cardW : 0;
        })
      )
      .toBeGreaterThanOrEqual(0.8);
  }

  // Mobile 390x844: HeroIntakeCard and resized charts settle with zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(heroCard).toBeVisible();
  await expect
    .poll(() =>
      heroCard.evaluate((el) => ({
        heroOverflow: el.scrollWidth - el.clientWidth,
        docScroll: document.documentElement.scrollWidth,
      }))
    )
    .toEqual({ heroOverflow: 0, docScroll: 390 });
  expect(errors).toEqual([]);
});
