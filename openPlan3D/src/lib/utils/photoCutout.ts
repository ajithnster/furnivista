/** Turn a furniture photo into a static, self-contained GLB that the ordinary
 * custom-model import admits. Pure functions only: callers decode and encode
 * pixels (canvas in the browser, fixtures in tests). */

export type RGBAImage = { width: number; height: number; data: Uint8ClampedArray };
export type Cutout = RGBAImage & { coverage: number; shadowRemoved: boolean };

const index = (image: { width: number }, x: number, y: number) => (y * image.width + x) * 4;

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? 0;
}

/** Medians of each border side approximate one or more studio backdrop colours. */
function borderPalette(image: RGBAImage): [number, number, number][] {
  const { width, height, data } = image;
  const sides: [number, number][][] = [[], [], [], []];
  for (let x = 0; x < width; x++) { sides[0].push([x, 0]); sides[1].push([x, height - 1]); }
  for (let y = 0; y < height; y++) { sides[2].push([0, y]); sides[3].push([width - 1, y]); }
  return sides.map(side => [0, 1, 2].map(channel => median(side.map(([x, y]) => data[index(image, x, y) + channel]))) as [number, number, number]);
}

/** True when the photo already carries transparency around its edges (a cut-out PNG). */
export function hasTransparentBorder(image: RGBAImage) {
  const { width, height, data } = image;
  let clear = 0, total = 0;
  const visit = (x: number, y: number) => { total++; if (data[index(image, x, y) + 3] < 16) clear++; };
  for (let x = 0; x < width; x++) { visit(x, 0); visit(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { visit(0, y); visit(width - 1, y); }
  return clear / total > 0.5;
}

/** Keep foreground pixels connected to the subject: drop specks smaller than
 * a fraction of the largest component (dust, stray shadow fragments). */
function dropSpecks(alpha: Uint8Array, width: number, height: number) {
  const label = new Int32Array(width * height).fill(-1), sizes: number[] = [], stack: number[] = [];
  for (let start = 0; start < alpha.length; start++) {
    if (!alpha[start] || label[start] >= 0) continue;
    const id = sizes.length; let size = 0;
    label[start] = id; stack.push(start);
    while (stack.length) {
      const p = stack.pop()!, x = p % width, y = (p - x) / width; size++;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, y > 0 ? p - width : -1, y < height - 1 ? p + width : -1]) {
        if (q >= 0 && alpha[q] && label[q] < 0) { label[q] = id; stack.push(q); }
      }
    }
    sizes.push(size);
  }
  const keep = Math.max(...sizes, 0) * 0.02;
  for (let p = 0; p < alpha.length; p++) if (alpha[p] && sizes[label[p]] < keep) alpha[p] = 0;
}

/** Remove a plain backdrop by flooding inward from the border through pixels
 * close to the backdrop colours, then crop to the subject. Tolerance is an
 * RGB distance (0–255). Photos that are already transparent keep their alpha.
 * With removeShadow, a studio floor shadow is also removed: neutral grey that
 * is reachable from the backdrop and brighter than about half of it. Grey
 * upholstery looks the same by colour, so the shadow pass is kept only when
 * what it removes lies low on the piece and is a modest share of it; otherwise
 * the result reports shadowRemoved: false and keeps the plain backdrop cut. */
