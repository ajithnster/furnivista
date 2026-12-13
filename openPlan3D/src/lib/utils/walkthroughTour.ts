/**
 * A walkthrough tour of one floor, as a person would walk it: in through the main entrance, then to each
 * chosen room in turn (nearest first), looking around in each, along the aisles and through the doors.
 * Pure planning on the plan (cm, plan x/y); the 3D view renders it frame by frame (walkthroughVideo.ts).
 *
 * - Main entrance: a door with the outside on one side (a ray from there escapes past every wall) and the
 *   building on the other; the widest such door (not a garage door).
 * - Where one can walk: a grid over the floor; walls (except their door openings), columns and furniture,
 *   each grown by a person's half-width, are blocked. Routes keep to the middle of aisles. Where furniture
 *   closes the way, chairs and then all furniture are ignored for that stretch rather than leave a room out.
 * - The camera: eye height, walking pace, easing in and out, turning towards where the route goes; in each
 *   chosen room it stops at its most open spot and looks around; the room's name shows while inside it.
 */
import type { Floor, FurnitureItem, Point, Room } from '$lib/models/types';
import { getFurnitureSize } from './furnitureCatalog';
import { furnitureElevation } from './furnitureElevation';
import { getRoomPolygon, roomCentroid } from './roomDetection';

export interface TourOptions {
  /** Walking pace, cm a second. */ speed: number;
  /** Frames a second. */ fps: number;
  /** Seconds spent looking round each chosen room. */ lookAround: number;
}
export const DEFAULT_TOUR: TourOptions = { speed: 100, fps: 30, lookAround: 6 };

export interface TourEntrance { doorId: string | null; door: Point; outside: Point; inside: Point }
export interface TourStop {
  roomId: string; name: string; at: Point; /** What to face there (its furniture), or null. */ look: Point | null;
  /** No way in on foot (no door found into it): the video fades out and in again inside it. */ cut?: boolean;
}
export interface TourPlan {
  /** Where the tour starts: the main entrance (null: none found, the tour starts inside). */
  entrance: TourEntrance | null;
  /** The chosen rooms, in the order visited. */ stops: TourStop[];
  /** Chosen rooms with nowhere to stand in them (too small, or filled). */ unreachable: { roomId: string; name: string }[];
  /** The walked route, smoothed (cm). */ path: Point[];
  /** Where on the path each stop is (index into path). */ stopIndex: number[];
}
/** The camera in one frame: plan position (cm), heading (radians, plan angle: 0 = +x, π/2 = +y) and pitch
 *  (radians, + up); the room name to show and how strongly; the fade from / to black (0 = clear). */
export interface TourPose { x: number; y: number; yaw: number; pitch: number; caption: string | null; captionAlpha: number; fade: number }

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

