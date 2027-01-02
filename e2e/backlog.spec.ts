import { expect, test } from '@playwright/test';
import { resetDb } from './helpers/db';

test.beforeEach(async () => {
  await resetDb();
});

test('reports an issue and moves it through Pivotal-style grouped transitions', async ({ page }) => {
  // Seed an existing unstarted item so rejecting from Verified proves top-of-Unstarted placement
  const seedRes = await page.request.post('/api/issues', {
    data: { title: 'Existing unstarted item' },
  });
  expect(seedRes.ok()).toBe(true);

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
  await expect(page.locator('select')).toHaveCount(0);

  const unstartedGroup = page.getByRole('region', { name: 'Unstarted' });
  const inFlightGroup = page.getByRole('region', { name: 'In-Flight' });
  const pushedGroup = page.getByRole('region', { name: 'Pushed · Ready to verify' });
  const verifiedSection = page.getByRole('region', { name: 'Verified' });

  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Existing unstarted item',
    'Make chart legend easier to tap',
  ]);
  const reportedCard = unstartedGroup.locator('.backlog-item', {
    hasText: 'Make chart legend easier to tap',
  });
  await expect(reportedCard.getByText('Feels cramped on iPhone Safari')).toBeVisible();
  await expect(reportedCard.locator('.web-feed-tags').getByText('UI / Polish', { exact: true })).toBeVisible();
  await expect(reportedCard.locator('.web-feed-tags').getByText('New', { exact: true })).toHaveCount(0);

  // Start -> In-Flight group
  await reportedCard.getByRole('button', { name: 'Start' }).click();
  await expect(inFlightGroup.getByText('Make chart legend easier to tap')).toBeVisible();
  await expect(unstartedGroup.getByText('Make chart legend easier to tap')).toHaveCount(0);

  // Mark Pushed -> Pushed group (top of active column)
  await inFlightGroup
    .locator('.backlog-item', { hasText: 'Make chart legend easier to tap' })
    .getByRole('button', { name: 'Mark Pushed' })
    .click();
  await expect(pushedGroup.getByText('Make chart legend easier to tap')).toBeVisible();
  await expect(inFlightGroup).toHaveCount(0);
  await expect(page.locator('.backlog-item-title')).toHaveText([
    'Make chart legend easier to tap',
    'Existing unstarted item',
  ]);
  await expect(page.locator('.backlog-rank-badge')).toHaveText(['#1', '#2']);

  // Accept -> hidden behind collapsed Verified toggle
  await pushedGroup
    .locator('.backlog-item', { hasText: 'Make chart legend easier to tap' })
    .getByRole('button', { name: 'Accept' })
    .click();
  await expect(pushedGroup).toHaveCount(0);
  const showVerifiedBtn = verifiedSection.getByRole('button', { name: 'Show verified (1)' });
  await expect(showVerifiedBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(verifiedSection.getByText('Make chart legend easier to tap')).toHaveCount(0);

  await showVerifiedBtn.click();
  await expect(verifiedSection.getByRole('button', { name: 'Hide verified (1)' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(verifiedSection.getByText('Make chart legend easier to tap')).toBeVisible();

  await page.reload();
  await verifiedSection.getByRole('button', { name: 'Show verified (1)' }).click();
  await expect(verifiedSection.getByText('Make chart legend easier to tap')).toBeVisible();

  // Reject from Verified -> moves back to TOP of Unstarted
  await verifiedSection
    .locator('.backlog-item', { hasText: 'Make chart legend easier to tap' })
    .getByRole('button', { name: 'Reject' })
    .click();
  await expect(verifiedSection).toHaveCount(0);
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Make chart legend easier to tap',
    'Existing unstarted item',
  ]);

  await page.reload();
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Make chart legend easier to tap',
    'Existing unstarted item',
  ]);

  // Clean up both items
  await unstartedGroup
    .locator('.backlog-item', { hasText: 'Make chart legend easier to tap' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(unstartedGroup.getByText('Make chart legend easier to tap')).toHaveCount(0);
  await unstartedGroup
    .locator('.backlog-item', { hasText: 'Existing unstarted item' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByText('No active issues right now.')).toBeVisible();
});

test('reorders backlog issues top-down via drag-and-drop and nudge controls', async ({ page }) => {
  for (const title of ['First story', 'Second story', 'Third story']) {
    const res = await page.request.post('/api/issues', { data: { title } });
    expect(res.ok()).toBe(true);
  }

  await page.goto('/#/backlog');
  const unstartedGroup = page.getByRole('region', { name: 'Unstarted' });
  const titles = unstartedGroup.locator('.backlog-item-title');
  await expect(titles).toHaveText(['First story', 'Second story', 'Third story']);
  await expect(unstartedGroup.locator('.backlog-rank-badge')).toHaveText(['#1', '#2', '#3']);

  // Drag Third story's grip handle above First story
  const handle = page.getByRole('button', { name: 'Drag to reorder Third story' });
  const firstCard = unstartedGroup.locator('.backlog-item', { hasText: 'First story' });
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

test('buckets backlog stories into P0 / P1 / P2 defaulting to P2, with 1-tap re-bucketing and filter', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Report an issue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report an issue' });
  const modalPriorityGroup = dialog.getByRole('group', { name: 'Issue priority' });

  // Defaults to P2 in Report Issue modal
  await expect(modalPriorityGroup.getByRole('button', { name: /P2/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByLabel('What happened?').fill('Default P2 story');
  await dialog.getByRole('button', { name: 'Save to Backlog' }).click();
  await expect(dialog).toBeHidden();

  // Seed a P1 and another default P2 story via API
  await expect(
    (await page.request.post('/api/issues', { data: { title: 'Next-up P1 story', priority: 'P1' } })).ok(),
  ).toBe(true);
  await expect(
    (await page.request.post('/api/issues', { data: { title: 'Another P2 story' } })).ok(),
  ).toBe(true);

  await page.goto('/backlog');
  const unstartedGroup = page.getByRole('region', { name: 'Unstarted' });
  const p1Bucket = unstartedGroup.getByRole('group', { name: 'Unstarted P1' });
  const p2Bucket = unstartedGroup.getByRole('group', { name: 'Unstarted P2' });

  await expect(p1Bucket.locator('.backlog-item-title')).toHaveText(['Next-up P1 story']);
  await expect(p2Bucket.locator('.backlog-item-title')).toHaveText([
    'Default P2 story',
    'Another P2 story',
  ]);
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Next-up P1 story',
    'Default P2 story',
    'Another P2 story',
  ]);

  // 1-tap re-bucket "Another P2 story" into P0 -> immediately jumps to top P0 bucket
  const targetCard = p2Bucket.locator('.backlog-item', { hasText: 'Another P2 story' });
  await targetCard
    .getByRole('group', { name: 'Priority for Another P2 story' })
    .getByRole('button', { name: 'P0' })
    .click();

  const p0Bucket = unstartedGroup.getByRole('group', { name: 'Unstarted P0' });
  await expect(p0Bucket.locator('.backlog-item-title')).toHaveText(['Another P2 story']);
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Another P2 story',
    'Next-up P1 story',
    'Default P2 story',
  ]);

  // Filter toolbar shows only P0 when P0 is tapped, then restores all
  const filterBar = page.getByRole('toolbar', { name: 'Filter backlog by priority' });
  await filterBar.getByRole('button', { name: /^P0/ }).click();
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText(['Another P2 story']);
  await filterBar.getByRole('button', { name: /^All/ }).click();
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Another P2 story',
    'Next-up P1 story',
    'Default P2 story',
  ]);

  // Persists across reload
  await page.reload();
  await expect(unstartedGroup.locator('.backlog-item-title')).toHaveText([
    'Another P2 story',
    'Next-up P1 story',
    'Default P2 story',
  ]);
});

