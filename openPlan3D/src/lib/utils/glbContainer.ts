/** Minimal GLB read/repack helpers for pre-import cleanup of generated models.
 * The strict local import validators still check the result afterwards. */

const JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942, MAGIC = 0x46546c67;

export type GLBContainer = { json: Record<string, any>; binary?: Uint8Array };

export function readGLB(bytes: Uint8Array): GLBContainer {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== 2) throw new Error('Choose a GLB file up to 16 MiB.');
  let offset = 12, json: Record<string, any> | undefined, binary: Uint8Array | undefined;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, true), type = view.getUint32(offset + 4, true);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === JSON_CHUNK && !json) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === BIN_CHUNK && !binary) binary = body;
    offset += 8 + length;
  }
  if (!json) throw new Error('Choose a GLB file up to 16 MiB.');
  return { json, binary };
}

/** Bytes of one buffer view in the embedded binary chunk. */
export function viewBytes(container: GLBContainer, index: number): Uint8Array {
  const view = container.json.bufferViews?.[index];
  if (!view || !container.binary) throw new Error('Invalid GLB resources: A buffer view points outside the embedded buffer.');
  const start = view.byteOffset ?? 0;
  return container.binary.subarray(start, start + view.byteLength);
}

/** Write a GLB whose binary holds every buffer view in order, each at a 4-byte
 * boundary. `replace` supplies new bytes for some views; `drop` omits views
 * nothing references any more (later view indices are renumbered). */
export function writeGLB(container: GLBContainer, replace = new Map<number, Uint8Array>(), drop = new Set<number>()): Uint8Array<ArrayBuffer> {
  const json = container.json, views: Record<string, any>[] = json.bufferViews ?? [];
  const renumber = new Map<number, number>(), kept: Record<string, any>[] = [], chunks: Uint8Array[] = [];
  let offset = 0;
  views.forEach((view, index) => {
    if (drop.has(index)) return;
    const data = replace.get(index) ?? viewBytes(container, index);
    const padding = (4 - (offset % 4)) % 4;
    if (padding) { chunks.push(new Uint8Array(padding)); offset += padding; }
    view.byteOffset = offset; view.byteLength = data.length;
    renumber.set(index, kept.length); kept.push(view);
    chunks.push(data); offset += data.length;
  });
  if (drop.size) {
    json.bufferViews = kept;
    for (const holder of [...(json.accessors ?? []), ...(json.images ?? [])]) {
      if (holder.bufferView !== undefined) holder.bufferView = renumber.get(holder.bufferView);
    }
  }
  if (json.buffers?.[0]) json.buffers[0].byteLength = offset;
  const binLength = Math.ceil(offset / 4) * 4;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4;
  const total = 12 + 8 + jsonLength + (offset ? 8 + binLength : 0);
  const out = new Uint8Array(total), header = new DataView(out.buffer);
  header.setUint32(0, MAGIC, true); header.setUint32(4, 2, true); header.setUint32(8, total, true);
  header.setUint32(12, jsonLength, true); header.setUint32(16, JSON_CHUNK, true);
  out.set(text, 20); out.fill(0x20, 20 + text.length, 20 + jsonLength);
  if (offset) {
    const bin = 20 + jsonLength;
    header.setUint32(bin, binLength, true); header.setUint32(bin + 4, BIN_CHUNK, true);
    let cursor = bin + 8;
    for (const chunk of chunks) { out.set(chunk, cursor); cursor += chunk.length; }
  }
  return out;
}
