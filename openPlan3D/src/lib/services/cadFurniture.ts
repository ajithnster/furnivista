/** Furniture from AutoCAD drawings (DXF, and DWG converted to DXF on the server) for "My 3D models".
 *
 * The drawing becomes a GLB and goes through the same checked import as any GLB file:
 * - 3D drawings: 3DFACE, MESH, polyface and polygon meshes, and 2D shapes with a thickness (lines,
 *   arcs, circles and polylines raised into walls, the classic AutoCAD 3D) become the model, one
 *   material per drawing colour.
 * - 2D drawings (a top-view symbol, the most common furniture block): the outline is raised to a
 *   height the user gives, with the drawing itself printed on top.
 * AutoCAD 3D solids (3DSOLID, REGION, SURFACE…) are stored as ACIS data that can't be read here. A DWG
 * converted on the server carries each solid's outline (the box round its wireframe, as extended data
 * 1001 OFFICEIN / 1000 "BOX x0 y0 z0 x1 y1 z1", or "PT x y z" for one without a wireframe): those become
 * boxes, and `solids` lists them with the block they belong to (for the workstation designer). Other
 * solids are refused with what to do in AutoCAD (CONVTOMESH).
 * Blocks (INSERT, with arrays), layer colours, ByBlock colours and off/frozen layers are followed;
 * paper space, text, dimensions and hatches are ignored. Units: $INSUNITS, else a guess from the size. */
import * as THREE from 'three';
import DxfParser from 'dxf-parser';
import { env } from '$env/dynamic/public';

type P3 = { x: number; y: number; z?: number };
type Any = any;                           // dxf-parser's entity shapes, plus our own handlers'

export const CAD_MAX_BYTES = 30 * 1024 * 1024;
export const cadConvertEndpoint = (): string => env.PUBLIC_CAD_CONVERT_ENDPOINT ?? '';

// ---------- parser additions ----------
interface Scanner { next(): { code: number; value: any }; isEOF(): boolean; lastReadGroup: { code: number; value: any } }
function common(e: Any, code: number, value: any) {
  if (code === 8) e.layer = value;
  else if (code === 62) e.colorIndex = value;
  else if (code === 420) e.trueColor = value;
  else if (code === 67) e.inPaperSpace = value !== 0;
  else if (code === 39) e.thickness = value;
}
/** POLYLINE with its mesh sizes (dxf-parser drops 71/72, needed for polygon meshes) and vertex flags. */
class PolylineHandler {
  ForEntityName = 'POLYLINE' as any;
  parseEntity(scanner: Scanner, curr: { code: number; value: any }) {
    const e: Any = { type: 'POLYLINE', flags: 0, m: 0, n: 0, elevation: 0, vertices: [] as Any[], extrusion: { x: 0, y: 0, z: 1 } };
    curr = scanner.next();
    while (!scanner.isEOF() && curr.code !== 0) {
      if (curr.code === 70) e.flags = curr.value; else if (curr.code === 71) e.m = curr.value; else if (curr.code === 72) e.n = curr.value;
      else if (curr.code === 30) e.elevation = curr.value;
      else if (curr.code === 210) e.extrusion.x = curr.value; else if (curr.code === 220) e.extrusion.y = curr.value; else if (curr.code === 230) e.extrusion.z = curr.value;
      else common(e, curr.code, curr.value);
      curr = scanner.next();
    }
    while (!scanner.isEOF() && curr.code === 0 && curr.value === 'VERTEX') {
      const v: Any = { x: 0, y: 0, z: 0, bulge: 0, flags: 0, faces: [0, 0, 0, 0] };
      curr = scanner.next();
      while (!scanner.isEOF() && curr.code !== 0) {
        if (curr.code === 10) v.x = curr.value; else if (curr.code === 20) v.y = curr.value; else if (curr.code === 30) v.z = curr.value;
        else if (curr.code === 42) v.bulge = curr.value; else if (curr.code === 70) v.flags = curr.value;
        else if (curr.code >= 71 && curr.code <= 74) v.faces[curr.code - 71] = curr.value;
        else if (curr.code === 62) v.colorIndex = curr.value;
        curr = scanner.next();
      }
      e.vertices.push(v);
    }
    if (curr.code === 0 && curr.value === 'SEQEND') { curr = scanner.next(); while (!scanner.isEOF() && curr.code !== 0) curr = scanner.next(); }
    return e;
  }
}
/** MESH (AutoCAD 2010+ subdivision mesh, also what CONVTOMESH makes of solids): vertices and faces. */
class MeshHandler {
  ForEntityName = 'MESH' as any;
  parseEntity(scanner: Scanner, curr: { code: number; value: any }) {
    const e: Any = { type: 'MESH', vertices: [] as P3[], faces: [] as number[][] };
    let mode = '', left = 0, face: number[] | null = null, faceLeft = 0;
    curr = scanner.next();
    while (!scanner.isEOF() && curr.code !== 0) {
      const { code, value } = curr;
      if (code === 92) { mode = 'v'; left = value; }
      else if (code === 93) { mode = 'f'; left = value; }
      else if (code === 94 || code === 95) { mode = ''; left = 0; }
      else if (mode === 'v' && code === 10) e.vertices.push({ x: value, y: 0, z: 0 });
      else if (mode === 'v' && code === 20 && e.vertices.length) e.vertices.at(-1).y = value;
      else if (mode === 'v' && code === 30 && e.vertices.length) e.vertices.at(-1).z = value;
      else if (mode === 'f' && code === 90 && left > 0) {
        left--;
        if (!face) { faceLeft = value; face = []; } else { face.push(value); faceLeft--; }
        if (face && faceLeft === 0) { e.faces.push(face); face = null; }
      } else common(e, code, value);
      curr = scanner.next();
    }
    return e;
  }
}
/** LINE, CIRCLE, ARC, SOLID and TRACE with their thickness (code 39), which dxf-parser drops: the
 * classic AutoCAD 3D (a circle with a thickness is a cylinder, a solid with one a prism). */
