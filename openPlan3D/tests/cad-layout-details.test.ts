import { expect, it } from 'vitest';
import * as THREE from 'three';
import { addDrawingDoors, checkedUnit, doorSwings, findStairs, lineDesks, repeatedChairs, roomName, wallPairs } from '$lib/services/cadLayout';

// Drawings in millimetres: 0.1 cm per unit.
const MM = 0.1;

it('names rooms from drawing texts, leaving sizes, tags and notes out', () => {
  expect(roomName('KITCHEN 6000x5540')).toEqual({ name: 'Kitchen', area: 6000 * 5540, type: 'kitchen' });
  expect(roomName('CANTEEN BLOCK 19265 X8960NO OF PERSON-86')?.name).toBe('Canteen block');
  expect(roomName('CANTEEN BLOCK 19265 X8960NO OF PERSON-86')?.type).toBe('diningRoom');
  expect(roomName('WORK  STATION 82406265 NO 20')?.name).toBe('Work station');
  expect(roomName('MEETING ROOM 1 9420X5000 NO 20')).toMatchObject({ name: 'Meeting room 1', type: 'office' });
  expect(roomName('RECEPTION /WAITING AREA 9520X6805')).toMatchObject({ name: 'Reception / waiting area', type: 'entryway' });
  expect(roomName('FEMALE TOILET 2425 x3690')?.type).toBe('bathroom');
  for (const note of ['JD -1 1200X2100', 'glass partition', 'openable frame', 'TV', 'D2', 'W1', 'SERVICE COUNTER', 'HAND WASH', 'DN'])
    expect(roomName(note), note).toBeNull();
});

it('finds a straight flight from its treads, and not from a few parallel lines', () => {
  // Ten treads 1200 mm long, 280 mm apart, along y.
  const treads = Array.from({ length: 10 }, (_, i) => { const a = { x: 0, y: i * 280 }, b = { x: 1200, y: i * 280 }; return { a, b, path: [a, b] }; });
  const [flight, ...more] = findStairs(treads, MM);
  expect(more).toHaveLength(0);
  expect(flight).toMatchObject({ x: 600, y: 1260, width: 1200, depth: 2520, treads: 10 });
  expect(flight.paths).toHaveLength(10);
  expect(findStairs(treads.slice(0, 4), MM)).toHaveLength(0);
  // Lines 1.2 m apart are rooms side by side, not treads.
  expect(findStairs(treads.map(t => ({ ...t, a: { ...t.a, y: t.a.y * 4 }, b: { ...t.b, y: t.b.y * 4 } })).map(t => ({ ...t, path: [t.a, t.b] })), MM)).toHaveLength(0);
});

it('takes a quarter arc with its leaf for a door swing, not a chair back', () => {
  const hinge = { x: 0, y: 0 }, shut = { x: 900, y: 0 }, open = { x: 0, y: 900 };
  const mid = { x: 900 * Math.SQRT1_2, y: 900 * Math.SQRT1_2 };
  const leaf = [{ a: hinge, b: open }];
  expect(doorSwings([{ c: hinge, a: shut, b: open, mid }], leaf, MM)).toEqual([{ hinge, a: shut, b: open }]);
  expect(doorSwings([{ c: hinge, a: shut, b: open, mid }], [], MM)).toHaveLength(0);            // no leaf
  const small = { c: hinge, a: { x: 200, y: 0 }, b: { x: 0, y: 200 }, mid: { x: 141, y: 141 } };
  expect(doorSwings([small], [{ a: hinge, b: { x: 0, y: 200 } }], MM)).toHaveLength(0);      // 20 cm: a chair
});

it('reads a wall drawn on a dimension layer as its two faces, not single dimension lines', () => {
  const faces = [{ a: { x: 0, y: 0 }, b: { x: 8000, y: 0 } }, { a: { x: 0, y: 230 }, b: { x: 8000, y: 230 } }];
  const dims = [{ a: { x: 0, y: 1500 }, b: { x: 8000, y: 1500 } }, { a: { x: 0, y: 2300 }, b: { x: 8000, y: 2300 } }];
  expect(wallPairs([...faces, ...dims], MM)).toHaveLength(2);
});

