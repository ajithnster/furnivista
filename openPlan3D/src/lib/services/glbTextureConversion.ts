import { convertWebPTextures, usesWebPTextures, type Transcode } from '$lib/utils/glbWebp';
import { removeGroundPlate } from '$lib/utils/glbGroundPlate';

const SOURCE_LIMIT = 64 * 1024 * 1024;
const MAX_SIDE = 4096;

/** Decode one WebP texture and re-encode it: JPEG when its materials ignore
 * alpha or it is fully opaque (much smaller), PNG when transparency matters.
 * Oversized textures shrink to the import limit. */
const transcode: Transcode = async (webp, { opaque }) => {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(new Blob([new Uint8Array(webp)], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
  catch { throw new Error('A model texture could not be decoded.'); }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot decode local model textures.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let jpeg = opaque;
    if (!jpeg) {
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      jpeg = true;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) { jpeg = false; break; }
    }
    const mimeType = jpeg ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mimeType, 0.9));
    if (!blob) throw new Error('A model texture could not be decoded.');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType };
  } finally { bitmap.close(); }
};

/** Return a GLB the local importer accepts. Generated models get WebP textures
 * converted and any rebuilt floor slab removed. Files needing neither pass
 * through untouched so their original bytes (and hash) are preserved. */
export async function normalizeImportedGLB(file: File): Promise<File> {
  if (!/\.glb$/i.test(file.name) || !file.size || file.size > SOURCE_LIMIT) return file;
  let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer()), changed = false;
  if (usesWebPTextures(bytes)) { bytes = await convertWebPTextures(bytes, transcode); changed = true; }
  try {
    const cleaned = removeGroundPlate(bytes);
    if (cleaned.removedVertices) { bytes = cleaned.bytes; changed = true; }
  } catch { /* Leave unusual files to the import validators, which explain problems. */ }
  return changed ? new File([new Uint8Array(bytes)], file.name, { type: 'model/gltf-binary' }) : file;
}
