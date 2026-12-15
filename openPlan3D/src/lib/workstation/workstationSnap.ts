/**
 * Where a workstation goes when it is placed or dragged on the plan: it snaps into a sensible spot nearby.
 * - Row: end to end with a workstation of the same depth, lined up with it.
 * - Next row: parallel to a workstation with a walkway between them (AISLE), ends or middles lined up.
 * - Wall: a side with no seats against the wall; a side with seats keeps CHAIR_ZONE from it; or, turned
 *   across the wall, its end against it.
 * The nearest of these within reach of the pointer wins; nothing in reach, it stays where it is.
 * Plan units are cm; a workstation's width runs along its rotation, its front (+y) is where single-sided
 * seats are.
 */
import type { Point, Wall } from '$lib/models/types';
import type { WorkstationConfig } from './workstationBom';
import { seatsOf } from './workstationGeometry';

/** Clear walkway between two rows of workstations (edge to edge), cm. */
export const AISLE = 150;
/** Clear space for chairs between a seated side and a wall, cm. */
export const CHAIR_ZONE = 100;
/** How far (cm) from the pointer a snap still takes hold. */
export const REACH = 60;
const LINE_UP = 40;                // ends or middles this close line up

export interface SnapRect { position: Point; rotation: number; width: number; depth: number }
/** Which long sides have seats: front (+y) and back (−y). */
export interface SeatSides { front: boolean; back: boolean }
export interface WorkstationSnap {
  position: Point; rotation: number;
  kind: 'row' | 'aisle' | 'wall';
  /** What it snapped to, to show: a line on the plan (the wall, or the neighbour's facing edge). */
  guide: [Point, Point];
  /** The kept gap (cm) for aisle and chair-zone snaps. */
  gap?: number;
  /** A tidier spot wins a near tie (cm taken off its distance): a row join, a lined-up next row. */
  bias?: number;
}

/** The sides a build has seats on. A laid-out build: where its tabletops' seats fall. */
export function seatSides(c: Pick<WorkstationConfig, 'sides' | 'parts'>): SeatSides {
  if (c.parts?.length) {
    const seats = seatsOf(c.parts);
    if (seats.length) return { front: seats.some(s => s.y > 0), back: seats.some(s => s.y < 0) };
  }
  return { front: true, back: c.sides === 'double' };
}

