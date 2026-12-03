import { buildCutoutGLB, cutOutFurniture, type Cutout, type ModelSize, type RGBAImage } from '$lib/utils/photoCutout';

export const FURNITURE_PHOTO_FILE_LIMIT = 16 * 1024 * 1024;
const WORKING_SIDE = 1024;

/** Decode a local photo into bounded RGBA pixels. No network access. */
export async function readFurniturePhoto(file: File): Promise<RGBAImage> {
  if (!file.size || file.size > FURNITURE_PHOTO_FILE_LIMIT) throw new Error('Choose a JPG, PNG or WebP photo up to 16 MiB.');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP photo up to 16 MiB.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('This photo could not be decoded. Choose a different file.'); }
  try {
    const scale = Math.min(1, WORKING_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(2, Math.round(bitmap.width * scale)), height = Math.max(2, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot process photos.');
    context.drawImage(bitmap, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } finally { bitmap.close(); }
}

/** A data URL for previewing a cut-out on screen. */
export function cutoutPreviewUrl(cutout: RGBAImage): string {
  return canvasFor(cutout).toDataURL('image/png');
}

function canvasFor(image: RGBAImage) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot process photos.');
  context.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return canvas;
}

async function encodePNG(image: RGBAImage) {
  const blob = await new Promise<Blob | null>(resolve => canvasFor(image).toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The cut-out could not be encoded. Try a smaller photo.');
  return new Uint8Array(await blob.arrayBuffer());
}

export { cutOutFurniture };
export type { Cutout };

/** Build a GLB file from a cut-out with dimensions in centimetres, ready for prepareCustomModel. */
export async function cutoutToGLBFile(cutout: Cutout, sizeCm: ModelSize, name: string): Promise<File> {
  const size = { width: sizeCm.width / 100, height: sizeCm.height / 100, depth: sizeCm.depth / 100 };
  const glb = buildCutoutGLB(cutout, await encodePNG(cutout), size, name);
  const safe = name.replace(/[^\w .-]+/g, '').trim().slice(0, 200) || 'Photo furniture';
  return new File([glb], `${safe}.glb`, { type: 'model/gltf-binary' });
}
