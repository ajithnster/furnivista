import { expect, test } from '@playwright/test';

test.setTimeout(180_000);
test('a furniture photo becomes a placed 3D cut-out', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('o3d_tips_seen', JSON.stringify(['first-wall', 'first-furniture', 'first-3d', 'first-export', 'first-door']));
  });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/editor');
  // Draw a studio photo: a teal armchair on a white backdrop.
  const photo = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 300;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fbfbf9'; c.fillRect(0, 0, 400, 300);
    c.fillStyle = '#1f6f6a'; c.fillRect(90, 60, 220, 90); c.fillRect(70, 120, 260, 90);
    c.fillStyle = '#5b3a1e'; c.fillRect(90, 210, 16, 40); c.fillRect(294, 210, 16, 40);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return [...new Uint8Array(await blob!.arrayBuffer())];
  });
  await page.getByRole('button', { name: 'Objects', exact: true }).click();
  const panel = page.getByRole('region', { name: 'My 3D models', exact: true });
  // The first image input is the local cut-out; the second is AI generation.
  await panel.locator('input[type=file][accept^="image/"]').first().setInputFiles({ name: 'Teal armchair.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
  const dialog = page.getByRole('dialog', { name: 'Create furniture from a photo', exact: true });
  await expect(dialog.getByRole('img', { name: 'Furniture cut-out preview' })).toBeVisible();
  await expect(dialog.getByLabel('Height (cm)')).toHaveValue('73');
  await dialog.getByLabel('Depth (cm)').fill('85');
  await testInfo.attach('photo-dialog', { body: await dialog.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Create 3D model', exact: true }).click();
  const importDialog = page.getByRole('dialog', { name: 'Import GLB model', exact: true });
  await expect(importDialog.getByLabel('Model name')).toHaveValue('Teal armchair');
  await expect(importDialog).toContainText('Width 100.0 × depth 85.0 × height 73.0 cm');
  await importDialog.getByLabel('Type', { exact: true }).selectOption('chair');
  await importDialog.getByRole('button', { name: 'Add to project', exact: true }).click();
  await expect(importDialog).toBeHidden();
  const type = panel.getByLabel('Type', { exact: true });
  await expect(type).toHaveValue('chair');
  await type.selectOption('loveseat');
  await expect(panel.getByRole('status')).toHaveText('Type updated. Placed copies use the new plan symbol.');
  await expect(type).toHaveValue('loveseat');
  await panel.getByRole('button', { name: 'Place at view center', exact: true }).click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const viewer = page.getByRole('region', { name: '3D floor plan viewer', exact: true });
  await expect(viewer.locator('canvas').first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  await testInfo.attach('photo-furniture-in-viewer', { body: await viewer.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});
