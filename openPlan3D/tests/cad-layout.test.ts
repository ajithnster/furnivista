import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readLayout, layoutFrame, faceTables, cadWalls, addDrawingWalls } from '$lib/services/cadLayout';

const text = readFileSync(new URL('./fixtures/cad/office-layout.dxf', import.meta.url), 'utf8');

it('reads an office layout: units, extent without the title frame or stray lines, room names', () => {
  const layout = readLayout(text);
  expect(layout.unit).toEqual({ cm: 0.1, name: 'millimetres', guessed: false });
  const { minX, minY, maxX, maxY } = layout.bounds;
  expect((maxX - minX) / 1000).toBeGreaterThan(20); expect((maxX - minX) / 1000).toBeLessThan(21.5);
  expect((maxY - minY) / 1000).toBeGreaterThan(12); expect((maxY - minY) / 1000).toBeLessThan(13);
  expect(layout.texts.map(t => t.text).sort()).toEqual(['MEETING ROOM', 'OPEN OFFICE']);
  // Furniture lines are kept for the background, not read as walls.
  expect(layout.furniture.length).toBeGreaterThan(20);
  expect(layout.building.every(path => path.every(p => p.x > -500 && p.x < 20500 && p.y > -500 && p.y < 12500))).toBe(true);
});

it('finds desks and chairs, including those inside a workstation cluster block, at their places and sizes', () => {
  const { pieces } = readLayout(text);
  const tables = pieces.filter(p => p.kind === 'table'), chairs = pieces.filter(p => p.kind === 'chair');
  expect(tables).toHaveLength(9);                           // 2 clusters × 4 desks + the meeting table
  expect(chairs).toHaveLength(16);                          // 2 × 4 task chairs + 8 round the table
  const meeting = tables.find(t => t.name === 'MEETING_TABLE')!;
  expect(meeting).toMatchObject({ x: 17000, y: 9500, w: 3000, d: 1200 });
  // The turned cluster's desks are turned with it.
  const turned = tables.filter(t => t.name === 'DESK_1400x700' && Math.abs(t.x - 9500) < 1000);
  expect(turned).toHaveLength(4);
  for (const t of turned) { expect(Math.round(t.rotation)).toBe(90); expect([t.w, t.d].map(Math.round)).toEqual([1400, 700]); }
});

it('draws the plan at a known scale, about 2000 px across', () => {
  const layout = readLayout(text), frame = layoutFrame(layout, layout.unit.cm);
  expect(Math.max(frame.width, frame.height)).toBeGreaterThan(1900);
  expect(Math.max(frame.width, frame.height)).toBeLessThan(2200);
  const a = frame.px({ x: 0, y: 0 }), b = frame.px({ x: 1000, y: 0 });         // 1 m of drawing
  expect(b.x - a.x).toBeCloseTo(100 * frame.s, 6);
  expect(frame.px({ x: 0, y: 1000 }).y).toBeLessThan(a.y);                    // y runs down the image
});

it('turns chair spots to face the nearest table edge, as the editor turns chairs', () => {
  const spot = (id: string, catalogId: string, x: number, y: number, rotation = 0, width = 50, depth = 50) =>
    ({ id, catalogId, position: { x, y }, rotation, width, depth, scale: { x: 1, y: 1, z: 1 } });
  const spots = [spot('t', 'table_spot', 300, 225, 0, 300, 120),
    spot('above', 'chair_spot', 200, 135, 123), spot('below', 'chair_spot', 300, 315), spot('left', 'chair_spot', 140, 225), spot('right', 'chair_spot', 460, 225),
    spot('far', 'chair_spot', 900, 900, 45)];
  faceTables(spots);
  // The same turns as the 8-seat meeting room layout: above 0, below 180, left 270, right 90.
  expect(Object.fromEntries(spots.slice(1).map(s => [s.id, s.rotation]))).toEqual({ above: 0, below: 180, left: 270, right: 90, far: 45 });
});

it('tells an office layout from a piece of furniture', async () => {
  const { layoutLike } = await import('$lib/services/cadLayout');
  expect(layoutLike(text)).toMatchObject({ pieces: 25 });
  const found = layoutLike(text)!;
  expect(found.w).toBeGreaterThan(20); expect(found.w).toBeLessThan(21); expect(found.d).toBeGreaterThan(12); expect(found.d).toBeLessThan(13);
  const desk = ['0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES',
    '0\nLWPOLYLINE\n8\n0\n90\n4\n70\n1\n10\n0\n20\n0\n10\n1600\n20\n0\n10\n1600\n20\n800\n10\n0\n20\n800', '0\nENDSEC\n0\nEOF'].join('\n');
  expect(layoutLike(desk)).toBeNull();
});

it('reads walls drawn as multilines (MLINE): each line of the multiline at its offset', () => {
  const layout = readLayout(readFileSync(new URL('./fixtures/cad/office-mline.dxf', import.meta.url), 'utf8'));
  const { minX, minY, maxX, maxY } = layout.bounds;
  // Top-justified multiline round 16 × 10 m: the points are the inner face, the 200 mm wall lies outside
  // them (offsets 0 and −282.8 along the 45° miter at each corner), so 16.4 × 10.4 m overall (plus the 3 % margin).
  expect((maxX - minX) / 1.06).toBeCloseTo(16400, -1); expect((maxY - minY) / 1.06).toBeCloseTo(10400, -1);
  const xs = layout.building.flat().map(p => p.x);
  expect(xs.some(x => Math.abs(x) < 1) && xs.some(x => Math.abs(x + 200) < 1)).toBe(true);           // both faces of the left wall
  expect(layout.pieces.map(p => p.kind).sort()).toEqual(['chair', 'chair', 'table', 'table']);
});

