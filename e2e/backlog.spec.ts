import { expect, test } from '@playwright/test';
import { resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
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
