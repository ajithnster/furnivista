import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const chair = (id: string, x: number) => ({ id, catalogId: 'rockworth_aurex', position: { x, y: 200 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } });
const plan = {
  id: 'colors', name: 'Colors', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', activeFloorId: 'g',
  floors: [{ id: 'g', name: 'Ground Floor', level: 0, walls: [], doors: [], windows: [], rooms: [],
    furniture: [chair('c1', 100), chair('c2', 200), chair('c3', 300),
      { id: 't1', catalogId: 'verona_harrison_table', position: { x: 100, y: 600 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } },
      { id: 't2', catalogId: 'verona_harrison_table', position: { x: 300, y: 600 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } },
      { id: 'd1', catalogId: 'workstation_single', position: { x: 200, y: 400 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } }] }],
};

test('colours a piece part by part in a big view and copies its colours to the same pieces', async ({ page }) => {
  const file = join(tmpdir(), `colors-${Date.now()}.openplan.json`);
  await writeFile(file, JSON.stringify(plan));
  await page.goto('/editor');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import JSON', exact: true }).click();
  await (await chooser).setFiles(file);
  async function exported() {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download JSON', exact: true }).click();
    return JSON.parse(await readFile((await (await pending).path())!, 'utf8')).floors[0].furniture as any[];
  }
  await page.getByRole('button', { name: 'Toggle Layers Panel', exact: true }).click();
  await page.getByRole('button', { name: /Aurex/ }).first().click();

  // Whole-piece colour, then the same for all three chairs (one Undo step).
  await page.getByRole('button', { name: 'Color: #dc143c', exact: true }).click();
  await page.getByRole('button', { name: 'Same colors for all 3 Rockworth Aurex Chair' }).click();
  await expect(page.getByRole('status')).toHaveText('Applied to 2 more.');
  let items = await exported();
  expect(items.filter(i => i.catalogId === 'rockworth_aurex').map(i => i.color)).toEqual(['#dc143c', '#dc143c', '#dc143c']);
  expect(items.find(i => i.id === 'd1').color).toBeUndefined();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  items = await exported();
  expect(items.filter(i => i.catalogId === 'rockworth_aurex').map(i => i.color)).toEqual(['#dc143c', undefined, undefined]);

  // The big view of a one-colour piece: a single finish, no parts.
  await page.getByRole('button', { name: 'Color parts (bigger view)…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img', { name: /3D view of the piece/ })).toBeVisible();
  await expect(dialog.getByText('This piece has a single finish')).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();

  // A two-colour AI piece: parts are its texture's colour regions (darkest first), here for both tables at once.
  await page.getByRole('button', { name: /Harrison/ }).first().click();
  await page.getByRole('button', { name: 'Color parts (bigger view)…' }).click();
  await expect(dialog.getByRole('radio', { name: 'Part 2' })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: join(tmpdir(), 'furniture-colors-table.png') });
  await dialog.getByRole('checkbox', { name: /Change all 2/ }).check();
  await dialog.getByRole('radio', { name: 'Part 1' }).click();
  await dialog.getByRole('button', { name: 'Color: #1e3a8a', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(tmpdir(), 'furniture-colors-table-blue.png') });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();
  items = await exported();
  for (const i of items.filter(i => i.catalogId === 'verona_harrison_table')) expect(i.partColors).toEqual({ 'r:0': '#1e3a8a' });
  expect(items.find(i => i.id === 'c1').partColors).toBeUndefined();

  // A modelled piece has named material parts; picking one colours only that part.
  await page.getByRole('button', { name: /Workstation/ }).first().click();
  await page.getByRole('button', { name: 'Color parts (bigger view)…' }).click();
  await expect(dialog.getByRole('radio', { name: 'Panels' })).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole('radio', { name: 'Fabric' })).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);       // only one workstation
  await dialog.getByRole('radio', { name: 'Fabric' }).click();
  await dialog.getByRole('button', { name: 'Color: #0f766e', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(tmpdir(), 'furniture-colors-workstation.png') });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  items = await exported();
  expect(items.find(i => i.id === 'd1').partColors).toEqual({ 'm:fabric': '#0f766e' });
});
