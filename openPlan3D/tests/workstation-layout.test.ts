import { afterEach, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { addWorkstation, createDefaultProject, currentProject } from '$lib/stores/project';
import { readProject } from '$lib/utils/projectValidation';
import { DEFAULT_WORKSTATION, chairPlaces, seatPlaces, workstationSize, type WorkstationConfig } from '$lib/workstation/workstationItem';
import { clusterCosting, clusterPartLines, requirements, standardAssembly } from '$lib/workstation/workstationBom';
import { assemblyToFree, newPart, partBox, withParts } from '$lib/workstation/workstationGeometry';
import { duplicateOf, placePiece, resizePart, snapMove, snapTargets, stretchTo, turnPart } from '$lib/workstation/workstationLayout';

afterEach(() => currentProject.set(null));
const build = (changes: Partial<WorkstationConfig> = {}): WorkstationConfig => ({ ...DEFAULT_WORKSTATION, ...changes });
const laidOut = (c: WorkstationConfig) => withParts(c, assemblyToFree(c));

it('a standard build laid out as parts keeps its size, seats and price', () => {
  for (const c of [build({ sides: 'double', seats: 8 }), build({ sides: 'single', seats: 4, privacy: 'fabric', wireTray: false })]) {
    const free = laidOut(c);
    expect(free.sides).toBe(c.sides);
    expect(free.seats).toBe(c.seats);
    expect(workstationSize(free).width).toBeCloseTo(workstationSize(c).width, 5);
    expect(workstationSize(free).depth).toBeCloseTo(workstationSize(c).depth, 5);
    expect(workstationSize(free).height).toBe(workstationSize(c).height);
    // Priced as the slot assembly of the same build (the sheet's parts at the sheet's prices).
    expect(clusterCosting(free).price).toBeCloseTo(clusterCosting({ ...c, assembly: standardAssembly(c) }).price, 6);
    expect(seatPlaces(free)).toEqual(seatPlaces(c));
  }
});

it('a stretched part is priced in proportion and listed at its size', () => {
  const one = (w: number) => withParts(build(), [{ ...newPart('top', 'p1'), w }]);
  const base = clusterPartLines(one(120)).find(l => l.part.id === 'tabletop')!;
  const long = clusterPartLines(one(150)).find(l => l.key.startsWith('tabletop@'))!;
  expect(long.price).toBeCloseTo(base.price! * 1.25, 6);
  expect(long.part.size).toBe('1500 × 600');
  // Materials scale with it.
  const req = requirements([{ config: one(150), qty: 2 }]);
  expect(req.parts.find(l => l.part.id === 'tabletop@1500 × 600')?.qty).toBe(2);
  // A wire tray's depth picks the single or double tray.
  const tray = withParts(build(), [{ ...newPart('wireTray', 'p1', 0, 0, 0, 1) }]);
  expect(clusterPartLines(tray).map(l => l.key)).toContain('wireTraySingle');
  // A flip box stretches; its price follows its length (the sheet's 250 mm box at its price).
  const box = withParts(build(), [{ ...newPart('flipbox', 'p1'), w: 50, d: 12 }]);
  const line = clusterPartLines(box).find(l => l.key.startsWith('flipbox@'))!;
  expect(line.price).toBeCloseTo(810 * 2, 6);
  expect(line.part.size).toBe('500 × 120');
});

it('sides and seats follow from the tops', () => {
  const two = withParts(build(), [newPart('top', 'a', 0, 30), newPart('top', 'b', 0, -30, 180)]);
  expect(two).toMatchObject({ sides: 'double', seats: 2 });
  const l = withParts(build(), [newPart('top', 'a', 0, 0), newPart('top', 'b', 90, 30, 90)]);
  expect(l).toMatchObject({ sides: 'single', seats: 2 });
  // The turned top's seat is beside it, and its chair faces it.
  const seats = seatPlaces(l);
  expect(seats).toContainEqual(expect.objectContaining({ rot: 90 }));
  const chairs = chairPlaces({ position: { x: 0, y: 0 }, rotation: 0 }, l);
  expect(chairs.map(c => c.rotation).sort()).toEqual([180, 270]);
});

it('moving snaps to a neighbour; stretching keeps the far edge', () => {
  const a = newPart('top', 'a', 0, 0), b = newPart('top', 'b', 200, 3);
  const targets = snapTargets([a, b], new Set(['b']), null);
  const moved = snapMove(b, 123, 2, targets, 5);
  expect(partBox(moved.part).x).toBe(60);       // its left edge on a's right edge
  expect(moved.part.y).toBe(0);
  expect(moved.guides.x).toBe(60);
  const stretched = stretchTo(a, 'r', { x: 100.4, y: 0 }, null, 5).part;
  expect(partBox(stretched)).toEqual({ x: -60, y: -30, w: 160, h: 60 });
  // Pedestals do not stretch; sizes keep to their limits.
  const ped = newPart('pedestal', 'p');
  expect(stretchTo(ped, 'r', { x: 100, y: 0 }, null, 5).part).toEqual(ped);
  expect(resizePart(a, 'w', 9999).w).toBe(360);
  // A turned top stretches along its own length from the top and bottom edges.
  const turned = turnPart(a);
  expect(stretchTo(turned, 'b', { x: 0, y: 90 }, null, 5).part).toMatchObject({ w: 150, rot: 90 });
});

it('duplicates lie alongside; new pieces get fresh ids', () => {
  const a = newPart('top', 'p1');
  expect(duplicateOf(a, 'p2')).toMatchObject({ id: 'p2', x: 120, y: 0 });
  expect(placePiece([a], 'glass', 0, 0, -30)).toMatchObject({ id: 'p2', kind: 'glass', w: 120, h: 35 });
});

it('a laid-out workstation saves and loads; broken parts are refused', () => {
  currentProject.set(createDefaultProject('t'));
  const free = withParts(build(), [newPart('top', 'a', 0, 30), newPart('top', 'b', 150, 30), newPart('glass', 'g', 75, 0)]);
  addWorkstation(free, { x: 0, y: 0 });
  const saved = readProject(JSON.parse(JSON.stringify(get(currentProject))));
  expect(saved.floors[0].furniture[0].workstation!.parts).toHaveLength(3);
  expect(saved.floors[0].furniture[0].width).toBe(270);
  const broken = JSON.parse(JSON.stringify(get(currentProject)));
  broken.floors[0].furniture[0].workstation.parts[0].rot = 45;
  expect(() => readProject(broken)).toThrow(/rot/);
  const wrongSeats = JSON.parse(JSON.stringify(get(currentProject)));
  wrongSeats.floors[0].furniture[0].workstation.seats = 5;
  expect(() => readProject(wrongSeats)).toThrow(/seats/);
});

it('a stretched size becomes a part of its own, priced as estimated or as typed', async () => {
  const { stretchedParts, applyCatalog, catalogSeed, PARTS: parts } = await import('$lib/workstation/workstationBom');
  const free = withParts(build(), [{ ...newPart('top', 'a'), w: 140 }, newPart('top', 'b', 0, 70)]);
  const [s, ...rest] = stretchedParts(free);
  expect(rest).toHaveLength(0);
  expect(s.part).toMatchObject({ id: 'tabletop-1400x600', size: '1400 × 600', basedOn: 'tabletop', kind: 'made' });
  expect(s.part.priceDouble! / 765).toBeCloseTo(140 / 120, 3);
  expect(s.piece).toEqual({ part: 'tabletop-1400x600', kind: 'top', w: 140, d: 60, h: 2.5 });
  const before = clusterCosting(free).price;
  // Kept in the catalogue at a price of its own: the layout now prices it at that price, not stretched.
  const seed = catalogSeed();
  applyCatalog({ materials: seed.materials, parts: [{ ...s.part, priceDouble: 1000, priceSingle: 950 }], pieces: [s.piece] });
  expect(parts['tabletop-1400x600']).toBeDefined();
  expect(stretchedParts(free)).toHaveLength(0);
  expect(clusterPartLines(free).find(l => l.key === 'tabletop-1400x600')?.price).toBe(950);   // both tops face one way: single-sided
  expect(clusterCosting(free).price).not.toBeCloseTo(before, 2);
  // Loading the same catalogue again adds nothing twice.
  expect(applyCatalog({ materials: [], parts: [{ ...s.part, priceDouble: 1000, priceSingle: 950 }], pieces: [s.piece] })).toBe(0);
});
