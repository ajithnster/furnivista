/**
 * Where a workstation's parts are: every build (the sheet's standard one, one assembled slot by slot, or
 * one laid out freely in the designer) as parts put down in the piece's own frame, so the plan symbol,
 * the 3D model, the seats and the designer all read the same thing.
 *
 * Frame: cm from the piece's centre, x along the run, +y towards the front row (where its people sit).
 * A part's front faces +y at rot 0; rot turns it clockwise on the plan in quarter turns.
 */
import {
  PARTS, PIECES, assemblyOf, componentIdentity, freeFlags, freeSides, pieceOf, snapshotKey, useParametricLayout,
  type FreePart, type PartKind, type SlotType, type WorkstationConfig, type Sides,
} from './workstationBom';
import { SIZE_RULES, dimsOf, isParametric, sizedPart, type ConfigChange } from './workstationParams';

export const SEAT_W = 120, SEAT_D = 60, TOP_H = 75, TOP_T = 2.5, END_PANEL = 2.5, PEDESTAL = { w: 45, d: 45, h: 65 };
/** Height of the privacy screen above the top: the sheet's 350 mm (double) and 300 mm (single) glass. */
export const screenHeight = (sides: Sides) => sides === 'double' ? 35 : 30;
/** Seats along the run: half the seats of a double-sided cluster face each other. */
export const seatsAlong = (c: Pick<WorkstationConfig, 'sides' | 'seats'>) => c.sides === 'double' ? c.seats / 2 : c.seats;
/** Where a person sits, from the front edge of their top (cm). */
export const SEAT_OFF = 35;

export interface Rect { x: number; y: number; w: number; h: number }

type FrameOf = Pick<WorkstationConfig, 'sides' | 'seats' | 'dims'>;
/** The spine (screen line) of a standard frame: the middle (double) or the back edge (single). */
export const spineY = (c: Pick<WorkstationConfig, 'sides' | 'dims'>) => c.sides === 'double' ? 0 : -dimsOf(c).seatD / 2;

/** A slot's area in a standard frame (cm from its centre), at the build's tabletop size (Phase 6 dims). */
export function slotRect(slot: string, c: FrameOf): Rect {
  const { seatW, seatD } = dimsOf(c);
  const run = seatsAlong(c) * seatW, x0 = -run / 2, depth = c.sides === 'double' ? 2 * seatD : seatD, sy = spineY(c);
  const [type, a, b] = slot.split(':');
  switch (type as SlotType) {
    case 'top': case 'seat': {
      const i = Number(b), y = c.sides === 'single' ? -seatD / 2 : a === 'f' ? 0 : -seatD;
      return { x: x0 + i * seatW, y, w: seatW, h: seatD };
    }
    case 'end': return { x: a === 'L' ? x0 - END_PANEL : x0 + run, y: -depth / 2, w: END_PANEL, h: depth };
    case 'mid': return { x: x0 + Number(a) * seatW - 4, y: c.sides === 'double' ? -(seatD - 35) : sy, w: 8, h: c.sides === 'double' ? 2 * (seatD - 35) : 50 };
    case 'spine': return { x: x0 + Number(a) * seatW + 4, y: sy - 4, w: seatW - 8, h: 8 };
  }
}

/** To a tenth of a mm, halves away from zero (so a symmetric layout stays symmetric). */
const r1 = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * 100) / 100 + 0;
/** A standard piece of a kind, as a part (index: which of its standard sizes). */
export function newPart(kind: PartKind, id: string, x = 0, y = 0, rot: FreePart['rot'] = 0, piece = 0): FreePart {
  const p = PIECES[kind][Math.min(piece, PIECES[kind].length - 1)];
  return { id, kind, x: r1(x), y: r1(y), w: p.w, d: p.d, h: p.h, rot };
}

/** A standard or slot-assembled build as parts put down where its slots put them. A parametric build (Phase 6:
 *  its own dimensions or component choices) sizes each part by the dependency rules (workstationParams
 *  SIZE_RULES: frames span the depth, screens the tabletop width, legs reach the work surface, ...), as the
 *  component that meets that size (its own, resized or scaled where it may be, else a variant of that size);
 *  places follow from the sizes. `changes`: collects the variants swapped in and the sizes nothing meets. */
