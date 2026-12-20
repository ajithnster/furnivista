/**
 * A walkthrough tour of one floor, filmed like an architectural presentation: an aerial view of the whole
 * floor that cranes down to the main entrance, then each chosen area in a logical order (reception first,
 * the executive area last, nearest first in between), each filmed as a shot suited to what it is.
 * Pure planning on the plan (cm, plan x/y); the 3D view renders it frame by frame (walkthroughVideo.ts).
 *
 * - Main entrance: a door with the outside on one side (a ray from there escapes past every wall) and the
 *   building on the other; the widest such door (not a garage door).
 * - Where the camera can go: a grid over the floor; walls (except their door openings), columns and
 *   furniture, each grown by the camera's clearance, are blocked. Routes keep to the middle of aisles, and the
 *   smoothed route is checked point by point, never cutting a corner. Where furniture closes the way the
 *   video fades across rather than pass through it.
 * - Where to stand: of the spots that see the area's furniture whole, the one that sees most of it past the
 *   walls, with depth in front (no wall filling the picture), clear of the walls (in a cabin, near its door).
 * - The camera: eye height, its look independent of its walk (towards the area's furniture on the way in,
 *   away from a wall close ahead), damped turns, slower on arrival; at each area a slow one-way pan with a
 *   slight push in. `checkTour` measures the result: wall clearance, furniture, views filled by a wall.
 */
import type { Floor, FurnitureItem, Point, Room } from '$lib/models/types';
import { getFurnitureSize } from './furnitureCatalog';
import { furnitureElevation } from './furnitureElevation';
import { getRoomPolygon, resolveRooms, roomCentroid } from './roomDetection';

export interface TourOptions {
  /** Walking pace, cm a second. */ speed: number;
  /** Frames a second. */ fps: number;
  /** Seconds spent on an ordinary area (other kinds of area take a little more or less). */ lookAround: number;
  /** Open on an aerial view of the floor, craning down to the entrance; with titles at both ends. */ overview?: boolean;
}
export const DEFAULT_TOUR: TourOptions = { speed: 100, fps: 30, lookAround: 6, overview: true };

/** What an area is, which decides how it is filmed. */
export type ShotKind = 'reception' | 'workstations' | 'meeting' | 'collaboration' | 'cabin' | 'executive' | 'room';

export interface TourEntrance { doorId: string | null; door: Point; outside: Point; inside: Point }
export interface TourStop {
  roomId: string; name: string; at: Point; /** What to face there (its furniture), or null. */ look: Point | null;
  /** No way in on foot (no door found into it): the video fades out and in again inside it. */ cut?: boolean;
  /** What the area is (how it is filmed). */ kind?: ShotKind;
  /** The view there: the middle of it (plan angle) and how far the pan goes either side (radians). */ view?: { yaw: number; sweep: number };
  /** Where the camera drifts to while looking (a slight push in, checked clear), or null. */ push?: Point | null;
}
export interface TourPlan {
  /** Where the tour starts: the main entrance (null: none found, the tour starts inside). */
  entrance: TourEntrance | null;
  /** The chosen rooms, in the order visited. */ stops: TourStop[];
  /** Chosen rooms with no clear spot to film them from (too small or filled, or seen only through a wall). */ unreachable: { roomId: string; name: string }[];
  /** The walked route, smoothed (cm). */ path: Point[];
  /** Where on the path each stop is (index into path). */ stopIndex: number[];
}
/** The camera in one frame: plan position (cm), height above the floor (cm), heading (radians, plan angle:
 *  0 = +x, π/2 = +y), pitch (radians, + up) and vertical field of view (degrees); the room name to show, what
 *  kind of area it is and how strongly; the opening or closing title and how strongly; the fade from / to
 *  black (0 = clear). */
export interface TourPose {
  x: number; y: number; eye: number; yaw: number; pitch: number; fov: number;
  caption: string | null; captionKind?: ShotKind; captionAlpha: number;
  title?: { kind: 'intro' | 'outro'; alpha: number } | null;
  fade: number;
}

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

const BODY = 24;          // the camera's clearance: half a person's width with a little room, cm
const FURNITURE_GAP = 14; // how close to furniture the camera goes, cm
const CHAIR_GAP = 10;     // chairs: a little closer (they stand in rows with narrow aisles)

function segDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
export function inPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Whether a ray from p in direction (dx, dy) crosses a wall. */
function rayHitsWall(p: Point, dx: number, dy: number, floor: Floor): boolean {
  for (const w of floor.walls) {
    const ex = w.end.x - w.start.x, ey = w.end.y - w.start.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((w.start.x - p.x) * ey - (w.start.y - p.y) * ex) / den;
    const u = ((w.start.x - p.x) * dy - (w.start.y - p.y) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) return true;
  }
  return false;
}
/** Whether the straight line a–b crosses a wall (door openings count as wall: one sees through a door only
 *  partly). */
function crossesWall(a: Point, b: Point, floor: Floor): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const w of floor.walls) {
    const ex = w.end.x - w.start.x, ey = w.end.y - w.start.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((w.start.x - a.x) * ey - (w.start.y - a.y) * ex) / den, u = ((w.start.x - a.x) * dy - (w.start.y - a.y) * dx) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
  }
  return false;
}
/** A wall as a line with a half thickness: the whole wall, or one solid stretch of it beside a door. */
export interface WallSeg { a: Point; b: Point; half: number }
/** The walls, whole (door openings count as wall: a door seen head on fills the picture much as a wall). */
export const wallSegs = (floor: Floor): WallSeg[] => floor.walls.map(w => ({ a: w.start, b: w.end, half: w.thickness / 2 }));
/** How far a ray from p at plan angle `ang` goes before a wall, at most `max` cm. */
export function rayDepth(p: Point, ang: number, segs: WallSeg[], max = 1500): number {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let best = max;
  for (const w of segs) {
    const ex = w.b.x - w.a.x, ey = w.b.y - w.a.y, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((w.a.x - p.x) * ey - (w.a.y - p.y) * ex) / den, u = ((w.a.x - p.x) * dy - (w.a.y - p.y) * dx) / den;
    if (t > 0 && u >= -0.01 && u <= 1.01) best = Math.min(best, Math.max(0, t - w.half));
  }
  return best;
}
/** The median depth over a view: rays across `half` (radians) either side of `yaw`. */
export function viewDepth(p: Point, yaw: number, segs: WallSeg[], half = 0.5, rays = 9): number {
  const d: number[] = [];
  for (let i = 0; i < rays; i++) d.push(rayDepth(p, yaw - half + 2 * half * i / (rays - 1), segs));
  return d.sort((x, y) => x - y)[Math.floor(rays / 2)];
}
/** The solid parts of the walls (door openings taken out), for measuring how near the camera comes. */
export function solidWalls(floor: Floor): WallSeg[] {
  const out: WallSeg[] = [];
  for (const w of floor.walls) {
    const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) || 1;
    const gaps = floor.doors.filter(d => d.wallId === w.id).map(d => [d.position - d.width / 2 / len, d.position + d.width / 2 / len]).sort((p, q) => p[0] - q[0]);
    let t = 0;
    const at = (u: number) => ({ x: w.start.x + (w.end.x - w.start.x) * u, y: w.start.y + (w.end.y - w.start.y) * u });
    for (const [g0, g1] of [...gaps, [1, 1]]) {
      if (g0 > t) out.push({ a: at(t), b: at(Math.min(1, g0)), half: w.thickness / 2 });
      t = Math.max(t, g1);
    }
  }
  return out;
}

