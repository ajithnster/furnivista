import { expect, it } from 'vitest';
import { get } from 'svelte/store';
import { createDefaultProject, loadProject, currentProject, undo, isTableModel, isTableItem, swapTables, removeAllTables, clearTableSpots, deleteElements, TABLE_SPOT } from '$lib/stores/project';
import type { CustomModelDef } from '$lib/models/types';

const model = (over: Partial<CustomModelDef> = {}): CustomModelDef => ({ id: 'm1', name: 'office_table_1200x600x750', assetName: 'm1.glb',
  sourceFilename: 'office_table_1200x600x750.dxf', sha256: '0'.repeat(64), byteLength: 1, width: 120, depth: 60, height: 72.5, ...over });

function setup(models: CustomModelDef[] = [model()]) {
  const project = createDefaultProject();
  project.customModels = models;
  project.floors[0].furniture = [0, 200, 400].map((x, i) => ({ id: `d${i}`, catalogId: 'desk', position: { x, y: 0 }, rotation: 90, scale: { x: 1, y: 1, z: 1 } }));
  project.floors[0].furniture.push({ id: 'c', catalogId: 'office_chair', position: { x: 0, y: 80 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } });
  loadProject(project);
}
const furniture = () => get(currentProject)!.floors[0].furniture;

it('treats an imported model as a table by its type, else by its name', () => {
  expect(isTableModel(model())).toBe(true);
  expect(isTableModel(model({ name: 'Workstation 4-pack' }))).toBe(true);
  expect(isTableModel(model({ name: 'Lounge sofa' }))).toBe(false);
  expect(isTableModel(model({ name: 'table chair' }))).toBe(false);
  expect(isTableModel(model({ name: 'Thing', catalogId: 'desk' }))).toBe(true);
  expect(isTableModel(model({ name: 'Coffee table', catalogId: 'sofa' }))).toBe(false);
});

it('fills every table slot of the kind with an imported table, keeping each slot, in one undo step', () => {
  setup();
  expect(swapTables('d1', '', true, 'm1')).toBe(3);
  for (const fi of furniture().filter(f => f.id.startsWith('d'))) {
    expect(fi).toMatchObject({ customModelId: 'm1', catalogId: 'custom-model', width: 140, depth: 70, height: 72.5, rotation: 90 });
    expect(isTableItem(fi)).toBe(true);
  }
  expect(furniture().find(f => f.id === 'c')!.customModelId).toBeUndefined();
  undo();
  expect(furniture().every(f => !f.customModelId)).toBe(true);
});

it('fills a single slot, swaps imported tables back to a catalogue table and removes them with the tables', () => {
  setup();
  expect(swapTables('d2', '', false, 'm1')).toBe(1);
  expect(furniture().filter(f => f.customModelId).map(f => f.id)).toEqual(['d2']);
  expect(swapTables('d2', 'desk', true)).toBe(1);
  expect(furniture().find(f => f.id === 'd2')).toMatchObject({ catalogId: 'desk' });
  expect(furniture().find(f => f.id === 'd2')!.customModelId).toBeUndefined();
  swapTables('d0', '', true, 'm1');
  expect(removeAllTables()).toBe(3);
  expect(furniture().filter(f => f.catalogId === TABLE_SPOT).map(f => f.id)).toEqual(['d0', 'd1', 'd2']);
});

it('removing tables keeps their places as table spots, which a table refills; clearing spots deletes them', () => {
  setup();
  swapTables('d0', '', false, 'm1');                       // one imported 120 × 60 table in a desk slot
  expect(removeAllTables()).toBe(3);
  const spots = furniture().filter(f => f.catalogId === TABLE_SPOT);
  expect(spots).toHaveLength(3);
  for (const spot of spots) expect(spot).toMatchObject({ width: 140, depth: 70, rotation: 90 });
  expect(spots[0].customModelId).toBeUndefined();
  expect(furniture().find(f => f.id === 'c')!.catalogId).toBe('office_chair');
  expect(removeAllTables()).toBe(0);                       // spots are not removed again
  expect(swapTables('d1', '', true, 'm1')).toBe(3);          // a table on any spot fills them all
  expect(furniture().filter(f => f.customModelId === 'm1')).toHaveLength(3);
  undo();
  expect(clearTableSpots()).toBe(3);
  expect(furniture().map(f => f.id)).toEqual(['c']);
});

