/**
 * A workstation as an assembly of components (Phase 5). Pure functions over the designer's parts:
 *
 * - how each kind of part attaches (ATTACH: connection, where it mounts, what it attaches to, which edge stays put
 *   when it is replaced by another size), and the attachment points of a top that the others attach to;
 * - which part a part is attached to (parentOf) and the assembly as a tree of groups (assemblyTree);
 * - simple checks of an assembly (checkAssembly): sizes against what they attach to, the pedestal's zone, explicit
 *   mounting and compatibility from the Parts Library;
 * - replacing a part by another component (replacePart), and the components that could replace it, each judged
 *   compatible, not validated (no compatibility information) or incompatible, with the reasons (alternativesFor).
 *
 * Frame and units as in workstationGeometry: cm from the piece's centre, +y towards the front row; a part's front
 * faces +y in its own frame at rot 0.
 */
import {
  KIND_GROUP, PARTS, PIECES, STRETCH, STRETCH_LIMITS, componentIdentity, partInfo,
  type Connection, type FreePart, type Mounting, type PartKind, type Piece,
} from './workstationBom';
import { TOP_H, TOP_T, partBox, surfaceHeight, toPlan, type Rect } from './workstationGeometry';

export type AssemblyGroup = 'surface' | 'frame' | 'screen' | 'storage' | 'cable' | 'accessory';
export const GROUP_ORDER: AssemblyGroup[] = ['surface', 'frame', 'screen', 'storage', 'cable', 'accessory'];

export interface Attachment {
  /** How it is usually fixed, and where it mounts. A component's own description (Parts Library) may say. */
  connection: Connection; mounting: Mounting;
  /** The kinds it attaches to (none: it stands on the floor and others attach to it). */
  parents: PartKind[];
  /** Replaced by another size: its centre stays (centre), or its back edge stays (back: a top against the
   *  screen line, a pedestal against the back). */
  anchor: 'centre' | 'back';
  group: AssemblyGroup;
}
export const ATTACH: Record<PartKind, Attachment> = {
  top: { connection: 'bolt', mounting: 'on-frame', parents: [], anchor: 'back', group: 'surface' },
  endPanel: { connection: 'bolt', mounting: 'floor', parents: ['top'], anchor: 'centre', group: 'frame' },
  b1Leg: { connection: 'bolt', mounting: 'floor', parents: ['top'], anchor: 'centre', group: 'frame' },
  midLeg: { connection: 'bolt', mounting: 'floor', parents: ['top'], anchor: 'centre', group: 'frame' },
  glass: { connection: 'clamp', mounting: 'top-edge', parents: ['top'], anchor: 'centre', group: 'screen' },
  fabric: { connection: 'clamp', mounting: 'top-edge', parents: ['top'], anchor: 'centre', group: 'screen' },
  modesty: { connection: 'bracket', mounting: 'under-top', parents: ['top'], anchor: 'centre', group: 'screen' },
  wireTray: { connection: 'bracket', mounting: 'under-top', parents: ['top'], anchor: 'centre', group: 'cable' },
  flipbox: { connection: 'cutout', mounting: 'in-top', parents: ['top'], anchor: 'centre', group: 'cable' },
  pedestal: { connection: 'freestanding', mounting: 'floor', parents: ['top'], anchor: 'back', group: 'storage' },
  namePlate: { connection: 'clip', mounting: 'on-screen', parents: ['glass', 'fabric'], anchor: 'centre', group: 'accessory' },
};

const r1 = (v: number) => Math.round(v * 100) / 100 + 0;
const grow = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m });
const overlapArea = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (pt: { x: number; y: number }, r: Rect) => pt.x > r.x && pt.x < r.x + r.w && pt.y > r.y && pt.y < r.y + r.h;
/** Along which plan axis a part's length (w) runs. */
const alongX = (p: FreePart) => p.rot === 0 || p.rot === 180;

/** How far from what it attaches to a part may stand and still count as attached (cm): a frame part stands at
 *  the end of a top, beside it rather than under it; a name plate a little off its screen's face. */
const reach = (p: FreePart) => ATTACH[p.kind].group === 'frame' ? 4 : p.kind === 'namePlate' ? 3 : 1.5;
/** The parts a part attaches to (a screen standing across the line between two tops: both). */
export function supportsOf(p: FreePart, parts: FreePart[]): FreePart[] {
  const kinds = ATTACH[p.kind].parents;
  if (!kinds.length) return [];
  const box = grow(partBox(p), reach(p));
  return parts.filter(q => q.id !== p.id && kinds.includes(q.kind) && overlapArea(box, partBox(q)) > 0);
}
/** The part a part is attached to: the one it overlaps most (null: placed on its own). */
export function parentOf(p: FreePart, parts: FreePart[]): FreePart | null {
  const box = grow(partBox(p), reach(p));
  let best: FreePart | null = null, most = 0;
  for (const q of supportsOf(p, parts)) {
    const a = overlapArea(box, partBox(q));
    if (a > most) { most = a; best = q; }
  }
  return best;
}