/** Outside the building: from here some rays get past every wall. */
function isOutside(p: Point, floor: Floor): boolean {
  let free = 0;
  for (let i = 0; i < 16; i++) {
    const a = (i + 0.5) / 16 * Math.PI * 2;
    if (!rayHitsWall(p, Math.cos(a), Math.sin(a), floor) && ++free >= 2) return true;
  }
  return false;
}

/** A door's middle and its two sides (cm), from the wall it is in. */
function doorFrame(floor: Floor, doorId: string) {
  const door = floor.doors.find(d => d.id === doorId);
  const wall = door && floor.walls.find(w => w.id === door.wallId);
  if (!door || !wall) return null;
  const ex = wall.end.x - wall.start.x, ey = wall.end.y - wall.start.y, len = Math.hypot(ex, ey) || 1;
  const ux = ex / len, uy = ey / len, nx = -uy, ny = ux;
  const mid = { x: wall.start.x + ex * door.position, y: wall.start.y + ey * door.position };
  return { door, wall, mid, ux, uy, nx, ny, len };
}

/** The main entrance: an outside door (outside on one side, the building on the other), the widest first;
 *  garage doors last. Null when the floor has none. */
export function findEntrance(floor: Floor): TourEntrance | null {
  let best: { e: TourEntrance; score: number } | null = null;
  for (const d of floor.doors) {
    const f = doorFrame(floor, d.id);
    if (!f) continue;
    const off = f.wall.thickness / 2 + 60;
    const a = { x: f.mid.x + f.nx * off, y: f.mid.y + f.ny * off }, b = { x: f.mid.x - f.nx * off, y: f.mid.y - f.ny * off };
    const outA = isOutside(a, floor), outB = isOutside(b, floor);
    if (outA === outB) continue;
    const [outside, inside] = outA ? [a, b] : [b, a];
    const far = (p: Point, q: Point, k: number) => ({ x: q.x + (p.x - q.x) * k, y: q.y + (p.y - q.y) * k });
    const score = d.width + (d.type === 'garage' ? -1000 : 0) + (d.type === 'double' || d.type === 'french' ? 5 : 0);
    const e = { doorId: d.id, door: f.mid, outside: far(outside, f.mid, 2.5), inside };
    if (!best || score > best.score) best = { e, score };
  }
  return best?.e ?? null;
}

// ---------------------------------------------------------------------------------------------
// Where one can walk
// ---------------------------------------------------------------------------------------------

/** What blocks the way: walls only, walls and all but chairs, or everything. */
type Level = 0 | 1 | 2;
const isChair = (fi: FurnitureItem) => /chair|stool|seat|sofa_single|ottoman|table_spot_chair/i.test(fi.catalogId);
const walksOver = (fi: FurnitureItem) => /rug|carpet|mat$|floor_marking/i.test(fi.catalogId);

export class WalkGrid {
  readonly cell: number; readonly x0: number; readonly y0: number; readonly nx: number; readonly ny: number;
  readonly blocked: Uint8Array;
  /** Distance to the nearest blocked cell, in cells (chamfer). */
  readonly clear: Float32Array;

  constructor(floor: Floor, level: Level, sizeOf: (fi: FurnitureItem) => { width: number; depth: number; height: number }) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (p: Point) => { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); };
    for (const w of floor.walls) { grow(w.start); grow(w.end); }
    for (const fi of floor.furniture) grow(fi.position);
    if (!Number.isFinite(minX)) { minX = minY = 0; maxX = maxY = 100; }
    const margin = 400, area = (maxX - minX + 2 * margin) * (maxY - minY + 2 * margin);
    this.cell = area / 100 > 900_000 ? 20 : area / 100 > 400_000 ? 15 : 10;
    this.x0 = minX - margin; this.y0 = minY - margin;
    this.nx = Math.ceil((maxX - minX + 2 * margin) / this.cell); this.ny = Math.ceil((maxY - minY + 2 * margin) / this.cell);
    this.blocked = new Uint8Array(this.nx * this.ny);
    this.clear = new Float32Array(this.nx * this.ny);

    const each = (x0: number, y0: number, x1: number, y1: number, fn: (i: number, p: Point) => void) => {
      const i0 = Math.max(0, Math.floor((x0 - this.x0) / this.cell)), i1 = Math.min(this.nx - 1, Math.ceil((x1 - this.x0) / this.cell));
      const j0 = Math.max(0, Math.floor((y0 - this.y0) / this.cell)), j1 = Math.min(this.ny - 1, Math.ceil((y1 - this.y0) / this.cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * this.nx + i, this.centre(j * this.nx + i));
    };
    // Walls, grown by half a person.
    for (const w of floor.walls) {
      const r = w.thickness / 2 + BODY;
      each(Math.min(w.start.x, w.end.x) - r, Math.min(w.start.y, w.end.y) - r, Math.max(w.start.x, w.end.x) + r, Math.max(w.start.y, w.end.y) + r,
        (i, p) => { if (segDistance(p, w.start, w.end) <= r) this.blocked[i] = 1; });
    }
    // Door openings let one through (between the jambs, less half a person each side).
    for (const d of floor.doors) {
      const f = doorFrame(floor, d.id);
      if (!f) continue;
      const half = d.width / 2 - BODY * 0.6, depth = f.wall.thickness / 2 + BODY + this.cell;
      if (half <= 0) continue;
      each(f.mid.x - d.width - depth, f.mid.y - d.width - depth, f.mid.x + d.width + depth, f.mid.y + d.width + depth, (i, p) => {
        const along = (p.x - f.mid.x) * f.ux + (p.y - f.mid.y) * f.uy, across = (p.x - f.mid.x) * f.nx + (p.y - f.mid.y) * f.ny;
        if (Math.abs(along) <= half && Math.abs(across) <= depth) this.blocked[i] = 0;
      });
    }
    for (const c of floor.columns ?? []) {
      const r = c.diameter / 2 + BODY;
      each(c.position.x - r, c.position.y - r, c.position.x + r, c.position.y + r,
        (i, p) => { if (Math.hypot(p.x - c.position.x, p.y - c.position.y) <= r) this.blocked[i] = 1; });
    }
    if (level > 0) for (const fi of floor.furniture) {
      if (walksOver(fi) || (level === 1 && isChair(fi))) continue;
      const size = sizeOf(fi);
      if (size.height < 5 || furnitureElevation(fi) >= 100) continue;   // flat on the floor, or up on a wall
      const a = fi.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const gap = isChair(fi) ? CHAIR_GAP : FURNITURE_GAP;
      const hw = size.width / 2 + gap, hd = size.depth / 2 + gap, r = Math.hypot(hw, hd);
      each(fi.position.x - r, fi.position.y - r, fi.position.x + r, fi.position.y + r, (i, p) => {
        const dx = p.x - fi.position.x, dy = p.y - fi.position.y;
        if (Math.abs(dx * cos + dy * sin) <= hw && Math.abs(-dx * sin + dy * cos) <= hd) this.blocked[i] = 1;
      });
    }
    // Clearance: two-pass chamfer distance to the nearest blocked cell.
    const { nx, ny, clear, blocked } = this, BIG = 1e6;
    for (let i = 0; i < clear.length; i++) clear[i] = blocked[i] ? 0 : BIG;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i; let v = clear[k];
      if (i > 0) v = Math.min(v, clear[k - 1] + 1);
      if (j > 0) { v = Math.min(v, clear[k - nx] + 1); if (i > 0) v = Math.min(v, clear[k - nx - 1] + 1.4142); if (i < nx - 1) v = Math.min(v, clear[k - nx + 1] + 1.4142); }
      clear[k] = v;
    }
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i; let v = clear[k];
      if (i < nx - 1) v = Math.min(v, clear[k + 1] + 1);
      if (j < ny - 1) { v = Math.min(v, clear[k + nx] + 1); if (i < nx - 1) v = Math.min(v, clear[k + nx + 1] + 1.4142); if (i > 0) v = Math.min(v, clear[k + nx - 1] + 1.4142); }
      clear[k] = v;
    }
  }

  index(p: Point): number {
    const i = Math.floor((p.x - this.x0) / this.cell), j = Math.floor((p.y - this.y0) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i;
  }
  centre(k: number): Point {
    return { x: this.x0 + (k % this.nx + 0.5) * this.cell, y: this.y0 + (Math.floor(k / this.nx) + 0.5) * this.cell };
  }
  free(k: number) { return k >= 0 && !this.blocked[k]; }
  /** The free cell nearest a point (within 1.5 m), or -1. */
  nearestFree(p: Point): number {
    const k = this.index(p);
    if (this.free(k)) return k;
    const ci = Math.floor((p.x - this.x0) / this.cell), cj = Math.floor((p.y - this.y0) / this.cell);
    for (let r = 1; r * this.cell <= 150; r++) {
      let best = -1, bestD = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) continue;
        const q = j * this.nx + i;
        if (!this.blocked[q] && di * di + dj * dj < bestD) { best = q; bestD = di * di + dj * dj; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Cheapest walking costs from a cell to every cell (keeping to the middle of aisles), and the way back. */
  costsFrom(start: number): { cost: Float64Array; prev: Int32Array } {
    const n = this.nx * this.ny, cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
    const heap = new MinHeap(n);
    cost[start] = 0; heap.push(start, 0);
    const steps = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
    while (heap.size) {
      const k = heap.pop(), c = cost[k], i = k % this.nx, j = (k - i) / this.nx;
      for (const [di, dj, len] of steps) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.ny) continue;
        const q = jj * this.nx + ii;
        if (this.blocked[q]) continue;
        // No cutting a blocked corner.
        if (di && dj && (this.blocked[j * this.nx + ii] || this.blocked[jj * this.nx + i])) continue;
        const nc = c + len * (1 + 3 / (1 + this.clear[q]));
        if (nc < cost[q]) { cost[q] = nc; prev[q] = k; heap.push(q, nc); }
      }
    }
    return { cost, prev };
  }

  /** Which connected free area each cell is in (-1: blocked); worked out once. */
  private parts: Int32Array | null = null;
  part(k: number): number {
    if (k < 0) return -1;
    if (!this.parts) {
      const { nx, ny, blocked } = this, parts = new Int32Array(nx * ny).fill(-1), queue = new Int32Array(nx * ny);
      let label = 0;
      for (let s = 0; s < parts.length; s++) {
        if (blocked[s] || parts[s] >= 0) continue;
        let head = 0, tail = 0;
        queue[tail++] = s; parts[s] = label;
        while (head < tail) {
          const c = queue[head++], i = c % nx, j = (c - i) / nx;
          if (i > 0 && !blocked[c - 1] && parts[c - 1] < 0) { parts[c - 1] = label; queue[tail++] = c - 1; }
          if (i < nx - 1 && !blocked[c + 1] && parts[c + 1] < 0) { parts[c + 1] = label; queue[tail++] = c + 1; }
          if (j > 0 && !blocked[c - nx] && parts[c - nx] < 0) { parts[c - nx] = label; queue[tail++] = c - nx; }
          if (j < ny - 1 && !blocked[c + nx] && parts[c + nx] < 0) { parts[c + nx] = label; queue[tail++] = c + nx; }
        }
        label++;
      }
      this.parts = parts;
    }
    return this.parts[k];
  }

  /** Whether a straight walk between two points stays on free cells (with at least `margin` cells more
   *  room round it, once away from its ends). */
  clearLine(a: Point, b: Point, margin = 0): boolean {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.cell / 2));
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0, k = this.index({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (!this.free(k)) return false;
      if (margin && s > 1 && s < steps - 1 && this.clear[k] < margin) return false;
    }
    return true;
  }
}

