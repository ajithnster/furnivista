/**
 * Accessories the 3D view adds by itself so an office looks in use: a monitor, keyboard and mouse at every desk
 * seat, tall plants in room corners, pictures on free stretches of wall, a clock in larger rooms, and a wall
 * screen at the end of each meeting table. They are made here as furniture items for the 3D view only: never
 * saved in the plan, never drawn in 2D, never in a quote. Placement is fixed by the plan (no randomness), so the
 * same plan always looks the same.
 */
import type { Floor, FurnitureItem, Point, Room, Wall } from '$lib/models/types';
import { getFurnitureSize } from './furnitureCatalog';
import { furnitureElevation } from './furnitureElevation';
import { getRoomPolygon } from './roomDetection';
import { chairPlaces, isWorkstation } from '$lib/workstation/workstationItem';

type SizeOf = (fi: FurnitureItem) => { width: number; depth: number; height: number };

const DESK_TOP = 75;                         // cm above the desk's own elevation
const ART_COLORS = ['#7f9c96', '#c9875f', '#5f7a9a', '#b89a5e', '#8a6f8f', '#6f8f6a'];

const isChair = (id: string) => id !== 'chair_spot' && /chair|stool|seat|^rockworth_/i.test(id);
const isMeetingTable = (id: string) => /meeting|conference/i.test(id);
const isDesk = (fi: FurnitureItem) => !isMeetingTable(fi.catalogId) && !/spot/.test(fi.catalogId) && (/desk|workstation/i.test(fi.catalogId) || fi.catalogId === 'table');
const tall = (fi: FurnitureItem, size: SizeOf) => size(fi).height > 30 && furnitureElevation(fi) < 100;

function item(id: string, catalogId: string, position: Point, rotation: number, extra: Partial<FurnitureItem> = {}): FurnitureItem {
  return { id, catalogId, position, rotation: ((Math.round(rotation * 10) / 10) % 360 + 360) % 360, scale: { x: 1, y: 1, z: 1 }, ...extra } as FurnitureItem;
}
/** The rotation (degrees) that turns an item's front (+y at 0°) towards direction (dx, dy). */
const facing = (dx: number, dy: number) => Math.atan2(-dx, dy) * 180 / Math.PI;

/** An item's footprint corners on the plan. */
function corners(fi: FurnitureItem, size: SizeOf, grow = 0): Point[] {
  const { width, depth } = size(fi), a = fi.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const x = u * (width / 2 + grow), y = v * (depth / 2 + grow);
    return { x: fi.position.x + x * c - y * s, y: fi.position.y + x * s + y * c };
  });
}
function onEdge(p: Point, poly: Point[]): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 1) return true;
  }
  return false;
}
function inside(p: Point, poly: Point[]): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------
// Desks: a monitor at the back, keyboard and mouse in front of the person
// ---------------------------------------------------------------------------------------------

