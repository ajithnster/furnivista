import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getCatalogItem } from '$lib/utils/furnitureCatalog';
import { createFurnitureModel } from '$lib/utils/furnitureModels3d';
import { kidneyOutline, insetOutline } from '$lib/utils/poolShapes';

// House-plan pieces whose 3D model used to be smaller or bigger than their plan symbol.
const ids = ['hanging_plant', 'clock', 'chandelier', 'floor_lamp', 'patio_chair', 'bench_outdoor', 'bbq_grill',
  'pool_kidney', 'pool_round', 'car_sedan', 'car_suv', 'lamp_post', 'lamp_post_double', 'trellis', 'arbor'];

describe('house models fill their plan footprint', () => {
  for (const id of ids) {
    it(id, () => {
      const def = getCatalogItem(id)!;
      expect(def).toBeTruthy();
      const box = new THREE.Box3().setFromObject(createFurnitureModel(id, def));
      const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
      const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThanOrEqual(Math.max(8, want * 0.12));
      near(size.x, def.width); near(size.z, def.depth);
      expect(Math.abs(centre.x)).toBeLessThanOrEqual(8); expect(Math.abs(centre.z)).toBeLessThanOrEqual(8);
    });
  }
});

describe('kidney pool outline', () => {
  it('fills exactly its width and depth, centred', () => {
    const pts = kidneyOutline(500, 280);
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    expect(Math.min(...xs)).toBeCloseTo(-250); expect(Math.max(...xs)).toBeCloseTo(250);
    expect(Math.min(...ys)).toBeCloseTo(-140); expect(Math.max(...ys)).toBeCloseTo(140);
    const inner = insetOutline(pts, 500, 280, 20);
    expect(Math.max(...inner.map(p => p.x))).toBeCloseTo(230);
    expect(Math.max(...inner.map(p => p.y))).toBeCloseTo(120);
  });
});
