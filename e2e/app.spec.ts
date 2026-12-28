import { expect, test } from '@playwright/test';
import pg from 'pg';

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://siena_po_app:localdev@127.0.0.1:5432/siena_po';

async function resetDb() {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT id FROM children WHERE slug = $1 LIMIT 1', ['siena']);
    if (!res.rows[0]) {
      throw new Error('Seeded child "siena" missing. Run Flyway migrations before E2E tests.');
    }
    const childId = String(res.rows[0].id);

    await client.query('DELETE FROM feeds WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM app_issues');
    await client.query('DELETE FROM dismissed_warnings WHERE child_id = $1', [childId]);
    await client.query('DELETE FROM weight_logs WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO weight_logs (child_id, measured_at, weight_grams, source, note)
       VALUES ($1, '2026-12-19T12:00:00Z'::TIMESTAMPTZ, 4624, 'home_scale', 'E2E baseline')`,
      [childId]
    );
    await client.query('DELETE FROM bottle_tares WHERE child_id = $1', [childId]);
    await client.query(
      `INSERT INTO bottle_tares (child_id, label, tare_grams, sort_order)
       VALUES ($1, 'Glass', 160.00, 1), ($1, 'Plastic', 54.54, 2)`,
      [childId]
    );
    await client.query(
      `UPDATE children
       SET nicu_daily_goal_ml = 800,
           overnight_feeds_planned = 2,
           default_bottle_ml = 100,
           default_leftover_action = 'discarded',
           default_fortification_kcal = 20,
           default_bottle_type = 'Wide',
           default_nipple_type = 'P'
       WHERE id = $1`,
      [childId]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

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
  await expect(page.getByText("Today's Intake (7 AM Cycle)")).toBeVisible();
  await expect(page.getByText('Next Feed', { exact: true })).toBeVisible();
  await expect(page.getByText('3-Day Avg Intake')).toBeVisible();
  await expect(page.getByText('Latest Day % Held Down')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: '9A–12A' })).toHaveCount(0);
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('logs a feed in Postgres and persists on Dashboard reload', async ({ page }) => {
  await page.goto('/#/log');
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();

  await page.locator('#input-bottle-ml').fill('105');
  await page.locator('#input-not-finished').fill('10');
  await page.getByRole('button', { name: 'Tubed', exact: true }).click();
  await page.getByLabel(/Emesis/).fill('5');
  await page.getByRole('button', { name: /Additions & note/ }).click();
  await page.getByLabel('Note').fill('E2E test feed');

  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.getByRole('link', { name: /View Dashboard/ }).click();
  await expect(page.getByText('100 mL digested', { exact: true })).toBeVisible();
  await expect(page.getByText('E2E test feed')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Daily Intake vs Goal chart' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Emesis and % Held Down chart' })).toBeVisible();

  await page.reload();
  await expect(page.getByText('100 mL digested', { exact: true })).toBeVisible();
  await expect(page.getByText('E2E test feed')).toBeVisible();

  // Open collapsible Archival & Care Team Analysis drawer and verify all 5 tools render
  await page.getByText('Archival & Care Team Analysis').click();
  await expect(page.getByRole('heading', { name: 'Trial Decision Dials' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Fortification Impact/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: '%PO Ranges by Day' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Emesis by Feed Window' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bottle & Nipple Comparison' })).toBeVisible();
});

test('handles carry-over bottle flow and clears 2-hour expiry banner', async ({ page }) => {
  // Log feed 1 with 25 mL left carried over
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('100');
  await page.locator('#input-not-finished').fill('25');
  await page.getByRole('button', { name: 'Carry Over', exact: true }).click();
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  // Dashboard shows 2-hour carry-over banner
  await page.goto('/');
  await expect(page.getByLabel('Carry-over milk expiration')).toBeVisible();
  await expect(page.getByText(/25 mL carryover/)).toBeVisible();

  // Log continuation feed opting into carry-over + 40 mL fresh milk
  await page.goto('/#/log');
  await page.getByRole('button', { name: /\+ Use 25 mL carryover/ }).click();
  await page.getByLabel(/Fresh Milk Added/).fill('40');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  // Banner clears and continuation feed renders with combined total
  await page.goto('/');
  await expect(page.getByLabel('Carry-over milk expiration')).toHaveCount(0);
  await expect(page.getByText(/incl\. 25 mL carryover/)).toBeVisible();
});

test('edits, soft-deletes, and restores a feed via Undo toast', async ({ page }) => {
  await page.goto('/#/log');
  await page.getByLabel(/Amount in Bottle/).fill('90');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: /^Edit feed at/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Edit Feed' })).toBeVisible();
  await page.getByLabel('Note').fill('Updated via modal');
  await page.getByLabel('Emesis (mL)').fill('10');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit Feed' })).toBeHidden();

  await expect(page.getByText('Updated via modal')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Updated via modal')).toBeVisible();

  await page.getByRole('button', { name: /^Delete feed at/ }).first().click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.getByText('No feeds logged yet for this 7 AM cycle.')).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Updated via modal')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Updated via modal')).toBeVisible();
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

test('reports an issue from the footer and manages it on /backlog', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Report an issue' }).click();

  const dialog = page.getByRole('dialog', { name: 'Report an issue' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'UI / Polish' }).click();
  await dialog.getByLabel('What happened?').fill('Make chart legend easier to tap');
  await dialog.getByLabel('Details (optional)').fill('Feels cramped on iPhone Safari');
  await dialog.getByRole('button', { name: 'Save to Backlog' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText('Saved to backlog')).toBeVisible();
  await page.locator('.undo-toast').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('Saved to backlog')).toBeHidden();

  await page.goto('/backlog');
  await expect(page.getByRole('heading', { name: 'Issue Backlog' })).toBeVisible();
  await expect(page.getByText('Make chart legend easier to tap')).toBeVisible();
  await expect(page.getByText('Feels cramped on iPhone Safari')).toBeVisible();
  const tags = page.locator('.web-feed-tags');
  await expect(tags.getByText('UI / Polish', { exact: true })).toBeVisible();
  await expect(tags.getByText('New', { exact: true })).toBeVisible();

  // Regression check (#7): All tab shows active issues
  await page.getByRole('button', { name: /All \(1\)/ }).click();
  await expect(page.getByText('Make chart legend easier to tap')).toBeVisible();
  await page.getByRole('button', { name: /Active \(1\)/ }).click();

  const statusSelect = page.getByLabel('Status for Make chart legend easier to tap');
  await statusSelect.selectOption('in_flight');
  await expect(tags.getByText('In-Flight', { exact: true })).toBeVisible();

  await statusSelect.selectOption('pushed');
  await expect(tags.getByText('Pushed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Verify ✓' }).click();

  // Regression check (#7): All tab also shows verified issues
  await page.getByRole('button', { name: /All \(1\)/ }).click();
  await expect(page.getByText('Make chart legend easier to tap')).toBeVisible();

  await page.getByRole('button', { name: /Verified \(1\)/ }).click();
  await expect(page.getByText('Make chart legend easier to tap')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: /Verified \(1\)/ }).click();
  await expect(page.getByText('Make chart legend easier to tap')).toBeVisible();

  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No verified issues yet.')).toBeVisible();
});

test('shows resolved time preview, preserves entered scale weight, and wraps charts in horizontal scroller', async ({ page }) => {
  await page.goto('/#/log');
  await expect(page.locator('.log-time-preview')).toContainText(/auto · \d{1,2}:\d{2}\s[AP]M/);
  await page.getByRole('button', { name: '30m', exact: true }).click();
  await expect(page.locator('.log-time-preview')).toContainText(/\d{1,2}:\d{2}\s[AP]M \(30m ago\)/);

  // First-class Glass/Plastic selector + 1-click bottle weight on BOTH fields
  const materialGroup = page.getByRole('group', { name: 'Bottle material' });
  await expect(materialGroup.getByRole('button', { name: /Glass · 160g/ })).toBeVisible();
  await expect(materialGroup.getByRole('button', { name: /Plastic · 54.54g/ })).toBeVisible();

  const bottleInput = page.locator('#input-bottle-ml');
  await bottleInput.fill('280');
  await page.getByRole('button', { name: 'Include bottle weight in Amount in Bottle' }).click();
  await expect(bottleInput).toHaveValue('280');
  await expect(page.getByText('280g − 160g = 120 mL milk')).toBeVisible();

  // Typing 178 before toggling leftover bottle weight preserves 178 and toggling off/on retains it
  const nfInput = page.locator('#input-not-finished');
  await nfInput.fill('178');
  await page.getByRole('button', { name: 'Include bottle weight in Amount Not Finished' }).click();
  await expect(nfInput).toHaveValue('178');
  await expect(page.getByText('178g − 160g = 18 mL left')).toBeVisible();
  await page.getByRole('button', { name: 'Include bottle weight in Amount Not Finished' }).click();
  await expect(nfInput).toHaveValue('18');
  await page.getByRole('button', { name: 'Include bottle weight in Amount Not Finished' }).click();
  await expect(nfInput).toHaveValue('178');

  // Switching bottle material recalculates both fields live
  await materialGroup.getByRole('button', { name: /Plastic/ }).click();
  await expect(page.getByText('280g − 54.54g = 225.5 mL milk')).toBeVisible();
  await expect(page.getByText('178g − 54.54g = 123.5 mL left')).toBeVisible();
  await materialGroup.getByRole('button', { name: /Glass/ }).click();

  // Log the feed (120 mL - 18 mL = 102 mL digested) and confirm Dashboard renders scroller
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();
  await page.getByRole('link', { name: /View Dashboard/ }).click();
  await expect(page.getByText('102 mL digested', { exact: true })).toBeVisible();
  const scrollWrap = page.locator('.chart-scroll').first();
  await expect(scrollWrap).toBeVisible();
  await expect(scrollWrap).toHaveCSS('overflow-x', 'auto');
});

test('reorders backlog issues top-down via drag-and-drop and nudge controls', async ({ page }) => {
  for (const title of ['First story', 'Second story', 'Third story']) {
    const res = await page.request.post('/api/issues', { data: { title } });
    expect(res.ok()).toBe(true);
  }

  await page.goto('/#/backlog');
  const titles = page.locator('.backlog-item-title');
  await expect(titles).toHaveText(['First story', 'Second story', 'Third story']);
  await expect(page.locator('.backlog-rank-badge')).toHaveText(['#1', '#2', '#3']);

  // Drag Third story's grip handle above First story
  const handle = page.getByRole('button', { name: 'Drag to reorder Third story' });
  const firstCard = page.locator('.backlog-item', { hasText: 'First story' });
  const handleBox = await handle.boundingBox();
  const firstBox = await firstCard.boundingBox();
  expect(handleBox).not.toBeNull();
  expect(firstBox).not.toBeNull();

  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstBox!.x + 20, firstBox!.y + 10, { steps: 14 });
  await page.mouse.up();

  await expect(titles).toHaveText(['Third story', 'First story', 'Second story']);
  await page.reload();
  await expect(titles).toHaveText(['Third story', 'First story', 'Second story']);

  // Nudge Third story down one slot via quick button
  await page.getByRole('button', { name: 'Move down Third story' }).click();
  await expect(titles).toHaveText(['First story', 'Third story', 'Second story']);
  await page.reload();
  await expect(titles).toHaveText(['First story', 'Third story', 'Second story']);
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

  await expect(page.getByText(/2–2\.5 oz\/lb, max 24–30 oz/)).toBeVisible();
  await expect(page.locator('.kpi-cal-marker.is-clock')).toHaveCount(0);
  await expect(page.getByText(/612–765 mL/).first()).toBeVisible();
  await expect(page.getByText(/414–517 kcal/).first()).toBeVisible();
  await expect(page.locator('.kpi-cal-bonus')).toBeVisible();
  await expect(page.getByText(/Fort\. bonus:/)).toBeVisible();
  await expect(page.getByText(/\+10 mL eq/)).toBeVisible();
  await expect(page.getByText(/21\.0 kcal\/oz avg \(20 & 22\)/)).toBeVisible();
  await expect(page.getByText(/@ 21 cal/)).toBeVisible();
});

test('resets log form to defaults after submit and guards against double submission', async ({ page }) => {
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('105');
  await page.locator('#input-not-finished').fill('15');
  await page.getByLabel(/Emesis/).fill('5');
  await page.getByRole('button', { name: '30m', exact: true }).click();
  await page.getByRole('button', { name: /Additions & note/ }).click();
  await page.getByLabel('Note').fill('First feed note');
  await page.getByRole('button', { name: 'Reflux Meds' }).click();

  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  // Per-feed fields and panels reset back to defaults; submit is locked
  await expect(page.locator('#input-not-finished')).toHaveValue('0');
  await expect(page.locator('#input-emesis')).toHaveValue('');
  await expect(page.getByRole('button', { name: /Additions & note/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Feed Logged ✓' })).toBeDisabled();
  await expect(page.getByText(/Form cleared to defaults\./)).toBeVisible();

  // Tapping Log Another unlocks the button and clears the banner
  await page.getByRole('button', { name: 'Log Another' }).click();
  await expect(page.getByText('Feed logged!')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log Feed' })).toBeEnabled();

  // Re-submitting and editing a field also unlocks submission
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByRole('button', { name: 'Feed Logged ✓' })).toBeDisabled();
  await page.locator('#input-not-finished').fill('5');
  await expect(page.getByRole('button', { name: 'Log Feed' })).toBeEnabled();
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
  await expect(growthCard.getByRole('img', { name: 'WHO Girls Weight-for-Age growth chart' })).toBeVisible();
  await expect(growthCard.getByText('4,624 g').first()).toBeVisible();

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

  // Log a newer weight in lb & oz (11 lb 0 oz = 4990 g) and confirm goal preview + live Hero update
  await growthCard.getByRole('button', { name: '+ Log Weight' }).click();
  await growthCard.getByRole('group', { name: 'Weight input unit' }).getByRole('button', { name: 'lb & oz' }).click();
  await growthCard.getByLabel('Weight pounds').fill('11');
  await growthCard.getByLabel('Weight ounces').fill('0');
  await expect(growthCard.locator('.growth-goal-preview')).toContainText('4,990 g');
  await expect(growthCard.locator('.growth-goal-preview')).toContainText('660–825 mL');
  await growthCard.getByRole('button', { name: 'Save Weigh-in' }).click();

  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('4,990 g');
  await expect(growthCard.getByText(/g\/day/)).toBeVisible();
  await expect(growthCard.getByText(/%ile/)).toBeVisible();

  // Hero weight pill and daily intake goals updated automatically
  await expect(page.getByRole('button', { name: /4990 g/ })).toBeVisible();
  await expect(page.getByText(/660–825 mL/).first()).toBeVisible();
  await expect(page.getByText(/446–558 kcal/).first()).toBeVisible();

  // Toggle lb display and 0–6m range cleanly
  await growthCard.getByRole('group', { name: 'Weight display unit' }).getByRole('button', { name: 'lb' }).click();
  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('11 lb 0.0 oz');
  await growthCard.getByRole('group', { name: 'Growth chart age range' }).getByRole('button', { name: '0–6m' }).click();

  // Switch back to g, edit historical Dec 12 weigh-in, and confirm persistence after reload
  await growthCard.getByRole('group', { name: 'Weight display unit' }).getByRole('button', { name: 'g' }).click();
  await growthCard.getByRole('button', { name: 'Edit weigh-in on Dec 12' }).click();
  await expect(growthCard.getByText('Edit Weigh-in')).toBeVisible();
  await growthCard.getByLabel('Log weight in grams').fill('4500');
  await growthCard.getByLabel('Weight note').fill('2-mo clinic visit');
  await growthCard.getByRole('button', { name: 'Save Changes' }).click();
  await expect(growthCard.getByText('4,500 g').first()).toBeVisible();
  await expect(growthCard.getByText('2-mo clinic visit')).toBeVisible();

  await page.reload();
  await expect(growthCard.getByText('Weigh-in History (3)')).toBeVisible();
  await expect(growthCard.getByText('4,500 g').first()).toBeVisible();
  await expect(growthCard.getByText('2-mo clinic visit')).toBeVisible();

  // Edit the latest weigh-in and confirm Hero weight pill updates automatically
  await growthCard.locator('.growth-history-item').first().getByRole('button', { name: /^Edit weigh-in on/ }).click();
  await growthCard.getByLabel('Log weight in grams').fill('5050');
  await growthCard.getByRole('button', { name: 'Save Changes' }).click();
  await expect(growthCard.locator('.growth-stat-val').first()).toHaveText('5,050 g');
  await expect(page.getByRole('button', { name: /5050 g/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows smooth hourly usual-intake chart for last 7 days with scrubbable time marker', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Helper returning exact UTC ISO string for Chicago local date offset (winter CST = -06:00)
  const dayKeyChicago = (daysAgo: number) => {
    const dt = new Date(Date.now() - daysAgo * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  };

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

test('predicts next feed timing, suggests +1 oz when bottles are finished, and pre-fills Log Feed', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const dayKeyChicago = (daysAgo: number) => {
    const dt = new Date(Date.now() - daysAgo * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
  };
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
  await expect(card.getByText(/Usually finishes bottles around/)).toBeVisible();

  // Tap +1 oz chip -> bottle switches from 135 mL (4.5 oz push target) to 165 mL, then tap +5 -> 170 mL
  await extraChip.click();
  await expect(card.locator('.next-feed-vol-val')).toHaveText('165 mL');
  await card.getByRole('button', { name: 'Increase suggested bottle by 5 ml' }).click();
  await expect(card.locator('.next-feed-vol-val')).toHaveText('170 mL');

  // Tap Log This Feed -> navigates to /#/log pre-filled with 170 mL and removed feed timer stays absent
  await card.getByRole('button', { name: /Log This Feed \(170 mL\)/ }).click();
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();
  await expect(page.locator('#input-bottle-ml')).toHaveValue('170');
  await expect(page.getByText('Suggested 170 mL')).toBeVisible();
  await expect(page.getByLabel('Feed start timer')).toHaveCount(0);
  await expect(page.getByText('Starting a feed?')).toHaveCount(0);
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
    const dt = new Date(Date.now() - d * 86_400_000);
    const dayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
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