class MinHeap {
  private keys: Int32Array; private vals: Float64Array; size = 0;
  constructor(cap: number) { this.keys = new Int32Array(cap * 2 + 16); this.vals = new Float64Array(cap * 2 + 16); }
  push(k: number, v: number) {
    if (this.size >= this.keys.length) { const nk = new Int32Array(this.keys.length * 2), nv = new Float64Array(this.vals.length * 2); nk.set(this.keys); nv.set(this.vals); this.keys = nk; this.vals = nv; }
    let i = this.size++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.vals[p] <= v) break; this.keys[i] = this.keys[p]; this.vals[i] = this.vals[p]; i = p; }
    this.keys[i] = k; this.vals[i] = v;
  }
  pop(): number {
    const top = this.keys[0], k = this.keys[--this.size], v = this.vals[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.vals[c + 1] < this.vals[c]) c++;
      if (this.vals[c] >= v) break;
      this.keys[i] = this.keys[c]; this.vals[i] = this.vals[c]; i = c;
    }
    this.keys[i] = k; this.vals[i] = v;
    return top;
  }
}

// ---------------------------------------------------------------------------------------------
// The tour
// ---------------------------------------------------------------------------------------------

/** A room's outline on the plan. */
export const roomOutline = (room: Room, floor: Floor) => getRoomPolygon(room, floor.walls);

/** The id standing for furniture in no room at all: the open floor of a plan whose open office was never
 *  closed into a room (common in imported drawings). Listed and visited like a room. */
export const OPEN_AREA = 'open-area';

/** The room each piece of furniture stands in: the smallest one round it, so a meeting room drawn inside
 *  an open office keeps its own furniture; in no room, OPEN_AREA. */
/** The floor with the rooms the 2D plan shows: rooms found from the walls (keeping any saved
 *  name or finish), plus saved rooms the walls don't close. A room found from the walls but never
 *  edited is not saved in the plan, so without this the tour would put everything in the open area.
 *  Unsaved rooms get an id from their walls, so it stays the same between rebuilds. */
export function withPlanRooms(floor: Floor): Floor {
  const found = resolveRooms(floor, floor.rooms);
  const saved = new Set(floor.rooms.map(r => r.id));
  const rooms = found.map(r => saved.has(r.id) ? r : { ...r, id: `walls:${[...r.walls].sort().join(',')}` });
  const used = new Set(rooms.map(r => r.id));
  return { ...floor, rooms: [...rooms, ...floor.rooms.filter(r => !used.has(r.id))] };
}

