import { expect, test } from '@playwright/test';
import { resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('logs a feed in Postgres and persists on Dashboard reload', async ({ page }) => {
  await page.goto('/#/log');
  await expect(page.getByRole('heading', { name: 'Log Feed' })).toBeVisible();

  await page.locator('#input-bottle-ml').fill('105');
  await page.locator('#input-not-finished').fill('10');
  await page.getByRole('button', { name: /Current Settings/ }).click();
  await page.getByRole('button', { name: 'Tubed', exact: true }).first().click();
  await page.getByLabel(/Emesis/).fill('5');
  await page.getByRole('button', { name: /Additions & note/ }).click();
  await page.getByLabel('Note').fill('E2E test feed');

  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.getByRole('link', { name: /View Dashboard/ }).click();
  await expect(page.getByLabel("Today's schedule").getByText('100 mL', { exact: true })).toBeVisible();
  await expect(page.getByText('E2E test feed')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Daily Intake vs Goal chart' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Emesis and % Held Down chart' })).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Today's schedule").getByText('100 mL', { exact: true })).toBeVisible();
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
  // Log feed 1 with 25 mL left — Keep (2h) is selected by default
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('100');
  await page.locator('#input-not-finished').fill('25');
  await expect(page.getByRole('button', { name: 'Keep (2h)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  // Dashboard shows 2-hour carry-over banner
  await page.goto('/');
  const banner = page.getByLabel('Carry-over milk expiration');
  await expect(banner).toBeVisible();
  await expect(banner.getByText(/25 mL carryover/)).toBeVisible();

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

test('supports 2-tap Finished action on Dashboard carryover banner', async ({ page }) => {
  // Log feed with 25 mL carryover
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('100');
  await page.locator('#input-not-finished').fill('25');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  // Tap 1 opens inline confirm tray; Tap 2 logs continuation feed and clears banner
  await page.goto('/');
  const banner = page.getByLabel('Carry-over milk expiration');
  await expect(banner).toBeVisible();
  await expect(banner.locator('.carryover-expiry-headline')).toHaveText('25 mL carryover');
  await expect(banner.locator('.carryover-expiry-sub')).toContainText(/Good until /);
  await banner.getByRole('button', { name: '✓ Finished 25 mL' }).click();
  await expect(banner.getByText('Polished off all 25 mL?')).toBeVisible();
  await expect(banner.locator('.carryover-seg-label', { hasText: 'When' })).toBeVisible();
  await expect(banner.getByRole('button', { name: 'None', exact: true })).toBeVisible();
  await expect(banner.getByRole('button', { name: '+5 mL', exact: true })).toBeVisible();
  await expect(banner.getByRole('button', { name: '+10 mL', exact: true })).toBeVisible();
  await expect(banner.getByRole('button', { name: '+15 mL', exact: true })).toBeVisible();
  await banner.getByRole('button', { name: 'Confirm · Log 25 mL' }).click();
  await expect(page.getByLabel('Carry-over milk expiration')).toHaveCount(0);
  await expect(page.getByText('100 mL combined', { exact: true })).toBeVisible();
  await expect(page.getByText(/2 feeds • 100 mL/)).toBeVisible();
});

test('supports 2-tap Dumped action on Dashboard carryover banner', async ({ page }) => {
  // Log feed with 20 mL carryover and verify 2-tap Dumped action clears banner
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('90');
  await page.locator('#input-not-finished').fill('20');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.goto('/');
  const dumpBanner = page.getByLabel('Carry-over milk expiration');
  await expect(dumpBanner).toBeVisible();
  await dumpBanner.getByRole('button', { name: 'Dumped', exact: true }).click();
  await expect(dumpBanner.getByText('Mark 20 mL carryover as dumped?')).toBeVisible();
  await dumpBanner.getByRole('button', { name: 'Confirm dumped' }).click();
  await expect(page.getByLabel('Carry-over milk expiration')).toHaveCount(0);
});

test('edits, soft-deletes, and restores a feed via Undo toast', async ({ page }) => {
  await page.goto('/#/log');
  await page.getByLabel(/Amount in Bottle/).fill('90');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.goto('/');
  await page.getByLabel("Today's schedule").getByRole('button', { name: /Feed 1.*90 mL/ }).click();
  await page.getByRole('button', { name: /^Edit feed at/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Edit Feed' })).toBeVisible();
  await page.getByLabel('Note').fill('Updated via modal');
  await page.getByLabel('Emesis (mL)').fill('10');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit Feed' })).toBeHidden();

  await expect(page.getByText('Updated via modal')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Updated via modal')).toBeVisible();

  await page.getByLabel("Today's schedule").getByRole('button', { name: /Updated via modal/ }).click();
  await page.getByRole('button', { name: /^Delete feed at/ }).first().click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.getByText('No feeds logged yet for this 7 AM cycle.')).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Updated via modal')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Updated via modal')).toBeVisible();
});

test('shows resolved time preview, preserves entered scale weight, and wraps charts in horizontal scroller', async ({ page }) => {
  await page.goto('/#/log');
  await expect(page.getByRole('button', { name: '15m', exact: true })).toHaveClass(/active/);
  await expect(page.locator('.log-time-preview')).toContainText(/\d{1,2}:\d{2}\s[AP]M \(15m ago(?: · [A-Z][a-z]{2}\s\d{1,2})?\)/);
  await page.getByRole('button', { name: '30m', exact: true }).click();
  await expect(page.locator('.log-time-preview')).toContainText(/\d{1,2}:\d{2}\s[AP]M \(30m ago(?: · [A-Z][a-z]{2}\s\d{1,2})?\)/);

  // Zero scale clutter by default: no top-level Bottle material bar or inline tare picker
  await expect(page.getByRole('group', { name: 'Bottle material' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Empty bottle weight' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Amount in Bottle input mode' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Amount Not Finished input mode' })).toHaveCount(0);

  const bottleTareBtn = page.getByRole('button', { name: 'Amount in Bottle includes empty bottle weight' });
  const nfTareBtn = page.getByRole('button', { name: 'Amount Not Finished includes empty bottle weight' });

  const bottleInput = page.locator('#input-bottle-ml');
  await bottleInput.fill('280');
  await bottleTareBtn.click();
  await expect(bottleInput).toHaveValue('280');
  await expect(page.getByText('280g − 160g Glass = 120 mL milk')).toBeVisible();

  // Inline empty bottle picker appears only when Includes bottle is active
  const materialGroup = page.getByRole('group', { name: 'Empty bottle weight' }).first();
  await expect(materialGroup.getByRole('button', { name: /Glass · 160g/ })).toBeVisible();
  await expect(materialGroup.getByRole('button', { name: /Plastic · 54.54g/ })).toBeVisible();

  // Typing 178 before toggling leftover Includes bottle preserves 178 and toggling off/on retains it
  const nfInput = page.locator('#input-not-finished');
  await nfInput.fill('178');
  await nfTareBtn.click();
  await expect(nfInput).toHaveValue('178');
  await expect(page.getByText('178g − 160g Glass = 18 mL left')).toBeVisible();
  await nfTareBtn.click();
  await expect(nfInput).toHaveValue('18');
  await nfTareBtn.click();
  await expect(nfInput).toHaveValue('178');

  // Switching bottle material recalculates both fields live
  await materialGroup.getByRole('button', { name: /Plastic/ }).click();
  await expect(page.getByText('280g − 54.54g Plastic = 225.5 mL milk')).toBeVisible();
  await expect(page.getByText('178g − 54.54g Plastic = 123.5 mL left')).toBeVisible();
  await materialGroup.getByRole('button', { name: /Glass/ }).click();

  // Log the feed (120 mL - 18 mL = 102 mL digested) and confirm Dashboard renders scroller
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();
  await page.getByRole('link', { name: /View Dashboard/ }).click();
  await expect(page.getByLabel("Today's schedule").getByText('102 mL', { exact: true })).toBeVisible();
  const scrollWrap = page.locator('.chart-scroll').first();
  await expect(scrollWrap).toBeVisible();
  await expect(scrollWrap).toHaveCSS('overflow-x', 'auto');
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
  await expect(page.getByRole('button', { name: '15m', exact: true })).toHaveClass(/active/);
  await expect(page.locator('.log-time-preview')).toContainText(/\d{1,2}:\d{2}\s[AP]M \(15m ago(?: · [A-Z][a-z]{2}\s\d{1,2})?\)/);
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

test('clears prefilled volume on first keystroke and preserves on blur without typing', async ({ page }) => {
  await page.goto('/#/log');
  const bottleInput = page.locator('#input-bottle-ml');
  await expect(bottleInput).toHaveValue('100');

  await bottleInput.click();
  await expect(bottleInput).toHaveValue('');
  await page.keyboard.type('85');
  await expect(bottleInput).toHaveValue('85');

  // Focusing and blurring without typing preserves 85
  await bottleInput.blur();
  await expect(bottleInput).toHaveValue('85');
  await bottleInput.click();
  await expect(bottleInput).toHaveValue('');
  await bottleInput.blur();
  await expect(bottleInput).toHaveValue('85');
});

test('uses >= 16px input font-size on 390px mobile and supports scale tare in Edit Feed modal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/log');

  for (const selector of ['#input-bottle-ml', '#input-not-finished', '#input-emesis']) {
    const px = await page.locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px, `${selector} font-size`).toBeGreaterThanOrEqual(16);
  }

  // Log a baseline feed so we can edit it via the modal
  await page.locator('#input-bottle-ml').fill('90');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  await page.goto('/');
  await page.getByLabel("Today's schedule").getByRole('button', { name: /Feed 1.*90 mL/ }).click();
  await page.getByRole('button', { name: /^Edit feed at/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Edit Feed' });
  await expect(dialog).toBeVisible();

  for (const selector of ['#edit-bottle-ml', '#edit-leftover-ml', '#edit-emesis-ml', '#edit-note']) {
    const px = await dialog.locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px, `${selector} font-size`).toBeGreaterThanOrEqual(16);
  }

  // No top-level Bottle material bar inside Edit Feed modal before enabling Scale (g)
  await expect(dialog.getByRole('group', { name: 'Bottle material' })).toHaveCount(0);
  await expect(dialog.getByRole('group', { name: 'Empty bottle weight' })).toHaveCount(0);

  // Type gross weights and enable Includes bottle on both Bottle and Not Finished
  const editBottle = dialog.locator('#edit-bottle-ml');
  await editBottle.fill('280');
  await dialog.getByRole('button', { name: 'Bottle includes empty bottle weight' }).click();
  await expect(editBottle).toHaveValue('280');
  await expect(dialog.getByText('280g − 160g Glass = 120 mL milk')).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Empty bottle weight' }).first().getByRole('button', { name: /Glass · 160g/ })).toBeVisible();

  const editLeftover = dialog.locator('#edit-leftover-ml');
  await editLeftover.fill('178');
  await dialog.getByRole('button', { name: 'Not Finished includes empty bottle weight' }).click();
  await expect(editLeftover).toHaveValue('178');
  await expect(dialog.getByText('178g − 160g Glass = 18 mL left')).toBeVisible();

  // Save and verify Dashboard shows 120 - 18 = 102 mL digested
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("Today's schedule").getByText('102 mL', { exact: true })).toBeVisible();
});

test('fits post-submit sticky bar and banner cleanly inside 390px mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('90');
  await page.getByRole('button', { name: 'Log Feed' }).click();
  await expect(page.getByText('Feed logged!')).toBeVisible();

  const backBtn = page.getByRole('button', { name: /Back to Dashboard/ });
  const loggedBtn = page.getByRole('button', { name: 'Feed Logged ✓' });
  const viewLink = page.getByRole('link', { name: /View Dashboard/ });
  await expect(backBtn).toBeVisible();
  await expect(loggedBtn).toBeVisible();
  await expect(viewLink).toBeVisible();

  const backBox = await backBtn.boundingBox();
  const loggedBox = await loggedBtn.boundingBox();
  const viewBox = await viewLink.boundingBox();
  expect(backBox).not.toBeNull();
  expect(loggedBox).not.toBeNull();
  expect(viewBox).not.toBeNull();
  expect(loggedBox!.x).toBeGreaterThanOrEqual(0);
  expect(loggedBox!.x + loggedBox!.width).toBeLessThanOrEqual(390);
  expect(backBox!.x).toBeGreaterThanOrEqual(0);
  expect(backBox!.x + backBox!.width).toBeLessThanOrEqual(390);
  expect(viewBox!.x + viewBox!.width).toBeLessThanOrEqual(390);
  await expect(viewLink).toHaveCSS('text-decoration-line', 'none');

  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
});

test('prefills bottle scale gross weight from active volume and shows honest pending preview', async ({ page }) => {
  await page.goto('/#/log');
  const bottleInput = page.locator('#input-bottle-ml');
  await expect(bottleInput).toHaveValue('100');
  await expect(page.locator('.log-preview')).toContainText('PO: 100 mL');

  await page.getByRole('button', { name: 'Amount in Bottle includes empty bottle weight' }).click();
  await expect(bottleInput).toHaveValue('260');
  await expect(page.getByText('260g − 160g Glass = 100 mL milk')).toBeVisible();
  await expect(page.locator('.log-preview')).toContainText('PO: 100 mL');
  await expect(page.locator('.log-preview')).toContainText('Digested: 100 mL');

  // Entering weight below tare shows honest pending placeholder instead of PO: 0 mL
  await bottleInput.fill('120');
  await expect(page.locator('.log-field-badge')).toHaveText('of —');
  await expect(page.locator('.log-preview')).toContainText('Enter bottle weight (> 160g) to calculate PO & Digested');
  await expect(page.getByText('120g is less than an empty Glass bottle (160g).')).toBeVisible();
});

test('recovers in 1 tap from forgotten scale mode, wrong bottle material, and volume typed in scale mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/log');

  const bottleInput = page.locator('#input-bottle-ml');
  const nfInput = page.locator('#input-not-finished');
  await expect(bottleInput).toHaveValue('100');

  // 1. Forgot to enable Includes bottle on leftover: type 182 in mL mode
  await nfInput.fill('182');
  await expect(page.getByText('182 mL is more than the 100 mL bottle — includes empty bottle?')).toBeVisible();
  const scrollWidthWarn = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidthWarn).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Subtract Glass (160g) → 22 mL left' }).click();
  await expect(page.getByText('182g − 160g Glass = 22 mL left')).toBeVisible();
  await expect(page.locator('.log-preview')).toContainText('PO: 78 mL');

  // 2. Wrong bottle material while Includes bottle is ON: type 78 with Glass (160g) selected -> switch to Plastic
  await nfInput.fill('78');
  await expect(page.getByText('78g is less than an empty Glass bottle (160g).')).toBeVisible();
  const scrollWidthScale = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidthScale).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Switch to Plastic (54.54g) → 23.5 mL' }).click();
  await expect(page.getByText('78g − 54.54g Plastic = 23.5 mL left')).toBeVisible();

  // Switch back to Glass for next check
  await page.getByRole('group', { name: 'Empty bottle weight' }).first().getByRole('button', { name: /Glass/ }).click();

  // 3. Volume typed while Includes bottle is ON: type 20 -> Use 20 mL as milk instead
  await nfInput.fill('20');
  await expect(page.getByText('20g is less than an empty Glass bottle (160g).')).toBeVisible();
  await page.getByRole('button', { name: 'Use 20 mL as milk instead' }).click();
  await expect(nfInput).toHaveValue('20');
  await expect(page.locator('.log-preview')).toContainText('PO: 80 mL');
  await expect(page.getByRole('group', { name: 'Empty bottle weight' })).toHaveCount(0);

  // 4. Forgot to enable Includes bottle on bottle amount: type 280 in mL mode
  await bottleInput.fill('280');
  await expect(page.getByText('Includes empty bottle weight?')).toBeVisible();
  await page.getByRole('button', { name: 'Subtract Glass (160g) → 120 mL milk' }).click();
  await expect(page.getByText('280g − 160g Glass = 120 mL milk')).toBeVisible();
  await expect(page.locator('.log-preview')).toContainText('PO: 100 mL');
});

test('uses smart empty-scale placeholder and starts +1 stepper near tare', async ({ page }) => {
  await page.goto('/#/log');
  await page.getByRole('button', { name: 'Amount Not Finished includes empty bottle weight' }).click();
  const nfInput = page.locator('#input-not-finished');
  await expect(nfInput).toHaveAttribute('placeholder', 'e.g. 180');
  await expect(nfInput).toHaveValue('');

  // Tapping +1 from empty starts at ceil(160) + 1 = 161g instead of 1g
  await nfInput.locator('xpath=following-sibling::button').click();
  await expect(nfInput).toHaveValue('161');
  await expect(page.getByText('161g − 160g Glass = 1 mL left')).toBeVisible();
});

test('decouples oz unit from bottle taring and keeps single-row mobile controls without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/log');

  // Switch global Log unit to oz, then enable Includes bottle — unit MUST stay oz (not forced to g)
  await page.getByRole('button', { name: 'oz', exact: true }).click();
  const bottleTareBtn = page.getByRole('button', { name: 'Amount in Bottle includes empty bottle weight' });
  await bottleTareBtn.click();
  await expect(bottleTareBtn).toContainText('− Glass (5.64 oz) ×');
  await expect(page.locator('label[for="input-bottle-ml"]')).toContainText('(oz)');

  const bottleInput = page.locator('#input-bottle-ml');
  await bottleInput.fill('9.88');
  await expect(page.getByText(/9\.88 oz − 5\.64 oz Glass = 4\.06 oz \(120\.1 mL\) milk/)).toBeVisible();

  // Toggling back to mL converts the bottle-inclusive weight smoothly without losing tare state
  await page.getByRole('button', { name: 'mL', exact: true }).click();
  await expect(bottleTareBtn).toContainText('− Glass (160g) ×');
  await expect(bottleInput).toHaveValue('280.1');
  await expect(page.getByText(/280\.1g − 160g Glass = 120\.1 mL milk/)).toBeVisible();

  // Zero horizontal overflow at 390px mobile width
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
});

