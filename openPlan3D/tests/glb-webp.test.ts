import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildCutoutGLB, type RGBAImage } from '$lib/utils/photoCutout';
import { convertWebPTextures, usesWebPTextures } from '$lib/utils/glbWebp';
import { prepareCustomModel } from '$lib/services/customModelImport';

/** A 2×2 opaque PNG (bytes only matter for the header check; decoding is stubbed). */
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DAwMDAwAAAHgMBAEZ8mEEAAAAASUVORK5CYII=', 'base64'));
const image: RGBAImage = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) };

/** Rewrite a valid GLB the way TRELLIS exports it: WebP image behind EXT_texture_webp. */
function asWebP(glb: Uint8Array) {
  const view = new DataView(glb.buffer, glb.byteOffset), jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  json.images[0].mimeType = 'image/webp';
  json.textures[0] = { extensions: { EXT_texture_webp: { source: 0 } } };
  json.extensionsUsed = ['EXT_texture_webp']; json.extensionsRequired = ['EXT_texture_webp'];
  const text = new TextEncoder().encode(JSON.stringify(json)), padded = Math.ceil(text.length / 4) * 4;
  const rest = glb.subarray(20 + jsonLength), out = new Uint8Array(20 + padded + rest.length), header = new DataView(out.buffer);
  out.set(glb.subarray(0, 20)); header.setUint32(8, out.length, true); header.setUint32(12, padded, true);
  out.set(text, 20); out.fill(0x20, 20 + text.length, 20 + padded); out.set(rest, 20 + padded);
  return out;
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close() {} })));
});
afterEach(() => vi.unstubAllGlobals());

it('converts WebP textures so a TRELLIS-style GLB passes local import', async () => {
  const webp = asWebP(buildCutoutGLB(image, png, { width: 1, height: 1, depth: 1 }));
  expect(usesWebPTextures(webp)).toBe(true);
  await expect(prepareCustomModel(new File([webp], 'trellis.glb'))).rejects.toThrow('EXT_texture_webp');
  const transcode = vi.fn(async () => ({ bytes: png, mimeType: 'image/png' as const }));
  const converted = await convertWebPTextures(webp, transcode);
  expect(transcode).toHaveBeenCalledTimes(1);
  expect(usesWebPTextures(converted)).toBe(false);
  const prepared = await prepareCustomModel(new File([converted], 'trellis.glb'));
  try { expect(prepared.dimensions.width).toBeCloseTo(1); } finally { prepared.dispose(); }
});

it('leaves GLBs without WebP textures alone', () => {
  expect(usesWebPTextures(buildCutoutGLB(image, png, { width: 1, height: 1, depth: 1 }))).toBe(false);
  expect(usesWebPTextures(new Uint8Array(8))).toBe(false);
});
