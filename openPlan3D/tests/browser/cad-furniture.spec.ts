import { expect, test, type Page } from '@playwright/test';

// AutoCAD furniture (cadFurniture.ts) through the "My 3D models" panel: a 2D top view raised to a
// height, a 3D drawing as it is, and a DWG converted by the server (mocked here).
const dxf = (entities: string, units = 4) => ['0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n' + units, '0\nENDSEC',
  '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\n0\n70\n0\n62\n7\n6\nCONTINUOUS\n0\nENDTAB\n0\nENDSEC',
  '0\nSECTION\n2\nENTITIES', entities, '0\nENDSEC\n0\nEOF'].join('\n');
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  `0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n${x0}\n20\n${y0}\n10\n${x1}\n20\n${y0}\n10\n${x1}\n20\n${y1}\n10\n${x0}\n20\n${y1}`;
const face = (z: number) => `0\n3DFACE\n8\n0\n62\n1\n10\n0\n20\n0\n30\n${z}\n11\n1200\n21\n0\n31\n${z}\n12\n1200\n22\n600\n32\n${z}\n13\n0\n23\n600\n33\n${z}`;
const leg = (x: number, y: number) => `0\nCIRCLE\n8\n0\n39\n720\n10\n${x}\n20\n${y}\n30\n0\n40\n25`;
const CHAIR = dxf([rect(0, 0, 600, 620), rect(60, 60, 540, 480), rect(40, 500, 560, 600)].join('\n'));
const TABLE = dxf([face(720), face(740), leg(50, 50), leg(1150, 50), leg(50, 550), leg(1150, 550)].join('\n'));

async function open(page: Page) {
  await page.addInitScript(() => localStorage.setItem('o3d_tips_seen', JSON.stringify(['first-wall', 'first-furniture', 'first-3d', 'first-export', 'first-door'])));
  await page.goto('/editor');
  await page.getByRole('button', { name: 'Objects', exact: true }).click();
  return page.getByRole('region', { name: 'My 3D models', exact: true });
}
const file = (name: string, text: string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });

test.setTimeout(180_000);
test('a 2D DXF chair is raised to the height given, and added to the project', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const panel = await open(page);
  await panel.locator('input[type=file][accept*=".dxf"]').setInputFiles(file('Task chair.dxf', CHAIR));
  const dialog = page.getByRole('dialog', { name: 'Import GLB model', exact: true });
  await expect(dialog.getByText(/This is a 2D drawing/)).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText('Footprint: 60.0 × 62.0 cm')).toBeVisible();
  await expect(dialog.getByText(/Drawn in millimetres/)).toBeVisible();
  await dialog.getByLabel('Height (cm)').fill('45');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.locator('canvas')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Width 60.0 × depth 62.0 × height 45.0 cm')).toBeVisible();
  await expect(dialog.getByLabel('Model name', { exact: true })).toHaveValue('Task chair');
  await testInfo.attach('2d-preview', { body: await dialog.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Add to project', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText('Task chair', { exact: true })).toBeVisible();
  await expect(panel.getByText('60.0 × 62.0 × 45.0 cm')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a 3D DXF table keeps its shape; a DWG goes through the server conversion', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  let sent = '';
  await page.route('**/test-cad-convert', async route => { sent = route.request().postData() ?? ''; await route.fulfill({ status: 200, contentType: 'text/plain', body: TABLE }); });
  const panel = await open(page);
  const input = panel.locator('input[type=file][accept*=".dxf"]'), dialog = page.getByRole('dialog', { name: 'Import GLB model', exact: true });
  await input.setInputFiles(file('Table.dxf', TABLE));
  await expect(dialog.locator('canvas')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Width 120.0 × depth 60.0 × height 74.0 cm')).toBeVisible();
  await expect(dialog.getByText('Drawn in millimetres.')).toBeVisible();
  await testInfo.attach('3d-preview', { body: await dialog.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await input.setInputFiles(file('Table.dwg', 'AC1032' + 'x'.repeat(200)));
  await expect(dialog.getByText('Width 120.0 × depth 60.0 × height 74.0 cm')).toBeVisible({ timeout: 60_000 });
  expect(sent.startsWith('AC1032')).toBe(true);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  // A drawing of AutoCAD solids only says what to do.
  await input.setInputFiles(file('Solid.dxf', dxf('0\n3DSOLID\n8\n0\n100\nAcDbModelerGeometry\n70\n1')));
  await expect(dialog.getByRole('alert')).toContainText('CONVTOMESH');
  expect(errors).toEqual([]);
});

test('a sheet with top, front and side views: the top view is chosen and the desk rebuilt from the views', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const line = (a: number[], b: number[]) => `0\nLINE\n8\nOBJECT\n10\n${a[0]}\n20\n${a[1]}\n30\n0\n11\n${b[0]}\n21\n${b[1]}\n31\n0`;
  const r = (x0: number, y0: number, x1: number, y1: number) => [line([x0, y0], [x1, y0]), line([x1, y0], [x1, y1]), line([x1, y1], [x0, y1]), line([x0, y1], [x0, y0])].join('\n');
  const text = (x: number, y: number, t: string) => `0\nTEXT\n8\nNOTES\n10\n${x}\n20\n${y}\n30\n0\n40\n30\n1\n${t}`;
  const sheet = dxf([r(0, 0, 1200, 600), r(60, 60, 110, 110), r(1090, 490, 1140, 540), text(0, 650, 'TOP VIEW'),
    r(0, -325, 1200, -300), r(60, -1025, 110, -325), r(1090, -1025, 1140, -325), text(0, -250, 'FRONT ELEVATION'),
    r(1500, 0, 2100, 25), r(1560, -700, 1610, 0), r(1990, -700, 2040, 0), text(1500, 90, 'SIDE ELEVATION')].join('\n'));
  const panel = await open(page);
  await panel.locator('input[type=file][accept*=".dxf"]').setInputFiles(file('Desk.dxf', sheet));
  const dialog = page.getByRole('dialog', { name: 'Import GLB model', exact: true });
  await expect(dialog.getByText('It has 3 views. Which one is the top view?')).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole('radio', { name: 'TOP VIEW', exact: true })).toBeChecked();
  await expect(dialog.getByText('Footprint: 120.0 × 60.0 cm')).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /Build it from the front and side views/ })).toBeChecked();
  await testInfo.attach('views', { body: await dialog.screenshot(), contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(dialog.locator('canvas')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('Width 120.0 × depth 60.0 × height 72.5 cm')).toBeVisible();
  await testInfo.attach('desk', { body: await dialog.screenshot(), contentType: 'image/png' });
  // Raising the top view instead: the height comes from the elevations.
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await panel.locator('input[type=file][accept*=".dxf"]').setInputFiles(file('Desk.dxf', sheet));
  await dialog.getByRole('radio', { name: /Raise the top view/ }).check();
  await expect(dialog.getByLabel('Height (cm)')).toHaveValue('72.5');
  expect(errors).toEqual([]);
});
