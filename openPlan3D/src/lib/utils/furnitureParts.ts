/** Colourable parts of a furniture model, and per-part colours (FurnitureItem.partColors).
 *
 * A part is either
 * - a named material (`m:<name>`): the modelled kits and workstations have separate materials for
 *   wood, metal, upholstery, panels and so on; or
 * - a colour region of a photo texture (`r:<n>`): the AI-generated models (one mesh, one texture)
 *   have no separate materials, so their texture is split into its 2–3 main colours (for an office
 *   chair, say, the black frame and the grey mesh), darkest first.
 * A model with neither (one plain material) has no parts: only the whole-piece colour applies. */
import * as THREE from 'three';

export interface FurniturePart {
  id: string;
  kind: 'material' | 'region';
  /** Material name (kind 'material') or region index (kind 'region'). */
  name: string;
  /** Its colour in the original model, as #rrggbb. */
  swatch: string;
}

type RGB = [number, number, number];
type ImageLike = CanvasImageSource & { width: number; height: number };

export interface RegionInfo {
  centroids: RGB[];
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const hex = ([r, g, b]: RGB) => '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const luma = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const dist2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

export function nearest(centroids: RGB[], c: RGB): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < centroids.length; i++) { const d = dist2(centroids[i], c); if (d < bestD) { bestD = d; best = i; } }
  return best;
}

/** The main colours of `samples` (k-means, k ≤ maxK), darkest first. Colours closer than `merge`
 * (RGB distance) are one colour; a colour with under `minShare` of the samples joins its nearest. */
export function clusterColors(samples: RGB[], maxK = 3, merge = 48, minShare = 0.06): RGB[] {
  if (!samples.length) return [];
  // Start from evenly spread brightness levels: deterministic, and suits dark frame / light seat.
  const sorted = [...samples].sort((a, b) => luma(a) - luma(b));
  let centroids: RGB[] = Array.from({ length: maxK }, (_, i) => [...sorted[Math.floor((i + 0.5) / maxK * (sorted.length - 1))]] as RGB);
  let counts: number[] = [];
  for (let iter = 0; iter < 12; iter++) {
    const sums = centroids.map(() => [0, 0, 0]); counts = centroids.map(() => 0);
    for (const s of samples) { const k = nearest(centroids, s); sums[k][0] += s[0]; sums[k][1] += s[1]; sums[k][2] += s[2]; counts[k]++; }
    centroids = centroids.map((c, k) => counts[k] ? [sums[k][0] / counts[k], sums[k][1] / counts[k], sums[k][2] / counts[k]] as RGB : c);
  }
  // Merge close colours and drop tiny ones (weighted by size).
  let groups = centroids.map((c, k) => ({ c, n: counts[k] })).filter(g => g.n > 0);
  for (let changed = true; changed && groups.length > 1;) {
    changed = false;
    let bi = -1, bj = -1, bd = Infinity;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const d = Math.sqrt(dist2(groups[i].c, groups[j].c));
      if (d < bd) { bd = d; bi = i; bj = j; }
    }
    const small = groups.findIndex(g => g.n < minShare * samples.length);
    if (bd < merge || small >= 0) {
      let i = bi, j = bj;
      if (bd >= merge) {                                // join the small one to its nearest
        i = small; j = -1; let d = Infinity;
        groups.forEach((g, k) => { if (k !== small) { const e = dist2(g.c, groups[small].c); if (e < d) { d = e; j = k; } } });
      }
      const a = groups[i], b = groups[j], n = a.n + b.n;
      const c: RGB = [(a.c[0] * a.n + b.c[0] * b.n) / n, (a.c[1] * a.n + b.c[1] * b.n) / n, (a.c[2] * a.n + b.c[2] * b.n) / n];
      groups = groups.filter((_, k) => k !== i && k !== j).concat({ c, n });
      changed = true;
    }
  }
  return groups.map(g => g.c).sort((a, b) => luma(a) - luma(b));
}

const regionCache = new WeakMap<object, RegionInfo | null>();

/** The colour regions of a texture, from the texels the model's meshes actually use (an AI texture
 * atlas has unused padding). Cached per source image. */