it('Delete on a table leaves its spot; Delete on the spot, or on other furniture, removes it', () => {
  setup();
  deleteElements(['d0']);
  expect(furniture().find(f => f.id === 'd0')!.catalogId).toBe(TABLE_SPOT);
  deleteElements(['d0', 'd1', 'c']);
  expect(furniture().map(f => [f.id, f.catalogId])).toEqual([['d1', TABLE_SPOT], ['d2', 'desk']]);
  undo();
  expect(furniture().map(f => [f.id, f.catalogId])).toEqual([['d0', TABLE_SPOT], ['d1', 'desk'], ['d2', 'desk'], ['c', 'office_chair']]);
});

it('refuses a model that is not in the project', () => {
  setup([]);
  expect(swapTables('d0', '', true, 'gone')).toBe(0);
});

it('fills only the chairs and tables in one room when asked (the room the dropped-on piece stands in)', async () => {
  const { detectRooms } = await import('$lib/utils/roomDetection');
  const { sameRoomIds, swapSeats, CHAIR_SPOT } = await import('$lib/stores/project');
  const project = createDefaultProject(), floor = project.floors[0];
  const w = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 10, height: 280, color: '#fff' });
  floor.walls = [w('a', 0, 0, 600, 0), w('b', 600, 0, 600, 300), w('c', 600, 300, 0, 300), w('d', 0, 300, 0, 0), w('m', 300, 0, 300, 300)];
  floor.rooms = detectRooms(floor.walls);
  expect(floor.rooms).toHaveLength(2);
  floor.furniture = [50, 150, 250, 350, 450].map((x, i) => ({ id: `s${i}`, catalogId: CHAIR_SPOT, position: { x, y: 150 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } }));
  floor.furniture.push({ id: 't', catalogId: TABLE_SPOT, position: { x: 150, y: 220 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } });
  loadProject(project);
  const room = sameRoomIds('s1')!;
  expect([...room].sort()).toEqual(['s0', 's1', 's2', 't']);
  expect(swapSeats('s1', 'office_chair', true, room)).toBe(3);
  expect(furniture().map(f => f.catalogId)).toEqual(['office_chair', 'office_chair', 'office_chair', CHAIR_SPOT, CHAIR_SPOT, TABLE_SPOT]);
  expect(swapTables('t', 'desk', true, undefined, room)).toBe(1);
  expect(sameRoomIds('s4')).toEqual(new Set(['s3', 's4']));
});

it('counts the pieces "All" would change before one is swapped, and All changes just those', async () => {
  const { seatsOfKind, tablesOfKind, swapSeats } = await import('$lib/stores/project');
  setup();
  // A drop changes one table; the others of its kind are what "All" offers.
  expect([...tablesOfKind('d1')].sort()).toEqual(['d0', 'd1', 'd2']);
  expect(swapTables('d1', '', false, 'm1')).toBe(1);
  expect(furniture().filter(f => f.customModelId).map(f => f.id)).toEqual(['d1']);
  // All: undo the single swap, then every one of the kind.
  undo();
  expect(tablesOfKind('d1').size).toBe(3);
  expect(swapTables('d1', '', true, 'm1')).toBe(3);
  expect(furniture().filter(f => f.customModelId)).toHaveLength(3);
  expect([...seatsOfKind('c')]).toEqual(['c']);                     // the only chair: nothing more to offer
  expect(swapSeats('c', 'rockworth_aurex', false)).toBe(1);
});
