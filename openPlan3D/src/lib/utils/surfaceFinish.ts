/** Finishes that make plain 3D surfaces read as real materials in the viewer and the walkthrough video:
 *  wood veneer for doors and their frames, relief and gloss maps drawn from a floor photo, and a stone
 *  floor for the site. Canvases are drawn once and cached; each call makes owned textures from them. */
import * as THREE from 'three';
import { ownTexture } from './furnitureModelResources';
import { ownColorCanvasTexture } from './viewerTextures';

const canvases = new Map<string, HTMLCanvasElement>();

function cached(key: string, draw: () => HTMLCanvasElement): HTMLCanvasElement {
  let c = canvases.get(key);
  if (!c) { c = draw(); canvases.set(key, c); }
  return c;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}

/** A repeatable random sequence, so a surface looks the same every time it is drawn. */
function random(seed: number) {
  let s = seed >>> 0 || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Wood veneer in light greys (the material's colour tints it): fine straight grain running up the
 *  canvas with a soft cathedral figure in the middle; it repeats from top to bottom. */
function drawVeneer(): HTMLCanvasElement {
  const W = 256, H = 1024, [c, cx] = canvas(W, H), rnd = random(7);
  cx.fillStyle = '#f7f7f7';
  cx.fillRect(0, 0, W, H);
  // Broad bands of lighter and darker wood across the leaf.
  for (let x = 0; x < W; x++) {
    const v = 0.5 + 0.5 * Math.sin(x * 0.045 + 1.3) * Math.sin(x * 0.013 + 0.4);
    cx.fillStyle = `rgba(90,70,50,${(0.03 + v * 0.06).toFixed(3)})`;
    cx.fillRect(x, 0, 1, H);
  }
  const wave = (y: number, phase: number, amp: number) => amp * Math.sin((y / H) * Math.PI * 2 * 2 + phase);
  // Straight grain: thin wavy lines from top to bottom (whole periods, so the canvas repeats).
  for (let i = 0; i < 170; i++) {
    const x0 = rnd() * W, phase = rnd() * 6.28, amp = 0.6 + rnd() * 2.2;
    cx.strokeStyle = `rgba(60,40,25,${(0.04 + rnd() * 0.1).toFixed(3)})`;
    cx.lineWidth = 0.4 + rnd() * 1.1;
    cx.beginPath();
    for (let y = 0; y <= H; y += 8) {
      const x = x0 + wave(y, phase, amp);
      if (y === 0) cx.moveTo(x, y); else cx.lineTo(x, y);
    }
    cx.stroke();
  }
  // Cathedral figure: nested arches up the middle of the leaf.
  for (let k = 0; k < 9; k++) {
    const top = H * (0.12 + k * 0.07), half = 10 + k * 9;
    cx.strokeStyle = `rgba(70,45,25,${(0.05 + (k % 3) * 0.025).toFixed(3)})`;
    cx.lineWidth = 1.2 + (k % 2);
    cx.beginPath();
    for (let s = -1; s <= 1; s += 2) {
      for (let y = top; y <= H * 0.92; y += 6) {
        const x = W / 2 + s * half * Math.pow((y - top) / (H * 0.8), 0.45) + wave(y, k, 1.5);
        if (y === top) cx.moveTo(W / 2, y); else cx.lineTo(x, y);
      }
    }
    cx.stroke();
  }
  // Fine pores.
  for (let i = 0; i < 2600; i++) {
    cx.fillStyle = `rgba(40,25,15,${(0.04 + rnd() * 0.08).toFixed(3)})`;
    cx.fillRect(rnd() * W, rnd() * H, 0.8, 1.5 + rnd() * 4);
  }
  return c;
}

/** Large-format stone or porcelain slabs (120 × 60 cm, joints staggered) in warm light grey with a fine
 *  speckle and thin grout: 4 slabs across and 8 down, so the canvas covers 480 × 480 cm. */
function drawStoneFloor(): HTMLCanvasElement {
  const S = 1024, [c, cx] = canvas(S, S), rnd = random(11);
  const cols = 4, rows = 8, sw = S / cols, sh = S / rows;
  for (let r = 0; r < rows; r++) {
    const shift = r % 2 ? sw / 2 : 0;
    for (let k = -1; k < cols; k++) {
      const x = k * sw + shift, tint = Math.round((rnd() - 0.5) * 8);
      cx.fillStyle = `rgb(${218 + tint},${214 + tint},${207 + tint})`;
      cx.fillRect(x, r * sh, sw, sh);
      // A soft cloud across each slab.
      const g = cx.createLinearGradient(x, r * sh, x + sw, r * sh + sh);
      g.addColorStop(0, 'rgba(255,255,255,0.05)'); g.addColorStop(1, 'rgba(120,110,100,0.05)');
      cx.fillStyle = g;
      cx.fillRect(x, r * sh, sw, sh);
    }
  }
  for (let i = 0; i < 9000; i++) {
    const d = rnd() < 0.5;
    cx.fillStyle = d ? `rgba(90,85,80,${(0.05 + rnd() * 0.1).toFixed(3)})` : `rgba(255,255,255,${(0.08 + rnd() * 0.12).toFixed(3)})`;
    cx.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 1.5, 1 + rnd() * 1.5);
  }
  cx.fillStyle = 'rgb(176,170,162)';
  for (let r = 0; r <= rows; r++) cx.fillRect(0, r * sh - 1, S, 2);
  for (let r = 0; r < rows; r++) {
    const shift = r % 2 ? sw / 2 : 0;
    for (let k = 0; k <= cols; k++) cx.fillRect((k * sw + shift) % S - 1, r * sh, 2, sh);
  }
  return c;
}

/** Relief (normal) and gloss (roughness) maps for a colour canvas: dark lines (joints, grooves, grain) sit
 *  lower and are duller. `strength` sets how deep the relief is. Drawn at most 512 px across. */
function drawDetailMaps(source: HTMLCanvasElement, strength: number): { normal: HTMLCanvasElement; rough: HTMLCanvasElement } {
  const scale = Math.min(1, 512 / Math.max(source.width, source.height));
  const w = Math.max(4, Math.round(source.width * scale)), h = Math.max(4, Math.round(source.height * scale));
  const [, sx] = canvas(w, h);
  sx.drawImage(source, 0, 0, w, h);
  const px = sx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  let mean = 0;
  for (let i = 0; i < w * h; i++) { lum[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255; mean += lum[i]; }
  mean /= w * h;
  const at = (x: number, y: number) => lum[((y + h) % h) * w + ((x + w) % w)];
  const [normal, nx] = canvas(w, h), [rough, rx] = canvas(w, h);
  const n = nx.createImageData(w, h), r = rx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      n.data[i] = (dx / len * 0.5 + 0.5) * 255; n.data[i + 1] = (-dy / len * 0.5 + 0.5) * 255; n.data[i + 2] = (1 / len * 0.5 + 0.5) * 255; n.data[i + 3] = 255;
      // The material's roughness is multiplied by this: SURFACE on the surface, up to 1 in the dark lines.
      const g = Math.max(0.6, Math.min(1, SURFACE + (mean - at(x, y)) * 1.5));
      r.data[i] = r.data[i + 2] = 0; r.data[i + 1] = Math.round(g * 255); r.data[i + 3] = 255;
    }
  }
  nx.putImageData(n, 0, 0); rx.putImageData(r, 0, 0);
  return { normal, rough };
}

