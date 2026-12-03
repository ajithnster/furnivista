import { it, expect } from 'vitest';
import { roomProject } from './fixtures/project';
import { placeCustomModel, setCustomModelType } from '$lib/services/customModels';
import { validateCustomModelDefinitions } from '$lib/utils/customModelDefinitions';

const box = { id: 'box', name: 'Brown sofa', assetName: 'box.glb', sourceFilename: 'Box.glb',
  sha256: 'a'.repeat(64), byteLength: 20, width: 210, depth: 90, height: 85 };

it('places a typed model with its catalog type as the plan symbol and fallback', () => {
  const project = roomProject();
  project.customModels = [{ ...box, catalogId: 'sofa' }];
  const next = placeCustomModel(project, 'box', { x: 0, y: 0 });
  expect(next.floors.find(f => f.id === next.activeFloorId)!.furniture.at(-1)).toMatchObject({ catalogId: 'sofa', customModelId: 'box', width: 210 });
});

it('retypes a model and every placed copy without touching the input, and can clear the type', () => {
  const project = roomProject();
  project.customModels = [{ ...box }];
  const placed = placeCustomModel(placeCustomModel(project, 'box', { x: 0, y: 0 }), 'box', { x: 50, y: 0 });
  const before = structuredClone(placed);
  const typed = setCustomModelType(placed, 'box', 'sofa');
  expect(placed).toEqual(before);
  expect(typed.customModels![0].catalogId).toBe('sofa');
  const copies = typed.floors.flatMap(f => f.furniture).filter(item => item.customModelId === 'box');
  expect(copies).toHaveLength(2);
  expect(copies.every(item => item.catalogId === 'sofa')).toBe(true);
  const cleared = setCustomModelType(typed, 'box', undefined);
  expect(cleared.customModels![0].catalogId).toBeUndefined();
  expect(cleared.floors.flatMap(f => f.furniture).filter(item => item.customModelId === 'box').every(item => item.catalogId === 'custom-model')).toBe(true);
  expect(() => setCustomModelType(typed, 'missing', 'sofa')).toThrow('no longer defined');
});

it('accepts only placeable catalog furniture as a model type', () => {
  expect(validateCustomModelDefinitions([{ ...box, catalogId: 'bed_queen' }]).has('box')).toBe(true);
  for (const catalogId of ['no_such_item', 'sym_outlet', 'imported_object', 42]) {
    expect(() => validateCustomModelDefinitions([{ ...box, catalogId }])).toThrow('Invalid furniture type');
    expect(() => setCustomModelType(Object.assign(roomProject(), { customModels: [{ ...box }] }), 'box', catalogId as string)).toThrow();
  }
});