export function regionInfo(image: ImageLike, meshes: THREE.Mesh[]): RegionInfo | null {
  if (regionCache.has(image)) return regionCache.get(image)!;
  if (typeof document === 'undefined' || !image.width || !image.height) return null;
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data, W = canvas.width, H = canvas.height;
  const pixel = (u: number, v: number): RGB | null => {
    const x = Math.min(W - 1, Math.max(0, Math.floor((u - Math.floor(u)) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor((v - Math.floor(v)) * H)));   // glTF: flipY false
    const i = (y * W + x) * 4;
    return data[i + 3] > 8 ? [data[i], data[i + 1], data[i + 2]] : null;
  };
  const samples: RGB[] = [];
  for (const mesh of meshes) {
    const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (!uv) continue;
    const index = mesh.geometry.getIndex(), tris = index ? index.count / 3 : uv.count / 3;
    const step = Math.max(1, Math.floor(tris / 20000));
    for (let t = 0; t < tris; t += step) {
      const ids = [0, 1, 2].map(k => index ? index.getX(t * 3 + k) : t * 3 + k);
      let u = 0, v = 0; for (const id of ids) { u += uv.getX(id); v += uv.getY(id); }
      for (const p of [[u / 3, v / 3], [uv.getX(ids[0]), uv.getY(ids[0])]]) { const c = pixel(p[0], p[1]); if (c) samples.push(c); }
    }
  }
  if (samples.length < 50) for (let i = 0; i < data.length; i += 4 * 97) if (data[i + 3] > 8) samples.push([data[i], data[i + 1], data[i + 2]]);
  const centroids = clusterColors(samples);
  const info = centroids.length > 1 ? { centroids, width: W, height: H, data } : null;
  regionCache.set(image, info);
  return info;
}

/** The region of the texel at `uv`. */
export function regionAtUV(info: RegionInfo, uv: THREE.Vector2): number {
  const x = Math.min(info.width - 1, Math.max(0, Math.floor((uv.x - Math.floor(uv.x)) * info.width)));
  const y = Math.min(info.height - 1, Math.max(0, Math.floor((uv.y - Math.floor(uv.y)) * info.height)));
  const i = (y * info.width + x) * 4, d = info.data;
  return nearest(info.centroids, [d[i], d[i + 1], d[i + 2]]);
}

function standardMaterials(mesh: THREE.Mesh): THREE.MeshStandardMaterial[] {
  return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
}

/** The textured material whose texture is split into regions (one-material models only). */
export function regionMaterial(model: THREE.Object3D): { material: THREE.MeshStandardMaterial; meshes: THREE.Mesh[] } | null {
  const found = new Map<THREE.MeshStandardMaterial, THREE.Mesh[]>();
  model.traverse(child => { if (child instanceof THREE.Mesh) for (const m of standardMaterials(child)) found.set(m, [...found.get(m) ?? [], child]); });
  const names = new Set([...found.keys()].map(m => m.name || ''));
  if (names.size !== 1) return null;
  const textured = [...found.entries()].filter(([m]) => m.map?.image);
  return textured.length === 1 ? { material: textured[0][0], meshes: textured[0][1] } : null;
}

/** The colourable parts of a freshly loaded (unchanged) model. */
export function modelParts(model: THREE.Object3D): FurniturePart[] {
  const byName = new Map<string, THREE.MeshStandardMaterial>();
  model.traverse(child => { if (child instanceof THREE.Mesh) for (const m of standardMaterials(child)) if (!byName.has(m.name || '')) byName.set(m.name || '', m); });
  if (byName.size > 1) return [...byName.entries()].map(([name, m]) => ({ id: `m:${name}`, kind: 'material' as const, name,
    swatch: '#' + m.color.getHexString(THREE.SRGBColorSpace) }));
  const region = regionMaterial(model), info = region && regionInfo(region.material.map!.image as ImageLike, region.meshes);
  if (info) return info.centroids.map((c, i) => ({ id: `r:${i}`, kind: 'region' as const, name: String(i), swatch: hex(c) }));
  return [];
}

/** The part under a pointer hit on a model (regions: `info` from modelParts' model). */
export function partAtHit(hit: THREE.Intersection, parts: FurniturePart[], info: RegionInfo | null): string | null {
  if (!parts.length) return null;
  if (parts[0].kind === 'region') return info && hit.uv ? `r:${regionAtUV(info, hit.uv)}` : null;
  const mesh = hit.object as THREE.Mesh, mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const m = Array.isArray(mesh.material) && hit.face ? mats[hit.face.materialIndex] : mats[0];
  const id = `m:${m?.name || ''}`;
  return parts.some(p => p.id === id) ? id : null;
}

const srgb = (color: string): RGB => { const c = new THREE.Color(color); return [c.r, c.g, c.b].map(v => v * 255) as RGB; };
const NEUTRAL_MEAN = 0.88 * 255;
const bakeCache = new WeakMap<object, Map<string, HTMLCanvasElement>>();

/** The texture with each coloured region replaced by its shading (grey, normalized per region so
 * dark areas can take light colours) times the chosen colour. Regions without a colour of their own
 * take `whole` (the whole-piece colour): the same way on a recolourable model (`neutral`), else as a
 * plain tint of the original texture. */
export function bakeRegionColors(image: ImageLike, info: RegionInfo, colors: (string | undefined)[],
  whole?: string, neutral = true): HTMLCanvasElement | null {
  const key = JSON.stringify([colors, whole ?? null, neutral]);
  let cache = bakeCache.get(image);
  if (cache?.has(key)) return cache.get(key)!;
  if (typeof document === 'undefined') return null;
  const { width: W, height: H, data: src, centroids } = info;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const out = context.createImageData(W, H), d = out.data, n = W * H;
  const region = new Uint8Array(n), sum = new Float64Array(centroids.length), count = new Float64Array(centroids.length);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const k = nearest(centroids, [src[i], src[i + 1], src[i + 2]]); region[p] = k;
    if (src[i + 3] > 8) { sum[k] += 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]; count[k]++; }
  }
  const tint = centroids.map((_, k) => colors[k] ? srgb(colors[k]!) : whole && neutral ? srgb(whole) : null);
  const plain = whole && !neutral ? srgb(whole).map(v => v / 255) : [1, 1, 1];
  const scale = centroids.map((_, k) => count[k] && sum[k] ? NEUTRAL_MEAN / (sum[k] / count[k]) : 1);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const k = region[p], c = tint[k];
    if (!c) { d[i] = src[i] * plain[0]; d[i + 1] = src[i + 1] * plain[1]; d[i + 2] = src[i + 2] * plain[2]; }
    else {
      const g = Math.min(255, (0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2]) * scale[k]) / 255;
      d[i] = g * c[0]; d[i + 1] = g * c[1]; d[i + 2] = g * c[2];
    }
    d[i + 3] = src[i + 3];
  }
  context.putImageData(out, 0, 0);
  if (!cache) { cache = new Map(); bakeCache.set(image, cache); }
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  cache.set(key, canvas);
  return canvas;
}

/** Only well-formed entries: `m:<name>` / `r:<n>` → #rrggbb. */
export function cleanPartColors(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (/^(m:.*|r:\d+)$/.test(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[k] = v.toLowerCase();
  return Object.keys(out).length ? out : undefined;
}