/** What the gloss map multiplies roughness by on an average part of the surface. */
const SURFACE = 0.75;

const dataTexture = (c: HTMLCanvasElement) => {
  const t = ownTexture(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.NoColorSpace;
  return t;
};

const repeatAll = (textures: THREE.Texture[], x: number, y: number) => {
  for (const t of textures) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(x, y); }
};

/** A door leaf or frame in wood veneer under a satin lacquer, tinted `color`. */
export function veneerMaterial(color: THREE.ColorRepresentation, extra: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial {
  const veneer = cached('veneer', drawVeneer);
  const maps = cachedMaps('veneer', veneer, 2.5);
  const map = ownColorCanvasTexture(veneer), normalMap = dataTexture(maps.normal);
  repeatAll([map, normalMap], 1, 1);
  return new THREE.MeshPhysicalMaterial({
    color, map, normalMap, normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.35, ...extra,
  });
}

function cachedMaps(key: string, source: HTMLCanvasElement, strength: number) {
  const nk = `${key}:normal:${strength}`, rk = `${key}:rough:${strength}`;
  if (!canvases.has(nk)) {
    const { normal, rough } = drawDetailMaps(source, strength);
    canvases.set(nk, normal); canvases.set(rk, rough);
  }
  return { normal: canvases.get(nk)!, rough: canvases.get(rk)! };
}

/** How a floor finish takes the light: polished stone and tile reflect sharply, lacquered wood softly,
 *  carpet and raw stone not at all. `pattern` is the floor material's pattern (materials.ts). */
export function floorFinish(pattern: string | undefined): { clearcoat: number; clearcoatRoughness: number; relief: number } {
  switch (pattern) {
    case 'marble': case 'tile': return { clearcoat: 0.7, clearcoatRoughness: 0.08, relief: 3 };
    case 'hardwood': case 'bamboo': case 'laminate': case 'vinyl': return { clearcoat: 0.3, clearcoatRoughness: 0.3, relief: 4 };
    case 'concrete': case 'slate': return { clearcoat: 0.12, clearcoatRoughness: 0.5, relief: 5 };
    case 'carpet': return { clearcoat: 0, clearcoatRoughness: 1, relief: 6 };
    default: return { clearcoat: 0.2, clearcoatRoughness: 0.4, relief: 3 };
  }
}

/** A room floor from its photo canvas, repeated `repeatX` × `repeatY` times, with relief and gloss drawn
 *  from the photo and the finish of its `pattern`. */
export function floorMaterial(key: string, photo: HTMLCanvasElement, repeatX: number, repeatY: number, roughness: number, pattern: string | undefined): THREE.MeshPhysicalMaterial {
  const finish = floorFinish(pattern);
  const maps = cachedMaps(`floor:${key}`, photo, finish.relief);
  const map = ownColorCanvasTexture(photo), normalMap = dataTexture(maps.normal), roughnessMap = dataTexture(maps.rough);
  repeatAll([map, normalMap, roughnessMap], repeatX, repeatY);
  return new THREE.MeshPhysicalMaterial({
    map, normalMap, normalScale: new THREE.Vector2(0.5, 0.5), roughnessMap,
    roughness: Math.min(1, roughness / SURFACE), clearcoat: finish.clearcoat, clearcoatRoughness: finish.clearcoatRoughness,
  });
}

/** The site floor round and under the building: honed light stone slabs, one canvas every 480 cm. */
export function stoneFloorMaterial(size: number, extra: THREE.MeshPhysicalMaterialParameters = {}): THREE.MeshPhysicalMaterial {
  const stone = cached('stone', drawStoneFloor);
  const maps = cachedMaps('stone', stone, 6);
  const map = ownColorCanvasTexture(stone), normalMap = dataTexture(maps.normal), roughnessMap = dataTexture(maps.rough);
  repeatAll([map, normalMap, roughnessMap], size / 480, size / 480);
  return new THREE.MeshPhysicalMaterial({
    map, normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughnessMap,
    roughness: 0.45 / SURFACE, clearcoat: 0.25, clearcoatRoughness: 0.2, ...extra,
  });
}
