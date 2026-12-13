import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createWorkstationModel } from '$lib/workstation/workstationModel3d';
import { DEFAULT_WORKSTATION, workstationColors } from '$lib/workstation/workstationItem';
import { withParts } from '$lib/workstation/workstationGeometry';

describe('workstation 3D model', () => {
  it('a pedestal stands on four castors on the floor, at its full height', () => {
    const c = withParts(DEFAULT_WORKSTATION, [{ id: 'p1', kind: 'pedestal', x: 0, y: 0, w: 45, d: 45, h: 65, rot: 0 }]);
    const model = createWorkstationModel(c, workstationColors(c)), box = new THREE.Box3().setFromObject(model);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.max.y).toBeCloseTo(65);
    const wheels: THREE.Mesh[] = [];
    model.traverse(o => { if (o instanceof THREE.Mesh && o.geometry instanceof THREE.CylinderGeometry) wheels.push(o); });
    expect(wheels).toHaveLength(4);
    // Each wheel reaches the plate under the body: nothing floats.
    for (const w of wheels) {
      const b = new THREE.Box3().setFromObject(w);
      expect(b.min.y).toBeCloseTo(0); expect(b.max.y).toBeGreaterThan(3.4);
    }
  });
});
