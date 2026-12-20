/**
 * Where a workstation's parts are: every build (the sheet's standard one, one assembled slot by slot, or
 * one laid out freely in the designer) as parts put down in the piece's own frame, so the plan symbol,
 * the 3D model, the seats and the designer all read the same thing.
 *
 * Frame: cm from the piece's centre, x along the run, +y towards the front row (where its people sit).
 * A part's front faces +y at rot 0; rot turns it clockwise on the plan in quarter turns.
 */
import {
  PARTS, PIECES, assemblyOf, componentIdentity, freeFlags, freeSides, pieceOf,
  type FreePart, type PartKind, type SlotType, type WorkstationConfig, type Sides,
} from './workstationBom';

export const SEAT_W = 120, SEAT_D = 60, TOP_H = 75, TOP_T = 2.5, END_PANEL = 2.5, PEDESTAL = { w: 45, d: 45, h: 65 };
/** Height of the privacy screen above the top: the sheet's 350 mm (double) and 300 mm (single) glass. */
export const screenHeight = (sides: Sides) => sides === 'double' ? 35 : 30;
/** Seats along the run: half the seats of a double-sided cluster face each other. */
export const seatsAlong = (c: Pick<WorkstationConfig, 'sides' | 'seats'>) => c.sides === 'double' ? c.seats / 2 : c.seats;
/** Where a person sits, from the front edge of their top (cm). */
export const SEAT_OFF = 35;

export interface Rect { x: number; y: number; w: number; h: number }

/** The spine (screen line) of a standard frame: the middle (double) or the back edge (single). */
export const spineY = (c: Pick<WorkstationConfig, 'sides'>) => c.sides === 'double' ? 0 : -SEAT_D / 2;

/** A slot's area in a standard frame (cm from its centre). */
export function slotRect(slot: string, c: Pick<WorkstationConfig, 'sides' | 'seats'>): Rect {
  const run = seatsAlong(c) * SEAT_W, x0 = -run / 2, depth = c.sides === 'double' ? 2 * SEAT_D : SEAT_D, sy = spineY(c);
  const [type, a, b] = slot.split(':');
  switch (type as SlotType) {
    case 'top': case 'seat': {
      const i = Number(b), y = c.sides === 'single' ? -SEAT_D / 2 : a === 'f' ? 0 : -SEAT_D;
      return { x: x0 + i * SEAT_W, y, w: SEAT_W, h: SEAT_D };
    }
    case 'end': return { x: a === 'L' ? x0 - END_PANEL : x0 + run, y: -depth / 2, w: END_PANEL, h: depth };
    case 'mid': return { x: x0 + Number(a) * SEAT_W - 4, y: c.sides === 'double' ? -25 : sy, w: 8, h: 50 };
    case 'spine': return { x: x0 + Number(a) * SEAT_W + 4, y: sy - 4, w: SEAT_W - 8, h: 8 };
  }
}

/** To a tenth of a mm, halves away from zero (so a symmetric layout stays symmetric). */
const r1 = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * 100) / 100 + 0;
/** A standard piece of a kind, as a part (index: which of its standard sizes). */
export function newPart(kind: PartKind, id: string, x = 0, y = 0, rot: FreePart['rot'] = 0, piece = 0): FreePart {
  const p = PIECES[kind][Math.min(piece, PIECES[kind].length - 1)];
  return { id, kind, x: r1(x), y: r1(y), w: p.w, d: p.d, h: p.h, rot };
}

/** A standard or slot-assembled build as parts put down where its slots put them. */
export function assemblyToFree(c: WorkstationConfig): FreePart[] {
  const double = c.sides === 'double', sy = spineY(c), v = double ? 0 : 1;
  let n = 0;
  return assemblyOf(c).map(({ kind, slot }) => {
    const r = slotRect(slot, c), cx = r.x + r.w / 2, front = !double || slot.includes(':f:');
    // Each part as its component, as it is now (a standard build names no versions of its own), in its slot.
    const at = (x: number, y: number, rot: FreePart['rot'] = 0, piece = 0) => {
      const part = PIECES[kind][Math.min(piece, PIECES[kind].length - 1)].part;
      return { ...newPart(kind, `p${++n}`, x, y, rot, piece), ...(PARTS[part] ? componentIdentity(part) : {}), slot };
    };
    switch (kind) {
      case 'top': return at(cx, r.y + r.h / 2, front ? 0 : 180);
      case 'endPanel': return at(cx, r.y + r.h / 2, 0, v);
      case 'b1Leg': return at(slot === 'end:L' ? r.x + r.w + 7 : r.x - 7, r.y + r.h / 2, 0, v);
      case 'midLeg': return at(r.x + 4, 0, 0, v);
      // Single-sided, the screen stands just inside the back edge.
      case 'glass': case 'fabric': return at(cx, double ? sy : sy + PIECES[kind][v].d / 2, 0, v);
      case 'modesty': return at(cx, sy + (double ? 0 : 1), 0, v);
      case 'wireTray': return at(cx, double ? 0 : sy + 8, 0, v);
      case 'pedestal': return front
        ? at(r.x + r.w - 3 - PEDESTAL.w / 2, r.y + 3 + PEDESTAL.d / 2, 0)
        : at(r.x + 3 + PEDESTAL.w / 2, r.y + r.h - 3 - PEDESTAL.d / 2, 180);
      case 'flipbox': return at(cx, !double ? sy + 9 : front ? 9 : -9, front ? 0 : 180);
      case 'namePlate': return at(r.x + r.w - 20, sy + (front ? 2.25 : -2.25), front ? 0 : 180);
    }
  });
}

