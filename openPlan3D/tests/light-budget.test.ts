import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { budgetFittingLights } from '../src/lib/utils/lightBudget';

const fittings = (count: number) => {
  const root = new THREE.Group();
  for (let i = 0; i < count; i++) { const l = new THREE.PointLight(0xffffff, 1, 500); l.castShadow = true; root.add(l); }
  return root;
};

describe('light fitting budget', () => {
  it('keeps a plan with many ceiling lights within the GPU limits', () => {
    const root = fittings(24);
    const sun = new THREE.DirectionalLight(); sun.castShadow = true; root.add(sun);
    expect(budgetFittingLights(root)).toEqual({ lights: 16, shadows: 3 });
    const points = root.children.filter((c): c is THREE.PointLight => c instanceof THREE.PointLight);
    expect(points.filter(l => l.castShadow)).toHaveLength(3);
    expect(points.filter(l => l.visible)).toHaveLength(16);
    expect(sun.castShadow && sun.visible).toBe(true);
  });

  it('leaves a small plan as it was, and gives shadows back when fittings are removed', () => {
    const root = fittings(6);
    budgetFittingLights(root);
    root.children.slice(1).forEach(c => root.remove(c));
    expect(budgetFittingLights(root)).toEqual({ lights: 1, shadows: 1 });
    const small = fittings(2);
    expect(budgetFittingLights(small)).toEqual({ lights: 2, shadows: 2 });
  });
});