const simple = (name: string) => class {
  ForEntityName = name as any;
  parseEntity(scanner: Scanner, curr: { code: number; value: any }) {
    const e: Any = { type: name, pts: [] as P3[], thickness: 0 };
    const pt = (i: number) => (e.pts[i] ??= { x: 0, y: 0, z: 0 });
    curr = scanner.next();
    while (!scanner.isEOF() && curr.code !== 0) {
      const { code, value } = curr;
      if (code >= 10 && code <= 13) pt(code - 10).x = value;
      else if (code >= 20 && code <= 23) pt(code - 20).y = value;
      else if (code >= 30 && code <= 33) pt(code - 30).z = value;
      else if (code === 38) e.elevation = value;        // some writers give one elevation instead of point Zs
      else if (code === 40) e.radius = value;
      else if (code === 50) e.startAngle = value * Math.PI / 180;
      else if (code === 51) e.endAngle = value * Math.PI / 180;
      else if (code === 210) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).x = value;
      else if (code === 220) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).y = value;
      else if (code === 230) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).z = value;
      else common(e, code, value);
      curr = scanner.next();
    }
    if (e.elevation) for (const p of e.pts) if (!p.z) p.z = e.elevation;
    if (name === 'LINE') e.vertices = e.pts;
    else if (name === 'CIRCLE' || name === 'ARC') e.center = e.pts[0] ?? { x: 0, y: 0, z: 0 };
    else e.points = e.pts;
    return e;
  }
};
/** MLINE (multiline: architects' walls as two or more parallel lines), which dxf-parser skips. Each
 *  vertex has its miter direction and, per line of the style, its offset along it (first code 41). */
class MlineHandler {
  ForEntityName = 'MLINE' as any;
  parseEntity(scanner: Scanner, curr: { code: number; value: any }) {
    const e: Any = { type: 'MLINE', flags: 0, vertices: [] as Any[] };
    let v: Any = null, el: number[] | null = null;
    curr = scanner.next();
    while (!scanner.isEOF() && curr.code !== 0) {
      const { code, value } = curr;
      if (code === 71) e.flags = value;
      else if (code === 11) { v = { x: value, y: 0, miter: { x: 0, y: 0 }, offsets: [] as number[] }; e.vertices.push(v); }
      else if (code === 21 && v) v.y = value;
      else if (code === 13 && v) v.miter.x = value;
      else if (code === 23 && v) v.miter.y = value;
      else if (code === 74 && v) { el = []; v.offsets.push(NaN); }
      else if (code === 41 && v && el) { if (Number.isNaN(v.offsets.at(-1))) v.offsets[v.offsets.length - 1] = value; }
      else if (code === 210) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).x = value;
      else if (code === 220) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).y = value;
      else if (code === 230) (e.extrusionDirection ??= { x: 0, y: 0, z: 1 }).z = value;
      else if (code !== 10 && code !== 20 && code !== 30) common(e, code, value);
      curr = scanner.next();
    }
    return e;
  }
}
/** Entities with geometry that can't be read here: skipped, but counted for the message. */
const SOLID_TYPES = ['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE',
  'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE'];
const skipper = (name: string) => class {
  ForEntityName = name as any;
  parseEntity(scanner: Scanner, curr: { code: number; value: any }) {
    const e: Any = { type: name };
    let app = '';
    curr = scanner.next();
    while (!scanner.isEOF() && curr.code !== 0) {
      if (curr.code === 1001) app = String(curr.value);
      else if (curr.code === 1000 && app === 'OFFICEIN') e.outline = outlineOf(String(curr.value));
      else common(e, curr.code, curr.value);
      curr = scanner.next();
    }
    return e;
  }
};
/** The server's outline of a solid: its box, or the one point known of it. */
type Outline = { box: [number, number, number, number, number, number] } | { point: [number, number, number] };
function outlineOf(text: string): Outline | undefined {
  const [kind, ...rest] = text.trim().split(/\s+/), v = rest.map(Number);
  if (v.some(n => !Number.isFinite(n))) return undefined;
  if (kind === 'BOX' && v.length === 6) return { box: v as [number, number, number, number, number, number] };
  if (kind === 'PT' && v.length === 3) return { point: v as [number, number, number] };
  return undefined;
}

// ---------- colours ----------
const ACI_BASE: Record<number, number> = { 1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0xffffff,
  8: 0x808080, 9: 0xc0c0c0 };
/** AutoCAD colour index → RGB (the 10–249 wheel: 24 hues × 5 shades, light and dark variants). */
export function aci(i: number): number {
  i = Math.abs(i);
  if (ACI_BASE[i] !== undefined) return ACI_BASE[i];
  if (i >= 250 && i <= 255) { const g = Math.round(51 + (i - 250) * 40.8); return (g << 16) | (g << 8) | g; }
  if (i < 10 || i > 249) return 0xffffff;
  const hue = Math.floor((i - 10) / 10) * 15, k = (i - 10) % 10, shade = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][Math.floor(k / 2) * 2] ?? 1;
  const c = new THREE.Color().setHSL(hue / 360, 1, k % 2 ? 0.75 : 0.5).multiplyScalar(shade);
  return c.getHex();
}
/** White/black (ACI 7) and near-black lines read as "no colour": a light neutral finish instead. */
function finish(rgb: number): number {
  const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255;
  if ((r > 235 && g > 235 && b > 235) || r + g + b < 60) return 0xd9d4cc;
  return rgb;
}

// ---------- walking the drawing ----------
export const UNIT_M: Record<number, [number, string]> = { 1: [0.0254, 'inches'], 2: [0.3048, 'feet'], 4: [0.001, 'millimetres'],
  5: [0.01, 'centimetres'], 6: [1, 'metres'], 10: [0.9144, 'yards'], 14: [0.1, 'decimetres'] };
const ARC_SEG = 48;

interface Collected {
  tris: Map<number, number[]>;          // colour → flat xyz (drawing units)
  paths: Path2D[];
  /** Words written on the drawing (TEXT, MTEXT): view names such as "TOP VIEW", "FRONT ELEVATION". */
  texts: { text: string; at: THREE.Vector3 }[];
  solids: number;
  /** Solids with an outline from the server, in drawing units. */
  outlined: Outlined[];
}
/** A solid placed in the drawing: its box (or, without a wireframe, its one point and which way its block's
 *  X axis runs), and the outermost named block it is part of (`group` tells its copies apart). */
type Outlined = { group: string; name: string; box: THREE.Box3 | null; point: THREE.Vector3 | null; axis: THREE.Vector3 };
type Path2D = { pts: THREE.Vector3[]; closed: boolean };
/** Layers of dimensions, notes and frames: drawn on the paper, not part of the piece. */
export const ANNOTATION = /dim|anno|note|text|title|border|frame|hatch|defpoints|viewport/i;

