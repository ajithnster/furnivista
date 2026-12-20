/**
 * Makes a manufacturer's GLB fit for plans, in the browser (Manage catalogue runs it when a chosen model is too
 * large or uses features the model import refuses). A plan keeps a copy of each model in every one of its last 10
 * saved versions, 128 MB in all, so a catalogue model should be about 2 MB.
 *
 * - removes every extension but KHR_materials_unlit (the only one the import accepts);
 * - bakes KHR_texture_transform (fabric tiling) into a texture-coordinate set of its own, so the look stays the same;
 * - gives textured parts without texture coordinates a plain copy of their material;
 * - shrinks textures (at most `maxTexture` px; JPEG unless transparent) and simplifies meshes to about
 *   `targetTriangles` triangles.
 *
 * The same steps as tools/catalogue-models/shrink.mjs.
 */
import type { Document, Material, TextureInfo } from '@gltf-transform/core';

export interface OptimizeOptions {
  targetTriangles?: number;
  maxTexture?: number;
  /** Re-encodes one texture (at most maxSide px), or returns null to keep it. The browser's uses a canvas. */
  encodeImage?: (bytes: Uint8Array, mimeType: string, maxSide: number) => Promise<{ bytes: Uint8Array; mimeType: string } | null>;
}
export interface OptimizeReport {
  bytesBefore: number; bytesAfter: number; trianglesBefore: number; trianglesAfter: number;
  /** Extensions removed (e.g. KHR_materials_specular). */
  removed: string[];
  /** Materials whose texture tiling was baked in. */
  baked: number;
  /** Parts given a plain material (they had textures but no texture coordinates). */
  plainParts: number;
  texturesShrunk: number;
}

/** Over this size, or refused by the import, a chosen model is optimised. */
export const OPTIMIZE_ABOVE_BYTES = 3 * 1024 * 1024;
/** The largest model file Manage catalogue takes to optimise. */
export const OPTIMIZE_MAX_BYTES = 128 * 1024 * 1024;

const slots = (m: Material): (TextureInfo | null)[] =>
  [m.getBaseColorTextureInfo(), m.getNormalTextureInfo(), m.getMetallicRoughnessTextureInfo(), m.getOcclusionTextureInfo(), m.getEmissiveTextureInfo()];
/** The texture-coordinate sets a material's textures read. */
const usedSets = (m: Material): number[] => {
  const textures = [m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture(), m.getEmissiveTexture()];
  return slots(m).flatMap((info, i) => (textures[i] && info ? [info.getTexCoord()] : []));
};

function triangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    if (prim.getMode() !== 4) continue;
    n += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0) / 3;
  }
  return Math.round(n);
}

/** KHR_texture_transform → TEXCOORD_1 (uv' = T · R · S · uv); the slots without a transform keep TEXCOORD_0. */
function bakeTextureTransforms(doc: Document): number {
  const root = doc.getRoot();
  let baked = 0;
  for (const m of root.listMaterials()) {
    const moved = slots(m).filter((i): i is TextureInfo => !!i?.getExtension('KHR_texture_transform'));
    if (!moved.length) continue;
    type T = { getOffset(): [number, number]; getScale(): [number, number]; getRotation(): number; getTexCoord(): number | null };
    const t = (i: TextureInfo) => i.getExtension('KHR_texture_transform') as unknown as T;
    const key = (x: T) => JSON.stringify([x.getOffset(), x.getScale(), x.getRotation(), x.getTexCoord()]);
    const prims = root.listMeshes().flatMap(me => me.listPrimitives()).filter(p => p.getMaterial() === m);
    // Only the simple case (one transform on texture coordinates 0, a free set 1) is baked; else the tiling is dropped.
    if (moved.some(i => key(t(i)) !== key(t(moved[0])) || i.getTexCoord() !== 0) || prims.some(p => !p.getAttribute('TEXCOORD_0') || p.getAttribute('TEXCOORD_1'))) continue;
    const [ox, oy] = t(moved[0]).getOffset(), [sx, sy] = t(moved[0]).getScale(), r = t(moved[0]).getRotation();
    const c = Math.cos(r), s = Math.sin(r);
    const done = new Map<unknown, unknown>();
    for (const prim of prims) {
      const uv = prim.getAttribute('TEXCOORD_0')!;
      let out = done.get(uv) as ReturnType<Document['createAccessor']> | undefined;
      if (!out) {
        const next = new Float32Array(uv.getCount() * 2), el = [0, 0];
        for (let i = 0; i < uv.getCount(); i++) {
          uv.getElement(i, el);
          const u = el[0] * sx, v = el[1] * sy;
          next[2 * i] = c * u + s * v + ox; next[2 * i + 1] = -s * u + c * v + oy;
        }
        out = doc.createAccessor().setType('VEC2').setArray(next).setBuffer(uv.getBuffer());
        done.set(uv, out);
      }
      prim.setAttribute('TEXCOORD_1', out);
    }
    for (const i of moved) { i.setTexCoord(1); i.setExtension('KHR_texture_transform', null); }
    baked++;
  }
  return baked;
}

