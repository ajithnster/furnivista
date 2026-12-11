import { expect, it } from 'vitest';
import { get } from 'svelte/store';
import { createDefaultProject, loadProject, currentProject, undo, isTableModel, isTableItem, swapTables, removeAllTables } from '$lib/stores/project';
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
  expect(furniture().map(f => f.id)).toEqual(['c']);
});

it('refuses a model that is not in the project', () => {
  setup([]);
  expect(swapTables('d0', '', true, 'gone')).toBe(0);
});