export function ocs(ext: P3 | undefined): THREE.Matrix4 {
  // AutoCAD's arbitrary axis algorithm, for 2D entities drawn in their own plane.
  const n = new THREE.Vector3(ext?.x ?? 0, ext?.y ?? 0, ext?.z ?? 1);
  if (n.lengthSq() < 1e-12 || (Math.abs(n.x) < 1e-9 && Math.abs(n.y) < 1e-9 && n.z > 0)) return new THREE.Matrix4();
  n.normalize();
  const ax = (Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)).cross(n).normalize();
  const ay = n.clone().cross(ax).normalize();
  return new THREE.Matrix4().makeBasis(ax, ay, n);
}
function bulgePoints(a: P3, b: P3, bulge: number): P3[] {
  if (!bulge) return [];
  const ang = 4 * Math.atan(bulge), dx = b.x - a.x, dy = b.y - a.y, chord = Math.hypot(dx, dy);
  if (chord < 1e-12) return [];
  const r = chord / (2 * Math.sin(ang / 2)), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const h = r * Math.cos(ang / 2), cx = mx - h * dy / chord, cy = my + h * dx / chord;
  const a0 = Math.atan2(a.y - cy, a.x - cx), steps = Math.max(2, Math.ceil(Math.abs(ang) / (2 * Math.PI) * ARC_SEG));
  const rr = Math.hypot(a.x - cx, a.y - cy), out: P3[] = [];
  for (let i = 1; i < steps; i++) { const t = a0 + ang * i / steps; out.push({ x: cx + rr * Math.cos(t), y: cy + rr * Math.sin(t) }); }
  return out;
}
export function arcPoints(c: P3, r: number, a0: number, a1: number): P3[] {
  while (a1 <= a0) a1 += 2 * Math.PI;
  const steps = Math.max(2, Math.ceil((a1 - a0) / (2 * Math.PI) * ARC_SEG)), out: P3[] = [];
  for (let i = 0; i <= steps; i++) { const t = a0 + (a1 - a0) * i / steps; out.push({ x: c.x + r * Math.cos(t), y: c.y + r * Math.sin(t), z: c.z ?? 0 }); }
  return out;
}
export function polyPoints(vs: Any[], closed: boolean, z = 0): P3[] {
  const out: P3[] = [];
  vs.forEach((v, i) => {
    out.push({ x: v.x, y: v.y, z: v.z ?? z });
    const nx = vs[i + 1] ?? (closed ? vs[0] : null);
    if (nx && v.bulge) out.push(...bulgePoints(v, nx, v.bulge).map(p => ({ ...p, z: v.z ?? z })));
  });
  return out;
}