const BODY = 22;          // half a person's width with a little room, cm
const FURNITURE_GAP = 14; // how close to furniture one walks, cm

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
      const hw = size.width / 2 + FURNITURE_GAP, hd = size.depth / 2 + FURNITURE_GAP, r = Math.hypot(hw, hd);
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

  /** Whether a straight walk between two points stays on free cells. */
  clearLine(a: Point, b: Point): boolean {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.cell / 2));
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      if (!this.free(this.index({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))) return false;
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

/** Plan a tour of the chosen rooms of a floor (OPEN_AREA among them: the furniture in no room, named
 *  `openAreaName`). A big room with furniture spread through it (an open office) gets a stop at each group of it. */
export function planTour(floor: Floor, roomIds: string[], sizeOf: (fi: FurnitureItem) => { width: number; depth: number; height: number } = getFurnitureSize,
  openAreaName = 'Open area'): TourPlan {
  const grids: WalkGrid[] = [];
  const grid = (level: Level) => grids[level] ??= new WalkGrid(floor, level, sizeOf);
  const full = grid(2);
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

  // Where to stand for each stop, and what to look at: with furniture, far enough back to take it in,
  // facing it, clear of the walls and with no wall in between; an empty room from its most open spot.
  type Target = { room: Room; spots: number[]; look: Point | null };
  const targets: Target[] = [], unreachable: TourPlan['unreachable'] = [];
  for (const room of rooms) {
    const poly = outline(room);
    if (poly.length < 3) continue;
    const mid = roomCentroid(poly);
    const items = floor.furniture.filter(fi => !walksOver(fi) && fi.catalogId !== 'floor_plant' && owner.get(fi.id) === room.id);
    const before = targets.length;
    for (const inside of items.length ? furnitureGroups(items) : [[]]) {
      const cands: { k: number; score: number }[] = [];
      const focus = inside.length ? { x: inside.reduce((n, fi) => n + fi.position.x, 0) / inside.length, y: inside.reduce((n, fi) => n + fi.position.y, 0) / inside.length } : null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of poly) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      if (focus) { const r = GROUP_SPAN * 1.2; x0 = Math.max(x0, focus.x - r); y0 = Math.max(y0, focus.y - r); x1 = Math.min(x1, focus.x + r); y1 = Math.min(y1, focus.y + r); }
      for (let y = y0; y <= y1; y += full.cell) for (let x = x0; x <= x1; x += full.cell) {
        const k = full.index({ x, y });
        if (!full.free(k)) continue;
        const c = full.centre(k);
        if (!within(c, room, poly)) continue;
        const space = Math.min(full.clear[k], 12) * full.cell;
        if (!focus) { cands.push({ k, score: space - 0.15 * Math.hypot(c.x - mid.x, c.y - mid.y) }); continue; }
        if (crossesWall(c, focus, floor)) continue;
        // All of it in view (within about ±30° of the middle of it), as near as that allows, and away from the
        // walls (walls-only clearance) so none cuts across the view beside the camera.
        const toFocus = Math.atan2(focus.y - c.y, focus.x - c.x);
        let spread = 0;
        for (const fi of inside) spread = Math.max(spread, Math.abs(wrap(Math.atan2(fi.position.y - c.y, fi.position.x - c.x) - toFocus)));
        const wallRoom = Math.min(grid(0).clear[grid(0).index(c)] * grid(0).cell, 150);
        cands.push({ k, score: -600 * Math.max(0, spread - 0.52) - 0.35 * Math.hypot(c.x - focus.x, c.y - focus.y) + wallRoom + 0.2 * space });
      }
      cands.sort((a, b) => b.score - a.score);
      // Without a free spot (a full room), near the furniture or the room's middle on the walls-only grid.
      const spots = cands.length ? cands.slice(0, 40).map(c => c.k) : [grid(0).nearestFree(focus ?? mid)].filter(k => k >= 0);
      if (spots.length) targets.push({ room, spots, look: focus });
    }
    if (targets.length === before) unreachable.push({ roomId: room.id, name: room.name });
  }

  // Start outside the main entrance, or (none) at the first stop.
  const path: Point[] = [], stopIndex: number[] = [], stops: TourStop[] = [];
  let todo = [...targets];
  const start = entrance ? entrance.outside : todo.length ? full.centre(todo[0].spots[0]) : null;
  if (!start) return { entrance, stops, unreachable, path, stopIndex };
  let at: Point = start;
  path.push(at);

  const open = grid(0);
  while (todo.length) {
    // The nearest stop from here, on the least obstructed grid it can be reached on; the rest of the room
    // first once in it. (Stops in another closed-off part of the floor are left to the cut below.)
    const inRoom = stops.length ? todo.filter(t => t.room.id === stops[stops.length - 1].roomId) : [];
    const choice = inRoom.length ? inRoom : todo;
    let best: { target: Target; cells: number[]; level: Level; cost: number } | null = null;
    const here = open.part(open.nearestFree(at));
    const walkable = here >= 0 && choice.some(t => t.spots.some(k => open.part(open.index(full.centre(k))) === here));
    for (const level of walkable ? [2, 1, 0] as Level[] : []) {
      const g = grid(level), from = g.nearestFree(at);
      if (from < 0) continue;
      const { cost, prev } = g.costsFrom(from);
      for (const t of choice) {
        const target = (level === 2 ? t.spots : t.spots.map(k => g.index(full.centre(k)))).find(k => g.free(k) && Number.isFinite(cost[k]));
        if (target === undefined) continue;
        if (!best || cost[target] < best.cost) {
          const cells: number[] = [];
          for (let k = target; k >= 0; k = prev[k]) cells.push(k);
          best = { target: t, cells: cells.reverse(), level, cost: cost[target] };
        }
      }
      if (best) break;
    }
    if (!best) {
      // No way in on foot (an imported plan often has walls across its doorways): cut to the nearest
      // such stop instead, fading out here and in again there.
      const from: Point = at;
      const near = choice.map(t => ({ t, p: full.centre(t.spots[0]) }))
        .sort((a, b) => Math.hypot(a.p.x - from.x, a.p.y - from.y) - Math.hypot(b.p.x - from.x, b.p.y - from.y))[0];
      path.push(near.p);
      at = near.p;
      stopIndex.push(path.length - 1);
      stops.push({ roomId: near.t.room.id, name: near.t.room.name, at, look: near.t.look, cut: true });
      todo = todo.filter(t => t !== near.t);
      continue;
    }
    const g = grid(best.level);
    const pts = smooth(stringPull([at, ...best.cells.slice(1).map(k => g.centre(k))], g));
    path.push(...pts.slice(1));
    at = path[path.length - 1];
    stopIndex.push(path.length - 1);
    stops.push({ roomId: best.target.room.id, name: best.target.room.name, at, look: best.target.look });
    todo = todo.filter(t => t !== best!.target);
  }
  return { entrance, stops, unreachable, ...withStops(path, stopIndex) };
}

