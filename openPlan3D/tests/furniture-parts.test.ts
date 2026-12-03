import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cleanPartColors, clusterColors, modelParts, partAtHit, regionAtUV, type RegionInfo } from '$lib/utils/furnitureParts';
import { readProject } from '$lib/utils/projectValidation';

type RGB = [number, number, number];
const noisy = (c: RGB, n: number, seed = 1): RGB[] => Array.from({ length: n }, (_, i) => {
  const j = ((i * 9301 + seed * 49297) % 233280) / 233280 * 12 - 6;
  return [c[0] + j, c[1] - j, c[2] + j / 2] as RGB;
});

it('finds a dark frame and a light seat, darkest first', () => {
  const centroids = clusterColors([...noisy([20, 20, 22], 600), ...noisy([180, 182, 185], 400, 2)]);
  expect(centroids).toHaveLength(2);
  expect(centroids[0][0]).toBeLessThan(40);
  expect(centroids[1][0]).toBeGreaterThan(160);
});

it('treats one colour with shading as one region', () => {
  expect(clusterColors(noisy([120, 90, 60], 1000))).toHaveLength(1);
});

it('folds a tiny colour into its nearest region', () => {
  const centroids = clusterColors([...noisy([20, 20, 20], 500), ...noisy([200, 200, 200], 480, 3), ...noisy([230, 30, 30], 10, 4)]);
  expect(centroids).toHaveLength(2);
});

it('lists named materials as parts and picks them from a hit', () => {
  const wood = new THREE.MeshStandardMaterial({ name: 'wood', color: '#8b5a2b' });
  const metal = new THREE.MeshStandardMaterial({ name: 'metal', color: '#333333' });
  const model = new THREE.Group();
  const legs = new THREE.Mesh(new THREE.BoxGeometry(), metal), top = new THREE.Mesh(new THREE.BoxGeometry(), wood);
  model.add(legs, top);
  const parts = modelParts(model);
  expect(parts.map(p => p.id).sort()).toEqual(['m:metal', 'm:wood']);
  expect(parts.find(p => p.id === 'm:wood')!.swatch).toBe('#8b5a2b');
  expect(partAtHit({ object: legs } as unknown as THREE.Intersection, parts, null)).toBe('m:metal');
});

it('has no parts for a single plain material', () => {
  const model = new THREE.Group(); model.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
  expect(modelParts(model)).toEqual([]);
});

it('maps a texture coordinate to its region', () => {
  const data = new Uint8ClampedArray([10, 10, 10, 255, 200, 200, 200, 255]);   // 2×1: dark | light
  const info: RegionInfo = { centroids: [[10, 10, 10], [200, 200, 200]], width: 2, height: 1, data };
  expect(regionAtUV(info, new THREE.Vector2(0.2, 0.5))).toBe(0);
  expect(regionAtUV(info, new THREE.Vector2(0.8, 0.5))).toBe(1);
  expect(regionAtUV(info, new THREE.Vector2(1.8, 0.5))).toBe(1);     // repeats
});

it('keeps only well-formed part colours', () => {
  expect(cleanPartColors({ 'm:wood': '#AABBCC', 'r:1': '#000000', bad: '#ffffff', 'r:x': '#ffffff', 'm:metal': 'red' }))
    .toEqual({ 'm:wood': '#aabbcc', 'r:1': '#000000' });
  expect(cleanPartColors({})).toBeUndefined();
});

it('accepts saved part colours and rejects malformed ones', () => {
  const project = (partColors: unknown) => ({ id: 'p', name: 'P', createdAt: '2026-01-01', updatedAt: '2026-01-01', activeFloorId: 'g',
    floors: [{ id: 'g', name: 'G', level: 0, walls: [], doors: [], windows: [], rooms: [],
      furniture: [{ id: 'c1', catalogId: 'chair', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, partColors }] }] } as unknown);
  expect(readProject(project({ 'm:wood': '#112233' })).floors[0].furniture[0].partColors).toEqual({ 'm:wood': '#112233' });
  expect(() => readProject(project(['#112233']))).toThrow();
});