export function assemblyToFree(c: WorkstationConfig, changes?: Map<string, ConfigChange>): FreePart[] {
  // A saved design, still at the parameters it was saved with: as it was saved.
  const snap = c.config?.snapshot;
  if (snap && !changes && snap.of === snapshotKey(c)) return snap.parts.map(p => ({ ...p }));
  const double = c.sides === 'double', sy = spineY(c), v = double ? 0 : 1;
  const parametric = isParametric(c), dims = dimsOf(c), left = dims.pedestal === 'left';
  let n = 0;
  return assemblyOf(c).map(({ kind, slot }) => {
    const r = slotRect(slot, c), cx = r.x + r.w / 2, front = !double || slot.includes(':f:');
    // The standard piece of the kind for the sides, and the component the build uses for it.
    const own = PIECES[kind][Math.min(kind === 'pedestal' || kind === 'top' || kind === 'flipbox' || kind === 'namePlate' ? 0 : v, PIECES[kind].length - 1)];
    const preferred = c.components?.[kind] ?? own.part;
    // (One component may come in several sizes, a B1 leg for both sides: the one for these sides where it is.)
    const base = preferred === own.part ? own : PIECES[kind].find(q => q.part === preferred) ?? own;
    const size = parametric ? SIZE_RULES[kind](dims, c.sides, base) : base;
    // Each part as its component, as it is now (a standard build names no versions of its own), in its slot.
    const at = (x: number, y: number, rot: FreePart['rot'] = 0) => {
      const fresh: FreePart = { id: `p${++n}`, kind, x: r1(x), y: r1(y), w: base.w, d: base.d, h: base.h, rot };
      const part = parametric ? sizedPart(fresh, kind, size, preferred, changes, base) : { ...fresh, ...(PARTS[base.part] ? componentIdentity(base.part) : {}) };
      return { ...part, slot };
    };
    switch (kind) {
      case 'top': return at(cx, r.y + r.h / 2, front ? 0 : 180);
      case 'endPanel': return at(cx, r.y + r.h / 2, 0);
      case 'b1Leg': return at(slot === 'end:L' ? r.x + r.w + 7 : r.x - 7, r.y + r.h / 2, 0);
      case 'midLeg': return at(r.x + 4, 0, 0);
      // Single-sided, the screen stands just inside the back edge.
      case 'glass': case 'fabric': return at(cx, double ? sy : sy + size.d / 2, 0);
      case 'modesty': return at(cx, sy + (double ? 0 : 1), 0);
      case 'wireTray': return at(cx, double ? 0 : sy + 8, 0);
      // At the back of the seat, on the side the build puts it (seen from the seat: the front row looks along -y).
      case 'pedestal': return front !== left
        ? at(r.x + r.w - 3 - size.w / 2, front ? r.y + 3 + size.d / 2 : r.y + r.h - 3 - size.d / 2, front ? 0 : 180)
        : at(r.x + 3 + size.w / 2, front ? r.y + 3 + size.d / 2 : r.y + r.h - 3 - size.d / 2, front ? 0 : 180);
      case 'flipbox': return at(cx, !double ? sy + 9 : front ? 9 : -9, front ? 0 : 180);
      case 'namePlate': return at(r.x + r.w - 20, sy + (front ? 2.25 : -2.25), front ? 0 : 180);
    }
  });
}

useParametricLayout(c => assemblyToFree(c));

/** A saved design whose Parts Library or family has changed since: laid out afresh it would differ from how it
 *  was saved (it is still drawn as saved until a parameter is changed or it is updated on purpose). */
export function snapshotStale(c: WorkstationConfig): boolean {
  const snap = c.config?.snapshot;
  if (!snap || c.parts || snap.of !== snapshotKey(c)) return false;
  const fresh = assemblyToFree({ ...c, config: { ...c.config!, snapshot: undefined } });
  const sig = (l: FreePart[]) => JSON.stringify(l.map(p => [p.kind, p.partId ?? '', p.partVersion ?? 0, p.w, p.d, p.h, p.x, p.y, p.rot]));
  return sig(fresh) !== sig(snap.parts);
}
/** The build with its parts as they are now kept as its snapshot (saving it). */
export function withSnapshot(c: WorkstationConfig, record: WorkstationConfig['config']): WorkstationConfig {
  if (c.parts) return { ...c, config: record };
  const bare = { ...c, config: record ? { ...record, snapshot: undefined } : undefined };
  return { ...bare, config: { ...record!, snapshot: { of: snapshotKey(bare), parts: assemblyToFree(bare).map(p => ({ ...p })) } } };
}

/** The changes a parametric build makes to its component choices (variants swapped in, sizes nothing meets). */
export function configChanges(c: WorkstationConfig): ConfigChange[] {
  if (c.parts || !isParametric(c)) return [];
  // A saved design shown as saved: its parts are what they were (snapshotStale says whether the library moved on).
  if (c.config?.snapshot && c.config.snapshot.of === snapshotKey(c)) return [];
  const changes = new Map<string, ConfigChange>();
  assemblyToFree(c, changes);
  return [...changes.values()];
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
/** The work-surface height of a layout (cm): what its frame reaches (an end panel's height; a leg's and the top
 *  on it), else the standard 75 cm. A parametric build's frame is sized to its height (Phase 6). */
export function surfaceHeight(parts: FreePart[]): number {
  const panel = parts.find(p => p.kind === 'endPanel');
  if (panel) return panel.h;
  const leg = parts.find(p => p.kind === 'b1Leg' || p.kind === 'midLeg');
  return leg ? leg.h + TOP_T : TOP_H;
}
/** How high a part sits: its foot (z) and its height (cm). Screens and things on the top start at the
 *  top; a name plate goes on a screen it is against, else stands on the top. `top`: the work surface's height. */
export function partLevel(p: FreePart, parts: FreePart[], top = surfaceHeight(parts)): { z: number; h: number } {
  switch (p.kind) {
    case 'top': return { z: top - p.h, h: p.h };
    case 'glass': case 'fabric': case 'flipbox': return { z: top, h: p.h };
    case 'modesty': return { z: top - TOP_T - 2.5 - p.h, h: p.h };
    case 'wireTray': return { z: top - TOP_T - 13, h: p.h };
    case 'namePlate': {
      const box = partBox(p), pad = { x: box.x - 1.5, y: box.y - 1.5, w: box.w + 3, h: box.h + 3 };
      const screen = parts.find(s => (s.kind === 'glass' || s.kind === 'fabric') && overlaps(pad, partBox(s)));
      return { z: screen ? top + screen.h - 9 : top, h: p.h };
    }
    default: return { z: 0, h: p.h };
  }
}

/** Overall size of a laid-out piece: its parts' box, and its tallest part. */
export function freeSize(parts: FreePart[]) {
  const b = partsBounds(parts), top = surfaceHeight(parts);
  const height = Math.max(top, ...parts.map(p => { const l = partLevel(p, parts, top); return l.z + l.h; }));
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
