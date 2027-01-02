import { expect, test } from '@playwright/test';
import { dayKeyChicago, resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('dashboard loads cleanly at mobile width without dream-feed column', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Siena Feeding Overview' })).toBeVisible();
  await expect(page.getByText("Today's Intake", { exact: true })).toBeVisible();
  await expect(page.getByText('Next Feed', { exact: true })).toBeVisible();
  await expect(page.getByText('3-Day Avg Intake')).toBeVisible();
  await expect(page.getByText('Latest Day % Held Down')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '9A–12A' })).toHaveCount(0);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('persists unit toggle, dark theme, and weight updates to Postgres', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'oz', exact: true }).click();
  await expect(page.getByText('0.0 oz').first()).toBeVisible();

  await page.getByRole('button', { name: 'Toggle color theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: /4624 g/ }).click();
  await page.getByLabel('Weight in grams').fill('4700');
  await page.getByRole('button', { name: 'Save Weight' }).click();
  await expect(page.getByRole('button', { name: /4700 g/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /4700 g/ })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('stacks fortification bonus on constant 2-2.5 oz/lb goal bar without toggles', async ({ page }) => {
  const now = Date.now();
  // Seed a mixed day inside the current 7 AM cycle: 100 mL @ 20 kcal/oz followed by 100 mL @ 22 kcal/oz
  const r1 = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 15 * 60 * 1000).toISOString(),
      bottleMl: 100,
      notFinishedMl: 0,
      leftoverAction: 'discarded',
      fortificationKcal: 20,
    },
  });
  expect(r1.ok()).toBe(true);
  const r2 = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      bottleMl: 100,
      notFinishedMl: 0,
      leftoverAction: 'discarded',
      fortificationKcal: 22,
    },
  });
  expect(r2.ok()).toBe(true);

  await page.goto('/');
  // Toggles and Lurie marker are removed; single stacked bar uses weight-based 2–2.5 oz/lb baseline
  await expect(page.getByRole('group', { name: 'Today pace view' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Daily intake chart unit' })).toHaveCount(0);
  await expect(page.getByText(/Lurie/)).toHaveCount(0);

  await expect(page.locator('.kpi-hero-value')).toHaveText('200 mL');
  await expect(page.locator('.kpi-hero-adjusted')).toBeVisible();
  await expect(page.locator('.kpi-hero-adjusted')).toContainText('210 mL');
  await expect(page.locator('.kpi-hero-adjusted')).toContainText('adj (20 cal eq)');
  await expect(page.locator('.kpi-cal-marker.is-clock')).toHaveCount(0);
  await expect(page.getByText(/612–765 mL/).first()).toBeVisible();
  await expect(page.getByText(/414–517 kcal/).first()).toBeVisible();
  await expect(page.locator('.kpi-cal-bonus')).toBeVisible();
  await expect(page.getByText(/Fort\. bonus:/)).toBeVisible();
  await expect(page.getByText(/\+10 mL eq/)).toBeVisible();
  await expect(page.getByText(/21\.0 kcal\/oz avg \(20 & 22\)/)).toBeVisible();
  await expect(page.locator('.kpi-hero-goal-sub')).toContainText(/actual @ 21 cal reaches min/);
  await expect(page.locator('.kpi-need-val')).toContainText(/@ 21 cal/);
  await expect(page.locator('#next-feed-card .next-feed-meta')).toContainText(/left to min/);

  // Toggle to oz and confirm both primary Fluid Digested and adjusted volume convert cleanly
  await page.getByRole('button', { name: 'oz', exact: true }).click();
  await expect(page.locator('.kpi-hero-value')).toHaveText('6.7 oz');
  await expect(page.locator('.kpi-hero-adjusted')).toContainText('7.0 oz');
  await expect(page.locator('.kpi-hero-adjusted')).toContainText('adj (20 cal eq)');
});

test('shows Room to Daily Max without duplicate Daily Min Reached copy once daily goal is met', async ({ page }) => {
  const now = Date.now();
  const r = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 10 * 60 * 1000).toISOString(),
      bottleMl: 620,
      notFinishedMl: 0,
      leftoverAction: 'discarded',
      fortificationKcal: 20,
    },
  });
  expect(r.ok()).toBe(true);

  await page.goto('/');
  const hero = page.locator('.kpi-hero');
  await expect(hero.locator('.kpi-need-kicker')).toHaveText('Room to Daily Max');
  await expect(hero.getByText('Daily Min Reached')).toHaveCount(0);
  await expect(hero.locator('.kpi-need-sub')).toContainText(/Min 612 mL \(414 kcal\) met/);
});