/** The parts a build is drawn and seated with. */
export const freePartsOf = (c: WorkstationConfig): FreePart[] => c.parts ?? assemblyToFree(c);

const turned = (p: Pick<FreePart, 'rot'>) => p.rot === 90 || p.rot === 270;
/** A part's footprint on the plan (axis-aligned: parts turn in quarter turns). */
export function partBox(p: FreePart): Rect {
  const w = turned(p) ? p.d : p.w, h = turned(p) ? p.w : p.d;
  return { x: p.x - w / 2, y: p.y - h / 2, w, h };
}
/** A point in a part's own frame, onto the plan. */
export function toPlan(p: Pick<FreePart, 'x' | 'y' | 'rot'>, lx: number, ly: number) {
  const a = p.rot * Math.PI / 180, cos = Math.round(Math.cos(a)), sin = Math.round(Math.sin(a));
  return { x: p.x + lx * cos - ly * sin, y: p.y + lx * sin + ly * cos };
}

/** The box round some parts (an empty set: nothing at the centre). */
export function partsBounds(parts: FreePart[]): Rect {
  if (!parts.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of parts) {
    const b = partBox(p);
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** How high a part sits: its foot (z) and its height (cm). Screens and things on the top start at the
 *  top; a name plate goes on a screen it is against, else stands on the top. */
export function partLevel(p: FreePart, parts: FreePart[]): { z: number; h: number } {
  switch (p.kind) {
    case 'top': return { z: TOP_H - p.h, h: p.h };
    case 'glass': case 'fabric': case 'flipbox': return { z: TOP_H, h: p.h };
    case 'modesty': return { z: TOP_H - TOP_T - 2.5 - p.h, h: p.h };
    case 'wireTray': return { z: TOP_H - TOP_T - 13, h: p.h };
    case 'namePlate': {
      const box = partBox(p), pad = { x: box.x - 1.5, y: box.y - 1.5, w: box.w + 3, h: box.h + 3 };
      const screen = parts.find(s => (s.kind === 'glass' || s.kind === 'fabric') && overlaps(pad, partBox(s)));
      return { z: screen ? TOP_H + screen.h - 9 : TOP_H, h: p.h };
    }
    default: return { z: 0, h: p.h };
  }
}

/** Overall size of a laid-out piece: its parts' box, and its tallest part. */
export function freeSize(parts: FreePart[]) {
  const b = partsBounds(parts);
  const height = Math.max(TOP_H, ...parts.map(p => { const l = partLevel(p, parts); return l.z + l.h; }));
  return { width: r1(b.w) || SEAT_W, depth: r1(b.h) || SEAT_D, height: r1(height) };
}

/** Parts centred on their box, sizes and places to the millimetre. */
export function centreParts(parts: FreePart[]): FreePart[] {
  const b = partsBounds(parts), cx = r1(b.x + b.w / 2), cy = r1(b.y + b.h / 2);
  return parts.map(p => ({ ...p, x: r1(p.x - cx), y: r1(p.y - cy), w: r1(p.w), d: r1(p.d), h: r1(p.h) }));
}

/** A build laid out with these parts: centred, its sides, seats and options following from them. */
export function withParts(c: WorkstationConfig, parts: FreePart[]): WorkstationConfig {
  const centred = centreParts(parts);
  return { ...c, ...freeFlags(centred), parts: centred, assembly: undefined, sides: freeSides(centred), seats: centred.filter(p => p.kind === 'top').length };
}

/** Each seat, from the front edge of each top: where the person sits and which way their top turns
 *  (0: the top lies towards -y from them, as in the front row). */
export function seatsOf(parts: FreePart[]): { x: number; y: number; rot: FreePart['rot'] }[] {
  return parts.filter(p => p.kind === 'top').map(p => ({ ...toPlan(p, 0, p.d / 2 + SEAT_OFF), rot: p.rot }));
}

/** At one of its kind's standard sizes (priced as the sheet lists it). */
export const isStandardSize = (p: FreePart) => pieceOf(p).ratio === 1;
