/**
 * The designer's free layout: putting parts down, moving them (snapping to the placeholder and to each
 * other's edges and centres), stretching them by an edge, turning and duplicating them. Pure functions
 * on parts (cm, the piece's frame); the designer keeps the state and the undo history.
 */
import { PARTS, PIECES, pieceOf, STRETCH, STRETCH_LIMITS, type FreePart, type PartKind } from './workstationBom';
import { newPart, partBox, type Rect } from './workstationGeometry';

/** What a part dragged from the palette carries: "kind:piece". */
export const DRAG_TYPE = 'application/x-workstation-part';

/** The placeholder: a W × D outline centred on the origin, to lay parts out in. */
export interface Frame { w: number; d: number }
export const frameRect = (f: Frame): Rect => ({ x: -f.w / 2, y: -f.d / 2, w: f.w, h: f.d });

/** Edges of a part's footprint on the plan: left, right, top (-y, the back) and bottom (+y, the front). */
export type Edge = 'l' | 'r' | 't' | 'b';
const turned = (p: Pick<FreePart, 'rot'>) => p.rot === 90 || p.rot === 270;
/** The part's own size an edge stretches. */
export const edgeDim = (p: FreePart, edge: Edge): 'w' | 'd' => (edge === 'l' || edge === 'r') !== turned(p) ? 'w' : 'd';
/** Edges a part can be stretched by. */
export const stretchEdges = (p: FreePart): Edge[] => (['l', 'r', 't', 'b'] as Edge[]).filter(e => STRETCH[p.kind].includes(edgeDim(p, e)));

export const nextId = (parts: FreePart[]) => `p${parts.reduce((n, p) => Math.max(n, Number(p.id.replace(/\D/g, '')) || 0), 0) + 1}`;
/** To the mm, halves away from zero (so a symmetric layout stays symmetric). */
const r1 = (v: number) => Math.sign(v) * Math.round(Math.abs(v) * 10) / 10 + 0;

/** Lines a moving edge or centre snaps to: other parts' edges and centres, and the placeholder's. */
export interface Targets { xs: number[]; ys: number[] }
export function snapTargets(parts: FreePart[], except: Set<string>, frame: Frame | null): Targets {
  const xs: number[] = [], ys: number[] = [];
  const add = (r: Rect) => { xs.push(r.x, r.x + r.w / 2, r.x + r.w); ys.push(r.y, r.y + r.h / 2, r.y + r.h); };
  for (const p of parts) if (!except.has(p.id)) add(partBox(p));
  if (frame) add(frameRect(frame));
  return { xs, ys };
}
/** The smallest shift (within tol) that puts one of the values on a target. */
function nearestShift(values: number[], targets: number[], tol: number): { shift: number; at: number } | null {
  let best: { shift: number; at: number } | null = null;
  for (const v of values) for (const t of targets) {
    const s = t - v;
    if (Math.abs(s) <= tol && (!best || Math.abs(s) < Math.abs(best.shift))) best = { shift: s, at: t };
  }
  return best;
}

/** Snap guides drawn while moving: the lines something snapped to. */
export interface Guides { x?: number; y?: number }

/** A part moved to centre (x, y): an edge or its centre snaps to a target within tol; otherwise its
 *  back-left corner keeps to whole cm. */
export function snapMove(p: FreePart, x: number, y: number, targets: Targets | null, tol: number): { part: FreePart; guides: Guides } {
  const box = partBox({ ...p, x, y }), guides: Guides = {};
  const sx = targets && nearestShift([box.x, box.x + box.w / 2, box.x + box.w], targets.xs, tol);
  const sy = targets && nearestShift([box.y, box.y + box.h / 2, box.y + box.h], targets.ys, tol);
  if (sx) { x += sx.shift; guides.x = sx.at; } else x += Math.round(box.x) - box.x;
  if (sy) { y += sy.shift; guides.y = sy.at; } else y += Math.round(box.y) - box.y;
  return { part: { ...p, x: r1(x), y: r1(y) }, guides };
}

/** A part stretched by dragging one edge to a point (cm); the opposite edge stays. The size keeps to
 *  its limits; the edge snaps to a target within tol, else to whole cm. */