function collect(dxf: Any): Collected {
  const layers: Record<string, Any> = dxf.tables?.layer?.layers ?? {};
  const blocks: Record<string, Any> = dxf.blocks ?? {};
  const out: Collected = { tris: new Map(), paths: [], texts: [], solids: 0, outlined: [] };
  let inserts = 0;
  const tri = (colour: number, m: THREE.Matrix4, ...ps: P3[]) => {
    const list = out.tris.get(colour) ?? []; out.tris.set(colour, list);
    const v = ps.map(p => new THREE.Vector3(p.x, p.y, p.z ?? 0).applyMatrix4(m));
    if (v[0].distanceToSquared(v[1]) < 1e-18 || v[1].distanceToSquared(v[2]) < 1e-18 || v[0].distanceToSquared(v[2]) < 1e-18) return;
    for (const p of v) list.push(p.x, p.y, p.z);
  };
  const quad = (colour: number, m: THREE.Matrix4, a: P3, b: P3, c: P3, d: P3) => { tri(colour, m, a, b, c); tri(colour, m, a, c, d); };
  /** A path in the entity's plane: a 2D line in the drawing, or walls if it has a thickness. */
  const path = (pts: P3[], closed: boolean, e: Any, colour: number, m: THREE.Matrix4) => {
    if (pts.length < 2) return;
    const t = e.thickness ?? 0;
    if (Math.abs(t) > 1e-9) {
      const ring = closed ? [...pts, pts[0]] : pts;
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i], b = ring[i + 1], z0 = a.z ?? 0, z1 = b.z ?? 0;
        quad(colour, m, { ...a, z: z0 }, { ...b, z: z1 }, { ...b, z: z1 + t }, { ...a, z: z0 + t });
      }
      return;
    }
    if (ANNOTATION.test(e.layer ?? '')) return;
    out.paths.push({ pts: pts.map(p => new THREE.Vector3(p.x, p.y, p.z ?? 0).applyMatrix4(m)), closed });
  };

  type Owner = { group: string; name: string } | null;
  const walk = (entities: Any[], m: THREE.Matrix4, byBlock: number, depth: number, owner: Owner = null) => {
    for (const e of entities ?? []) {
      if (e.inPaperSpace) continue;
      const layer = layers[e.layer];
      if (layer && (layer.frozen || layer.visible === false)) continue;
      const ci = e.colorIndex;
      const colour = e.trueColor !== undefined ? e.trueColor
        : ci === 0 ? byBlock
        : ci === undefined || ci === 256 ? (layer?.color ?? (layer?.colorIndex !== undefined ? aci(layer.colorIndex) : 0xffffff))
        : aci(ci);
      const ext = e.extrusionDirection ?? e.extrusion ?? (e.extrusionDirectionZ !== undefined
        ? { x: e.extrusionDirectionX ?? 0, y: e.extrusionDirectionY ?? 0, z: e.extrusionDirectionZ } : undefined);
      if (e.thickness === undefined && e.depth !== undefined) e.thickness = e.depth;     // LWPOLYLINE's code 39
      const em = m.clone().multiply(ocs(ext));
      switch (e.type) {
        case 'INSERT': {
          const blk = blocks[e.name]; if (!blk || depth > 12) break;
          const base = blk.position ?? { x: 0, y: 0, z: 0 };
          // Anonymous blocks (*U, *D…) name nothing: the solids keep the block around them, or none.
          const own: Owner = owner ?? (String(e.name).startsWith('*') ? null : { group: `i${++inserts}`, name: String(e.name) });
          const cols = Math.max(1, e.columnCount ?? 1), rows = Math.max(1, e.rowCount ?? 1);
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const p = e.position ?? { x: 0, y: 0, z: 0 };
            const im = em.clone()
              .multiply(new THREE.Matrix4().makeTranslation(p.x, p.y, p.z ?? 0))
              .multiply(new THREE.Matrix4().makeRotationZ((e.rotation ?? 0) * Math.PI / 180))
              .multiply(new THREE.Matrix4().makeTranslation(c * (e.columnSpacing ?? 0), r * (e.rowSpacing ?? 0), 0))
              .multiply(new THREE.Matrix4().makeScale(e.xScale ?? 1, e.yScale ?? 1, e.zScale ?? 1))
              .multiply(new THREE.Matrix4().makeTranslation(-base.x, -base.y, -(base.z ?? 0)));
            walk(blk.entities, im, colour, depth + 1, own);
          }
          break;
        }
        case '3DFACE': {
          const v = e.vertices ?? []; if (v.length < 3) break;
          const d = v[3] ?? v[2], same = Math.hypot(d.x - v[2].x, d.y - v[2].y, (d.z ?? 0) - (v[2].z ?? 0)) < 1e-12;
          tri(colour, m, v[0], v[1], v[2]); if (!same) tri(colour, m, v[0], v[2], d);
          break;
        }
        case 'SOLID': case 'TRACE': {           // a filled 2D quad (corners 1, 2, 4, 3), with thickness a prism
          const v = e.points ?? e.vertices ?? []; if (v.length < 3) break;
          const ring = v.length > 3 ? [v[0], v[1], v[3], v[2]] : [v[0], v[1], v[2]];
          if (Math.abs(e.thickness ?? 0) > 1e-9) {
            path(ring, true, e, colour, em);
            const t = e.thickness, top = ring.map((p: P3) => ({ ...p, z: (p.z ?? 0) + t }));
            tri(colour, em, ring[0], ring[1], ring[2]); tri(colour, em, top[0], top[1], top[2]);
            if (ring.length > 3) { tri(colour, em, ring[0], ring[2], ring[3]); tri(colour, em, top[0], top[2], top[3]); }
          } else path(ring, true, e, colour, em);
          break;
        }
        case 'MESH': {
          const v = e.vertices as P3[];
          for (const f of e.faces as number[][]) for (let k = 1; k + 1 < f.length; k++) if (v[f[0]] && v[f[k]] && v[f[k + 1]]) tri(colour, m, v[f[0]], v[f[k]], v[f[k + 1]]);
          break;
        }
        case 'POLYLINE': {
          const vs = e.vertices as Any[];
          if (e.flags & 64) {                  // polyface mesh: location vertices, then face records (1-based)
            const loc = vs.filter(v => v.flags & 64), faces = vs.filter(v => (v.flags & 128) && !(v.flags & 64));
            for (const f of faces) {
              const ids = f.faces.map((i: number) => Math.abs(i)).filter((i: number) => i > 0).map((i: number) => loc[i - 1]).filter(Boolean);
              const fc = f.colorIndex !== undefined && f.colorIndex !== 256 && f.colorIndex !== 0 ? aci(f.colorIndex) : colour;
              for (let k = 1; k + 1 < ids.length; k++) tri(fc, m, ids[0], ids[k], ids[k + 1]);
            }
          } else if (e.flags & 16) {           // polygon mesh, M × N vertices
            const M = e.m, N = e.n; if (M * N > vs.length || M < 2 || N < 2) break;
            const at = (i: number, j: number) => vs[(i % M) * N + (j % N)];
            const mi = e.flags & 1 ? M : M - 1, nj = e.flags & 32 ? N : N - 1;
            for (let i = 0; i < mi; i++) for (let j = 0; j < nj; j++) quad(colour, m, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
          } else {
            const closed = !!(e.flags & 1), is3d = !!(e.flags & 8);
            path(polyPoints(vs, closed, e.elevation), closed, e, colour, is3d ? m : em);
          }
          break;
        }
        case 'LWPOLYLINE':
          path(polyPoints(e.vertices ?? [], !!e.shape, e.elevation ?? 0), !!e.shape, e, colour, em);
          break;
        case 'LINE': {
          const [a, b] = e.vertices ?? []; if (!a || !b) break;
          path([a, b], false, e, colour, m);   // world coordinates; a thickness rises along Z
          break;
        }
        case 'CIRCLE': {
          const pts = arcPoints(e.center, e.radius, 0, 2 * Math.PI); pts.pop();
          path(pts, true, e, colour, em); break;
        }
        case 'ARC':
          path(arcPoints(e.center, e.radius, e.startAngle ?? 0, e.endAngle ?? 2 * Math.PI), false, e, colour, em); break;
        case 'ELLIPSE': {
          const c = e.center, mj = e.majorAxisEndPoint, ratio = e.axisRatio ?? 1, a0 = e.startAngle ?? 0;
          let a1 = e.endAngle ?? 2 * Math.PI; while (a1 <= a0) a1 += 2 * Math.PI;
          const full = Math.abs(a1 - a0 - 2 * Math.PI) < 1e-6, steps = ARC_SEG, pts: P3[] = [];
          const minor = { x: -mj.y * ratio, y: mj.x * ratio };
          for (let i = 0; i <= (full ? steps - 1 : steps); i++) {
            const t = a0 + (a1 - a0) * i / steps;
            pts.push({ x: c.x + mj.x * Math.cos(t) + minor.x * Math.sin(t), y: c.y + mj.y * Math.cos(t) + minor.y * Math.sin(t), z: c.z ?? 0 });
          }
          path(pts, full, e, colour, m); break;
        }
        case 'SPLINE': {
          const pts = (e.fitPoints?.length ? e.fitPoints : e.controlPoints) ?? [];
          path(pts, !!e.closed, e, colour, m); break;
        }
        case 'TEXT': case 'MTEXT': {
          const at = e.startPoint ?? e.position, text = String(e.text ?? '').replace(/\\[A-Za-z][^;]*;|[{}]/g, ' ').trim();
          if (at && text) out.texts.push({ text, at: new THREE.Vector3(at.x, at.y, at.z ?? 0).applyMatrix4(m) });
          break;
        }
        default:
          if (!SOLID_TYPES.includes(e.type)) break;
          if (!e.outline) { out.solids++; break; }
          {
            const o = e.outline as Outline, group = owner?.group ?? `s${out.outlined.length}`, name = owner?.name ?? '';
            const axis = new THREE.Vector3(1, 0, 0).transformDirection(m);
            if ('box' in o) {
              const [x0, y0, z0, x1, y1, z1] = o.box;
              const box = new THREE.Box3().setFromPoints([x0, x1].flatMap(x => [y0, y1].flatMap(y => [z0, z1].map(z => new THREE.Vector3(x, y, z).applyMatrix4(m)))));
              out.outlined.push({ group, name, box, point: null, axis });
              const c = [box.min, box.max], at = (i: number, j: number, k: number) => ({ x: c[i].x, y: c[j].y, z: c[k].z });
              const I = new THREE.Matrix4();
              quad(colour, I, at(0, 0, 0), at(1, 0, 0), at(1, 1, 0), at(0, 1, 0)); quad(colour, I, at(0, 0, 1), at(1, 0, 1), at(1, 1, 1), at(0, 1, 1));
              quad(colour, I, at(0, 0, 0), at(1, 0, 0), at(1, 0, 1), at(0, 0, 1)); quad(colour, I, at(0, 1, 0), at(1, 1, 0), at(1, 1, 1), at(0, 1, 1));
              quad(colour, I, at(0, 0, 0), at(0, 1, 0), at(0, 1, 1), at(0, 0, 1)); quad(colour, I, at(1, 0, 0), at(1, 1, 0), at(1, 1, 1), at(1, 0, 1));
            } else out.outlined.push({ group, name, box: null, point: new THREE.Vector3(...o.point).applyMatrix4(m), axis });
          }
      }
    }
  };
  walk(dxf.entities, new THREE.Matrix4(), 0xffffff, 0);
  return out;
}