export function furnitureRooms(floor: Floor): Map<string, string> {
  const area = (poly: Point[]) => Math.abs(poly.reduce((n, p, i) => { const q = poly[(i + 1) % poly.length]; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const rooms = floor.rooms.filter(r => !r.floorOpening).map(r => ({ id: r.id, poly: roomOutline(r, floor) }))
    .filter(r => r.poly.length > 2).map(r => ({ ...r, area: area(r.poly) })).sort((a, b) => a.area - b.area);
  const out = new Map<string, string>();
  for (const fi of floor.furniture) {
    out.set(fi.id, rooms.find(r => inPolygon(fi.position, r.poly))?.id ?? OPEN_AREA);
  }
  return out;
}

/** What each room holds: chairs (and chair spots) and tables, desks and workstations (and table spots).
 *  Rooms holding nothing are left out. */
export function roomContents(floor: Floor): Map<string, { chairs: number; tables: number }> {
  const out = new Map<string, { chairs: number; tables: number }>(), owner = furnitureRooms(floor);
  for (const fi of floor.furniture) {
    const tableLike = /table|desk|workstation/i.test(fi.catalogId);
    const chair = fi.catalogId === 'chair_spot' || (!tableLike && (isChair(fi) || /^rockworth_/.test(fi.catalogId)));
    const table = !chair && (tableLike || !!fi.workstation);
    const room = owner.get(fi.id);
    if ((!chair && !table) || !room) continue;
    const n = out.get(room) ?? { chairs: 0, tables: 0 };
    if (chair) n.chairs++; else n.tables++;
    out.set(room, n);
  }
  return out;
}

/** Groups of furniture about a stop's view apart (a big open office is seen from several stops), nearest
 *  first along the room; k-means from far-apart seeds, so the same plan gives the same groups. */
function furnitureGroups(items: FurnitureItem[]): FurnitureItem[][] {
  if (items.length < 2) return [items];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const fi of items) { x0 = Math.min(x0, fi.position.x); y0 = Math.min(y0, fi.position.y); x1 = Math.max(x1, fi.position.x); y1 = Math.max(y1, fi.position.y); }
  const k = Math.min(GROUPS_MAX, Math.max(1, Math.round(Math.sqrt((x1 - x0) * (y1 - y0)) / GROUP_SPAN), Math.round(Math.max(x1 - x0, y1 - y0) / (GROUP_SPAN * 1.6))));
  if (k < 2) return [items];
  const pos = items.map(fi => fi.position), dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const centres: Point[] = [pos.reduce((best, p) => p.x + p.y < best.x + best.y ? p : best)];
  while (centres.length < k) centres.push(pos.reduce((best, p) => Math.min(...centres.map(c => dist(c, p))) > Math.min(...centres.map(c => dist(c, best))) ? p : best));
  let groups: FurnitureItem[][] = [];
  for (let round = 0; round < 12; round++) {
    groups = centres.map(() => []);
    for (const fi of items) { let bi = 0; centres.forEach((c, i) => { if (dist(c, fi.position) < dist(centres[bi], fi.position)) bi = i; }); groups[bi].push(fi); }
    groups.forEach((g, i) => { if (g.length) centres[i] = { x: g.reduce((n, fi) => n + fi.position.x, 0) / g.length, y: g.reduce((n, fi) => n + fi.position.y, 0) / g.length }; });
  }
  return groups.filter(g => g.length);
}
const GROUP_SPAN = 950;    // cm: about what one stop's look round takes in
const GROUPS_MAX = 8;      // stops in one room at most

// ---------------------------------------------------------------------------------------------
// What each area is
// ---------------------------------------------------------------------------------------------

const isSeat = (fi: FurnitureItem) => fi.catalogId === 'chair_spot' || isChair(fi) || /^rockworth_/.test(fi.catalogId);
const isDesk = (fi: FurnitureItem) => fi.catalogId === 'table_spot' || /desk|workstation/i.test(fi.catalogId) || !!fi.workstation;
const isLounge = (fi: FurnitureItem) => fi.catalogId === 'drawn_furniture' || /sofa|lounge|pouf|ottoman|bean|armchair|coffee|bar_stool|cafe/i.test(fi.catalogId);

/** What an area is, from its name (the plan reader's or the user's) and else from what stands in it. An
 *  area holding nothing that says otherwise is just a room. `area` is its floor area in cm² (Infinity: the
 *  open floor). */
export function shotKind(name: string, items: FurnitureItem[], area: number, sizeOf: (fi: FurnitureItem) => { width: number; depth: number; height: number } = getFurnitureSize): ShotKind {
  const n = ` ${name.toLowerCase()} `;
  if (/recep|lobby|foyer|waiting/.test(n)) return 'reception';
  if (/lounge|caf|pantry|break|collab|recreation|[^a-z]lab[^a-z]|town ?hall|dining/.test(n)) return 'collaboration';
  if (/[^a-z](md|ceo|cfo|coo|cto|director|chairman|executive|president|founder|partner|vp)[^a-z]/.test(n)) return 'executive';
  if (/meet|conf|board ?room|discussion|huddle|interview|video ?call|[^a-z]vc[^a-z]/.test(n)) return 'meeting';
  if (/cabin|manager|[^a-z]hr[^a-z]|accounts?[^a-z]|[^a-z]gm[^a-z]/.test(n)) return 'cabin';
  const seats = items.filter(isSeat).length, desks = items.filter(isDesk).length, soft = items.filter(isLounge).length;
  if (soft >= 2 && soft >= items.length * 0.35) return 'collaboration';
  if (/work ?station|work ?area|open (office|area|plan)|[^a-z]bay[^a-z]|[^a-z]odc[^a-z]/.test(n)) return 'workstations';
  const tables = items.filter(fi => !isLounge(fi) && (isDesk(fi) || /table/i.test(fi.catalogId)));
  if (tables.length === 1 && seats >= 4 && Math.max(sizeOf(tables[0]).width, sizeOf(tables[0]).depth) >= 160) return 'meeting';
  if (desks >= 4 || (seats >= 6 && desks >= 2)) return 'workstations';
  if (area < 250_000 && desks + tables.length >= 1) return 'cabin';
  return 'room';
}

// ---------------------------------------------------------------------------------------------
// Planning the route
// ---------------------------------------------------------------------------------------------

const polyArea = (poly: Point[]) => Math.abs(poly.reduce((n, p, i) => { const q = poly[(i + 1) % poly.length]; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** Plan a tour of the chosen rooms of a floor (OPEN_AREA among them: the furniture in no room, named
 *  `openAreaName`). A big room with furniture spread through it (an open office) gets a stop at each group
 *  of it. The camera goes only where all the furniture leaves room; where none does, the video fades across. */
export function planTour(floor: Floor, roomIds: string[], sizeOf: (fi: FurnitureItem) => { width: number; depth: number; height: number } = getFurnitureSize,
  openAreaName = 'Open area'): TourPlan {
  const full = new WalkGrid(floor, 2, sizeOf);
  let wallsOnly: WalkGrid | null = null;
  const walls0 = () => wallsOnly ??= new WalkGrid(floor, 0, sizeOf);
  const segs = wallSegs(floor);
  const entrance = findEntrance(floor);
  const openRoom = { id: OPEN_AREA, name: openAreaName, walls: [] } as unknown as Room;
  const rooms = roomIds.map(id => id === OPEN_AREA ? openRoom : floor.rooms.find(r => r.id === id)).filter((r): r is Room => !!r);
  const owner = furnitureRooms(floor);
  // The open area: anywhere on the floor that is in no room.
  const roomPolys = floor.rooms.filter(r => !r.floorOpening).map(r => roomOutline(r, floor)).filter(q => q.length > 2);
  const outline = (room: Room): Point[] => {
    if (room !== openRoom) return roomOutline(room, floor);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const w of floor.walls) for (const q of [w.start, w.end]) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    return Number.isFinite(x0) ? [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] : [];
  };
  const within = (c: Point, room: Room, poly: Point[]) => inPolygon(c, poly) && (room !== openRoom || !roomPolys.some(q => inPolygon(c, q)));

  // Where to stand for each stop, and what to look at. Every free spot of the area is scored cheaply (the
  // furniture whole in view, near it, clear of the walls, with no wall across the middle of the view); the
  // best are then scored on what they really see: how much of the furniture past the walls, and how deep
  // the view is (a wall close in front fills the picture). The best few, in order: if one can't be
  // reached, the next.
  type Target = { room: Room; spots: number[]; look: Point | null; kind: ShotKind; items: FurnitureItem[] };
  const targets: Target[] = [], unreachable: TourPlan['unreachable'] = [];
  for (const room of rooms) {
    const poly = outline(room);
    if (poly.length < 3) continue;
    const mid = roomCentroid(poly), area = room === openRoom ? Infinity : polyArea(poly);
    const items = floor.furniture.filter(fi => !walksOver(fi) && fi.catalogId !== 'floor_plant' && owner.get(fi.id) === room.id);
    // Just inside each of its doors: a cabin is best seen from its doorway.
    const doorsIn: Point[] = [];
    for (const d of floor.doors) {
      const f = doorFrame(floor, d.id);
      if (!f || (room !== openRoom && !room.walls?.includes(f.wall.id))) continue;
      const off = f.wall.thickness / 2 + 70;
      for (const sgn of [1, -1]) { const q = { x: f.mid.x + f.nx * off * sgn, y: f.mid.y + f.ny * off * sgn }; if (inPolygon(q, poly)) doorsIn.push(q); }
    }
    const before = targets.length;
    for (const inside of items.length ? furnitureGroups(items) : [[]]) {
      const kind = shotKind(room === openRoom ? '' : room.name ?? '', inside, area, sizeOf);
      const focus = inside.length ? { x: inside.reduce((n, fi) => n + fi.position.x, 0) / inside.length, y: inside.reduce((n, fi) => n + fi.position.y, 0) / inside.length } : null;
      const sample = inside.length > 30 ? inside.filter((_, i) => i % Math.ceil(inside.length / 30) === 0) : inside;
      // How much of the lower view furniture fills close in front of the camera (a counter or a chair just
      // ahead would block the bottom of the picture): the share of rays across the view that meet furniture
      // (not walls) within 1.6 m.
      const foreground = (c: Point, yaw: number) => {
        const g0 = walls0();
        let hit = 0;
        for (let i = -3; i <= 3; i++) {
          const a = yaw + i * 0.2;
          for (let d = full.cell * 3; d <= 160; d += full.cell) {
            const q = { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d }, k = full.index(q);
            if (k >= 0 && full.blocked[k] && !g0.blocked[g0.index(q)]) { hit++; break; }
          }
        }
        return hit / 7;
      };
      const rank = (inRoom: boolean) => {
        const cands: { k: number; score: number }[] = [];
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
        if (!inRoom && focus) { x0 = focus.x - 700; y0 = focus.y - 700; x1 = focus.x + 700; y1 = focus.y + 700; }
        if (focus) { const r = GROUP_SPAN * 1.2; x0 = Math.max(x0, focus.x - r); y0 = Math.max(y0, focus.y - r); x1 = Math.min(x1, focus.x + r); y1 = Math.min(y1, focus.y + r); }
        for (let y = y0; y <= y1; y += full.cell) for (let x = x0; x <= x1; x += full.cell) {
          const k = full.index({ x, y });
          if (!full.free(k)) continue;
          const c = full.centre(k);
          if (inRoom ? !within(c, room, poly) : isOutside(c, floor)) continue;
          const space = Math.min(full.clear[k], 12) * full.cell;
          if (!focus) { cands.push({ k, score: space - 0.15 * Math.hypot(c.x - mid.x, c.y - mid.y) }); continue; }
          if (crossesWall(c, focus, floor)) continue;
          // All of it in view (within about ±30° of the middle of it), or (where no spot manages that, as along a
          // narrow strip) as much of it in the frame as can be; as near as that allows, and away from the
          // walls (walls-only clearance) so none cuts across the view beside the camera.
          const toFocus = Math.atan2(focus.y - c.y, focus.x - c.x);
          let spread = 0, framed = 0;
          for (const fi of inside) {
            const off = Math.abs(wrap(Math.atan2(fi.position.y - c.y, fi.position.x - c.x) - toFocus));
            spread = Math.max(spread, off); if (off <= 0.6) framed++;
          }
          const g0 = walls0(), wallRoom = Math.min(g0.clear[g0.index(c)] * g0.cell, 150);
          cands.push({ k, score: -Math.min(600, 600 * Math.max(0, spread - 0.52)) - 400 * (1 - framed / inside.length) - 0.35 * Math.hypot(c.x - focus.x, c.y - focus.y)
            + wallRoom + 0.2 * space - (wallRoom < 45 ? 400 : 0) });
        }
        cands.sort((a, b) => b.score - a.score);
        // What the best of them really see.
        return cands.slice(0, 60).map(({ k, score }) => {
          const c = full.centre(k);
          if (!focus) {
            let depth = 0;
            for (let i = 0; i < 12; i++) depth = Math.max(depth, viewDepth(c, i / 12 * Math.PI * 2, segs, 0.5, 7));
            return { k, score: score + 0.3 * Math.min(depth, 1200), q: depth >= 200 ? 2 : depth >= 120 ? 1 : 0 };
          }
          const seen = sample.filter(fi => !crossesWall(c, fi.position, floor)).length / (sample.length || 1);
          const toward = Math.atan2(focus.y - c.y, focus.x - c.x), depth = viewDepth(c, toward, segs, 0.55);
          let s2 = score + 350 * seen + 0.25 * Math.min(depth, 1000) - (depth < 200 ? 1500 : 0) - (seen < 0.6 ? 1200 : 0) - 1000 * foreground(c, toward);
          if (kind === 'cabin' && doorsIn.length) s2 -= 0.6 * Math.min(...doorsIn.map(q => Math.hypot(q.x - c.x, q.y - c.y)));
          return { k, score: s2, q: depth >= 200 && seen >= 0.6 ? 2 : depth >= 120 && seen >= 0.5 ? 1 : 0 };
        }).sort((a, b) => b.score - a.score);
      };
      // A good view from in the area; else from near it looking in (its doorway); else a fair one, in it or
      // from near it. With none (a sliver of a room, or furniture seen only through a wall) it is left out
      // rather than filmed as a wall.
      const inR = rank(true);
      let ranked = inR.filter(c => c.q === 2);
      if (!ranked.length) {
        const outR = focus ? rank(false) : [];
        ranked = outR.filter(c => c.q === 2);
        if (!ranked.length) ranked = inR.filter(c => c.q === 1);
        if (!ranked.length) ranked = outR.filter(c => c.q === 1);
      }
      const spots = ranked.slice(0, 40).map(c => c.k);
      if (spots.length) targets.push({ room, spots, look: focus, kind, items: inside });
    }
    if (targets.length === before) unreachable.push({ roomId: room.id, name: room.name });
  }

  // The view from a stop: the middle of the furniture, panning across as much of it as fits gently; with
  // nothing to show, the deepest view. A slight push in where the way is clear.
  const viewFrom = (at: Point, t: Target): Pick<TourStop, 'view' | 'push'> => {
    if (!t.look) {
      let best = 0, depth = -1;
      for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, d = viewDepth(at, a, segs, 0.5, 7); if (d > depth) { depth = d; best = a; } }
      return { view: { yaw: wrap(best), sweep: 0.4 }, push: null };
    }
    const yaw = Math.atan2(t.look.y - at.y, t.look.x - at.x);
    let spread = 0;
    for (const fi of t.items) spread = Math.max(spread, Math.abs(wrap(Math.atan2(fi.position.y - at.y, fi.position.x - at.x) - yaw)));
    const most = t.kind === 'cabin' || t.kind === 'meeting' ? 0.18 : 0.32;
    const dist = Math.hypot(t.look.x - at.x, t.look.y - at.y), d = Math.max(0, Math.min(70, dist - 200));
    const end = { x: at.x + Math.cos(yaw) * d, y: at.y + Math.sin(yaw) * d };
    return { view: { yaw, sweep: Math.max(0.08, Math.min(most, spread * 0.55)) }, push: d > 15 && full.clearLine(at, end) ? end : null };
  };

  // Start outside the main entrance, or (none) at the first stop.
  const path: Point[] = [], stopIndex: number[] = [], stops: TourStop[] = [];
  let todo = [...targets];
  const start = entrance ? entrance.outside : todo.length ? full.centre(todo[0].spots[0]) : null;
  if (!start) return { entrance, stops, unreachable, path, stopIndex };
  let at: Point = start;
  path.push(at);

  // The order: the rest of an area once in it; reception first; the executive area last; else nearest.
  const next = () => {
    const last = stops[stops.length - 1];
    const inRoom = last ? todo.filter(t => t.room.id === last.roomId) : [];
    if (inRoom.length) return inRoom;
    const reception = todo.filter(t => t.kind === 'reception');
    if (reception.length) return reception;
    const rest = todo.filter(t => t.kind !== 'executive');
    return rest.length ? rest : todo;
  };
  while (todo.length) {
    const choice = next();
    let best: { target: Target; cells: number[]; cost: number } | null = null;
    const from = full.nearestFree(at);
    if (from >= 0) {
      const { cost, prev } = full.costsFrom(from);
      for (const t of choice) {
        const target = t.spots.find(k => full.free(k) && Number.isFinite(cost[k]));
        if (target === undefined || (best && cost[target] >= best.cost)) continue;
        const cells: number[] = [];
        for (let k = target; k >= 0; k = prev[k]) cells.push(k);
        best = { target: t, cells: cells.reverse(), cost: cost[target] };
      }
    }
    if (!best) {
      // No way there clear of the furniture and walls (an imported plan often has walls across its
      // doorways): fade across to the nearest such stop instead.
      const here: Point = at;
      const near = choice.map(t => ({ t, p: full.centre(t.spots[0]) }))
        .sort((a, b) => Math.hypot(a.p.x - here.x, a.p.y - here.y) - Math.hypot(b.p.x - here.x, b.p.y - here.y))[0];
      path.push(near.p);
      at = near.p;
      stopIndex.push(path.length - 1);
      stops.push({ roomId: near.t.room.id, name: near.t.room.name, at, look: near.t.look, cut: true, kind: near.t.kind, ...viewFrom(at, near.t) });
      todo = todo.filter(t => t !== near.t);
      continue;
    }
    const pts = smoothClear(stringPull([at, ...best.cells.slice(1).map(k => full.centre(k))], full), full);
    path.push(...pts.slice(1));
    at = path[path.length - 1];
    stopIndex.push(path.length - 1);
    stops.push({ roomId: best.target.room.id, name: best.target.room.name, at, look: best.target.look, kind: best.target.kind, ...viewFrom(at, best.target) });
    todo = todo.filter(t => t !== best!.target);
  }
  return { entrance, stops, unreachable, ...withStops(path, stopIndex) };
}

/** Stop indices carried over to the resampled path. */
function withStops(path: Point[], stopIndex: number[]) {
  const out = resample(path, 5), lengths = cumulative(path), outLengths = cumulative(out);
  return { path: out, stopIndex: stopIndex.map(i => { const L = lengths[i]; let j = 0; while (j < outLengths.length - 1 && outLengths[j] < L - 0.01) j++; return j; }) };
}

/** The straightest route through the same cells: skip points while the line between stays clear, with
 *  room to spare (so a shortcut doesn't graze a door jamb or a corner; the cells found keep to the middle). */
const MARGIN = 1.6;   // cells
function stringPull(pts: Point[], g: WalkGrid): Point[] {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !g.clearLine(pts[i], pts[j], MARGIN)) j--;
    out.push(pts[j]); i = j;
  }
  return out;
}
/** Rounded corners (Chaikin), keeping the ends. */
function smooth(pts: Point[], rounds = 3): Point[] {
  let p = pts;
  for (let r = 0; r < rounds && p.length > 2; r++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      if (i > 0) q.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      if (i < p.length - 2) q.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    q.push(p[p.length - 1]); p = q;
  }
  return p;
}
/** Corners rounded as much as stays clear: the rounded route is checked every half cell (rounding cuts
 *  corners, which by a door jamb could cut into the wall); less rounding where it doesn't. */
function smoothClear(pts: Point[], g: WalkGrid): Point[] {
  const raw = resample(pts, g.cell / 2);
  const nearestClear = (p: Point) => { let best = Infinity, c = 0; for (const q of raw) { const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2; if (d < best) { best = d; c = g.clear[g.index(q)] ?? 0; } } return c; };
  for (const rounds of [3, 2, 1]) {
    const s = smooth(pts, rounds), dense = resample(s, g.cell / 2);
    // Free, and no nearer the blocked cells than the route it rounds off.
    if (dense.every((p, i) => { if (i === 0) return true; const k = g.index(p); return g.free(k) && g.clear[k] >= Math.min(MARGIN, nearestClear(p)); })) return s;
  }
  return pts;
}
function cumulative(pts: Point[]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return out;
}
/** Points every `step` cm along a polyline. */
function resample(pts: Point[], step: number): Point[] {
  if (pts.length < 2) return [...pts];
  const L = cumulative(pts), total = L[L.length - 1], out: Point[] = [];
  let seg = 0;
  for (let s = 0; s <= total + 1e-6; s += step) {
    while (seg < pts.length - 2 && L[seg + 1] < s) seg++;
    const span = L[seg + 1] - L[seg] || 1, t = Math.min(1, (s - L[seg]) / span);
    out.push({ x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t, y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t });
  }
  const last = pts[pts.length - 1], end = out[out.length - 1];
  if (Math.hypot(last.x - end.x, last.y - end.y) > 0.5) out.push(last);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The camera, frame by frame
// ---------------------------------------------------------------------------------------------

/** Standing eye height, cm. */
export const EYE = 168;
const WALK_FOV = 66, WALK_PITCH = -0.05, OVERVIEW_FOV = 45;
/** How each kind of area is filmed: seconds there (at the ordinary pace), field of view, downward look. */
const SHOTS: Record<ShotKind, { seconds: number; fov: number; pitch: number }> = {
  reception: { seconds: 5, fov: 68, pitch: -0.06 },
  workstations: { seconds: 6.5, fov: 66, pitch: -0.1 },
  meeting: { seconds: 6, fov: 64, pitch: -0.12 },
  collaboration: { seconds: 7, fov: 72, pitch: -0.1 },
  cabin: { seconds: 5, fov: 72, pitch: -0.12 },
  executive: { seconds: 8, fov: 62, pitch: -0.1 },
  room: { seconds: 5, fov: 66, pitch: -0.08 },
};
const CUT_SECONDS = 1.6;  // fade out and in again, where the way is not clear
const MAX_WALK = 2500;    // cm: a longer way between areas fades across to…
const APPROACH = 600;     // …this far before the next area, and walks in from there
const ease = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The frames of a tour: an aerial view craning down to the entrance (with the opening title), the walk to
 *  each area and its shot there, and a closing hold (with the closing title); fades at both ends. */
export function tourPoses(plan: TourPlan, floor: Floor, options: TourOptions = DEFAULT_TOUR): TourPose[] {
  const { path } = plan, fps = options.fps, dt = 1 / fps, out: TourPose[] = [], cutFade: number[] = [];
  if (!path.length) return out;
  const overview = options.overview !== false, pace = options.lookAround / 6;
  const L = cumulative(path), total = L[L.length - 1], names = new Map(plan.stops.map(s => [s.roomId, s.name]));
  const solid = solidWalls(floor);
  // Where each stop's name shows: inside its room; for the open area, anywhere in no room.
  const roomPolys = floor.rooms.filter(r => !r.floorOpening).map(r => roomOutline(r, floor)).filter(q => q.length > 2);
  const outlines = plan.stops.map(s => {
    const room = floor.rooms.find(r => r.id === s.roomId);
    const poly = room ? roomOutline(room, floor) : null;
    return { name: s.name, kind: s.kind, has: poly ? (p: Point) => inPolygon(p, poly) : (p: Point) => !isOutside(p, floor) && !roomPolys.some(q => inPolygon(p, q)) };
  });
  const pointAt = (s: number): Point => {
    let lo = 0, hi = L.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (L[m] <= s) lo = m; else hi = m; }
    const span = L[hi] - L[lo] || 1, t = clamp((s - L[lo]) / span, 0, 1);
    return { x: path[lo].x + (path[hi].x - path[lo].x) * t, y: path[lo].y + (path[hi].y - path[lo].y) * t };
  };

  // The camera's state, carried from frame to frame.
  let pos = path[0], eye = EYE, yaw = 0, yawVel = 0, pitch = WALK_PITCH, fov = overview ? OVERVIEW_FOV : WALK_FOV;
  let title: TourPose['title'] = null, time = 0, kindNow: ShotKind | undefined, stopNow = -1;
  let caption: string | null = null, captionSince = 0, lastCaption: string | null = null, captionLeft = -10;
  const turn = (want: number, most = 0.7) => {
    // A damped spring towards where it should look: no overshoot, no wobble, never faster than `most` rad/s.
    const w = 2.2, diff = wrap(want - yaw);
    yawVel = clamp(yawVel + (w * w * diff - 2 * w * yawVel) * dt, -most, most);
    yaw += yawVel * dt;
  };
  const toward = (v: number, target: number, seconds: number) => v + (target - v) * (1 - Math.exp(-dt / seconds));
  const emit = (cut = 0) => {
    const indoors = eye < 300;
    // The area being walked to or filmed, if the camera is in it (a room drawn round it may hold it too).
    const room = indoors ? ((stopNow >= 0 && outlines[stopNow].has(pos) ? outlines[stopNow] : outlines.find(o => o.has(pos)))?.name ?? null) : null;
    if (room !== caption) { if (caption) { lastCaption = caption; captionLeft = time; } caption = room; captionSince = time; }
    const shown = caption ?? (time - captionLeft < 0.5 ? lastCaption : null);
    const alpha = caption ? Math.min(1, (time - captionSince) / 0.6) : Math.max(0, 1 - (time - captionLeft) / 0.5);
    out.push({ x: pos.x, y: pos.y, eye, yaw: wrap(yaw), pitch, fov, caption: shown && names.size ? shown : null, captionKind: shown ? (outlines.find(o => o.name === shown && o.kind === kindNow)?.kind ?? outlines.find(o => o.name === shown)?.kind) : undefined,
      captionAlpha: shown ? alpha : 0, title, fade: 0 });
    cutFade.push(cut);
    time += dt;
  };
  const frames = (seconds: number) => Math.max(1, Math.round(seconds * fps));

  // The opening: high over the floor, turning slowly round it, then craning down to the entrance.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, wallTop = 0;
  for (const w of floor.walls) { for (const q of [w.start, w.end]) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } wallTop = Math.max(wallTop, w.height ?? 280); }
  if (!Number.isFinite(x0)) { x0 = x1 = path[0].x; y0 = y1 = path[0].y; }
  const C = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, span = Math.max(x1 - x0, y1 - y0, 600);
  const aimAt = (target: Point, height: number) => {
    const h = Math.hypot(target.x - pos.x, target.y - pos.y);
    if (h > 1) yaw = Math.atan2(target.y - pos.y, target.x - pos.x);
    pitch = Math.atan2(height - eye, Math.max(h, 1));
  };
  const door = plan.entrance?.door ?? null;
  const away = door ? Math.atan2(path[0].y - C.y, path[0].x - C.x) : Math.PI / 2;
  /** High over the floor, turning slowly round it from angle a0 to a1 (from the way in), drifting in, with a
   *  title: the opening one fading in and out, the closing one fading in and staying. */
  const aerial = (T: number, a0: number, a1: number, kind: 'intro' | 'outro') => {
    const H = clamp(span * 0.75, 1200, 9000), R = span * 0.5, n = frames(T);
    for (let f = 0; f < n; f++) {
      const u = f / (n - 1 || 1), a = away + a0 + (a1 - a0) * ease(u), r = R * (1.08 - 0.08 * ease(u)), t = f * dt;
      pos = { x: C.x + Math.cos(a) * r, y: C.y + Math.sin(a) * r }; eye = H; fov = OVERVIEW_FOV;
      aimAt(C, 0);
      title = { kind, alpha: clamp((t - (kind === 'intro' ? 0.8 : 0.6)) / 1, 0, 1) * (kind === 'intro' ? clamp((T - 0.5 - t) / 1, 0, 1) : 1) };
      emit();
    }
    title = null;
  };
  if (overview) {
    aerial(6.5, -0.2, 0, 'intro');
    if (door) {
      // Across above the walls to over the way in, then straight down outside it, turning to the door.
      const O = pos, oEye = eye, high = wallTop + 250, n2 = frames(5.5);
      for (let f = 1; f <= n2; f++) {
        const u = f / n2, across = ease(Math.min(1, u / 0.7));
        pos = { x: O.x + (path[0].x - O.x) * across, y: O.y + (path[0].y - O.y) * across };
        eye = u < 0.7 ? oEye + (high - oEye) * ease(u / 0.7) : high + (EYE - high) * ease((u - 0.7) / 0.3);
        const k = ease(u), target = { x: C.x + (door.x - C.x) * k, y: C.y + (door.y - C.y) * k };
        aimAt(target, (EYE - 15) * k);
        fov = OVERVIEW_FOV + (WALK_FOV - OVERVIEW_FOV) * k;
        emit();
      }
    } else {
      // No way in from outside: fade from the aerial view to the first stop.
      const n2 = frames(CUT_SECONDS);
      for (let f = 0; f < n2; f++) {
        const u = (f + 1) / n2;
        if (f === Math.floor(n2 / 2)) { pos = path[0]; eye = EYE; fov = WALK_FOV; pitch = WALK_PITCH; const s0 = plan.stops[0]; yaw = s0?.view?.yaw ?? yaw; }
        emit(1 - Math.abs(2 * u - 1));
      }
    }
  } else {
    pos = path[0]; eye = EYE;
    yaw = door ? Math.atan2(door.y - pos.y, door.x - pos.x) : plan.stops[0]?.view?.yaw ?? 0;
  }
  yawVel = 0;
  // A moment at the way in, facing it.
  for (let f = 0, n = frames(1.2); f < n; f++) { pitch = toward(pitch, WALK_PITCH, 0.5); fov = toward(fov, WALK_FOV, 0.6); emit(); }

  let s = 0;
  plan.stopIndex.forEach((index, n) => {
    const stop = plan.stops[n], to = L[index], kind = stop.kind ?? 'room', shot = SHOTS[kind];
    const subject = stop.look ?? (stop.view ? { x: stop.at.x + Math.cos(stop.view.yaw) * 400, y: stop.at.y + Math.sin(stop.view.yaw) * 400 } : null);
    kindNow = kind; stopNow = n;
    if (stop.cut) {
      // Fade to black here, then up again at the stop, already facing what it shows.
      const n2 = frames(CUT_SECONDS);
      for (let f = 0; f < n2; f++) {
        const u = (f + 1) / n2;
        if (f === Math.floor(n2 / 2)) { pos = pointAt(to); yaw = stop.view?.yaw ?? yaw; yawVel = 0; }
        emit(1 - Math.abs(2 * u - 1));
      }
    } else if (to - s > 1) {
      // A long way from the last area: fade across to the last few metres before this one, and walk in
      // from there (a presentation shows the areas, not the corridors between them).
      let from = s;
      if (to - s > MAX_WALK) {
        from = to - APPROACH;
        const n2 = frames(CUT_SECONDS);
        for (let f = 0; f < n2; f++) {
          const u = (f + 1) / n2;
          if (f === Math.floor(n2 / 2)) {
            pos = pointAt(from); yawVel = 0;
            const ahead = pointAt(Math.min(to, from + 260));
            yaw = Math.atan2(ahead.y - pos.y, ahead.x - pos.x);
          }
          emit(1 - Math.abs(2 * u - 1));
        }
      }
      // The walk: easing in, slower on the way in to the area, easing out; looking where it goes, then
      // (once the area's furniture is in sight ahead) at it; never straight at a wall close ahead.
      let at = from, t = 0, w = 0, heading = yaw;
      for (let guard = 0; guard < 100_000; guard++) {
        const left = to - at;
        if (left <= 0.5) break;
        // On a long way between areas, up to 1.8 times the pace in the middle, gathering and losing speed
        // gradually (one even glide, not a hurry).
        const cruise = 1 + 0.8 * ease(clamp((Math.min(at - from, left) - 300) / 700, 0, 1));
        const speed = options.speed * cruise * (0.15 + 0.85 * ease(Math.min(1, t / 1))) * (0.65 + 0.35 * Math.min(1, left / 350)) * Math.max(0.08, Math.min(1, Math.sqrt(left / 90)));
        at = Math.min(to, at + speed * dt); t += dt;
        pos = pointAt(at);
        const ahead = pointAt(Math.min(to, at + 260));
        if (Math.hypot(ahead.x - pos.x, ahead.y - pos.y) > 40) heading = Math.atan2(ahead.y - pos.y, ahead.x - pos.x);
        let want = heading;
        if (subject) {
          const sy = Math.atan2(subject.y - pos.y, subject.x - pos.x), far = Math.hypot(subject.x - pos.x, subject.y - pos.y);
          const show = left < 650 && far > 60 && Math.abs(wrap(sy - heading)) < 1.3 && !crossesWall(pos, subject, floor);
          w = clamp(w + (show ? dt : -dt) / 1.2, 0, 1);
          want = heading + wrap(sy - heading) * ease(w);
        }
        turn(steer(pos, want, solid));
        pitch = toward(pitch, WALK_PITCH + (shot.pitch - WALK_PITCH) * ease(w), 0.6);
        fov = toward(fov, WALK_FOV, 0.8);
        emit();
      }
      pos = pointAt(to);
    }
    // The shot: turn to one side of the view, pan slowly across it once, drifting in a little, and hold.
    const view = stop.view ?? { yaw, sweep: 0.3 };
    const side = wrap(yaw - view.yaw) >= 0 ? 1 : -1;
    const from = yaw + wrap(view.yaw + side * view.sweep - yaw), to2 = from - 2 * side * view.sweep;
    const settle = clamp(Math.abs(from - yaw) / 0.55 + 0.6, 0.8, 4), D = shot.seconds * pace;
    const n2 = frames(settle + D), start = pos;
    for (let f = 0; f < n2; f++) {
      const tt = f * dt, u = clamp((tt - settle) / (D * 0.8), 0, 1);
      turn(tt < settle ? from : from + (to2 - from) * ease(u), 0.55);
      if (stop.push) { const k = ease(clamp((tt - settle * 0.5) / (settle * 0.5 + D * 0.9), 0, 1)); pos = { x: start.x + (stop.push.x - start.x) * k, y: start.y + (stop.push.y - start.y) * k }; }
      pitch = toward(pitch, shot.pitch, 0.7);
      fov = toward(fov, shot.fov, 0.9);
      emit();
    }
    s = to;
  });

  // The close: back to the whole floor from above, turning on round it, with the closing title.
  if (overview) {
    const n2 = frames(CUT_SECONDS);
    for (let f = 0; f < n2; f++) {
      const u = (f + 1) / n2;
      if (f === Math.floor(n2 / 2)) { eye = clamp(span * 0.75, 1200, 9000); pos = { x: C.x + Math.cos(away + 0.05) * span * 0.54, y: C.y + Math.sin(away + 0.05) * span * 0.54 }; fov = OVERVIEW_FOV; aimAt(C, 0); }
      emit(1 - Math.abs(2 * u - 1));
    }
    aerial(6, 0.05, 0.3, 'outro');
  } else for (let f = 0, n2 = frames(1); f < n2; f++) emit();

  const totalTime = out.length * dt;
  out.forEach((p, i) => { const t = i * dt; p.fade = clamp(Math.max(cutFade[i], 1 - t / 1, 1 - (totalTime - dt - t) / 1.2), 0, 1); });
  return out;
}