export function stretchTo(p: FreePart, edge: Edge, at: { x: number; y: number }, targets: Targets | null, tol: number): { part: FreePart; guides: Guides } {
  const dim = edgeDim(p, edge), [lo, hi] = STRETCH_LIMITS[dim], box = partBox(p), guides: Guides = {};
  if (!STRETCH[p.kind].includes(dim)) return { part: p, guides };
  const horizontal = edge === 'l' || edge === 'r';
  let v = horizontal ? at.x : at.y;
  const hit = targets && nearestShift([v], horizontal ? targets.xs : targets.ys, tol);
  if (hit) { v = hit.at; if (horizontal) guides.x = v; else guides.y = v; } else v = Math.round(v);
  const fixed = edge === 'l' ? box.x + box.w : edge === 'r' ? box.x : edge === 't' ? box.y + box.h : box.y;
  let size = Math.abs(v - fixed);
  size = Math.min(hi, Math.max(lo, size));
  const sign = edge === 'l' || edge === 't' ? -1 : 1, centre = fixed + sign * size / 2;
  return {
    part: { ...p, [dim]: r1(size), ...(horizontal ? { x: r1(centre) } : { y: r1(centre) }) },
    guides,
  };
}

/** A size set exactly (from the inspector), within the limits; the part keeps its centre. */
export function resizePart(p: FreePart, dim: 'w' | 'd' | 'h', value: number): FreePart {
  if (!STRETCH[p.kind].includes(dim) || !Number.isFinite(value)) return p;
  const [lo, hi] = STRETCH_LIMITS[dim];
  return { ...p, [dim]: r1(Math.min(hi, Math.max(lo, value))) };
}

/** A quarter turn about its centre (clockwise, or back with -1). */
export const turnPart = (p: FreePart, dir: 1 | -1 = 1): FreePart => ({ ...p, rot: (((p.rot + dir * 90) % 360 + 360) % 360) as FreePart['rot'] });

/** A copy of a part laid next to it: along its long side on the plan (a top beside a top). */
export function duplicateOf(p: FreePart, id: string): FreePart {
  const box = partBox(p);
  return box.w >= box.h ? { ...p, id, x: r1(p.x + box.w) } : { ...p, id, y: r1(p.y + box.h) };
}

/** A component's identity for a part laid out as its piece: the part id, and the model version when it has a model. */
function identity(partId: string): Pick<FreePart, 'partId' | 'partVersion'> {
  const info = (PARTS[partId] as { info?: { model?: unknown; modelVersion?: number } } | undefined)?.info;
  return { partId, ...(info?.model && info.modelVersion ? { partVersion: info.modelVersion } : {}) };
}

/** A new standard piece at a point, its front facing the front row's way. */
export function placePiece(parts: FreePart[], kind: PartKind, piece: number, x: number, y: number): FreePart {
  const i = Math.min(piece, PIECES[kind].length - 1);
  return { ...newPart(kind, nextId(parts), x, y, 0, i), ...identity(PIECES[kind][i].part) };
}

/** Parts as a design is saved with them: each one that is exactly a costed piece names that component (and
 *  the model version it has now); a part at a size no piece has, or stretched, names none. Placed, resized,
 *  duplicated and standard-build parts all end up named the way the BOM prices them (pieceOf). */
export function stampParts(parts: FreePart[]): FreePart[] {
  return parts.map(p => {
    const { partId: _id, partVersion: _v, ...rest } = p;
    const { piece, ratio } = pieceOf(p);
    return ratio === 1 && PARTS[piece.part] ? { ...rest, ...identity(piece.part) } : rest;
  });
}

/** The part under a point, the one drawn last first; thin parts get a wider margin (tol, cm). */
export function partAt(parts: FreePart[], x: number, y: number, tol: number, order: (p: FreePart) => number): FreePart | null {
  let best: FreePart | null = null, bestArea = Infinity, bestOrder = -Infinity;
  for (const p of parts) {
    const b = partBox(p), padX = Math.max(0, tol - b.w / 2), padY = Math.max(0, tol - b.h / 2);
    if (x < b.x - padX || x > b.x + b.w + padX || y < b.y - padY || y > b.y + b.h + padY) continue;
    // Over a part drawn on top, or a smaller one at the same level (a pedestal under a top).
    const o = order(p), area = b.w * b.h;
    if (o > bestOrder || (o === bestOrder && area < bestArea)) { best = p; bestOrder = o; bestArea = area; }
  }
  return best;
}