/** Stop indices carried over to the resampled path. */
function withStops(path: Point[], stopIndex: number[]) {
  const out = resample(path, 5), lengths = cumulative(path), outLengths = cumulative(out);
  return { path: out, stopIndex: stopIndex.map(i => { const L = lengths[i]; let j = 0; while (j < outLengths.length - 1 && outLengths[j] < L - 0.01) j++; return j; }) };
}

/** The straightest route through the same cells: skip points while the line between stays clear. */
function stringPull(pts: Point[], g: WalkGrid): Point[] {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !g.clearLine(pts[i], pts[j])) j--;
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

const CUT_SECONDS = 1.4;  // fade out and in again, into a room with no way in on foot
const ease = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The frames of a tour: hold at the entrance, walk each leg (easing in and out, turning ahead), look round
 *  each chosen room, fade in at the start and out at the end. */
export function tourPoses(plan: TourPlan, floor: Floor, options: TourOptions = DEFAULT_TOUR): TourPose[] {
  const { path } = plan, dt = 1 / options.fps, out: TourPose[] = [];
  if (!path.length) return out;
  const L = cumulative(path), names = new Map(plan.stops.map(s => [s.roomId, s.name]));
  // Where each stop's name shows: inside its room; for the open area, anywhere in no room.
  const roomPolys = floor.rooms.filter(r => !r.floorOpening).map(r => roomOutline(r, floor)).filter(q => q.length > 2);
  const outlines = plan.stops.map(s => {
    const room = floor.rooms.find(r => r.id === s.roomId);
    return { name: s.name, has: room ? (p: Point) => inPolygon(p, roomOutline(room, floor)) : (p: Point) => !isOutside(p, floor) && !roomPolys.some(q => inPolygon(p, q)) };
  });
  const pointAt = (s: number): Point => {
    let lo = 0, hi = L.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (L[m] <= s) lo = m; else hi = m; }
    const span = L[hi] - L[lo] || 1, t = Math.max(0, Math.min(1, (s - L[lo]) / span));
    return { x: path[lo].x + (path[hi].x - path[lo].x) * t, y: path[lo].y + (path[hi].y - path[lo].y) * t };
  };
  const headingAt = (s: number, ahead = 120) => { const a = pointAt(s), b = pointAt(Math.min(L[L.length - 1], s + ahead)); return Math.hypot(b.x - a.x, b.y - a.y) > 1 ? Math.atan2(b.y - a.y, b.x - a.x) : NaN; };

  // Script: [kind, seconds, …]
  type Step = { kind: 'hold'; t: number; s: number } | { kind: 'walk'; t: number; from: number; to: number } | { kind: 'look'; t: number; s: number; next: number; look: Point | null }
    | { kind: 'cut'; t: number; from: number; to: number; look: Point | null };
  const steps: Step[] = [{ kind: 'hold', t: 1.5, s: 0 }];
  let s = 0;
  const marks = plan.stopIndex.map(i => L[i]);
  marks.forEach((m, n) => {
    const len = m - s;
    if (plan.stops[n]?.cut) steps.push({ kind: 'cut', t: CUT_SECONDS, from: s, to: m, look: plan.stops[n].look });
    else if (len > 1) steps.push({ kind: 'walk', t: len / options.speed + 1, from: s, to: m });
    const nextHeading = n < marks.length - 1 ? headingAt(m + 1, 150) : NaN;
    steps.push({ kind: 'look', t: options.lookAround, s: m, next: nextHeading, look: plan.stops[n]?.look ?? null });
    s = m;
  });
  steps.push({ kind: 'hold', t: 1, s });

  let yaw = headingAt(0, 200);
  if (Number.isNaN(yaw)) yaw = 0;
  if (plan.entrance) yaw = Math.atan2(plan.entrance.door.y - path[0].y, plan.entrance.door.x - path[0].x);
  const total = steps.reduce((n, st) => n + st.t, 0);
  let time = 0;
  let caption: string | null = null, captionSince = 0, lastCaption: string | null = null, captionLeft = -10;

  for (const st of steps) {
    const frames = Math.max(1, Math.round(st.t * options.fps));
    const startYaw = yaw;
    for (let f = 0; f < frames; f++, time += dt) {
      const u = (f + 1) / frames;
      let pos: Point, pitch = -0.07, cutFade = 0;
      if (st.kind === 'cut') {
        // Fade to black here, then up again inside the next room, already facing what it holds.
        const half = Math.floor(frames / 2);
        pos = pointAt(f < half ? st.from : st.to);
        cutFade = 1 - Math.abs(2 * u - 1);
        if (f === half && st.look && Math.hypot(st.look.x - pos.x, st.look.y - pos.y) > 30) yaw = Math.atan2(st.look.y - pos.y, st.look.x - pos.x);
      } else if (st.kind === 'walk') {
        // Ease in over the first half second and out over the last.
        const T = st.t, ramp = Math.min(0.5, T / 3), tt = u * T, v = 1 / (T - ramp);
        const dist = tt < ramp ? 0.5 * v * tt * tt / ramp : tt > T - ramp ? 1 - 0.5 * v * (T - tt) ** 2 / ramp : v * (tt - ramp / 2);
        const at = st.from + (st.to - st.from) * Math.max(0, Math.min(1, dist));
        pos = pointAt(at);
        const want = headingAt(at);
        if (!Number.isNaN(want)) {
          // Turn smoothly towards where the route goes, no faster than 70° a second.
          const diff = wrap(want - yaw), k = 1 - Math.exp(-dt / 0.35), maxTurn = 1.22 * dt;
          yaw += Math.max(-maxTurn, Math.min(maxTurn, diff * k));
        }
      } else if (st.kind === 'look') {
        pos = pointAt(st.s); pitch = -0.09;
        // Turn to what the room holds, look a little left and right of it, then towards the way on.
        const aim = st.look && Math.hypot(st.look.x - pos.x, st.look.y - pos.y) > 30 ? Math.atan2(st.look.y - pos.y, st.look.x - pos.x) : startYaw;
        const base = startYaw + wrap(aim - startYaw), swing = st.look ? 0.55 : 0.9;
        const end = Number.isNaN(st.next) ? base : base + wrap(st.next - base);
        const keys = [[0, startYaw], [0.2, base], [0.45, base - swing], [0.8, base + swing], [1, end]] as const;
        let k = 0; while (k < keys.length - 2 && u > keys[k + 1][0]) k++;
        const [u0, y0] = keys[k], [u1, y1] = keys[k + 1];
        yaw = y0 + (y1 - y0) * ease((u - u0) / (u1 - u0));
      } else {
        pos = pointAt(st.s);
      }
      // The chosen room one is in, named while inside.
      const room = outlines.find(o => o.has(pos))?.name ?? null;
      if (room !== caption) { if (caption) { lastCaption = caption; captionLeft = time; } caption = room; captionSince = time; }
      const shown = caption ?? (time - captionLeft < 0.5 ? lastCaption : null);
      const alpha = caption ? Math.min(1, (time - captionSince) / 0.5) : Math.max(0, 1 - (time - captionLeft) / 0.5);
      const fade = Math.max(0, 1 - time / 0.8, 1 - (total - time) / 0.8, cutFade);
      out.push({ x: pos.x, y: pos.y, yaw: wrap(yaw), pitch, caption: shown && names.size ? shown : null, captionAlpha: shown ? alpha : 0, fade: Math.min(1, Math.max(0, fade)) });
    }
  }
  return out;
}

/** How long a tour runs, in seconds. */
export const tourSeconds = (poses: TourPose[], fps: number) => poses.length / fps;
