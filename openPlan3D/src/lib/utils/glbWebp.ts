/** Rewrite a GLB whose textures use EXT_texture_webp (as TRELLIS and other
 * generators export) into plain JPG/PNG textures that local import accepts.
 * Pure container surgery: the caller supplies the image transcoder. */
import { readGLB, viewBytes, writeGLB } from './glbContainer';

/** `opaque` is true when every material using the image ignores alpha, so the
 * transcoder may drop the alpha channel (JPEG) even if the source carries one. */
export type Transcode = (webp: Uint8Array, hint: { opaque: boolean }) => Promise<{ bytes: Uint8Array; mimeType: 'image/png' | 'image/jpeg' }>;

/** True when the GLB declares WebP textures that need converting. */
export function usesWebPTextures(bytes: Uint8Array) {
  try {
    const { json } = readGLB(bytes);
    return [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])].includes('EXT_texture_webp');
  } catch { return false; }
}

/** Images read through a material whose alphaMode is BLEND or MASK need their alpha. */
function imagesNeedingAlpha(json: Record<string, any>) {
  const textures: Record<string, any>[] = json.textures ?? [];
  const source = (index: number) => textures[index]?.source ?? textures[index]?.extensions?.EXT_texture_webp?.source;
  const needs = new Set<number>();
  for (const material of json.materials ?? []) {
    if (material.alphaMode !== 'BLEND' && material.alphaMode !== 'MASK') continue;
    for (const info of [material.pbrMetallicRoughness?.baseColorTexture, material.emissiveTexture]) {
      if (info && source(info.index) !== undefined) needs.add(source(info.index));
    }
  }
  return needs;
}

export async function convertWebPTextures(bytes: Uint8Array, transcode: Transcode): Promise<Uint8Array<ArrayBuffer>> {
  const container = readGLB(bytes), { json } = container;
  const images: Record<string, any>[] = json.images ?? [];
  const alpha = imagesNeedingAlpha(json), replace = new Map<number, Uint8Array>();
  for (const [index, image] of images.entries()) {
    if (image.mimeType !== 'image/webp') continue;
    if (image.uri !== undefined || !Number.isInteger(image.bufferView)) throw new Error('Invalid GLB resources: Embed all images in the GLB; external and data URLs are not supported.');
    const converted = await transcode(viewBytes(container, image.bufferView), { opaque: !alpha.has(index) });
    replace.set(image.bufferView, converted.bytes);
    image.mimeType = converted.mimeType;
  }
  for (const texture of json.textures ?? []) {
    const webp = texture.extensions?.EXT_texture_webp;
    if (!webp) continue;
    if (texture.source === undefined) texture.source = webp.source;
    delete texture.extensions.EXT_texture_webp;
    if (!Object.keys(texture.extensions).length) delete texture.extensions;
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (!Array.isArray(json[key])) continue;
    json[key] = json[key].filter((name: string) => name !== 'EXT_texture_webp');
    if (!json[key].length) delete json[key];
  }
  return writeGLB(container, replace);
}
