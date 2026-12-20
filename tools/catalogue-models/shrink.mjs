// Make a shop GLB acceptable to openPlan3D's model import: no extensions but KHR_materials_unlit, textured parts
// have texture coordinates, under 16 MiB (textures ≤TEX px (512), JPEG unless they need transparency; meshes simplified to about TRIS (50000) triangles).
//   node shrink.mjs in.glb out.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
const [src, dst] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(src);
const root = doc.getRoot();
const notes = [];

// KHR_texture_transform (fabric tiling): bake each transformed slot into its own texture coordinate set (TEXCOORD_1),
// so the other slots keep the original coordinates and the look stays exact.
let baked = 0;
const slotsOf = m => [m.getBaseColorTextureInfo(), m.getNormalTextureInfo(), m.getMetallicRoughnessTextureInfo(), m.getOcclusionTextureInfo(), m.getEmissiveTextureInfo()];
for (const m of root.listMaterials()) {
  const moved = slotsOf(m).filter(i => i?.getExtension('KHR_texture_transform'));
  if (!moved.length) continue;
  const key = t => JSON.stringify([t.getOffset(), t.getScale(), t.getRotation(), t.getTexCoord() ?? null]);
  const t0 = moved[0].getExtension('KHR_texture_transform');
  if (moved.some(i => key(i.getExtension('KHR_texture_transform')) !== key(t0)) || moved.some(i => i.getTexCoord() !== 0)) throw new Error('mixed texture transforms in ' + m.getName());
  const [ox, oy] = t0.getOffset(), [sx, sy] = t0.getScale(), r = t0.getRotation(), c = Math.cos(r), sn = Math.sin(r);
  const prims = root.listMeshes().flatMap(me => me.listPrimitives()).filter(p => p.getMaterial() === m);
  for (const prim of prims) {
    const uv = prim.getAttribute('TEXCOORD_0');
    if (!uv || prim.getAttribute('TEXCOORD_1')) throw new Error('cannot bake transform in ' + m.getName());
    const src = uv.getArray(), out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 2) {
      const u = src[i] * sx, v = src[i + 1] * sy;                     // uv' = T · R · S · uv (glTF KHR_texture_transform)
      out[i] = c * u + sn * v + ox; out[i + 1] = -sn * u + c * v + oy;
    }
    prim.setAttribute('TEXCOORD_1', doc.createAccessor().setType('VEC2').setArray(out).setBuffer(uv.getBuffer()));
  }
  for (const i of moved) { i.setTexCoord(1); i.setExtension('KHR_texture_transform', null); }
  baked++;
}
if (baked) notes.push(`baked texture tiling of ${baked} material(s)`);

for (const ext of root.listExtensionsUsed()) if (ext.extensionName !== 'KHR_materials_unlit') { notes.push('removed ' + ext.extensionName); ext.dispose(); }

const textured = m => m && (m.getBaseColorTexture() || m.getNormalTexture() || m.getMetallicRoughnessTexture() || m.getOcclusionTexture() || m.getEmissiveTexture());
const plain = new Map();
let fixed = 0;
for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) {
  const m = prim.getMaterial();
  if (!textured(m) || prim.getAttribute('TEXCOORD_0')) continue;
  if (!plain.has(m)) {
    const c = m.clone().setName((m.getName() || 'material') + '-plain');
    c.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
    plain.set(m, c);
  }
  prim.setMaterial(plain.get(m)); fixed++;
}
if (fixed) notes.push(`${fixed} untextured part(s) without texture coordinates`);

const tris = () => root.listMeshes().flatMap(m => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
const before = tris();
await doc.transform(dedup(), weld());
const TARGET = Number(process.env.TRIS ?? 50000), TEX = Number(process.env.TEX ?? 512);
if (tris() > TARGET) {
  await MeshoptSimplifier.ready;
  // Permissive: hard-edged parts (split normals, texture seams) may collapse too; without it they stay dense.
  const permissive = process.env.PERMISSIVE !== '0';
  const simplifier = new Proxy(MeshoptSimplifier, { get: (t, k) => k === 'simplify' && permissive
    ? (i, p, st, n, e, f = []) => t.simplify(i, p, st, n, e, [...f, 'Permissive']) : t[k] });
  await doc.transform(simplify({ simplifier, ratio: TARGET / tris(), error: Number(process.env.ERR ?? 0.01) }));
}
notes.push(`triangles ${Math.round(before)} → ${Math.round(tris())}`);

// Textures: at most 1024 px; JPEG unless the image has transparency.
for (const tex of root.listTextures()) {
  const img = tex.getImage(); if (!img) continue;
  const s = sharp(Buffer.from(img)), meta = await s.metadata();
  const alpha = meta.hasAlpha && (await sharp(Buffer.from(img)).stats()).channels[3]?.min < 255;
  const big = Math.max(meta.width ?? 0, meta.height ?? 0) > TEX;
  let out = big ? sharp(Buffer.from(img)).resize(TEX, TEX, { fit: 'inside' }) : sharp(Buffer.from(img));
  const buf = alpha ? await out.png({ compressionLevel: 9 }).toBuffer() : await out.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  if (buf.length < img.byteLength || big) { tex.setImage(new Uint8Array(buf)).setMimeType(alpha ? 'image/png' : 'image/jpeg'); }
}
await doc.transform(prune());
await io.write(dst, doc);
const { statSync } = await import('node:fs');
console.log(`${src.split('/').pop()}: ${(statSync(src).size / 1048576).toFixed(1)} MB → ${(statSync(dst).size / 1048576).toFixed(1)} MB; ${notes.join('; ')}`);