/** Another top meets this top's back edge (a double-sided cluster's tops, back to back). */
export function backToBack(top: FreePart, parts: FreePart[]): boolean {
  const behind = toPlan(top, 0, -top.d / 2 - 1);
  return parts.some(q => q.id !== top.id && q.kind === 'top' && inside(behind, partBox(q)));
}

/** Where a part of this kind and size attaches to a top (or a name plate to a screen), in the parent's own
 *  frame, as the standard build puts it: screens, modesty panels and trays along the back edge (on the line
 *  between back-to-back tops), legs and end panels at the nearer end, a flip box near the back, a pedestal at
 *  the back on the right. `near`: the part as it is, to choose the nearer end or side. */
export function attachPoint(child: Pick<FreePart, 'kind' | 'w' | 'd' | 'h'> & Partial<Pick<FreePart, 'x' | 'y'>>, parent: FreePart, parts: FreePart[]):
  { x: number; y: number } | null {
  const { w, d } = parent, shared = parent.kind === 'top' && backToBack(parent, parts), back = -d / 2;
  // The nearer end (or side) to where the child is now, in the parent's frame.
  const local = child.x === undefined || child.y === undefined ? { x: 1, y: 1 } : (() => {
    const a = -parent.rot * Math.PI / 180, cos = Math.round(Math.cos(a)), sin = Math.round(Math.sin(a));
    const dx = child.x! - parent.x, dy = child.y! - parent.y;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  })();
  const end = local.x < 0 ? -1 : 1;
  switch (child.kind) {
    case 'glass': case 'fabric': return { x: 0, y: shared ? back : back + child.d / 2 };
    case 'modesty': return { x: 0, y: shared ? back : back + 1 };
    case 'wireTray': return { x: 0, y: shared ? back : back + 8 };
    case 'flipbox': return { x: 0, y: back + 9 };
    case 'pedestal': return { x: w / 2 - 3 - child.w / 2, y: back + 3 + child.d / 2 };
    case 'b1Leg': case 'midLeg': return { x: end * (w / 2 - (child.kind === 'b1Leg' ? 7 : 0)), y: shared ? back : 0 };
    case 'endPanel': return { x: end * (w / 2 + child.w / 2), y: shared ? back : 0 };
    case 'namePlate': return { x: w / 2 - 20, y: (local.y < 0 ? -1 : 1) * Math.max(2.25, d / 2 + child.d / 2) };
    case 'top': return null;
  }
}

/** Parts that face a seat (a pedestal's drawers, a flip box's lid) turn with their top; the others are the
 *  same either way round and keep their turn while it lies along the parent's. */
const FACES_SEAT: PartKind[] = ['pedestal', 'flipbox'];
/** The part moved to its attachment point on the part it is attached to (null: nothing to attach to). */
export function alignToParent(p: FreePart, parts: FreePart[]): FreePart | null {
  const parent = parentOf(p, parts);
  if (!parent) return null;
  const at = attachPoint(p, parent, parts);
  if (!at) return null;
  const pos = toPlan(parent, at.x, at.y);
  const rot = FACES_SEAT.includes(p.kind) || (p.rot - parent.rot) % 180 !== 0 ? parent.rot : p.rot;
  return { ...p, x: r1(pos.x), y: r1(pos.y), rot };
}

/** Phase 6, the parts attached to a top following it when its size changes (the designer's Parts mode): screens,
 *  modesty panels and trays along it take its change of length, legs and end panels across it its change of depth
 *  (each within its kind's stretching limits, and only along the axes its kind stretches), and each is put back at
 *  its attachment point on the top. Parts that attach to something else, or stand on their own, are left as they are. */