// ---------- building the model ----------
export interface CadView {
  /** Its title on the drawing ("TOP VIEW", "FRONT ELEVATION"…), or ''. */
  label: string;
  /** As drawn, in metres: across and up the sheet. */
  size: { width: number; depth: number };
  /** A small picture of the view (data URL; browser only). */
  thumb(): string | null;
}
export interface CadModel {
  kind: '3d' | '2d';
  /** Metres per drawing unit, and how it was found. */
  unit: { metres: number; name: string; guessed: boolean };
  /** 3D: the model's size. 2D: the guessed top view's footprint (height 0). Metres. */
  size: { width: number; depth: number; height: number };
  solidsSkipped: number;
  /** The 3D solids read from their outlines (a converted DWG), in metres; empty for other drawings. */
  solids: SolidBox[];
  /** 2D: the separate views on the sheet (one for a plain top-view symbol) and which is the top view. */
  views: CadView[];
  top: number;
  /** 2D: the height the front or side view shows (metres), for this top view; null if none does. */
  heightFrom(top: number): number | null;
  /** 2D: the piece rebuilt from the front and side views (rectangular parts: top, legs, panels), or null. */
  assembled(top: number): THREE.Group | null;
  /** 2D: the same pieces as boxes in metres (x across and y up the top view, z from the floor), or null. */
  partBoxes(top: number): PartBox[] | null;
  /** The model in metres, Y up (2D: view `top`'s outline raised to `height` metres). */
  build(height?: number, top?: number): THREE.Group;
}

/** The drawing's unit. `parts`: the longest side of each solid (drawing units). A drawing's stated unit can be
 *  wrong (a millimetre drawing made from an inch template looks right in AutoCAD, which never scales it): where
 *  its big parts' size in it is not a furniture part's (~10 cm to 4 m), the unit that makes it one is taken. */
function unitOf(dxf: Any, extent: number, parts: number[] = []): CadModel['unit'] {
  const u = UNIT_M[dxf.header?.$INSUNITS as number];
  if (u && parts.length >= 5) {
    // The big parts (tops, beams, panels: the 90th percentile; the many small fittings would mislead a median).
    const typical = [...parts].sort((a, b) => a - b)[Math.floor(parts.length * 0.9)];
    const fits = (metres: number) => typical * metres >= 0.1 && typical * metres <= 4;
    if (!fits(u[0])) {
      // The unit putting a big part nearest 1 m (in proportion): millimetres, centimetres, metres or inches.
      const pick = [4, 5, 6, 1].map(n => UNIT_M[n]).filter(([m]) => fits(m))
        .sort((a, b) => Math.abs(Math.log(typical * a[0])) - Math.abs(Math.log(typical * b[0])))[0];
      if (pick) return { metres: pick[0], name: pick[1], guessed: true };
    }
  }
  if (u) return { metres: u[0], name: u[1], guessed: false };
  // Not stated: furniture is ~0.3–4 m, so its size says which unit it was drawn in.
  const [metres, name] = extent >= 300 ? UNIT_M[4] : extent >= 30 ? UNIT_M[5] : extent >= 5 ? UNIT_M[1] : UNIT_M[6];
  return { metres, name, guessed: true };
}
const toY = new THREE.Matrix4().makeRotationX(-Math.PI / 2);   // drawing Z up → model Y up

export function parseDxf(text: string): Any {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF in AutoCAD and import that.');
  const parser = new DxfParser();
  parser.registerEntityHandler(PolylineHandler as any);
  parser.registerEntityHandler(MeshHandler as any);
  parser.registerEntityHandler(MlineHandler as any);
  for (const name of ['LINE', 'CIRCLE', 'ARC', 'SOLID', 'TRACE']) parser.registerEntityHandler(simple(name) as any);
  for (const name of SOLID_TYPES) parser.registerEntityHandler(skipper(name) as any);
  let dxf: Any | null = null;
  try { dxf = parser.parseSync(text) as Any; } catch { dxf = null; }
  if (!dxf) throw new Error("Couldn't read this DXF file. Save it again from AutoCAD (Save As → DXF) and import that.");
  return dxf;
}

