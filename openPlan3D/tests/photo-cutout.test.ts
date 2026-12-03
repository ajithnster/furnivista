import { webcrypto } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildCutoutGLB, cutOutFurniture, hasTransparentBorder, type RGBAImage } from '$lib/utils/photoCutout';
import { prepareCustomModel, attachCustomModel } from '$lib/services/customModelImport';
import { roomProject } from './fixtures/project';

/** A white studio backdrop with a brown "sofa": a wide seat plus two legs. */
function studioPhoto(width = 60, height = 40): RGBAImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const seat = x >= 10 && x < 50 && y >= 10 && y < 28;
    const leg = (x >= 12 && x < 16 || x >= 44 && x < 48) && y >= 28 && y < 34;
    const speck = x === 3 && y === 3;
    const [r, g, b] = seat || leg ? [120, 70, 40] : speck ? [0, 0, 0] : [250 - (x % 3), 250, 248];
    data.set([r, g, b, 255], p);
  }
  return { width, height, data };
}

function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) { crc ^= byte; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return ~crc >>> 0;
}
function png(image: RGBAImage) {
  const chunk = (type: string, body: Uint8Array) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, 'ascii'); Buffer.from(body).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0); header.writeUInt32BE(image.height, 4); header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((image.width * 4 + 1) * image.height);
  for (let y = 0; y < image.height; y++) Buffer.from(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4)).copy(rows, y * (image.width * 4 + 1) + 1);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())]));
}

let cutWidth = 0, cutHeight = 0;
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: cutWidth, height: cutHeight, close() {} })));
});
afterEach(() => vi.unstubAllGlobals());

it('removes a plain backdrop, drops specks and crops to the furniture', () => {
  const cutout = cutOutFurniture(studioPhoto());
  // Subject spans x 10–49, y 10–33, plus a 2px margin on each side.
  expect([cutout.width, cutout.height]).toEqual([44, 28]);
  const alphaAt = (x: number, y: number) => cutout.data[(y * cutout.width + x) * 4 + 3];
  // Crop coordinates are offset by (8, 8) from the original photo.
  expect(alphaAt(12, 4)).toBe(255); // seat
  expect(alphaAt(4, 22)).toBe(255); // leg
  expect(alphaAt(22, 22)).toBe(0); // gap between legs is backdrop
  expect(alphaAt(0, 0)).toBe(0);
});

it('keeps the alpha of photos that are already cut out', () => {
  const photo = studioPhoto();
  for (let p = 0; p < photo.width * photo.height; p++) if (photo.data[p * 4] > 200) photo.data[p * 4 + 3] = 0;
  expect(hasTransparentBorder(photo)).toBe(true);
  expect(cutOutFurniture(photo, 0).width).toBe(44);
});

it('reports an empty result instead of producing a blank model', () => {
  const blank: RGBAImage = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4).fill(255) };
  expect(() => cutOutFurniture(blank)).toThrow('No furniture was found');
});

it('builds a GLB that passes the local import checks with the requested proportions', async () => {
  const cutout = cutOutFurniture(studioPhoto());
  cutWidth = cutout.width; cutHeight = cutout.height;
  const glb = buildCutoutGLB(cutout, png(cutout), { width: 2, height: 0.8, depth: 0.9 }, 'Test sofa');
  const prepared = await prepareCustomModel(new File([glb], 'Test sofa.glb'));
  try {
    expect(prepared.dimensions.width * 100).toBeCloseTo(200);
    expect(prepared.dimensions.height * 100).toBeCloseTo(80);
    expect(prepared.dimensions.depth * 100).toBeCloseTo(90);
    let meshes = 0;
    prepared.scene.traverse(object => { if ((object as any).isMesh) meshes++; });
    expect(meshes).toBe(2); // photo faces + coloured side walls
    const result = attachCustomModel(roomProject(), prepared, { name: 'Test sofa' }, []);
    expect(result.model).toMatchObject({ name: 'Test sofa', width: expect.closeTo(200), depth: expect.closeTo(90) });
  } finally { prepared.dispose(); }
});

it('rejects non-positive dimensions', () => {
  const cutout = cutOutFurniture(studioPhoto());
  expect(() => buildCutoutGLB(cutout, png(cutout), { width: 1, height: 0, depth: 1 })).toThrow('above zero');
});

it('removes a neutral floor shadow but keeps dark legs, unless asked not to', () => {
  const photo = studioPhoto();
  // A grey shadow band under the seat, touching the legs and reaching the backdrop.
  for (let y = 34; y < 38; y++) for (let x = 6; x < 54; x++) photo.data.set([150, 150, 150, 255], (y * photo.width + x) * 4);
  for (let y = 28; y < 34; y++) for (let x = 12; x < 16; x++) photo.data.set([55, 55, 55, 255], (y * photo.width + x) * 4);
  const cleaned = cutOutFurniture(photo);
  expect(cleaned.shadowRemoved).toBe(true);
  expect([cleaned.width, cleaned.height]).toEqual([44, 28]);
  expect(cleaned.data[((22) * cleaned.width + 4) * 4 + 3]).toBe(255); // dark leg kept
  const kept = cutOutFurniture(photo, 40, false);
  expect(kept.height).toBe(32); // shadow rows stay as part of the subject
});

it('keeps grey upholstery whole instead of treating it as shadow', () => {
  const photo = studioPhoto();
  // Repaint the seat a neutral grey, the colour of a studio shadow.
  for (let y = 10; y < 28; y++) for (let x = 10; x < 50; x++) photo.data.set([150, 150, 150, 255], (y * photo.width + x) * 4);
  const cutout = cutOutFurniture(photo);
  expect(cutout.shadowRemoved).toBe(false);
  expect([cutout.width, cutout.height]).toEqual([44, 28]);
  expect(cutout.data[(4 * cutout.width + 12) * 4 + 3]).toBe(255); // grey seat kept
});