function deskSetups(floor: Floor, size: SizeOf): FurnitureItem[] {
  const desks = floor.furniture.filter(isDesk);
  const chairs: Point[] = floor.furniture.filter(fi => isChair(fi.catalogId)).map(fi => fi.position);
  // A built workstation's seats count even without a chair there yet.
  for (const ws of floor.furniture.filter(fi => isWorkstation(fi as FurnitureItem & { workstation?: unknown }))) {
    for (const seat of chairPlaces(ws, ws.workstation!)) if (!chairs.some(c => Math.hypot(c.x - seat.position.x, c.y - seat.position.y) < 50)) chairs.push(seat.position);
  }
  const out: FurnitureItem[] = [];
  chairs.forEach((chair, i) => {
    // The desk this chair is at: the nearest whose edge is within reach.
    let best: { desk: FurnitureItem; u: number; v: number; gap: number } | null = null;
    for (const desk of desks) {
      const { width, depth } = size(desk), a = desk.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      const dx = chair.x - desk.position.x, dy = chair.y - desk.position.y, u = dx * c + dy * s, v = -dx * s + dy * c;
      if (Math.abs(u) > width / 2 + 10) continue;
      const gap = Math.abs(v) - depth / 2;
      if (gap < -depth / 2 + 5 || gap > 75) continue;
      if (!best || gap < best.gap) best = { desk, u, v, gap };
    }
    if (!best) return;
    const { desk, u, v } = best, { width, depth } = size(desk), a = desk.rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const toChair = Math.sign(v) || 1;
    // A double-sided desk: this seat's half runs from the spine; a single one: the whole depth.
    const vc = depth >= 110 ? toChair * 26 : -toChair * (depth / 2 - 26);
    const uc = Math.max(-width / 2 + 32, Math.min(width / 2 - 32, u));
    const at = { x: desk.position.x + uc * c - vc * s, y: desk.position.y + uc * s + vc * c };
    const towards = { x: -s * toChair, y: c * toChair };    // the desk's depth axis, towards the chair
    out.push(item(`acc-desk-${i}`, 'desk_setup', at, facing(towards.x, towards.y), { elevation: furnitureElevation(desk) + DESK_TOP }));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Rooms: plants in the corners, pictures, a clock, a meeting room's screen
// ---------------------------------------------------------------------------------------------

/** Whether a point is in this room: inside its outline and not in a room inside it (a meeting room within an
 *  open office is a hole in the office). */
type InRoom = (p: Point) => boolean;

/** Plants in a room's inside corners, clear of doors and furniture. */
function cornerPlants(room: Room, poly: Point[], inRoom: InRoom, floor: Floor, size: SizeOf, doors: Point[][]): FurnitureItem[] {
  const out: FurnitureItem[] = [];
  const blockers = floor.furniture.filter(fi => tall(fi, size) || isDesk(fi) || isMeetingTable(fi.catalogId));
  for (let i = 0; i < poly.length && out.length < 4; i++) {
    const p = poly[i], prev = poly[(i + poly.length - 1) % poly.length], next = poly[(i + 1) % poly.length];
    const e1 = { x: prev.x - p.x, y: prev.y - p.y }, e2 = { x: next.x - p.x, y: next.y - p.y };
    const l1 = Math.hypot(e1.x, e1.y), l2 = Math.hypot(e2.x, e2.y);
    if (l1 < 120 || l2 < 120) continue;
    const at = { x: p.x + (e1.x / l1 + e2.x / l2) * 42, y: p.y + (e1.y / l1 + e2.y / l2) * 42 };
    if (!inRoom(at)) continue;                                            // an outside (reflex) corner, or in a room within
    if (doors.some(([a, b]) => Math.hypot(at.x - (a.x + b.x) / 2, at.y - (a.y + b.y) / 2) < Math.hypot(a.x - b.x, a.y - b.y) / 2 + 90)) continue;
    if (blockers.some(fi => inside(at, corners(fi, size, 40)))) continue;
    out.push(item(`acc-plant-${room.id}-${i}`, 'floor_plant', at, (i * 47) % 360, { width: 55, depth: 55, height: 140 }));
  }
  return out;
}

interface Run { wall: Wall; from: number; to: number; nx: number; ny: number; ux: number; uy: number; off: number }

/** Stretches of a room's walls with nothing in front: no door or window, no furniture within 60 cm. */
function freeRuns(room: Room, inRoom: InRoom, floor: Floor, size: SizeOf, extra: FurnitureItem[]): Run[] {
  const runs: Run[] = [];
  const near = [...floor.furniture, ...extra].filter(fi => furnitureElevation(fi) < 200);
  for (const wall of floor.walls.filter(w => room.walls.includes(w.id))) {
    const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    if (len < 150) continue;
    const ux = (wall.end.x - wall.start.x) / len, uy = (wall.end.y - wall.start.y) / len;
    const off = wall.thickness / 2;
    // The face looking into this room.
    const mid = { x: (wall.start.x + wall.end.x) / 2, y: (wall.start.y + wall.end.y) / 2 };
    let nx = -uy, ny = ux;
    if (!inRoom({ x: mid.x + nx * (off + 20), y: mid.y + ny * (off + 20) })) { nx = -nx; ny = -ny; }
    const blocked: [number, number][] = [];
    for (const d of floor.doors.filter(d => d.wallId === wall.id)) blocked.push([d.position * len - d.width / 2 - 40, d.position * len + d.width / 2 + 40]);
    for (const w of floor.windows.filter(w => w.wallId === wall.id)) blocked.push([w.position * len - w.width / 2 - 25, w.position * len + w.width / 2 + 25]);
    for (const fi of near) {
      const pts = corners(fi, size);
      const across = pts.map(p => (p.x - wall.start.x) * nx + (p.y - wall.start.y) * ny);
      if (Math.min(...across) > off + 60 || Math.max(...across) < 0) continue;
      const along = pts.map(p => (p.x - wall.start.x) * ux + (p.y - wall.start.y) * uy);
      blocked.push([Math.min(...along) - 20, Math.max(...along) + 20]);
    }
    // Sampled every 10 cm: free where nothing is in front and the face is this room's.
    let start = -1;
    for (let t = 50; t <= len - 50 + 0.01; t += 10) {
      const face = { x: wall.start.x + ux * t + nx * (off + 15), y: wall.start.y + uy * t + ny * (off + 15) };
      const free = inRoom(face) && !blocked.some(([a, b]) => t >= a && t <= b);
      if (free && start < 0) start = t;
      if ((!free || t + 10 > len - 50) && start >= 0) {
        const end = free ? t : t - 10;
        if (end - start >= 100) runs.push({ wall, from: start, to: end, nx, ny, ux, uy, off });
        start = -1;
      }
    }
  }
  return runs.sort((a, b) => (b.to - b.from) - (a.to - a.from));
}

/** An item hung on a wall run, `t` cm along the wall, its face into the room. */
function onWall(run: Run, t: number, id: string, catalogId: string, depth: number, extra: Partial<FurnitureItem>): FurnitureItem {
  const { wall, ux, uy, nx, ny, off } = run;
  return item(id, catalogId, { x: wall.start.x + ux * t + nx * (off + depth / 2 + 0.5), y: wall.start.y + uy * t + ny * (off + depth / 2 + 0.5) }, facing(nx, ny), extra);
}

function roomWalls(room: Room, inRoom: InRoom, area: number, floor: Floor, size: SizeOf, plants: FurnitureItem[]): FurnitureItem[] {
  const out: FurnitureItem[] = [];
  const runs = freeRuns(room, inRoom, floor, size, plants);
  const used = new Set<Run>();
  let art = 0;
  // A meeting room: a screen on the wall at the end of its table.
  const table = floor.furniture.find(fi => isMeetingTable(fi.catalogId) && inRoom(fi.position));
  if (table) {
    const { width } = size(table), a = table.rotation * Math.PI / 180, axis = { x: Math.cos(a), y: Math.sin(a) };
    const ends = runs.filter(r => r.to - r.from >= 170 && Math.abs(r.nx * axis.x + r.ny * axis.y) > 0.9);
    // The end wall whose line the table's axis meets nearest the run's middle.
    const pick = ends.map(r => {
      const tAxis = (table.position.x - r.wall.start.x) * r.ux + (table.position.y - r.wall.start.y) * r.uy;
      return { r, t: Math.max(r.from + 85, Math.min(r.to - 85, tAxis)), miss: Math.abs(Math.max(r.from + 85, Math.min(r.to - 85, tAxis)) - tAxis) };
    }).sort((p, q) => p.miss - q.miss)[0];
    if (pick && pick.miss < width / 2) {
      out.push(onWall(pick.r, pick.t, `acc-screen-${room.id}`, 'wall_display', 6, { elevation: 95 }));
      used.add(pick.r);
    }
  }
  // A clock in a larger room, on its longest free stretch.
  const clockRun = runs.find(r => !used.has(r));
  if (area >= 25 && clockRun) out.push(onWall(clockRun, (clockRun.from + clockRun.to) / 2, `acc-clock-${room.id}`, 'clock', 5, { width: 36, depth: 5, height: 36, elevation: 205 }));
  // Pictures: evenly on free stretches (on the clock's, either side of it), up to six a room.
  for (const run of runs) {
    if (used.has(run) || art >= 6) continue;
    const L = run.to - run.from, wide = area >= 40 ? 120 : 90;
    if (L < wide + 30) continue;
    let count = Math.min(3, Math.max(1, Math.round(L / 450)));
    if (run === clockRun && area >= 25) { if (L < 2 * wide + 140) continue; count = 2; }
    for (let k = 0; k < count && art < 6; k++, art++) {
      out.push(onWall(run, run.from + L * (k + 0.5) / count, `acc-art-${room.id}-${art}`, 'office_picture', 3,
        { width: wide, depth: 3, height: wide * 0.66, elevation: 150 - wide * 0.33, color: ART_COLORS[(art + room.id.length) % ART_COLORS.length] }));
    }
  }
  return out;
}

/** Everything the 3D view adds to this floor. */
export function officeAccessories(floor: Floor, size: SizeOf = getFurnitureSize): FurnitureItem[] {
  const out = deskSetups(floor, size);
  const doors = floor.doors.flatMap(d => {
    const w = floor.walls.find(x => x.id === d.wallId);
    if (!w) return [];
    const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y), ux = (w.end.x - w.start.x) / len, uy = (w.end.y - w.start.y) / len;
    const c = { x: w.start.x + ux * len * d.position, y: w.start.y + uy * len * d.position };
    return [[{ x: c.x - ux * d.width / 2, y: c.y - uy * d.width / 2 }, { x: c.x + ux * d.width / 2, y: c.y + uy * d.width / 2 }]];
  });
  const outline = (poly: Point[]) => Math.abs(poly.reduce((n, p, i) => { const q = poly[(i + 1) % poly.length]; return n + p.x * q.y - q.x * p.y; }, 0)) / 2 / 10000;
  const rooms = floor.rooms.map(room => ({ room, poly: getRoomPolygon(room, floor.walls) })).filter(r => r.poly.length > 2).map(r => ({ ...r, area: outline(r.poly) }));
  for (const { room, poly, area: gross } of rooms) {
    if (room.floorOpening) continue;
    // Rooms inside this one: their area is not this room's.
    const within = rooms.filter(o => o.room !== room && o.area < gross && o.poly.every(p => inside(p, poly) || poly.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 1) || onEdge(p, poly)));
    const inRoom: InRoom = p => inside(p, poly) && !within.some(o => inside(p, o.poly));
    const area = gross - within.reduce((n, o) => n + o.area, 0);
    if (area < 6) continue;
    const plants = cornerPlants(room, poly, inRoom, floor, size, doors);
    out.push(...plants, ...roomWalls(room, inRoom, area, floor, size, plants));
  }
  return out;
}

/** The accessories that stand on the floor (people walk round them). */
export const floorAccessories = (floor: Floor) => officeAccessories(floor).filter(fi => fi.catalogId === 'floor_plant');