export function followTops(prev: FreePart[], next: FreePart[]): FreePart[] {
  const before = new Map(prev.map(p => [p.id, p]));
  const resized = next.filter(t => {
    const p = before.get(t.id);
    return t.kind === 'top' && p && (Math.abs(p.w - t.w) > 0.001 || Math.abs(p.d - t.d) > 0.001);
  });
  if (!resized.length) return next;
  let out = next;
  for (const top of resized) {
    const old = before.get(top.id)!, dw = top.w - old.w, dd = top.d - old.d;
    const children = prev.filter(q => q.kind !== 'top' && parentOf(q, prev)?.id === top.id);
    for (const child of children) {
      const cur = out.find(q => q.id === child.id);
      if (!cur || cur.w !== child.w || cur.d !== child.d) continue;              // changed by this edit itself
      const parallel = (child.rot - top.rot) % 180 === 0;
      let sized: FreePart = { ...cur };
      const grow = (dim: 'w' | 'd', by: number) => {
        if (!by || !STRETCH[child.kind].includes(dim)) return;
        const [lo, hi] = STRETCH_LIMITS[dim];
        sized = { ...sized, [dim]: r1(Math.min(hi, Math.max(lo, sized[dim] + by))) };
      };
      if (['glass', 'fabric', 'modesty', 'wireTray'].includes(child.kind)) grow(parallel ? 'w' : 'd', parallel ? dw : dd);
      if (['endPanel', 'b1Leg', 'midLeg'].includes(child.kind)) grow(parallel ? 'd' : 'w', parallel ? dd : dw);
      const list = out.map(q => q.id === sized.id ? sized : q);
      const at = attachPoint(sized, top, list);
      if (at) { const pos = toPlan(top, at.x, at.y); sized = { ...sized, x: r1(pos.x), y: r1(pos.y) }; }
      out = out.map(q => q.id === sized.id ? sized : q);
    }
  }
  return out;
}

// ---- The assembly as a tree ----

export interface AssemblyEntry { part: FreePart; parent: FreePart | null }
export interface AssemblyBranch { group: AssemblyGroup; entries: AssemblyEntry[] }
/** The parts by what they do (work surfaces, frame, screens and panels, storage, cable management,
 *  accessories), each with the part it is attached to. */
export function assemblyTree(parts: FreePart[]): AssemblyBranch[] {
  return GROUP_ORDER.map(group => ({
    group,
    entries: parts.filter(p => ATTACH[p.kind].group === group).map(part => ({ part, parent: parentOf(part, parts) })),
  })).filter(b => b.entries.length);
}

// ---- Checks ----

export type IssueCode = 'unattached' | 'longer-than-run' | 'too-tall' | 'outside-zone' | 'tops-overlap' | 'unsupported-end'
  | 'mounting' | 'connection' | 'not-listed' | 'archived' | 'missing';
export interface Issue { id: string; level: 'error' | 'warn' | 'info'; code: IssueCode; data?: Record<string, string | number> }
const LEVEL: Record<IssueCode, Issue['level']> = {
  'longer-than-run': 'error', 'too-tall': 'error', 'tops-overlap': 'error', mounting: 'error', connection: 'error', 'not-listed': 'error',
  'outside-zone': 'warn', 'unsupported-end': 'warn', missing: 'warn', unattached: 'info', archived: 'info',
};
const mm = (cm: number) => Math.round(cm * 10);
/** Room under a standard top for a pedestal (cm); a layout's own is underTop(parts). */
export const UNDER_TOP = TOP_H - TOP_T - 1;
export const underTop = (parts: FreePart[]) => surfaceHeight(parts) - TOP_T - 1;

/** What is wrong with an assembly, or worth knowing, part by part. Only clear cases are errors; a part placed
 *  on its own, or a component without compatibility information, is placed by hand and not validated.
 *  catalogue: the parts database is loaded (a component it does not have is then missing). */
export function checkAssembly(parts: FreePart[], catalogue = true): Issue[] {
  const out: Issue[] = [];
  const add = (p: FreePart, code: IssueCode, data?: Issue['data']) => out.push({ id: p.id, level: LEVEL[code], code, ...(data ? { data } : {}) });
  const tops = parts.filter(p => p.kind === 'top');
  for (const p of parts) {
    const info = partInfo(p.partId);
    if (p.partId && catalogue && !PARTS[p.partId]) add(p, 'missing', { part: p.partId });
    else if (p.partId && PARTS[p.partId]?.status === 'archived') add(p, 'archived');
    if (info?.mounting && info.mounting !== ATTACH[p.kind].mounting) add(p, 'mounting', { has: info.mounting, needs: ATTACH[p.kind].mounting });
    const parent = parentOf(p, parts);
    if (ATTACH[p.kind].parents.length && !parent) { add(p, 'unattached'); continue; }
    if (parent && p.partId && parent.partId) {
      // An explicit list of compatible components speaks for the kinds it names: a screen that lists the tops
      // it fits says nothing about name plates.
      const mine = info?.fitsWith ?? [], theirs = partInfo(parent.partId)?.fitsWith ?? [];
      const binds = (list: string[], kind: PartKind) => list.some(id => PIECES[kind].some(q => q.part === id));
      const listed = mine.includes(parent.partId) || theirs.includes(p.partId);
      if ((binds(mine, parent.kind) || binds(theirs, p.kind)) && !listed) add(p, 'not-listed', { parent: parent.partId });
    }
    switch (p.kind) {
      case 'glass': case 'fabric': case 'modesty': case 'wireTray': {
        // Along the tops it attaches to: no longer than their run.
        const along = alongX(p), supports = supportsOf(p, parts).filter(q => q.kind === 'top');
        if (!supports.length) break;
        const lo = Math.min(...supports.map(q => along ? partBox(q).x : partBox(q).y));
        const hi = Math.max(...supports.map(q => along ? partBox(q).x + partBox(q).w : partBox(q).y + partBox(q).h));
        if (p.w > hi - lo + 2) add(p, 'longer-than-run', { length: mm(p.w), run: mm(hi - lo) });
        break;
      }
      case 'pedestal': {
        const room = underTop(parts);
        if (p.h > room) add(p, 'too-tall', { height: mm(p.h), room: mm(room) });
        if (parent && overlapArea(partBox(p), grow(partBox(parent), 2)) < partBox(p).w * partBox(p).h - 1) add(p, 'outside-zone');
        break;
      }
    }
  }
  for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length; j++) {
    const a = partBox(tops[i]), b = partBox(tops[j]);
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ox > 2 && oy > 2) add(tops[j], 'tops-overlap', { other: tops[i].id });
  }
  // Each end of a top carried by a leg, a mid leg or an end panel within 15 cm.
  const frame = parts.filter(p => p.kind === 'b1Leg' || p.kind === 'midLeg' || p.kind === 'endPanel');
  if (frame.length) for (const t of tops) {
    const box = partBox(t), along = alongX(t);
    const near = (at: number) => frame.some(f => {
      const fb = partBox(f), c = along ? fb.x + fb.w / 2 : fb.y + fb.h / 2;
      return Math.abs(c - at) <= 15 && overlapArea(grow(box, 2), fb) > 0;
    });
    const [lo, hi] = along ? [box.x, box.x + box.w] : [box.y, box.y + box.h];
    if (!near(lo) || !near(hi)) add(t, 'unsupported-end');
  }
  return out;
}

