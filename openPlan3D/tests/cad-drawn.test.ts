import { expect, it } from 'vitest';
import { addDrawingWalls, curveWalls, drawnPieces, type CadLayout, type LayoutPiece } from '$lib/services/cadLayout';
import { readProject } from '$lib/utils/projectValidation';

// Drawing units are millimetres: 0.1 cm each.
const CM = 0.1;
const circle = (cx: number, cy: number, r: number, n = 48) => Array.from({ length: n + 1 }, (_, i) => ({ x: cx + r * Math.cos(i / n * 2 * Math.PI), y: cy + r * Math.sin(i / n * 2 * Math.PI) }));
const arc = (r: number, from: number, to: number, n = 60) => Array.from({ length: n + 1 }, (_, i) => { const a = from + (to - from) * i / n; return { x: r * Math.cos(a), y: r * Math.sin(a) }; });
const bounds = { minX: -5000, minY: -5000, maxX: 5000, maxY: 5000 };

it('turns a drawn round table into a solid footprint, smooth and the right size', () => {
  const [table] = drawnPieces([circle(1000, 1000, 600)], [], CM, bounds);
  expect(table).toBeDefined();
  expect(table.w * CM).toBeGreaterThan(115);
  expect(table.w * CM).toBeLessThan(130);
  expect(Math.abs(table.x - 1000) * CM).toBeLessThan(5);
  // Round, not stepped: many points, all near the circle (the 2.5 cm grid and thickened lines allow a little).
  const ring = table.rings[0];
  expect(ring.length).toBeGreaterThan(16);
  const radii = ring.map(p => Math.hypot(p.x - 1000, p.y - 1000) * CM);
  expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(7);
});

it('leaves out strokes, rugs too large to be furniture, and lines on a chair or table', () => {
  const line = [{ x: -3000, y: 0 }, { x: -1000, y: 0 }];
  const rug = [{ x: -4000, y: -4000 }, { x: 0, y: -4000 }, { x: 0, y: -1000 }, { x: -4000, y: -1000 }, { x: -4000, y: -4000 }];
  const chair: LayoutPiece = { kind: 'chair', name: 'c', x: 2000, y: 2000, w: 600, d: 600, rotation: 0 };
  expect(drawnPieces([line, rug, circle(2000, 2000, 250)], [chair], CM, bounds)).toEqual([]);
});

it('pairs the two faces of a curved partition into one continuous wall, as thick as the gap', () => {
  const walls = curveWalls([{ pts: arc(5000, 0, Math.PI), glass: true, alone: false }, { pts: arc(5125, 0, Math.PI), glass: true, alone: false }], CM);
  expect(walls.length).toBeGreaterThan(25);
  for (const w of walls) { expect(w.thickness * CM).toBeCloseTo(12.5, 0); expect(w.glass).toBe(true); }
  for (let i = 1; i < walls.length; i++) expect(Math.hypot(walls[i].start.x - walls[i - 1].end.x, walls[i].start.y - walls[i - 1].end.y)).toBeLessThan(1);
});

it('keeps every piece of a curved wall when adding it to the plan (end to end, none hides the next)', () => {
  const pieces = curveWalls([{ pts: arc(5000, 0, Math.PI), glass: false, alone: true }, { pts: arc(5125, 0, Math.PI), glass: false, alone: true }], CM);
  const floor = { walls: [], doors: [], columns: [] } as never as Parameters<typeof addDrawingWalls>[0];
  const layout = { wallLines: [], curveWalls: pieces, columns: [] } as unknown as CadLayout;
  addDrawingWalls(floor, layout, p => ({ x: p.x * CM, y: p.y * CM }), CM);
  expect(floor.walls).toHaveLength(pieces.length);
  // A wall drawn again over one already there is still left out.
  addDrawingWalls(floor, layout, p => ({ x: p.x * CM, y: p.y * CM }), CM);
  expect(floor.walls).toHaveLength(pieces.length);
});

it('accepts a saved furniture outline and rejects a malformed one', () => {
  const project = (outline: unknown) => ({ id: 'p', name: 'P', createdAt: '2026-01-01', updatedAt: '2026-01-01', activeFloorId: 'g',
    floors: [{ id: 'g', name: 'G', level: 0, walls: [], doors: [], windows: [], rooms: [],
      furniture: [{ id: 'd1', catalogId: 'drawn_furniture', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, outline }] }] } as unknown);
  const square = [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 10, y: 10 }, { x: -10, y: 10 }];
  expect(readProject(project(square)).floors[0].furniture[0].outline).toEqual(square);
  expect(() => readProject(project(square.slice(0, 2)))).toThrow();
  expect(() => readProject(project([...square.slice(0, 3), { x: 'a', y: 0 }]))).toThrow();
  expect(() => readProject(project([...square.slice(0, 3), { x: 5000, y: 0 }]))).toThrow();
});