/** Textured parts without texture coordinates (refused by the import) get a plain copy of their material. */
function plainMissingCoordinates(doc: Document): number {
  const plain = new Map<Material, Material>();
  let fixed = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const m = prim.getMaterial();
    if (!m) continue;
    if (usedSets(m).every(n => prim.getAttribute(`TEXCOORD_${n}`))) continue;
    if (!plain.has(m)) {
      plain.set(m, m.clone().setName(`${m.getName() || 'material'} (plain)`).setBaseColorTexture(null).setNormalTexture(null)
        .setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null));
    }
    prim.setMaterial(plain.get(m)!); fixed++;
  }
  return fixed;
}

export async function optimizeModel(input: Uint8Array, options: OptimizeOptions = {}): Promise<{ bytes: Uint8Array; report: OptimizeReport }> {
  const targetTriangles = options.targetTriangles ?? 50000, maxTexture = options.maxTexture ?? 512;
  const [{ WebIO }, { ALL_EXTENSIONS }, { dedup, prune, simplify, weld }, { MeshoptSimplifier }] = await Promise.all([
    import('@gltf-transform/core'), import('@gltf-transform/extensions'), import('@gltf-transform/functions'), import('meshoptimizer')]);
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
  let doc: Document;
  try { doc = await io.readBinary(input); }
  catch { throw new Error('This file could not be read as a GLB model.'); }
  const root = doc.getRoot();
  const trianglesBefore = triangles(doc);

  const baked = bakeTextureTransforms(doc);
  const removed: string[] = [];
  for (const ext of root.listExtensionsUsed()) if (ext.extensionName !== 'KHR_materials_unlit') { removed.push(ext.extensionName); ext.dispose(); }
  const plainParts = plainMissingCoordinates(doc);

  await doc.transform(dedup(), weld());
  if (triangles(doc) > targetTriangles) {
    await MeshoptSimplifier.ready;
    // Permissive: hard-edged parts (split normals, texture seams) may collapse too; without it they stay dense.
    const simplifier = new Proxy(MeshoptSimplifier, {
      get: (target, k) => k === 'simplify'
        ? (i: Uint32Array, p: Float32Array, st: number, n: number, e: number, f: string[] = []) =>
          (target.simplify as (...a: unknown[]) => unknown)(i, p, st, n, e, [...f, 'Permissive'])
        : target[k as keyof typeof target],
    });
    await doc.transform(simplify({ simplifier: simplifier as typeof MeshoptSimplifier, ratio: targetTriangles / triangles(doc), error: 0.01 }));
  }

  let texturesShrunk = 0;
  if (options.encodeImage) for (const tex of root.listTextures()) {
    const image = tex.getImage();
    if (!image) continue;
    const next = await options.encodeImage(image, tex.getMimeType(), maxTexture);
    // A WebP (or other) texture is always re-encoded: its extension is gone, and the import reads PNG and JPEG.
    const must = !/^image\/(png|jpeg)$/.test(tex.getMimeType());
    if (next && (must || next.bytes.byteLength < image.byteLength)) { tex.setImage(next.bytes).setMimeType(next.mimeType); texturesShrunk++; }
  }
  await doc.transform(prune());
  const bytes = await io.writeBinary(doc);
  return { bytes, report: { bytesBefore: input.byteLength, bytesAfter: bytes.byteLength, trianglesBefore, trianglesAfter: triangles(doc), removed, baked, plainParts, texturesShrunk } };
}

/** The browser's texture encoder: at most maxSide px, JPEG unless the image has transparency. */
export async function canvasEncodeImage(bytes: Uint8Array, mimeType: string, maxSide: number): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeType }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
  catch { return null; }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = true;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) { opaque = false; break; }
    const type = opaque ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.88));
    return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: type } : null;
  } finally { bitmap.close(); }
}