export function dxfToModel(text: string): CadModel {
  const dxf = parseDxf(text), got = collect(dxf);
  const triCount = [...got.tris.values()].reduce((n, l) => n + l.length / 9, 0);
  if (!triCount && !got.paths.length) {
    if (got.solids) throw new Error(`This drawing's furniture is made of ${got.solids} AutoCAD 3D solid${got.solids === 1 ? '' : 's'}, which can't be read here. `
      + 'In AutoCAD, run CONVTOMESH on them (or export the piece as a GLB/OBJ), save, and import again.');
    throw new Error('This drawing has no furniture shapes in model space (lines, polylines, circles or 3D faces).');
  }
  if (triCount) {
    const box = new THREE.Box3();
    for (const list of got.tris.values()) for (let i = 0; i < list.length; i += 3) box.expandByPoint(new THREE.Vector3(list[i], list[i + 1], list[i + 2]));
    const ext = box.getSize(new THREE.Vector3()), unit = unitOf(dxf, Math.max(ext.x, ext.y, ext.z), solidSides(got)), k = unit.metres;
    return { kind: '3d', unit, solidsSkipped: got.solids, solids: solidBoxes(got, k), size: { width: ext.x * k, depth: ext.y * k, height: ext.z * k },
      views: [], top: 0, heightFrom: () => null, assembled: () => null, partBoxes: () => null, build: () => build3d(got, k) };
  }
  const views = splitViews(got.paths, got.texts), top = guessTop(views);
  const tsize = views[top].box.getSize(new THREE.Vector2()), unit = unitOf(dxf, Math.max(tsize.x, tsize.y), solidSides(got)), k = unit.metres;
  return {
    kind: '2d', unit, solidsSkipped: got.solids, solids: solidBoxes(got, k), size: { width: tsize.x * k, depth: tsize.y * k, height: 0 },
    views: views.map(v => ({ label: v.label, size: { width: v.box.max.x * k - v.box.min.x * k, depth: v.box.max.y * k - v.box.min.y * k },
      thumb: () => viewThumb(v) })),
    top,
    heightFrom: t => { const r = roles(views, t), h = Math.max(...[r.front, r.side].filter(Boolean).map(v => v!.box.max.y - v!.box.min.y)); return h > 0 ? h * k : null; },
    assembled: t => assemble(views, t, k),
    partBoxes: t => assembleBoxes(views, t)?.boxes.map(b => ({ x0: b.x0 * k, x1: b.x1 * k, y0: b.y0 * k, y1: b.y1 * k, z0: b.z0 * k, z1: b.z1 * k })) ?? null,
    build: (height = 0.75, t = top) => build2d(views[t].paths, k, height),
  };
}

function build3d(got: Collected, k: number): THREE.Group {
  const group = new THREE.Group(), m = new THREE.Matrix4().makeScale(k, k, k).premultiply(toY);
  let i = 0;
  for (const [colour, list] of got.tris) {
    if (!list.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    g.applyMatrix4(m); g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: finish(colour), roughness: 0.7, metalness: 0, side: THREE.DoubleSide, name: `colour-${++i}` });
    group.add(new THREE.Mesh(g, mat));
  }
  return group;
}

// 2D: closed shapes (and chains of lines/arcs that close) → outlines; the outermost ones are raised.
function loops(paths: Path2D[], tol: number): THREE.Vector2[][] {
  const out: THREE.Vector2[][] = [], open: THREE.Vector2[][] = [];
  for (const p of paths) {
    const pts = p.pts.map(v => new THREE.Vector2(v.x, v.y));
    if (pts.length < 2) continue;
    if (p.closed && pts.length > 2) out.push(pts);
    else if (pts.length > 2 && pts[0].distanceTo(pts.at(-1)!) <= tol) out.push(pts.slice(0, -1));
    else open.push(pts);
  }
  const used = new Array(open.length).fill(false);
  for (let s = 0; s < open.length; s++) {
    if (used[s]) continue;
    used[s] = true; const chain = [...open[s]];
    for (let grew = true; grew && chain[0].distanceTo(chain.at(-1)!) > tol;) {
      grew = false;
      for (let j = 0; j < open.length; j++) {
        if (used[j]) continue;
        const seg = open[j], end = chain.at(-1)!;
        if (seg[0].distanceTo(end) <= tol) chain.push(...seg.slice(1));
        else if (seg.at(-1)!.distanceTo(end) <= tol) chain.push(...[...seg].reverse().slice(1));
        else continue;
        used[j] = true; grew = true; break;
      }
    }
    if (chain.length > 3 && chain[0].distanceTo(chain.at(-1)!) <= tol) out.push(chain.slice(0, -1));
  }
  return out;
}
const area = (pts: THREE.Vector2[]) => Math.abs(THREE.ShapeUtils.area(pts));
function inside(p: THREE.Vector2, poly: THREE.Vector2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function hull(pts: THREE.Vector2[]): THREE.Vector2[] {
  const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y), cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: THREE.Vector2[] = [], hi: THREE.Vector2[] = [];
  for (const p of s) { while (lo.length >= 2 && cross(lo.at(-2)!, lo.at(-1)!, p) <= 0) lo.pop(); lo.push(p); }
  for (const p of s.reverse()) { while (hi.length >= 2 && cross(hi.at(-2)!, hi.at(-1)!, p) <= 0) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}
/** The outlines that are not inside another one: the piece's footprint (several for e.g. a desk with a return). */
export function footprints(paths: Path2D[], tol: number): THREE.Vector2[][] {
  const all = loops(paths, tol).filter(l => area(l) > tol * tol).sort((a, b) => area(b) - area(a));
  const outer: THREE.Vector2[][] = [];
  for (const l of all) if (!outer.some(o => inside(l[0], o))) outer.push(l);
  if (outer.length) return outer;
  const pts = paths.flatMap(p => p.pts.map(v => new THREE.Vector2(v.x, v.y)));
  return pts.length > 2 ? [hull(pts)] : [];
}

function build2d(paths: Path2D[], k: number, height: number): THREE.Group {
  const all = paths.flatMap(p => p.pts), box = new THREE.Box3().setFromPoints(all), size = box.getSize(new THREE.Vector3());
  const tol = Math.max(size.x, size.y) * 1e-3;
  const outs = footprints(paths, tol);
  if (!outs.length) throw new Error('This drawing has no outline to make a piece of furniture from.');
  const W = Math.max(size.x, 1e-9), D = Math.max(size.y, 1e-9);
  // The drawing printed on top (and bottom) of the raised outline.
  let top: THREE.Texture | null = null;
  if (typeof document !== 'undefined') {
    const px = 1024, cw = W >= D ? px : Math.max(16, Math.round(px * W / D)), ch = W >= D ? Math.max(16, Math.round(px * D / W)) : px;
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d')!;
    x.fillStyle = '#ece8e1'; x.fillRect(0, 0, cw, ch);
    x.strokeStyle = '#3a3a3a'; x.lineWidth = Math.max(1.5, px / 350); x.lineJoin = 'round';
    for (const p of paths) {
      x.beginPath();
      p.pts.forEach((v, i) => { const X = (v.x - box.min.x) / W * cw, Y = (box.max.y - v.y) / D * ch; if (i) x.lineTo(X, Y); else x.moveTo(X, Y); });
      if (p.closed) x.closePath();
      x.stroke();
    }
    top = new THREE.CanvasTexture(c); top.colorSpace = THREE.SRGBColorSpace;
  }
  const topMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: top, roughness: 0.8, name: 'top' });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xcfc9bf, roughness: 0.8, name: 'sides' });
  const group = new THREE.Group();
  for (const o of outs) {
    const shape = new THREE.Shape(o);
    const g = new THREE.ExtrudeGeometry(shape, { depth: height / k, bevelEnabled: false, curveSegments: 4 });
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - box.min.x) / W, (pos.getY(i) - box.min.y) / D);
    g.applyMatrix4(new THREE.Matrix4().makeScale(k, k, k).premultiply(toY));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, [topMat, sideMat]));
  }
  return group;
}