// ---- Replacing a component ----

/** The part as another component (a piece: part and standard size): same instance, place and turn; the
 *  edge its kind anchors (a top's back edge) stays where it was; identity (id, model version, SKU) of the new
 *  component as it is now. */
export function replacePart(p: FreePart, kind: PartKind, piece: Piece): FreePart {
  const { partId: _i, partVersion: _v, sku: _s, confirmed: _c, ...rest } = p;
  const next: FreePart = { ...rest, kind, w: piece.w, d: piece.d, h: piece.h, ...(PARTS[piece.part] ? { ...componentIdentity(piece.part), confirmed: true } : {}) };
  if (ATTACH[kind].anchor === 'back') {
    const c = toPlan(p, 0, (piece.d - p.d) / 2);
    next.x = r1(c.x); next.y = r1(c.y);
  }
  return next;
}

export interface Alternative {
  kind: PartKind; piece: Piece; part: FreePart;
  /** ok: its description says how it connects and mounts, and it fits; unchecked: it fits by size, but it has no
   *  compatibility information; incompatible: it would make the assembly invalid (reasons). */
  status: 'ok' | 'unchecked' | 'incompatible';
  reasons: Issue[];
  /** What changes: moved (its anchored edge kept), sizes. */
  moved: boolean;
}
/** Components that could take this part's place: the same kind (or the other privacy screen), active, other
 *  than what it is now; compatible ones first. */
export function alternativesFor(p: FreePart, parts: FreePart[], catalogue = true): Alternative[] {
  const group = KIND_GROUP[p.kind];
  const kinds = (Object.keys(PIECES) as PartKind[]).filter(k => k === p.kind || (group && KIND_GROUP[k] === group));
  const before = new Set(checkAssembly(parts, catalogue).map(i => `${i.id}|${i.code}`));
  const current = partInfo(p.partId);
  const out: Alternative[] = [];
  for (const kind of kinds) for (const piece of PIECES[kind]) {
    const part = PARTS[piece.part];
    if (!part || part.status === 'archived') continue;
    if (piece.part === p.partId && kind === p.kind && piece.w === p.w && piece.d === p.d && piece.h === p.h) continue;
    const next = replacePart(p, kind, piece);
    const after = parts.map(q => q.id === p.id ? next : q);
    const reasons = checkAssembly(after, catalogue).filter(i => i.level === 'error' && !before.has(`${i.id}|${i.code}`));
    const info = part.info;
    if (info?.connection && current?.connection && info.connection !== current.connection)
      reasons.push({ id: p.id, level: 'error', code: 'connection', data: { has: info.connection, needs: current.connection } });
    const described = !!(info?.connection || info?.mounting || info?.fitsWith?.length);
    out.push({ kind, piece, part: next, moved: next.x !== p.x || next.y !== p.y,
      status: reasons.length ? 'incompatible' : described ? 'ok' : 'unchecked', reasons });
  }
  const rank = { ok: 0, unchecked: 1, incompatible: 2 };
  return out.sort((a, b) => rank[a.status] - rank[b.status]);
}