const rad = (deg: number) => deg * Math.PI / 180;
const norm = (deg: number) => ((Math.round(deg * 1000) / 1000 % 360) + 360) % 360;
const axes = (rot: number) => { const a = rad(rot); return { u: { x: Math.cos(a), y: Math.sin(a) }, v: { x: -Math.sin(a), y: Math.cos(a) } }; };
const add = (p: Point, d: Point, k: number): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where `me` (centred on the pointer, at its rotation) snaps among the other workstations and the walls. */
export function snapWorkstation(me: SnapRect, seats: SeatSides, others: SnapRect[], walls: Wall[]): WorkstationSnap | null {
  const found: WorkstationSnap[] = [];
  const at = me.position;

  for (const o of others) {
    // Roughly in line with it (within 45°, either way round): it takes the neighbour's exact direction.
    const cos = Math.cos(rad(me.rotation - o.rotation));
    if (Math.abs(cos) < Math.SQRT1_2) continue;
    const facing = cos >= 0 ? norm(o.rotation) : norm(o.rotation + 180);
    const { u, v } = axes(o.rotation), rel = sub(at, o.position);
    const along = dot(rel, u);
    // Row: end to end, on the same line (same depth).
    if (Math.abs(o.depth - me.depth) <= 2) {
      for (const side of [-1, 1]) {
        const c = add(o.position, u, side * (o.width + me.width) / 2);
        const end = add(o.position, u, side * o.width / 2);
        found.push({ position: c, rotation: facing, kind: 'row', bias: 20, guide: [add(end, v, -o.depth / 2), add(end, v, o.depth / 2)] });
      }
    }
    // Next row: across from it, a walkway between, lined up by the middles or an end when close.
    for (const side of [-1, 1]) {
      const off = side * ((o.depth + me.depth) / 2 + AISLE);
      const lines = [0, (me.width - o.width) / 2, (o.width - me.width) / 2];
      const line = lines.reduce((best, l) => Math.abs(l - along) < Math.abs(best - along) ? l : best, lines[0]);
      const lined = Math.abs(line - along) <= LINE_UP, k = lined ? line : along;
      const c = add(add(o.position, u, k), v, off);
      const edge = add(o.position, v, side * o.depth / 2);
      found.push({ position: c, rotation: facing, kind: 'aisle', gap: AISLE, ...(lined ? { bias: 15 } : {}),
        guide: [add(edge, u, -o.width / 2), add(edge, u, o.width / 2)] });
    }
  }

  for (const w of walls) {
    if (w.curvePoint) continue;
    const len = dist(w.start, w.end);
    if (len < 1) continue;
    const wu = { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len }, wn = { x: -wu.y, y: wu.x };
    const rel = sub(at, w.start), t = dot(rel, wu), side = dot(rel, wn) >= 0 ? 1 : -1;
    const wallDeg = Math.atan2(wu.y, wu.x) * 180 / Math.PI;
    // Lying along the wall or across it: whichever way the workstation is turned now.
    const { u } = axes(me.rotation), alongWall = Math.abs(dot(u, wu)) >= Math.SQRT1_2;
    let rotation: number, half: number, span: number, gap = 0;
    if (alongWall) {
      // Rotation wallDeg puts its front (+y) towards the wall's +normal side: facing into the room there.
      const intoRoom = norm(side > 0 ? wallDeg : wallDeg + 180);
      // Keep the way it is turned (front into the room, or turned round), as near as the wall allows…
      const turned = Math.cos(rad(me.rotation - intoRoom)) < 0;
      // …except a desk with seats only at the front is never put with them to the wall.
      const round = turned && seats.back;
      rotation = round ? norm(intoRoom + 180) : intoRoom;
      const seatsToWall = round ? seats.front : seats.back;
      gap = seatsToWall ? CHAIR_ZONE : 0;
      half = me.depth / 2; span = me.width / 2;
    } else {
      rotation = norm(Math.round((me.rotation - wallDeg - 90) / 180) * 180 + wallDeg + 90);
      half = me.width / 2; span = me.depth / 2;
    }
    if (len < 2 * span) continue;
    const along = Math.min(len - span, Math.max(span, t));
    const c = add(add(w.start, wu, along), wn, side * (w.thickness / 2 + gap + half));
    found.push({ position: c, rotation, kind: 'wall', guide: [w.start, w.end], ...(gap ? { gap } : {}) });
  }

  let best: WorkstationSnap | null = null, bestD = REACH;
  found.forEach(f => { if (dist(f.position, at) > REACH) f.bias = 0; });     // the bias never extends the reach
  for (const f of found) {
    const d = dist(f.position, at) - (f.bias ?? 0);
    if (d < bestD && !others.some(o => overlaps(f, me, o))) { bestD = d; best = f; }
  }
  return best;
}

/** Whether `me` at the snapped spot would sit on top of workstation `o` (a little touching is fine). */
function overlaps(s: WorkstationSnap, me: SnapRect, o: SnapRect): boolean {
  const corners = (r: SnapRect) => {
    const { u, v } = axes(r.rotation), out: Point[] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) out.push(add(add(r.position, u, a * (r.width / 2 - 1)), v, b * (r.depth / 2 - 1)));
    return out;
  };
  const A = corners({ ...me, position: s.position, rotation: s.rotation }), B = corners(o);
  // Separating axis test on the two rectangles' axes.
  for (const r of [{ ...me, rotation: s.rotation }, o]) {
    const { u, v } = axes(r.rotation);
    for (const ax of [u, v]) {
      const pa = A.map(p => dot(p, ax)), pb = B.map(p => dot(p, ax));
      if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
    }
  }
  return true;
}