// ---------- 2D drawings with several views (top, front, side) on one sheet ----------
interface View { paths: Path2D[]; box: THREE.Box2; label: string }
const boxOf = (p: Path2D) => new THREE.Box2().setFromPoints(p.pts.map(v => new THREE.Vector2(v.x, v.y)));
const gapBetween = (a: THREE.Box2, b: THREE.Box2) => Math.hypot(Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x), Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y));
const VIEW_WORDS = /view|elevation|plan|section|front|side|top|end/i;

/** Groups of linework that stand apart on the sheet: the views. Each takes the nearest title. */
export function splitViews(paths: Path2D[], texts: Collected['texts'] = []): View[] {
  const boxes = paths.map(boxOf), sheet = new THREE.Box2();
  for (const b of boxes) sheet.union(b);
  const ext = Math.max(...sheet.getSize(new THREE.Vector2()).toArray(), 1e-9), gap = ext * 0.04;
  const parent = paths.map((_, i) => i), find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < paths.length; i++) for (let j = i + 1; j < paths.length; j++)
    if (find(i) !== find(j) && gapBetween(boxes[i], boxes[j]) <= gap) parent[find(i)] = find(j);
  const groups = new Map<number, View>();
  paths.forEach((p, i) => {
    const g = groups.get(find(i)) ?? { paths: [], box: new THREE.Box2(), label: '' };
    g.paths.push(p); g.box.union(boxes[i]); groups.set(find(i), g);
  });
  // Stray marks (a north arrow, a stamp) are not views.
  let views = [...groups.values()].filter(v => Math.max(...v.box.getSize(new THREE.Vector2()).toArray()) >= ext * 0.08);
  if (!views.length) views = [...groups.values()];
  views.sort((a, b) => b.box.max.y - a.box.max.y || a.box.min.x - b.box.min.x);
  // Titles: each view takes the nearest one that names a view.
  for (const t of texts.filter(t => VIEW_WORDS.test(t.text))) {
    const at = new THREE.Box2(new THREE.Vector2(t.at.x, t.at.y), new THREE.Vector2(t.at.x, t.at.y));
    let best: View | null = null, bd = ext * 0.25;
    for (const v of views) { const d = gapBetween(v.box, at); if (d < bd) { bd = d; best = v; } }
    if (best && !best.label) best.label = t.text;
  }
  return views;
}
/** The top view: the one titled so, else the highest on the sheet (top views are drawn above the front view). */
export function guessTop(views: View[]): number {
  const named = views.findIndex(v => /\b(top|plan)\b/i.test(v.label));
  return named >= 0 ? named : 0;
}
const near = (a: number, b: number) => Math.abs(a - b) <= 0.06 * Math.max(a, b);
/** Which other views are the front (as wide as the top view) and the side (as wide as it is deep). */
function roles(views: View[], t: number): { front?: View; side?: View } {
  const T = views[t].box.getSize(new THREE.Vector2()), others = views.filter((_, i) => i !== t);
  const w = (v: View) => v.box.max.x - v.box.min.x;
  const front = others.find(v => /front/i.test(v.label)) ?? others.find(v => near(w(v), T.x) && !/side|end/i.test(v.label));
  const side = others.find(v => v !== front && /side|end|left|right/i.test(v.label)) ?? others.find(v => v !== front && near(w(v), T.y));
  return { front, side };
}
type Rect = { x0: number; x1: number; y0: number; y1: number };
function rects(paths: Path2D[], tol: number): Rect[] {
  const out: Rect[] = [];
  for (const l of loops(paths, tol)) {
    const pts = l.filter((p, i) => { const a = l[(i + l.length - 1) % l.length], b = l[(i + 1) % l.length];
      return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > tol * tol; });   // drop points on a straight edge
    if (pts.length !== 4) continue;
    if (!pts.every((p, i) => { const q = pts[(i + 1) % 4]; return Math.abs(p.x - q.x) <= tol || Math.abs(p.y - q.y) <= tol; })) continue;
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    out.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  }
  return out;
}
export type PartBox = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
/** A 3D solid of the drawing in metres (x, y on the plan, z up): its box, or only a point for one whose
 *  shape wasn't kept (`axis`: the plan direction its block's X runs), with the outermost named block it
 *  is in (`name`, '' for none) and which copy of it (`group`). */
export type SolidBox = { group: string; name: string; box: PartBox | null; point: { x: number; y: number; z: number } | null; axis: { x: number; y: number } };
/** Each outlined solid's longest side (drawing units). */
const solidSides = (got: Collected) => got.outlined.flatMap(o => o.box ? [Math.max(o.box.max.x - o.box.min.x, o.box.max.y - o.box.min.y, o.box.max.z - o.box.min.z)] : []);
function solidBoxes(got: Collected, k: number): SolidBox[] {
  return got.outlined.map(o => ({
    group: o.group, name: o.name, axis: { x: o.axis.x, y: o.axis.y },
    box: o.box ? { x0: o.box.min.x * k, x1: o.box.max.x * k, y0: o.box.min.y * k, y1: o.box.max.y * k, z0: o.box.min.z * k, z1: o.box.max.z * k } : null,
    point: o.point ? { x: o.point.x * k, y: o.point.y * k, z: o.point.z * k } : null,
  }));
}
/** The piece from its front and side views: every rectangle of the front view (across × up) meets the
 * rectangles of the side view (deep × up) at the same height; where both show a part, that part is a box
 * (a top over its legs, each leg, a modesty panel). Kept where the top view has the piece. Rectangles
 * only: a drawing with curves or slants is raised from its top view instead. */