test('hides discarded and past carry-over chips on feed rows while keeping active pending chip', async ({ page }) => {
  const now = Date.now();
  // 1. Feed with discarded leftovers
  const rDiscarded = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 20 * 60 * 1000).toISOString(),
      bottleMl: 100,
      notFinishedMl: 15,
      leftoverAction: 'discarded',
    },
  });
  expect(rDiscarded.ok()).toBe(true);

  // 2. Completed historical carry-over chain (20 mL carried over -> consumed by child)
  const rParent = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 15 * 60 * 1000).toISOString(),
      bottleMl: 100,
      notFinishedMl: 20,
      leftoverAction: 'carry_over',
    },
  });
  expect(rParent.ok()).toBe(true);
  const { feed: parent } = (await rParent.json()) as { feed: { id: string } };

  const rChild = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 10 * 60 * 1000).toISOString(),
      bottleMl: 60,
      notFinishedMl: 0,
      usedCarryover: true,
      carryoverUsedMl: 20,
      parentFeedId: parent.id,
    },
  });
  expect(rChild.ok()).toBe(true);

  // 3. New pending carry-over bottle (latest feed)
  const rPending = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      bottleMl: 100,
      notFinishedMl: 25,
      leftoverAction: 'carry_over',
    },
  });
  expect(rPending.ok()).toBe(true);

  await page.goto('/');
  const todayCard = page.locator('.today-feeds-card');
  await expect(todayCard).toBeVisible();

  // Hidden chips: past discarded, unused (discarded), and consumed carry-over
  await expect(todayCard.getByText(/discarded/i)).toHaveCount(0);
  await expect(todayCard.getByText('20 mL carry over')).toHaveCount(0);

  // Active pending carry-over chip and chain metadata remain visible
  await expect(todayCard.getByText('25 mL carryover · pending')).toBeVisible();
  await expect(todayCard.getByText(/incl\. 20 mL carryover/)).toBeVisible();
  await expect(todayCard.getByText('140 mL combined')).toBeVisible();
});