export function cutOutFurniture(image: RGBAImage, tolerance = 40, removeShadow = true): Cutout {
  const { width, height, data } = image;
  if (width < 2 || height < 2) throw new Error('This photo is too small to use.');
  let alpha = new Uint8Array(width * height), shadowRemoved = false;
  if (hasTransparentBorder(image)) {
    for (let p = 0; p < alpha.length; p++) alpha[p] = data[p * 4 + 3] >= 128 ? 1 : 0;
  } else {
    const palette = borderPalette(image), limit = tolerance * tolerance;
    const backdropLuma = Math.max(...palette.map(([r, g, b]) => (r + g + b) / 3));
    const shadow = (p: number) => {
      const r = data[p * 4], g = data[p * 4 + 1], b = data[p * 4 + 2], luma = (r + g + b) / 3;
      return Math.max(r, g, b) - Math.min(r, g, b) <= 14 && luma >= backdropLuma * 0.45 && luma <= backdropLuma + 8;
    };
    const flood = (withShadow: boolean) => {
      const mask = new Uint8Array(width * height).fill(1), stack: number[] = [];
      const backdrop = (p: number) => (withShadow && shadow(p)) || palette.some(([r, g, b]) => {
        const dr = data[p * 4] - r, dg = data[p * 4 + 1] - g, db = data[p * 4 + 2] - b;
        return dr * dr + dg * dg + db * db <= limit;
      });
      const seed = (p: number) => { if (mask[p] && backdrop(p)) { mask[p] = 0; stack.push(p); } };
      for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
      for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
      while (stack.length) {
        const p = stack.pop()!, x = p % width, y = (p - x) / width;
        if (x > 0) seed(p - 1);
        if (x < width - 1) seed(p + 1);
        if (y > 0) seed(p - width);
        if (y < height - 1) seed(p + width);
      }
      dropSpecks(mask, width, height);
      return mask;
    };
    alpha = flood(false);
    if (removeShadow) {
      const cleaned = flood(true);
      let top = height, bottom = -1, kept = 0, removed = 0, removedHigh = 0;
      for (let p = 0; p < alpha.length; p++) if (alpha[p]) { const y = Math.floor(p / width); kept++; top = Math.min(top, y); bottom = Math.max(bottom, y); }
      const middle = (top + bottom) / 2;
      for (let p = 0; p < alpha.length; p++) if (alpha[p] && !cleaned[p]) { removed++; if (Math.floor(p / width) < middle) removedHigh++; }
      // A floor shadow sits under the piece; losing its upper half means fabric was taken.
      // The share cap is loose because a shadow can also enclose backdrop between legs.
      if (removed && removed <= kept * 0.5 && removedHigh <= kept * 0.01) { alpha = cleaned; shadowRemoved = true; }
    }
  }
  dropSpecks(alpha, width, height);
  let minX = width, minY = height, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alpha[y * width + x]) {
    count++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  if (count < alpha.length * 0.005) throw new Error('No furniture was found in this photo. Lower the background tolerance or use a cut-out PNG.');
  const pad = 2;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const outWidth = maxX - minX + 1, outHeight = maxY - minY + 1, out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) for (let x = 0; x < outWidth; x++) {
    const from = (minY + y) * width + minX + x, to = (y * outWidth + x) * 4;
    out[to] = data[from * 4]; out[to + 1] = data[from * 4 + 1]; out[to + 2] = data[from * 4 + 2];
    out[to + 3] = alpha[from] ? 255 : 0;
  }
  return { width: outWidth, height: outHeight, data: out, coverage: count / (outWidth * outHeight), shadowRemoved };
}

const srgbToLinear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Size in metres of the generated model before the planner fits it to its footprint. */
export type ModelSize = { width: number; height: number; depth: number };

type Geometry = { positions: number[]; normals: number[]; uvs?: number[]; colors?: number[]; indices: number[] };

function quad(geometry: Geometry, corners: number[][], normal: number[], extra: (corner: number) => void) {
  const base = geometry.positions.length / 3;
  corners.forEach((corner, i) => { geometry.positions.push(...corner); geometry.normals.push(...normal); extra(i); });
  geometry.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** Front and back faces carry the photo (alpha-masked, so the silhouette stays
 * crisp); side walls follow a coarse occupancy grid and take each edge cell's
 * average colour, giving the cut-out real thickness when orbiting. */
export function cutoutGeometry(cutout: RGBAImage, size: ModelSize, maxCells = 96) {
  const { width: w, height: h, depth: d } = size;
  const front: Geometry = { positions: [], normals: [], uvs: [], indices: [] };
  const z0 = -d / 2, z1 = d / 2;
  quad(front, [[-w / 2, h, z1], [-w / 2, 0, z1], [w / 2, 0, z1], [w / 2, h, z1]], [0, 0, 1], i => front.uvs!.push(...[[0, 0], [0, 1], [1, 1], [1, 0]][i]));
  // Seen from behind, the back mirrors the front, as if looking through the piece.
  quad(front, [[w / 2, h, z0], [w / 2, 0, z0], [-w / 2, 0, z0], [-w / 2, h, z0]], [0, 0, -1], i => front.uvs!.push(...[[1, 0], [1, 1], [0, 1], [0, 0]][i]));

  const cell = Math.max(1, Math.ceil(Math.max(cutout.width, cutout.height) / maxCells));
  const cols = Math.ceil(cutout.width / cell), rows = Math.ceil(cutout.height / cell);
  const filled = new Uint8Array(cols * rows), colour = new Float32Array(cols * rows * 3);
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    let opaque = 0, total = 0, r = 0, g = 0, b = 0;
    for (let y = row * cell; y < Math.min(cutout.height, (row + 1) * cell); y++) for (let x = col * cell; x < Math.min(cutout.width, (col + 1) * cell); x++) {
      const p = index(cutout, x, y); total++;
      if (cutout.data[p + 3] >= 128) { opaque++; r += cutout.data[p]; g += cutout.data[p + 1]; b += cutout.data[p + 2]; }
    }
    const id = row * cols + col;
    if (opaque * 2 >= total && opaque) {
      filled[id] = 1;
      colour.set([srgbToLinear(r / opaque), srgbToLinear(g / opaque), srgbToLinear(b / opaque)], id * 3);
    }
  }
  const sides: Geometry = { positions: [], normals: [], colors: [], indices: [] };
  const X = (col: number) => -w / 2 + Math.min(col * cell, cutout.width) / cutout.width * w;
  const Y = (row: number) => h - Math.min(row * cell, cutout.height) / cutout.height * h;
  const open = (col: number, row: number) => col < 0 || row < 0 || col >= cols || row >= rows || !filled[row * cols + col];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const id = row * cols + col;
    if (!filled[id]) continue;
    const rgb = [...colour.subarray(id * 3, id * 3 + 3)], paint = () => sides.colors!.push(...rgb);
    const left = X(col), right = X(col + 1), top = Y(row), bottom = Y(row + 1);
    if (open(col - 1, row)) quad(sides, [[left, top, z0], [left, bottom, z0], [left, bottom, z1], [left, top, z1]], [-1, 0, 0], paint);
    if (open(col + 1, row)) quad(sides, [[right, top, z1], [right, bottom, z1], [right, bottom, z0], [right, top, z0]], [1, 0, 0], paint);
    if (open(col, row - 1)) quad(sides, [[left, top, z0], [left, top, z1], [right, top, z1], [right, top, z0]], [0, 1, 0], paint);
    if (open(col, row + 1)) quad(sides, [[left, bottom, z1], [left, bottom, z0], [right, bottom, z0], [right, bottom, z1]], [0, -1, 0], paint);
  }
  return { front, sides };
}

