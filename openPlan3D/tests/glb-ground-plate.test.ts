import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeGLB } from '$lib/utils/glbContainer';
import { removeGroundPlate } from '$lib/utils/glbGroundPlate';
import { prepareCustomModel } from '$lib/services/customModelImport';

/** Closed boxes as one indexed primitive; each box is its own connected piece. */
function boxesGLB(boxes: [number, number, number, number, number, number][]) {
  const positions: number[] = [], indices: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const base = positions.length / 3;
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) positions.push(x, y, z);
    const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    for (const [a, b, c, d] of faces) indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
  }
  const pos = new Uint8Array(new Float32Array(positions).buffer), idx = new Uint8Array(new Uint32Array(indices).buffer);
  const binary = new Uint8Array(pos.length + idx.length); binary.set(pos); binary.set(idx, pos.length);
  const min = [0, 1, 2].map(k => Math.min(...positions.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map(k => Math.max(...positions.filter((_, i) => i % 3 === k)));
  return writeGLB({ binary, json: {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5125, count: indices.length, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.length }, { buffer: 0, byteOffset: pos.length, byteLength: idx.length }],
    buffers: [{ byteLength: binary.length }],
  } });
}

beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());

it('removes a generated floor slab so the model keeps its own footprint', async () => {
  // A 0.44 × 0.17 × 0.16 "sofa" standing on a 1 m slab, as TRELLIS exports.
  const glb = boxesGLB([[-0.22, -0.08, -0.085, 0.22, 0.085, 0.085], [-0.5, -0.092, -0.5, 0.5, -0.089, 0.5]]);
  const before = await prepareCustomModel(new File([glb], 'sofa.glb'));
  expect(before.dimensions.width).toBeCloseTo(1); before.dispose();
  const cleaned = removeGroundPlate(glb);
  expect(cleaned.removedVertices).toBe(8);
  const after = await prepareCustomModel(new File([new Uint8Array(cleaned.bytes)], 'sofa.glb'));
  try {
    expect(after.dimensions.width).toBeCloseTo(0.44);
    expect(after.dimensions.depth).toBeCloseTo(0.17);
    expect(after.dimensions.height).toBeCloseTo(0.165);
  } finally { after.dispose(); }
});

it('leaves flat models such as rugs, and slabs no wider than the piece, alone', () => {
  const rug = boxesGLB([[-1, 0, -0.7, 1, 0.01, 0.7]]);
  expect(removeGroundPlate(rug)).toEqual({ bytes: rug, removedVertices: 0 });
  const plinth = boxesGLB([[-0.5, 0.02, -0.4, 0.5, 0.8, 0.4], [-0.5, 0, -0.4, 0.5, 0.02, 0.4]]);
  expect(removeGroundPlate(plinth).removedVertices).toBe(0);
});

it('scales a model to the real width entered at import, keeping proportions', async () => {
  const { attachCustomModel } = await import('$lib/services/customModelImport');
  const { roomProject } = await import('./fixtures/project');
  const prepared = await prepareCustomModel(new File([boxesGLB([[-0.22, 0, -0.085, 0.22, 0.175, 0.085]])], 'sofa.glb'));
  try {
    const { model } = attachCustomModel(roomProject(), prepared, { name: 'Sofa', width: 230 }, []);
    expect(model.width).toBeCloseTo(230); expect(model.depth).toBeCloseTo(88.9, 1); expect(model.height).toBeCloseTo(91.5, 1);
    expect(() => attachCustomModel(roomProject(), prepared, { name: 'Sofa', width: 0 }, [])).toThrow('width above zero');
  } finally { prepared.dispose(); }
});