test('tracks daily weights on the WHO growth chart and updates intake goals', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/');
  const growthCard = page.locator('#growth-chart-card');
  await expect(growthCard.getByRole('heading', { name: 'Weight & Growth' })).toBeVisible();
  const growthCanvas = growthCard.getByRole('img', { name: 'WHO Girls Weight-for-Age growth chart' });
  await expect(growthCanvas).toBeVisible();
  await expect(growthCard.getByText('4,624 g').first()).toBeVisible();
  await expect(growthCard.getByTestId('growth-y-unit')).toHaveText('kg');

  // Mobile 390px: chart plot area should use nearly full card/screen width with zero page overflow
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      growthCanvas.evaluate((el) => {
        const plotW = Number(el.getAttribute('data-plot-width') || 0);
        const canvasW = Math.round(el.getBoundingClientRect().width);
        const docScroll = document.documentElement.scrollWidth;
        return {
          ok: plotW >= 275 && canvasW > 0 && plotW / canvasW >= 0.8 && docScroll === 390,
          plotW,
          canvasW,
          docScroll,
        };
      })
    )
    .toMatchObject({ ok: true });

  // Backfill an earlier clinic weigh-in — should NOT overwrite latest weight
  await growthCard.getByRole('button', { name: '+ Log Weight' }).click();
  await growthCard.getByLabel('Log weight in grams').fill('4450');
  await growthCard.getByLabel('Weigh-in date').fill('2026-12-12');
  await growthCard.getByRole('button', { name: 'Doctor / Clinic' }).click();
  await growthCard.getByLabel('Weight note').fill('2-mo checkup');
  await growthCard.getByRole('button', { name: 'Save Weigh-in' }).click();

  await expect(growthCard.getByText('2-mo checkup')).toBeVisible();
  await expect(growthCard.getByText('Clinic')).toBeVisible();
  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('4,624 g');

  // Log a newer weight in lb & oz (11 lb 0 oz = 4990 g) using the unified header unit toggle
  await growthCard.getByRole('button', { name: '+ Log Weight' }).click();
  await expect(growthCard.getByRole('group', { name: 'Weight input unit' })).toHaveCount(0);
  await growthCard.getByRole('group', { name: 'Weight display unit' }).getByRole('button', { name: 'lb' }).click();
  await growthCard.getByLabel('Weight pounds').fill('11');
  await growthCard.getByLabel('Weight ounces').fill('0');
  await expect(growthCard.locator('.growth-goal-preview')).toContainText('4,990 g');
  await expect(growthCard.locator('.growth-goal-preview')).toContainText('660–825 mL');
  await growthCard.getByRole('button', { name: 'Save Weigh-in' }).click();

  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('11 lb 0.0 oz');
  await expect(growthCard.getByText(/g\/day/)).toBeVisible();
  await expect(growthCard.getByText(/%ile/)).toBeVisible();

  // Hero weight pill and daily intake goals updated automatically
  await expect(page.getByRole('button', { name: /4990 g/ })).toBeVisible();
  await expect(page.getByText(/660–825 mL/).first()).toBeVisible();
  await expect(page.getByText(/446–558 kcal/).first()).toBeVisible();

  // Toggle 0–6m range cleanly in lb mode, then switch back to g and edit Dec 12 inline
  await growthCard.getByRole('group', { name: 'Growth chart age range' }).getByRole('button', { name: '0–6m' }).click();
  await expect(growthCard.getByTestId('growth-y-unit')).toHaveText('lb');
  await growthCard.getByRole('group', { name: 'Weight display unit' }).getByRole('button', { name: 'g' }).click();
  await expect(growthCard.getByTestId('growth-y-unit')).toHaveText('kg');
  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('4,990 g');

  // Deep interactive zoom: + shrinks both x and y spans, reveals Reset, and Reset restores base view
  const readBounds = () =>
    growthCanvas.evaluate((el) => ({
      xSpan: Number(el.getAttribute('data-x-max')) - Number(el.getAttribute('data-x-min')),
      ySpan: Number(el.getAttribute('data-y-max')) - Number(el.getAttribute('data-y-min')),
    }));
  const baseBounds = await readBounds();
  const zoomInBtn = growthCard.getByRole('button', { name: 'Zoom in' });
  await expect(growthCard.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  await zoomInBtn.click();
  const zoom1Bounds = await readBounds();
  expect(zoom1Bounds.xSpan).toBeLessThan(baseBounds.xSpan * 0.85);
  expect(zoom1Bounds.ySpan).toBeLessThan(baseBounds.ySpan * 0.85);
  await expect(growthCard.getByRole('button', { name: 'Reset' })).toBeVisible();
  await zoomInBtn.click();
  await zoomInBtn.click();
  const zoom3Bounds = await readBounds();
  expect(zoom3Bounds.xSpan).toBeLessThan(zoom1Bounds.xSpan * 0.6);
  expect(zoom3Bounds.ySpan).toBeLessThan(zoom1Bounds.ySpan * 0.6);
  await growthCard.getByRole('button', { name: 'Reset' }).click();
  await expect(growthCard.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  const resetBounds = await readBounds();
  expect(Math.abs(resetBounds.xSpan - baseBounds.xSpan)).toBeLessThan(0.05);
  expect(Math.abs(resetBounds.ySpan - baseBounds.ySpan)).toBeLessThan(0.05);
  await growthCard.getByRole('button', { name: 'Edit weigh-in on Dec 12' }).click();
  const dec12Item = growthCard.locator('.growth-history-item', { hasText: 'Dec 12' });
  await expect(dec12Item.locator('form.growth-logger')).toBeVisible();
  await expect(dec12Item.getByText('Edit Weigh-in')).toBeVisible();
  await expect(growthCard.locator(':scope > form.growth-logger')).toHaveCount(0);
  await dec12Item.getByLabel('Log weight in grams').fill('4500');
  await dec12Item.getByLabel('Weight note').fill('2-mo clinic visit');
  await dec12Item.getByRole('button', { name: 'Save Changes' }).click();
  await expect(growthCard.getByText('4,500 g').first()).toBeVisible();
  await expect(growthCard.getByText('2-mo clinic visit')).toBeVisible();

  await page.reload();
  await expect(growthCard.getByText('Weigh-in History (3)')).toBeVisible();
  await expect(growthCard.getByText('4,500 g').first()).toBeVisible();
  await expect(growthCard.getByText('2-mo clinic visit')).toBeVisible();

  // Edit the latest weigh-in inline and confirm Hero weight pill updates automatically
  const latestItem = growthCard.locator('.growth-history-item').first();
  await latestItem.getByRole('button', { name: /^Edit weigh-in on/ }).click();
  await latestItem.getByLabel('Log weight in grams').fill('5050');
  await latestItem.getByRole('button', { name: 'Save Changes' }).click();
  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('5,050 g');
  await expect(page.getByRole('button', { name: /5050 g/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('fits Daily Feeding Summary columns and expanded Edit/Delete buttons within 390px mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const res = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      bottleMl: 120,
      notFinishedMl: 20,
      leftoverAction: 'discarded',
      emesisMl: 10,
    },
  });
  expect(res.ok()).toBe(true);

  await page.goto('/');
  const tableScroll = page.locator('.table-scroll');
  await expect(tableScroll).toBeVisible();

  const overflowCheck = await tableScroll.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(overflowCheck.scrollWidth).toBeLessThanOrEqual(overflowCheck.clientWidth + 1);

  for (const label of ['Date', 'Feeds', 'Digested', 'Emesis', 'kcal']) {
    const header = page.getByRole('columnheader', { name: label });
    await expect(header).toBeVisible();
    const box = await header.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }

  await page.locator('.summary-table tbody tr.is-expandable').first().click();
  const expanded = page.locator('.expanded-day-cell');
  await expect(expanded).toBeVisible();

  for (const name of ['Edit', 'Delete']) {
    const btn = expanded.getByRole('button', { name: new RegExp(`^${name} feed at`) }).first();
    await expect(btn).toBeVisible();
    const box = await btn.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
});

test('predicts next feed timing, suggests +1 oz when bottles are finished, and pre-fills Log Feed', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const chicagoHourNow = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      hour12: false,
      hour: '2-digit',
    }).format(new Date())
  ) % 24;

  // Seed 3 prior days where she finished 120 mL bottles across the upcoming hours (every 3h so ±1.5h matches any targetHour!)
  for (let d = 1; d <= 3; d++) {
    const dayStr = dayKeyChicago(d);
    for (const h of [0, 3, 6, 9, 12, 15, 18, 21]) {
      const hh = String(h).padStart(2, '0');
      const r = await page.request.post('/api/feeds', {
        data: {
          startedAt: `${dayStr}T${hh}:00:00-06:00`,
          cycleDate: dayStr,
          bottleMl: 120,
          notFinishedMl: 0,
        },
      });
      expect(r.ok()).toBe(true);
    }
  }

  // Seed 1 feed ~2 hours ago so Next Feed sits cleanly ahead in the schedule
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const rLatest = await page.request.post('/api/feeds', {
    data: {
      startedAt: twoHoursAgo.toISOString(),
      bottleMl: 120,
      notFinishedMl: 0,
    },
  });
  expect(rLatest.ok()).toBe(true);
  // Keep unused variable quiet
  expect(chicagoHourNow).toBeGreaterThanOrEqual(0);

  await page.goto('/');
  const card = page.locator('#next-feed-card');
  await expect(card).toBeVisible();
  await expect(card.getByText('Next Feed', { exact: true })).toBeVisible();

  // Finish-rate +1 oz suggestion renders because she finished 100% of nearby 120 mL bottles
  const extraChip = card.getByRole('button', { name: /\+1 oz \(/ });
  await expect(extraChip).toBeVisible();
  await expect(card.getByText(/Usually finishes ~/)).toBeVisible();

  // Tap +1 oz chip -> bottle increases by 30 mL (dynamic for any hour/evening feed target), then tap +5
  const extraLabel = (await extraChip.textContent()) ?? '';
  const extraMatch = extraLabel.match(/\((\d+)\s*mL\)/);
  expect(extraMatch, `expected +1 oz button target in "${extraLabel}"`).not.toBeNull();
  const extraMl = Number(extraMatch![1]);
  const bumpedMl = extraMl + 5;
  await extraChip.click();
  await expect(card.locator('.next-feed-vol-val')).toHaveText(`${extraMl} mL`);
  await card.getByRole('button', { name: 'Increase suggested bottle by 5 ml' }).click();
  await expect(card.locator('.next-feed-vol-val')).toHaveText(`${bumpedMl} mL`);

  // Tap Log <bumpedMl> mL -> navigates to /#/log pre-filled with bumpedMl and removed feed timer stays absent
  await card.getByRole('button', { name: new RegExp(`Log ${bumpedMl} mL`) }).click();
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();
  await expect(page.locator('#input-bottle-ml')).toHaveValue(String(bumpedMl));
  await expect(page.getByText(`Suggested ${bumpedMl} mL`)).toBeVisible();
  await expect(page.getByLabel('Feed start timer')).toHaveCount(0);
  await expect(page.getByText('Starting a feed?')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('renders cached dashboard immediately on reopen and shows refreshing indicator', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const res = await page.request.post('/api/feeds', {
    data: {
      startedAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
      bottleMl: 115,
      notFinishedMl: 0,
      note: 'Cached snapshot feed',
    },
  });
  expect(res.ok()).toBe(true);

  // First load populates localStorage cache
  await page.goto('/');
  await expect(page.getByText('Cached snapshot feed')).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();

  // Delay the refresh call on reopen to verify instant cached render + visible Refreshing indicator
  await page.route('**/api/feeds?days=all', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 650));
    await route.continue();
  });

  await page.reload();
  // Cached feed should appear IMMEDIATELY without blank loading card while refreshing indicator shows
  await expect(page.getByText('Cached snapshot feed')).toBeVisible();
  await expect(page.getByText('Refreshing latest data…')).toBeVisible();
  await expect(page.getByText('Refreshing…')).toBeVisible();

  // Once the delayed response resolves, Live returns and the refreshing strip disappears
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await expect(page.getByText('Refreshing latest data…')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('toggles Hungry now mode in NextFeedCard with waste-conscious early bottle and full override', async ({ page }) => {
  const ninetyMinAgo = new Date(Date.now() - 90 * 60 * 1000);
  const r = await page.request.post('/api/feeds', {
    data: {
      startedAt: ninetyMinAgo.toISOString(),
      bottleMl: 120,
      notFinishedMl: 0,
    },
  });
  expect(r.ok()).toBe(true);

  await page.goto('/');
  const card = page.locator('#next-feed-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('group', { name: 'Feed timing mode' })).toBeVisible();

  await card.getByRole('button', { name: 'Hungry now' }).click();
  await expect(card.getByText('Feed now')).toBeVisible();
  await expect(card.getByText('Early pour (less waste)')).toBeVisible();
  await expect(card.locator('.next-feed-meta')).toContainText(/mL left to max/);
  await expect(page.getByText(/Lurie/)).toHaveCount(0);

  // Full bottle override switches bottle size up, then Log Early pre-fills Log Feed
  const fullOverrideBtn = card.getByRole('button', { name: /Full bottle \(/ });
  await expect(fullOverrideBtn).toBeVisible();
  await fullOverrideBtn.click();
  await expect(card.getByRole('button', { name: /Using full \(/ })).toBeVisible();
  await card.getByRole('button', { name: /Log Early \(/ }).click();
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();
});
