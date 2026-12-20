import { afterEach, describe, expect, it, vi } from 'vitest';
import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsSpecular, KHRTextureTransform } from '@gltf-transform/extensions';
import { optimizeModel } from '$lib/catalog/modelOptimizer';
import { prepareCustomModel } from '$lib/services/customModelImport';

// A 2 × 2 PNG of four colours (a one-colour texture would be pruned to a plain colour).
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGM4wcDAAMIMJ06cYAAAGEYD6T3EJeoAAAAASUVORK5CYII='), c => c.charCodeAt(0));

/** A manufacturer-style GLB: a dense fabric seat (tiled texture, a specular effect) and a textured leg without
 *  texture coordinates, 0.6 × 1 × 0.6 m. */
async function sample(): Promise<Uint8Array> {
  const doc = new Document(), buffer = doc.createBuffer();
  const texture = doc.createTexture('fabric').setImage(PNG).setMimeType('image/png');
  const fabric = doc.createMaterial('fabric').setBaseColorTexture(texture).setNormalTexture(texture);
  fabric.getBaseColorTextureInfo()!.setExtension('KHR_texture_transform',
    doc.createExtension(KHRTextureTransform).createTransform().setScale([2, 3]).setOffset([0, -0.5]));
  fabric.setExtension('KHR_materials_specular', doc.createExtension(KHRMaterialsSpecular).createSpecular().setSpecularFactor(0.5));
  // A 100 × 100 grid (20 000 triangles), curved so it does not simplify to nothing.
  const n = 101, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i / (n - 1), z = j / (n - 1);
    pos.push(x * 0.6 - 0.3, 0.45 + 0.05 * Math.sin(x * 9) * Math.cos(z * 7), z * 0.6 - 0.3); nor.push(0, 1, 0); uv.push(x, z);
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
  const acc = (type: 'VEC3' | 'VEC2' | 'SCALAR', array: Float32Array | Uint32Array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const seat = doc.createPrimitive().setMaterial(fabric).setIndices(acc('SCALAR', new Uint32Array(idx)))
    .setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv)));
  const leg = doc.createPrimitive().setMaterial(doc.createMaterial('metal').setBaseColorTexture(texture))
    .setAttribute('POSITION', acc('VEC3', new Float32Array([0, 0, 0, 0.02, 1, 0, 0, 1, 0.02, 0.3, 0, 0.3, -0.3, 0, -0.3, 0.3, 0, -0.3])))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])));
  doc.createScene().addChild(doc.createNode('chair').setMesh(doc.createMesh('chair').addPrimitive(seat).addPrimitive(leg)));
  return new WebIO().registerExtensions(ALL_EXTENSIONS).writeBinary(doc);
}

describe('catalogue model optimiser', () => {
  // Node has no image decoder; the import only needs a bitmap's size.
  afterEach(() => { vi.unstubAllGlobals(); });
  it('makes a manufacturer GLB acceptable to the import and small: no unsupported effects, tiling baked, fewer triangles', async () => {
    const input = await sample();
    await expect(prepareCustomModel(new File([input as BlobPart], 'chair.glb'))).rejects.toThrow();   // refused as it is
    const { bytes, report } = await optimizeModel(input, { targetTriangles: 2000 });
    expect(report.removed.sort()).toEqual(['KHR_materials_specular', 'KHR_texture_transform']);
    expect(report).toMatchObject({ baked: 1, plainParts: 1, trianglesBefore: 20002 });
    expect(report.trianglesAfter).toBeLessThanOrEqual(2600);

    const doc = await new WebIO().registerExtensions(ALL_EXTENSIONS).readBinary(bytes);
    expect(doc.getRoot().listExtensionsUsed()).toEqual([]);
    const prims = doc.getRoot().listMeshes().flatMap(m => m.listPrimitives());
    const seat = prims.find(p => p.getAttribute('TEXCOORD_0'))!, leg = prims.find(p => !p.getAttribute('TEXCOORD_0'))!;
    const fabric = seat.getMaterial()!;
    // The tiled base colour reads its own, transformed coordinates; the normal map keeps the original ones.
    expect([fabric.getBaseColorTextureInfo()!.getTexCoord(), fabric.getNormalTextureInfo()!.getTexCoord()]).toEqual([1, 0]);
    const uv0 = seat.getAttribute('TEXCOORD_0')!, uv1 = seat.getAttribute('TEXCOORD_1')!, a = [0, 0], b = [0, 0];
    uv0.getElement(7, a); uv1.getElement(7, b);
    expect(b[0]).toBeCloseTo(a[0] * 2, 5); expect(b[1]).toBeCloseTo(a[1] * 3 - 0.5, 5);
    expect(leg.getMaterial()!.getBaseColorTexture()).toBeNull();

    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2, close: vi.fn() }));
    const prepared = await prepareCustomModel(new File([bytes as BlobPart], 'chair.glb'));
    expect(prepared.dimensions.height).toBeCloseTo(1, 2);
    prepared.dispose();
  });

  it('explains a file that is not a GLB', async () => {
    await expect(optimizeModel(new TextEncoder().encode('not a model'))).rejects.toThrow('could not be read as a GLB');
  });
});