test('attaches a screenshot in Report an issue modal and opens lightbox in Backlog', async ({ page }) => {
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64'
  );

  await page.goto('/');
  await page.getByRole('button', { name: 'Report an issue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report an issue' });
  await dialog.getByLabel('What happened?').fill('Visual glitch with screenshot');
  await dialog.locator('#issue-screenshot').setInputFiles({
    name: 'glitch.png',
    mimeType: 'image/png',
    buffer: tinyPng,
  });
  await expect(dialog.getByAltText('Attached screenshot preview')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save to Backlog' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/backlog');
  const thumbBtn = page.getByRole('button', { name: 'View screenshot for Visual glitch with screenshot' });
  await expect(thumbBtn).toBeVisible();
  await thumbBtn.click();

  const lightbox = page.getByRole('dialog', { name: 'Screenshot for Visual glitch with screenshot' });
  await expect(lightbox).toBeVisible();
  await lightbox.getByRole('button', { name: 'Close screenshot' }).click();
  await expect(lightbox).toBeHidden();
});

test('attaches, replaces, and removes a photo in Backlog inline edit (including empty MIME)', async ({
  page,
}) => {
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64'
  );
  const altPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
    'base64'
  );

  const seedRes = await page.request.post('/api/issues', {
    data: { title: 'Edit photo story' },
  });
  expect(seedRes.ok()).toBe(true);
  const { issue } = (await seedRes.json()) as { issue: { id: string } };

  await page.goto('/backlog');
  const card = page.locator('.backlog-item', { hasText: 'Edit photo story' });
  await card.getByRole('button', { name: 'Edit Edit photo story' }).click();

  const editCard = page.locator('.backlog-item', {
    has: page.locator(`#edit-issue-screenshot-${issue.id}`),
  });

  // Attach image with empty MIME type (simulates iOS Safari quirk)
  await editCard.locator(`#edit-issue-screenshot-${issue.id}`).setInputFiles({
    name: 'ios-photo.png',
    mimeType: '',
    buffer: tinyPng,
  });
  await expect(editCard.getByAltText('Attached screenshot preview')).toBeVisible();
  await editCard.getByRole('button', { name: 'Save' }).click();

  const thumbBtn = page.getByRole('button', { name: 'View screenshot for Edit photo story' });
  await expect(thumbBtn).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'View screenshot for Edit photo story' })).toBeVisible();

  // Replace photo
  const cardAfterReload = page.locator('.backlog-item', { hasText: 'Edit photo story' });
  await cardAfterReload.getByRole('button', { name: 'Edit Edit photo story' }).click();
  await editCard.locator(`#edit-issue-screenshot-${issue.id}`).setInputFiles({
    name: 'replacement.png',
    mimeType: 'image/png',
    buffer: altPng,
  });
  await expect(editCard.getByAltText('Attached screenshot preview')).toBeVisible();
  await editCard.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'View screenshot for Edit photo story' })).toBeVisible();

  // Remove photo
  await cardAfterReload.getByRole('button', { name: 'Edit Edit photo story' }).click();
  await editCard.getByRole('button', { name: 'Remove' }).click();
  await expect(editCard.getByAltText('Attached screenshot preview')).toHaveCount(0);
  await editCard.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByRole('button', { name: 'View screenshot for Edit photo story' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'View screenshot for Edit photo story' })).toHaveCount(0);
});