it('puts a door swing in its wall, hinged and opening as drawn; two meeting swings are a double door', () => {
  const floor = { walls: [{ id: 'w', start: { x: 0, y: 0 }, end: { x: 1000, y: 0 }, thickness: 10 }], doors: [] } as never;
  const plan = (p: { x: number; y: number }) => p;
  // Hinge at x 100, shut leaf towards +x, opening to +y.
  addDrawingDoors(floor, [{ hinge: { x: 100, y: 0 }, a: { x: 190, y: 0 }, b: { x: 100, y: 90 } }], plan);
  const [door] = (floor as { doors: { position: number; width: number; swingDirection: string; flipSide: boolean; type: string }[] }).doors;
  expect(door).toMatchObject({ position: 0.145, width: 90, swingDirection: 'right', flipSide: false, type: 'single' });
  addDrawingDoors(floor, [
    { hinge: { x: 400, y: 0 }, a: { x: 475, y: 0 }, b: { x: 400, y: 75 } },
    { hinge: { x: 550, y: 0 }, a: { x: 475, y: 0 }, b: { x: 550, y: 75 } },
  ], plan);
  const doors = (floor as { doors: { position: number; width: number; type: string }[] }).doors;
  expect(doors.find(d => d.type === 'double')).toMatchObject({ width: 150, position: 0.475 });
});

it('desks drawn as loose lines are found; stair treads are not', () => {
  const line = (x1: number, y1: number, x2: number, y2: number) => ({ type: 'LINE', vertices: [{ x: x1, y: y1 }, { x: x2, y: y2 }] });
  // A 180 × 90 cm desk in millimetres: four lines.
  const desk = [line(0, 0, 1800, 0), line(1800, 0, 1800, 900), line(1800, 900, 0, 900), line(0, 900, 0, 0)];
  const found = lineDesks(desk, new THREE.Matrix4(), 0.1);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ x: 900, y: 450 });
  expect(Math.round(Math.max(found[0].w, found[0].d))).toBe(1800);
  // A flight of 1.2 m treads every 280 mm: no desk.
  const treads = Array.from({ length: 10 }, (_, i) => line(0, i * 280, 1200, i * 280));
  expect(lineDesks(treads, new THREE.Matrix4(), 0.1)).toHaveLength(0);
});

it('trusts the drawing’s dimensions over a header left at inches', () => {
  const dims = (values: number[]) => ({ entities: values.map(v => ({ type: 'DIMENSION', actualMeasurement: v })), blocks: {} });
  // Millimetre dimensions (doors, rooms) under an "inches" header: millimetres.
  expect(checkedUnit([0.0254, 'inches'], dims([900, 2500, 450, 600, 5366, 4100, 1210]))?.[1]).toBe('millimetres');
  // A real inch drawing (36" doors, 10' rooms) keeps its inches.
  expect(checkedUnit([0.0254, 'inches'], dims([36, 120, 96, 48, 30, 144]))?.[1]).toBe('inches');
  // Too few dimensions to tell: the header stands.
  expect(checkedUnit([0.0254, 'inches'], dims([900, 2500]))?.[1]).toBe('inches');
});

it('finds chairs drawn as loose lines by their repeats', () => {
  // A 55 × 55 cm chair in mm: seat square, back bar, two arms; copied four times 1 m apart.
  const chair = (ox: number) => [
    [{ x: ox, y: 0 }, { x: ox + 550, y: 0 }, { x: ox + 550, y: 500 }, { x: ox, y: 500 }, { x: ox, y: 0 }],
    [{ x: ox, y: 500 }, { x: ox + 550, y: 550 }],
    [{ x: ox, y: 0 }, { x: ox, y: 450 }],
    [{ x: ox + 550, y: 0 }, { x: ox + 550, y: 450 }],
  ];
  const paths = [0, 1000, 2000, 3000].flatMap(chair);
  const found = repeatedChairs(paths, MM);
  expect(found).toHaveLength(4);
  expect(found.every(c => c.kind === 'chair' && Math.round(c.w * MM) === 55)).toBe(true);
  // Drawn once only: nothing repeats, no chair.
  expect(repeatedChairs(chair(0), MM)).toHaveLength(0);
});
