import { expect, test } from '@playwright/test';

test('AI generation asks before sending a photo and explains when Hugging Face is unreachable', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('o3d_tips_seen', JSON.stringify(['first-wall', 'first-furniture', 'first-3d', 'first-export', 'first-door']));
  });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const huggingFace: string[] = [];
  await page.route(/huggingface\.co|hf\.space/, route => { huggingFace.push(route.request().url()); return route.abort(); });
  await page.goto('/editor');
  const photo = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48;
    const c = canvas.getContext('2d')!; c.fillStyle = '#6b4226'; c.fillRect(8, 8, 48, 32);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return [...new Uint8Array(await blob!.arrayBuffer())];
  });
  await page.getByRole('button', { name: 'Objects', exact: true }).click();
  const panel = page.getByRole('region', { name: 'My 3D models', exact: true });
  await expect(panel.getByRole('button', { name: '✨ Generate 3D with AI', exact: true })).toBeEnabled();
  await panel.locator('input[type=file][accept^="image/"]').nth(1).setInputFiles({ name: 'Brown sofa.png', mimeType: 'image/png', buffer: Buffer.from(photo) });
  const dialog = page.getByRole('dialog', { name: 'Generate a 3D model with AI', exact: true });
  await expect(dialog.getByRole('img', { name: 'Photo to generate from' })).toBeVisible();
  const generate = dialog.getByRole('button', { name: 'Generate 3D model', exact: true });
  await expect(generate).toBeDisabled();
  await dialog.getByLabel('I agree to send this photo to Hugging Face.').check();
  await dialog.getByLabel('Hugging Face access token').fill('not-a-token');
  await generate.click();
  await expect(dialog.getByRole('alert')).toHaveText('Paste a Hugging Face access token that starts with hf_.');
  expect(huggingFace).toEqual([]);
  await dialog.getByLabel('Remember the token in this browser').uncheck();
  await dialog.getByLabel('Hugging Face access token').fill('hf_' + 'x'.repeat(34));
  await generate.click();
  await expect(dialog.getByRole('alert')).toHaveText('The 3D generator on Hugging Face is unavailable right now. Try again later.', { timeout: 30_000 });
  expect(huggingFace.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => localStorage.getItem('openplan3d.huggingFaceToken'))).toBeNull();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});
