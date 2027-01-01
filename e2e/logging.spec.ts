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
  // Log feed 1 with 25 mL left — Keep (2h) is selected by default
  await page.goto('/#/log');
  await page.locator('#input-bottle-ml').fill('100');
  await page.locator('#input-not-finished').fill('25');
  await expect(page.getByRole('button', { name: 'Keep (2h)', exact: true })).toHaveAttribute('aria-pressed', 'true');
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
  await banner.getByRole('button', { name: '✓ Finished 25 mL' }).click();
  await expect(banner.getByText('Polished off all 25 mL?')).toBeVisible();
  await banner.getByRole('button', { name: 'Confirm · Log 25 mL' }).click();
  await expect(page.getByLabel('Carry-over milk expiration')).toHaveCount(0);
  await expect(page.getByText('100 mL combined', { exact: true })).toBeVisible();
  await expect(page.getByText(/2 feeds • 100 mL digested/)).toBeVisible();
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
  await page.getByLabel("Today's schedule").getByRole('button', { name: /90 mL digested/ }).click();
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
  await page.getByLabel("Today's schedule").getByRole('button', { name: /90 mL digested/ }).click();
  await page.getByRole('button', { name: /^Edit feed at/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Edit Feed' });
  await expect(dialog).toBeVisible();

  for (const selector of ['#edit-bottle-ml', '#edit-leftover-ml', '#edit-emesis-ml', '#edit-note']) {
    const px = await dialog.locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(px, `${selector} font-size`).toBeGreaterThanOrEqual(16);
  }

  const materialGroup = dialog.getByRole('group', { name: 'Bottle material' });
  await expect(materialGroup.getByRole('button', { name: /Glass · 160g/ })).toBeVisible();
  await materialGroup.getByRole('button', { name: /Glass/ }).click();

  // Type gross weights and toggle bottle weight on both Bottle and Not Finished
  const editBottle = dialog.locator('#edit-bottle-ml');
  await editBottle.fill('280');
  await dialog.getByRole('button', { name: 'Include bottle weight in Bottle' }).click();
  await expect(editBottle).toHaveValue('280');
  await expect(dialog.getByText('280g − 160g = 120 mL milk')).toBeVisible();

  const editLeftover = dialog.locator('#edit-leftover-ml');
  await editLeftover.fill('178');
  await dialog.getByRole('button', { name: 'Include bottle weight in Not Finished' }).click();
  await expect(editLeftover).toHaveValue('178');
  await expect(dialog.getByText('178g − 160g = 18 mL left')).toBeVisible();

  // Save and verify Dashboard shows 120 - 18 = 102 mL digested
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('102 mL digested', { exact: true })).toBeVisible();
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

  await page.getByRole('button', { name: 'Include bottle weight in Amount in Bottle' }).click();
  await expect(bottleInput).toHaveValue('260');
  await expect(page.getByText('260g − 160g = 100 mL milk')).toBeVisible();
  await expect(page.locator('.log-preview')).toContainText('PO: 100 mL');
  await expect(page.locator('.log-preview')).toContainText('Digested: 100 mL');

  // Entering weight below tare shows honest pending placeholder instead of PO: 0 mL
  await bottleInput.fill('120');
  await expect(page.locator('.log-field-badge')).toHaveText('of —');
  await expect(page.locator('.log-preview')).toContainText('Enter bottle gross weight (> 160g) to calculate PO & Digested');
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
