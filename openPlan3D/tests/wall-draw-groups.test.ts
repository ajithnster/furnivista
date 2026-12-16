import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createSlopedBoxGeometry, groupFacesByMaterial } from '$lib/utils/slopedWallGeometry';

describe('wall faces grouped by material', () => {
  const inside = new THREE.MeshStandardMaterial(), outside = new THREE.MeshStandardMaterial();
  const faces = [outside, outside, inside, inside, inside, outside];

  for (const [name, make] of [
    ['a straight wall', () => createSlopedBoxGeometry(300, 12, 0, 270, 270)],
    ['a sloped wall', () => createSlopedBoxGeometry(300, 12, 0, 200, 270)],
  ] as const) {
    it(`draws ${name} once per material, keeping every triangle on its own material`, () => {
      const before = make();
      const geo = make();
      const triangles = (g: THREE.BufferGeometry, mats: THREE.Material[]) => g.groups.flatMap(group =>
        Array.from({ length: group.count / 3 }, (_, i) => {
          const at = group.start + i * 3;
          return `${mats[group.materialIndex!] === inside ? 'in' : 'out'}:${[0, 1, 2].map(k => g.index!.getX(at + k)).join(',')}`;
        })).sort();
      const materials = groupFacesByMaterial(geo, faces);
      expect(materials).toEqual([outside, inside]);
      expect(geo.groups).toHaveLength(2);
      expect(triangles(geo, materials)).toEqual(triangles(before, faces));
    });
  }

  it('leaves a box whose faces all differ as it is', () => {
    const geo = createSlopedBoxGeometry(100, 10, 0, 100, 100);
    const all = Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial());
    expect(groupFacesByMaterial(geo, all)).toBe(all);
    expect(geo.groups).toHaveLength(6);
  });
});