function assembleBoxes(views: View[], t: number): { boxes: PartBox[]; tol: number } | null {
  const { front, side } = roles(views, t);
  if (!front || !side) return null;
  const T = views[t].box, Tw = T.max.x - T.min.x, Td = T.max.y - T.min.y, tol = Math.max(Tw, Td) * 1e-3;
  const fs = Tw / (front.box.max.x - front.box.min.x), ss = Td / (side.box.max.x - side.box.min.x);
  const fr = rects(front.paths, tol).map(r => ({ x0: T.min.x + (r.x0 - front.box.min.x) * fs, x1: T.min.x + (r.x1 - front.box.min.x) * fs,
    z0: (r.y0 - front.box.min.y) * fs, z1: (r.y1 - front.box.min.y) * fs }));
  const sr = rects(side.paths, tol).map(r => ({ y0: T.min.y + (r.x0 - side.box.min.x) * ss, y1: T.min.y + (r.x1 - side.box.min.x) * ss,
    z0: (r.y0 - side.box.min.y) * ss, z1: (r.y1 - side.box.min.y) * ss }));
  const plan = footprints(views[t].paths, tol);
  let boxes: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[] = [];
  for (const f of fr) for (const s of sr) {
    const z0 = Math.max(f.z0, s.z0), z1 = Math.min(f.z1, s.z1);
    if (z1 - z0 <= tol || f.x1 - f.x0 <= tol || s.y1 - s.y0 <= tol) continue;
    const c = new THREE.Vector2((f.x0 + f.x1) / 2, (s.y0 + s.y1) / 2);
    if (plan.length && !plan.some(o => inside(c, o))) continue;
    boxes.push({ x0: f.x0, x1: f.x1, y0: s.y0, y1: s.y1, z0, z1 });
  }
  const within = (a: typeof boxes[0], b: typeof boxes[0]) => a !== b && a.x0 >= b.x0 - tol && a.x1 <= b.x1 + tol && a.y0 >= b.y0 - tol
    && a.y1 <= b.y1 + tol && a.z0 >= b.z0 - tol && a.z1 <= b.z1 + tol;
  boxes = boxes.filter((a, i) => !boxes.some((b, j) => within(a, b) && (!within(b, a) || j < i)));
  return boxes.length < 2 ? null : { boxes, tol };
}
function assemble(views: View[], t: number, k: number): THREE.Group | null {
  const got = assembleBoxes(views, t);
  if (!got) return null;
  const { boxes, tol } = got;
  // The parts at the top (the worktop) in one finish, the rest (legs, panels) in another: two colourable parts.
  const zTop = Math.max(...boxes.map(b => b.z1));
  const topMat = new THREE.MeshStandardMaterial({ color: 0xd9d4cc, roughness: 0.7, name: 'top' });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x8f8a83, roughness: 0.6, name: 'frame' });
  const group = new THREE.Group();
  for (const b of boxes) {
    const g = new THREE.BoxGeometry((b.x1 - b.x0) * k, (b.z1 - b.z0) * k, (b.y1 - b.y0) * k);
    g.translate((b.x0 + b.x1) / 2 * k, (b.z0 + b.z1) / 2 * k, -(b.y0 + b.y1) / 2 * k);
    group.add(new THREE.Mesh(g, b.z1 >= zTop - tol ? topMat : frameMat));
  }
  return group;
}
function viewThumb(v: View): string | null {
  if (typeof document === 'undefined') return null;
  const S = 120, size = v.box.getSize(new THREE.Vector2()), sc = (S - 12) / Math.max(size.x, size.y, 1e-9);
  const c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
  x.strokeStyle = '#333'; x.lineWidth = 1.2;
  const ox = (S - size.x * sc) / 2, oy = (S - size.y * sc) / 2;
  for (const p of v.paths) {
    x.beginPath();
    p.pts.forEach((q, i) => { const X = ox + (q.x - v.box.min.x) * sc, Y = S - oy - (q.y - v.box.min.y) * sc; if (i) x.lineTo(X, Y); else x.moveTo(X, Y); });
    if (p.closed) x.closePath();
    x.stroke();
  }
  return c.toDataURL('image/png');
}

/** The model as a GLB file for the custom model import. */
/** Drawings are often far from AutoCAD's origin: stand the piece on the floor at the origin (centred
 *  across, base at 0), baked into the vertices, which are what the import checks. */
export function standAtOrigin(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group), shift = new THREE.Matrix4();
  if (!box.isEmpty()) { const c = box.getCenter(new THREE.Vector3()); shift.makeTranslation(-c.x, -box.min.y, -c.z); }
  group.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld).applyMatrix4(shift);
  });
  group.traverse(o => { o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.updateMatrix(); });
  return group;
}

export async function modelToGLB(group: THREE.Group, name: string): Promise<File> {
  standAtOrigin(group);
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const buf = await new GLTFExporter().parseAsync(group, { binary: true }) as ArrayBuffer;
  return new File([buf], `${name}.glb`, { type: 'model/gltf-binary' });
}

/** Where a DWG is on its way: sent (0–1), being converted, or coming back (bytes so far). */
export type CadProgress = { phase: 'upload'; done: number } | { phase: 'convert' } | { phase: 'download'; bytes: number };

/** DWG → DXF text through the server (LibreDWG); DXF files are read as they are. The answer comes gzipped
 *  (the browser unpacks it); `progress` follows the upload and the download, which on a slow line take long. */
export async function cadFileText(file: File, signal?: AbortSignal, progress?: (p: CadProgress) => void): Promise<string> {
  if (file.size > CAD_MAX_BYTES) throw new Error('That drawing is too large (30 MB at most). Save just the piece of furniture as its own file.');
  if (!/\.dwg$/i.test(file.name)) return await file.text();
  const url = cadConvertEndpoint();
  if (!url) throw new Error('DWG import is not available on this site. Save the drawing as DXF in AutoCAD (Save As → DXF) and import that.');
  return await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const done = () => signal?.removeEventListener('abort', abort);
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = e => { if (e.lengthComputable) progress?.({ phase: 'upload', done: e.loaded / e.total }); };
    xhr.upload.onload = () => progress?.({ phase: 'convert' });
    xhr.onprogress = e => progress?.({ phase: 'download', bytes: e.loaded });
    xhr.onabort = () => { done(); reject(new DOMException('The upload was cancelled.', 'AbortError')); };
    xhr.onerror = () => { done(); reject(new Error("Couldn't reach the converter. Check your connection and try again, or save the drawing as DXF in AutoCAD and import that.")); };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) return resolve(xhr.responseText);
      let msg = ''; try { msg = JSON.parse(xhr.responseText)?.error ?? ''; } catch { /* not JSON */ }
      reject(new Error(msg || (xhr.status === 413
        ? 'That drawing is too large to upload (30 MB at most). Save just the piece of furniture as its own file, or save it as DXF and import that.'
        : `Couldn't convert the DWG file (${xhr.status}). Save it as DXF in AutoCAD and import that.`)));
    };
    xhr.send(file);
  });
}