/** Pack geometry and the PNG texture into a glTF 2.0 binary within the local
 * import profile: one embedded buffer, 4-byte aligned views, core materials. */
export function buildCutoutGLB(cutout: RGBAImage, png: Uint8Array, size: ModelSize, name = 'Photo furniture'): Uint8Array<ArrayBuffer> {
  if (![size.width, size.height, size.depth].every(value => Number.isFinite(value) && value > 0)) throw new Error('Enter a width, depth and height above zero.');
  const { front, sides } = cutoutGeometry(cutout, size);
  const chunks: Uint8Array[] = [], bufferViews: Record<string, number>[] = [], accessors: Record<string, unknown>[] = [];
  let offset = 0;
  const view = (bytes: Uint8Array, target?: number) => {
    const padding = (4 - (offset % 4)) % 4;
    if (padding) { chunks.push(new Uint8Array(padding)); offset += padding; }
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes); offset += bytes.length;
    return bufferViews.length - 1;
  };
  const floats = (values: number[], type: 'VEC2' | 'VEC3', bounds = false) => {
    const components = type === 'VEC2' ? 2 : 3, count = values.length / components;
    const accessor: Record<string, unknown> = { bufferView: view(new Uint8Array(new Float32Array(values).buffer), 34962), componentType: 5126, count, type };
    if (bounds) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < values.length; i++) { min[i % 3] = Math.min(min[i % 3], values[i]); max[i % 3] = Math.max(max[i % 3], values[i]); }
      Object.assign(accessor, { min, max });
    }
    accessors.push(accessor);
    return accessors.length - 1;
  };
  const indices = (values: number[]) => {
    accessors.push({ bufferView: view(new Uint8Array(new Uint32Array(values).buffer), 34963), componentType: 5125, count: values.length, type: 'SCALAR' });
    return accessors.length - 1;
  };
  const primitives: Record<string, unknown>[] = [{
    attributes: { POSITION: floats(front.positions, 'VEC3', true), NORMAL: floats(front.normals, 'VEC3'), TEXCOORD_0: floats(front.uvs!, 'VEC2') },
    indices: indices(front.indices), material: 0,
  }];
  if (sides.indices.length) primitives.push({
    attributes: { POSITION: floats(sides.positions, 'VEC3', true), NORMAL: floats(sides.normals, 'VEC3'), COLOR_0: floats(sides.colors!, 'VEC3') },
    indices: indices(sides.indices), material: 1,
  });
  const image = view(png);
  const document = {
    asset: { version: '2.0', generator: 'openPlan3D photo cut-out' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives }],
    materials: [
      { name: 'Photo', alphaMode: 'MASK', alphaCutoff: 0.5, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 } },
      { name: 'Edges', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.9 } },
    ],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    textures: [{ source: 0, sampler: 0 }],
    images: [{ bufferView: image, mimeType: 'image/png' }],
    accessors, bufferViews, buffers: [{ byteLength: offset }],
  };
  const binLength = Math.ceil(offset / 4) * 4;
  const json = new TextEncoder().encode(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total), header = new DataView(out.buffer);
  header.setUint32(0, 0x46546c67, true); header.setUint32(4, 2, true); header.setUint32(8, total, true);
  header.setUint32(12, jsonLength, true); header.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20); out.fill(0x20, 20 + json.length, 20 + jsonLength);
  const bin = 20 + jsonLength;
  header.setUint32(bin, binLength, true); header.setUint32(bin + 4, 0x004e4942, true);
  let cursor = bin + 8;
  for (const chunk of chunks) { out.set(chunk, cursor); cursor += chunk.length; }
  return out;
}