test('reconciles expired carryover between Dashboard and Log Feed when back-dating Time Started', async ({ page }) => {
  const startedAt = new Date(Date.now() - 150 * 60 * 1000).toISOString();
  const r = await page.request.post('/api/feeds', {
    data: {
      startedAt,
      bottleMl: 100,
      notFinishedMl: 25,
      leftoverAction: 'carry_over',
    },
  });
  expect(r.ok()).toBe(true);

  await page.goto('/');
  const banner = page.getByLabel('Carry-over milk expiration');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Mark dumped' })).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Drank earlier →' })).toBeVisible();

  await page.goto('/#/log');
  await expect(page.getByText('25 mL carryover expired')).toBeVisible();
  await expect(page.getByRole('button', { name: /✓ Finished/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use anyway / log earlier' })).toBeVisible();

  // Back-date Time Started to 1h ago (before the 2h expiry 30m ago)
  await page.getByRole('button', { name: '1h', exact: true }).click();
  await expect(page.getByText('25 mL leftover available')).toBeVisible();
  await expect(page.getByText('Valid for selected time')).toBeVisible();
  await expect(page.getByRole('button', { name: '✓ Finished 25 mL' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Use 25 mL carryover' })).toBeVisible();

  // Moving Time Started back to 15m ago flips back to expired; opting in shows warning bar
  await page.getByRole('button', { name: '15m', exact: true }).click();
  await expect(page.getByText('25 mL carryover expired')).toBeVisible();
  await page.getByRole('button', { name: 'Use anyway / log earlier' }).click();
  await expect(page.getByText('Carry-over is past the 2-hour window for this start time.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use fresh bottle' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Yes, I used it' })).toBeVisible();
});

test('keeps volumetric oz conversion consistent across Log Feed input and live preview', async ({ page }) => {
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('150');
  await page.getByRole('button', { name: 'oz', exact: true }).click();
  await expect(page.locator('#input-bottle-ml')).toHaveValue('5.07');
  await expect(page.locator('.log-field-badge')).toContainText('of 5.07 oz');
  await expect(page.locator('.log-preview')).toContainText('PO: 5.07 oz');
  await expect(page.locator('.log-preview')).toContainText('Digested: 5.07 oz');
});

test('shows Today/Yesterday date labels in Recent Feeds and 7 AM cycle cue on Custom early time', async ({ page }) => {
  const now = Date.now();
  const rToday = await page.request.post('/api/feeds', {
    data: { startedAt: new Date(now).toISOString(), bottleMl: 100, notFinishedMl: 0 },
  });
  expect(rToday.ok()).toBe(true);
  const rYest = await page.request.post('/api/feeds', {
    data: { startedAt: new Date(now - 24 * 60 * 60_000).toISOString(), bottleMl: 95, notFinishedMl: 0 },
  });
  expect(rYest.ok()).toBe(true);

  await page.goto('/#/log');
  const recent = page.getByLabel('Recent feeds');
  await expect(recent.getByText('Today', { exact: true }).first()).toBeVisible();
  await expect(recent.getByText('Yesterday', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  await page.locator('#input-custom-time').fill('03:00');
  await expect(page.locator('.log-time-preview')).toContainText('3:00 AM');
  await expect(page.getByText(/Before 7:00 AM — counts toward/)).toBeVisible();
});