it('reads a plan drawn inside one block on a furniture layer, far from the origin', () => {
  const layout = readLayout(readFileSync(new URL('./fixtures/cad/office-in-block.dxf', import.meta.url), 'utf8'));
  expect(layout.building.length).toBeGreaterThanOrEqual(8);
  const { minX, maxX } = layout.bounds;
  expect(minX).toBeGreaterThan(240000); expect((maxX - minX) / 1.06).toBeCloseTo(16200, -2);
  expect(layout.pieces).toHaveLength(4);
});

it('reads a very large drawing whose lines are all on a furniture layer without overflowing the stack', () => {
  const line = (x: number, y: number) => `0\nLINE\n8\nFURNITURE\n10\n${x}\n20\n${y}\n30\n0\n11\n${x + 300}\n21\n${y}\n31\n0\n`;
  const lines: string[] = [];
  for (let i = 0; i < 200_000; i++) lines.push(line((i % 500) * 40, Math.floor(i / 500) * 40));
  const dxf = `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${lines.join('')}0\nENDSEC\n0\nEOF\n`;
  expect(readLayout(dxf).building.length).toBe(200_000);
}, 60_000);

it('finds chairs by size when blocks have no telling name, and desks drawn as rectangles beside their chair', () => {
  const { pieces } = readLayout(readFileSync(new URL('./fixtures/cad/office-unnamed.dxf', import.meta.url), 'utf8'));
  const chairs = pieces.filter(p => p.kind === 'chair'), tables = pieces.filter(p => p.kind === 'table');
  expect(chairs).toHaveLength(25);                          // 4 loose + 3 at workstations + 12 round the meeting table + 6 at drawn tables
  for (const c of chairs) expect([Math.round(c.w), Math.round(c.d)]).toEqual([620, 860]);        // seat 620 × 560 and its back arc
  // The door (also placed on a wall layer), the "editable" grab rail and the 5 m "12 seat" group are not pieces.
  // The cabinet (desk-sized, no chair near) is not a table; the diamond and the four-line table are.
  expect(tables.map(t => [Math.round(Math.max(t.w, t.d)), Math.round(Math.min(t.w, t.d))]).sort()).toEqual([[1000, 1000], [1350, 700], [1350, 700], [1350, 700], [1800, 800], [4000, 1200]]);
  const diamond = tables.find(t => Math.round(t.w) === 1000)!;
  expect([Math.round(diamond.x), Math.round(diamond.y), Math.round(diamond.rotation) % 90]).toEqual([4000, 6000, 45]);
  expect(pieces.every(p => p.x < 14000)).toBe(true);
});

it('makes walls from the drawing\'s wall and partition lines: parallel pairs, long single glass lines, not door leaves', () => {
  const l = (ax: number, ay: number, bx: number, by: number, glass = false) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, glass });
  const walls = cadWalls([
    l(0, 0, 4000, 0), l(0, 100, 4000, 100),                 // a 100 mm partition, 4 m
    l(5000, 0, 5000, 3000, true),                              // a single glass line, 3 m
    l(6000, 0, 6800, 400, true),                               // a 0.9 m glass door leaf
    l(0, 2000, 4000, 2000), l(0, 2900, 4000, 2900),           // 900 mm apart: two walls' faces, not one wall
  ], 0.1);
  expect(walls.map(w => [Math.round(w.thickness), w.glass, Math.round(Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y))]))
    .toEqual([[100, false, 4000], [100, true, 3000]]);
  expect(walls[0].start.y).toBeCloseTo(50);
});

it('adds the drawing\'s walls the plan reader missed, columns, and drops "doors" wider than a door', () => {
  const layout = { wallLines: [{ a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, glass: false }, { a: { x: 0, y: 100 }, b: { x: 4000, y: 100 }, glass: false },
    { a: { x: 0, y: 5000 }, b: { x: 4000, y: 5000 }, glass: false }, { a: { x: 0, y: 5150 }, b: { x: 4000, y: 5150 }, glass: false }],
    columns: [{ x: 2000, y: 2500, w: 600, d: 600, rotation: 0, round: false }] } as never;
  const floor = { walls: [{ id: 'w1', start: { x: 0, y: 510 }, end: { x: 400, y: 510 }, thickness: 20, height: 270, color: '#444' }],
    doors: [{ width: 90 }, { width: 1017 }], columns: [] } as never as Record<string, any>;
  addDrawingWalls(floor as never, layout, p => ({ x: p.x / 10, y: p.y / 10 }), 0.1);   // mm → cm
  expect(floor.walls.map((w: any) => [w.id, w.thickness])).toEqual([['w1', 20], ['cad-wall-1', 10]]);   // the one at y 510 cm is there already
  expect(floor.doors).toEqual([{ width: 90 }]);
  expect(floor.columns).toMatchObject([{ position: { x: 200, y: 250 }, shape: 'square', diameter: 60, height: 270 }]);
});

it('reads a plan\'s walls by their own layer name, inside a bound XREF named "…FURNITURE LAYOUT"', () => {
  const dxf = readFileSync(new URL('./fixtures/cad/office-unnamed.dxf', import.meta.url), 'utf8');
  const { wallLines, building } = readLayout(dxf);
  expect(building.length).toBeGreaterThanOrEqual(8);         // the A-WALL lines, not furniture
  expect(wallLines.length).toBeGreaterThanOrEqual(8);
});