/** Looking at `yaw` from p, unless a wall is close ahead (it would fill the picture): then the nearest way
 *  either side with depth to it. Door openings are seen through. */
function steer(p: Point, yaw: number, solid: WallSeg[]): number {
  const d0 = rayDepth(p, yaw, solid, 600);
  if (d0 >= 240) return yaw;
  let best = yaw, depth = d0;
  for (const off of [0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1]) {
    const d = rayDepth(p, yaw + off, solid, 600);
    if (d >= 320) return yaw + off;
    if (d > depth) { depth = d; best = yaw + off; }
  }
  return best;
}

/** How a tour turned out, measured on its frames: how near the camera comes to a wall (cm; door openings
 *  are no wall, here and in views: the camera looks and goes through them), frames with the camera inside a piece of furniture's footprint, and frames whose view a
 *  wall fills (half the view closer than 1.5 m). The aerial frames and black frames are left out. */
export interface TourCheck { frames: number; minWall: number; furnitureFrames: number; wallFrames: number }
export function checkTour(poses: TourPose[], floor: Floor, sizeOf: (fi: FurnitureItem) => { width: number; depth: number; height: number } = getFurnitureSize): TourCheck {
  const solid = solidWalls(floor);
  const wallTop = Math.max(280, ...floor.walls.map(w => w.height ?? 280));
  const pieces = floor.furniture.filter(fi => !walksOver(fi) && furnitureElevation(fi) < 100).map(fi => ({ fi, size: sizeOf(fi) })).filter(x => x.size.height >= 5);
  const out: TourCheck = { frames: 0, minWall: Infinity, furnitureFrames: 0, wallFrames: 0 };
  for (const p of poses) {
    if (p.fade > 0.97 || p.eye > wallTop) continue;
    out.frames++;
    for (const w of solid) out.minWall = Math.min(out.minWall, segDistance(p, w.a, w.b) - w.half);
    if (pieces.some(({ fi, size }) => {
      const a = fi.rotation * Math.PI / 180, dx = p.x - fi.position.x, dy = p.y - fi.position.y;
      return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) < size.width / 2 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) < size.depth / 2;
    })) out.furnitureFrames++;
    if (p.fade < 0.5) {
      const half = Math.atan(Math.tan(p.fov * Math.PI / 360) * 16 / 9);
      if (viewDepth(p, p.yaw, solid, half * 0.8, 7) < 150) out.wallFrames++;
    }
  }
  if (!Number.isFinite(out.minWall)) out.minWall = 0;
  out.minWall = Math.round(out.minWall);
  return out;
}

/** A room name fit to show: the drawing's sizes and seat counts taken off ("… 2129 SQ.FT", "7355 X 5650",
 *  "40 Seat", anything after " / "), capitalised if it was all capitals. */
export function cleanName(name: string): string {
  let n = name.split(' / ')[0]
    .replace(/\b\d+(\.\d+)?\s*(sq\.?\s*ft|sqft|sq\.?\s*m|m2|m²)\b\.?/gi, '')
    .replace(/\b\d{3,5}\s*[x×]\s*\d{3,5}\b/gi, '')
    .replace(/\b\d+\s*seat(er|s)?\b/gi, '')
    .replace(/\s{2,}/g, ' ').replace(/[\s,;:-]+$/, '').trim();
  if (n && n === n.toUpperCase()) n = n.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  return n ? n[0].toUpperCase() + n.slice(1) : name.trim();
}

/** How long a tour runs, in seconds. */
export const tourSeconds = (poses: TourPose[], fps: number) => poses.length / fps;
