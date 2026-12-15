/**
 * A finished product from a manufacturer's drawing (DWG / DXF with top, front and side views): the boxes
 * the views show (cadFurniture `partBoxes`) are named as designer parts by their shape and height (a thin
 * slab at the top is a tabletop, posts on the floor are legs, a thin sheet hanging under the top is a
 * modesty panel…) and laid out at their places and sizes. Sizes the parts database lacks are then offered
 * as new parts when the product is saved (WorkstationSave), like a stretched part.
 *
 * A 3D drawing of solids (a DWG of the manufacturer's blocks: "Top S-750D1500W", "D-End leg", "beam -
 * 1500"…) gives its parts as boxes directly (`solidProducts`), each named by its block where the name says
 * what it is; a sheet with several workstations on it gives each one apart, to choose from.
 */
import type { PartBox, SolidBox } from '$lib/services/cadFurniture';
import { PARTS, PIECES, pieceOf, stretchedParts, type FreePart, type PartKind, type WorkstationConfig } from './workstationBom';

/** A part found in the drawing, in cm: its centre on the plan (x across, y towards the front, as the
 *  layout has it), its size across (sx) and deep (sy), and its foot and head (z0, z1). `unsure`: the shape
 *  fits no part well, so the kind is a guess to check. */
export interface FoundPart { kind: PartKind | null; x: number; y: number; sx: number; sy: number; z0: number; z1: number; unsure: boolean }

const POST = 12;          // a leg seen from above is at most this across (cm)

/** What a block's name says it is: a part kind, null for a piece that isn't a designer part (a frame beam,
 *  a screw: left out), or undefined when the name doesn't say (the shape decides). */
export function kindFromName(name: string): PartKind | null | undefined {
  const n = name.toLowerCase();
  if (!n) return undefined;
  if (/beam|rail|tie.?bar|bracket|screw|bolt|cleat|connector|clamp|grommet/.test(n)) return null;
  if (/pedestal|\bped\b|drawer/.test(n)) return 'pedestal';
  if (/modesty/.test(n)) return 'modesty';
  if (/glass/.test(n)) return 'glass';
  if (/screen|fabric|privacy|divider/.test(n)) return 'fabric';
  if (/tray|trough|wire|cable|basket/.test(n)) return 'wireTray';
  if (/flip/.test(n)) return 'flipbox';
  if (/name.?plate/.test(n)) return 'namePlate';
  if (/end.?panel|gable|side.?panel/.test(n)) return 'endPanel';
  if (/leg|frame|support|tower/.test(n)) return /end|single.?leg|\bs-|\bd-/.test(n) && !/tower|mid|share/.test(n) ? 'b1Leg' : 'midLeg';
  if (/top|table|desk|worktop|counter/.test(n)) return 'top';
  return undefined;
}

/** Name each box as a part. Boxes in metres, as the drawing gives them; a box with a `name` (its block's)
 *  is named by it where the name says what it is. */
export function findParts(boxes: (PartBox & { name?: string })[]): FoundPart[] {
  const cm = boxes.map(b => ({ x0: b.x0 * 100, x1: b.x1 * 100, y0: b.y0 * 100, y1: b.y1 * 100, z0: b.z0 * 100, z1: b.z1 * 100, named: kindFromName(b.name ?? '') }));
  if (!cm.length) return [];
  const floor = Math.min(...cm.map(b => b.z0));
  for (const b of cm) { b.z0 -= floor; b.z1 -= floor; }
  const cx = (Math.min(...cm.map(b => b.x0)) + Math.max(...cm.map(b => b.x1))) / 2;
  const cy = (Math.min(...cm.map(b => b.y0)) + Math.max(...cm.map(b => b.y1))) / 2;
  // The top view is drawn with its front at the bottom (the front view goes below it): +y on the layout.
  const part = (b: typeof cm[0], kind: PartKind | null, unsure = false): FoundPart => ({
    kind, unsure, x: (b.x0 + b.x1) / 2 - cx, y: cy - (b.y0 + b.y1) / 2, sx: b.x1 - b.x0, sy: b.y1 - b.y0, z0: b.z0, z1: b.z1,
  });
  const height = Math.max(...cm.map(b => b.z1));
  const isTop = (b: typeof cm[0]) => b.named === 'top' || (b.named === undefined && b.z1 - b.z0 <= 6 && b.x1 - b.x0 >= 30 && b.y1 - b.y0 >= 30 && b.z1 >= height * 0.5);
  const tops = cm.filter(isTop);
  const topZ = tops.length ? Math.max(...tops.map(b => b.z1)) : height;
  const out: FoundPart[] = tops.map(b => part(b, 'top'));
  const posts: typeof cm = [];
  for (const b of cm) {
    if (tops.includes(b)) continue;
    if (b.named !== undefined) { out.push(part(b, b.named)); continue; }
    const sx = b.x1 - b.x0, sy = b.y1 - b.y0, h = b.z1 - b.z0, thin = Math.min(sx, sy), long = Math.max(sx, sy);
    if (b.z0 >= topZ - 1) {                                   // on the top: screens and desk accessories
      if (thin <= 1.2) out.push(part(b, 'glass'));
      else if (h <= 3 && long <= 40) out.push(part(b, 'flipbox'));
      else if (h <= 12 && long <= 30) out.push(part(b, 'namePlate'));
      else out.push(part(b, 'fabric', thin > 4));
    } else if (b.z0 <= 2) {                                   // standing on the floor
      if (sx <= POST && sy <= POST && h >= 30) posts.push(b);
      else if (thin <= 4 && h >= 30) out.push(part(b, 'endPanel'));
      else if (thin <= POST && h >= 30) out.push(part(b, 'b1Leg'));
      else if (sx >= 30 && sx <= 70 && sy >= 30 && sy <= 70 && h <= 80) out.push(part(b, 'pedestal'));
      else out.push(part(b, 'pedestal', true));
    } else {                                                  // hanging under the top
      if (thin <= 4 && h >= 10) out.push(part(b, 'modesty'));
      else if (h <= 10 && thin >= 8) out.push(part(b, 'wireTray'));
      else if (h <= 16 && thin >= 15) out.push(part(b, 'wireTray', true));   // a deep tray, or a box: check it
      else out.push(part(b, 'modesty', true));         // a bar (a rail, or a panel drawn in one view only): check it
    }
  }
  // Legs come in pairs (a B1 leg is two legs on one frame): posts in line across the depth, else along it.
  const left = [...posts];
  while (left.length) {
    const a = left.shift()!, ax = (a.x0 + a.x1) / 2, ay = (a.y0 + a.y1) / 2;
    const inLine = (key: 'x' | 'y') => left.filter(b => Math.abs((key === 'x' ? (b.x0 + b.x1) / 2 - ax : (b.y0 + b.y1) / 2 - ay)) <= 2)
      .sort((p, q) => Math.abs((p.y0 + p.y1) / 2 - ay) + Math.abs((p.x0 + p.x1) / 2 - ax) - Math.abs((q.y0 + q.y1) / 2 - ay) - Math.abs((q.x0 + q.x1) / 2 - ax))[0];
    const mate = inLine('x') ?? inLine('y');
    if (mate) left.splice(left.indexOf(mate), 1);
    const b = mate ? { x0: Math.min(a.x0, mate.x0), x1: Math.max(a.x1, mate.x1), y0: Math.min(a.y0, mate.y0), y1: Math.max(a.y1, mate.y1),
      z0: Math.min(a.z0, mate.z0), z1: Math.max(a.z1, mate.z1), named: undefined } : a;
    out.push(part(b, 'b1Leg', !mate));
  }
  return out;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
/** The found parts as laid-out parts (left-out ones skipped). Each is turned so its length runs the way its
 *  kind's standard piece does; tops behind the middle face the back (a double-sided cluster). */
export function layoutParts(found: FoundPart[]): FreePart[] {
  const parts: FreePart[] = [];
  const tops = found.filter(f => f.kind === 'top').length;
  for (const f of found) {
    if (!f.kind) continue;
    const piece = PIECES[f.kind][0], along = piece.w >= piece.d, turned = along !== (f.sx >= f.sy);
    let rot: FreePart['rot'] = turned ? 90 : 0;
    if (f.kind === 'top' && tops > 1 && (turned ? f.x > 1 : f.y < -1)) rot = turned ? 270 : 180;
    parts.push({ id: `p${parts.length + 1}`, kind: f.kind, x: r1(f.x), y: r1(f.y),
      w: r1(turned ? f.sy : f.sx), d: r1(turned ? f.sx : f.sy), h: r1(f.z1 - f.z0), rot });
  }
  return parts;
}

/** Whether the parts database already has this part at this size (else saving offers it as a new part). */
export function inInventory(p: FreePart): boolean {
  if (p.kind === 'pedestal') return true;
  if (pieceOf(p).ratio === 1) return true;
  const s = stretchedParts({ parts: [p] } as WorkstationConfig)[0];
  return !s || !!PARTS[s.part.id];
}

// ---------------------------------------------------------------------------------------------
// A drawing of 3D solids
// ---------------------------------------------------------------------------------------------

const TOP_THICK = 0.025;                // a tabletop whose shape the drawing didn't keep (m)
/** One workstation of the drawing: its parts as named boxes (metres) and what to call it in the choice. */
export interface SolidProduct { boxes: (PartBox & { name: string })[]; width: number; depth: number; tops: number }

/** The tabletop's size from its block's name ("Top S-750D1500W": 750 deep, 1500 wide), in metres. */
export function topSizeFromName(name: string): { w: number; d: number } | null {
  const w = /(\d{3,4})\s*W(?![a-z])/i.exec(name), d = /(\d{3,4})\s*D(?![a-z])/i.exec(name);
  if (w && d) return { w: +w[1] / 1000, d: +d[1] / 1000 };
  const wxd = /(\d{3,4})\s*[x×]\s*(\d{3,4})/i.exec(name);
  return wxd ? { w: Math.max(+wxd[1], +wxd[2]) / 1000, d: Math.min(+wxd[1], +wxd[2]) / 1000 } : null;
}

const union = (list: PartBox[]): PartBox => ({
  x0: Math.min(...list.map(b => b.x0)), x1: Math.max(...list.map(b => b.x1)), y0: Math.min(...list.map(b => b.y0)),
  y1: Math.max(...list.map(b => b.y1)), z0: Math.min(...list.map(b => b.z0)), z1: Math.max(...list.map(b => b.z1)),
});
const GAP = 0.3;                        // parts closer than this (m) belong to the same workstation

/** The drawing's workstations, largest first: each copy of a block is one part (its solids together); a
 *  solid outside any named block is a part of its own. Wires, screws and other fittings are dropped. A
 *  tabletop the drawing kept only a point of is rebuilt from its block's name, lying on the frame under it. */
export function solidProducts(solids: SolidBox[]): SolidProduct[] {
  const groups = new Map<string, SolidBox[]>();
  for (const s of solids) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  // A wire (two sides under 6 mm) says nothing of a part's size; a part under 5 cm all round is a fitting.
  const sliver = (b: PartBox) => [b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0].filter(v => v < 0.006).length >= 2;
  const fitting = (b: PartBox) => Math.max(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0) < 0.05;
  const parts: (PartBox & { name: string; pending?: { z: number } })[] = [];
  for (const list of groups.values()) {
    const name = list[0].name, boxes = list.map(s => s.box).filter((b): b is PartBox => !!b && !sliver(b));
    const size = kindFromName(name) === 'top' ? topSizeFromName(name) : null;
    const at = list.find(s => !s.box && s.point);
    if (size && at?.point) {
      // Its width runs along its block's X: across the plan or up it.
      const along = Math.abs(at.axis.x) >= Math.abs(at.axis.y), sx = along ? size.w : size.d, sy = along ? size.d : size.w;
      const { x, y, z } = at.point;
      parts.push({ name, x0: x - sx / 2, x1: x + sx / 2, y0: y - sy / 2, y1: y + sy / 2, z0: z - TOP_THICK / 2, z1: z + TOP_THICK / 2, pending: { z } });
    } else if (boxes.length && !fitting(union(boxes))) parts.push({ name, ...union(boxes) });
  }
  // Workstations: parts that touch, or nearly.
  const near = (a: PartBox, b: PartBox) => a.x0 - GAP <= b.x1 && b.x0 - GAP <= a.x1 && a.y0 - GAP <= b.y1 && b.y0 - GAP <= a.y1;
  const root = parts.map((_, i) => i);
  const find = (i: number): number => root[i] === i ? i : (root[i] = find(root[i]));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (near(parts[i], parts[j])) root[find(i)] = find(j);
  const sets = new Map<number, typeof parts>();
  parts.forEach((p, i) => sets.set(find(i), [...(sets.get(find(i)) ?? []), p]));
  const products: SolidProduct[] = [];
  for (const set of sets.values()) {
    // A rebuilt tabletop lies on the frame under it (legs, beams: not the other tops), else round its point.
    const rebuilt = set.filter(p => p.pending);
    for (const p of rebuilt) {
      const under = set.filter(q => !q.pending && q.x0 < p.x1 && p.x0 < q.x1 && q.y0 < p.y1 && p.y0 < q.y1);
      if (under.length) { p.z0 = Math.max(...under.map(q => q.z1)); p.z1 = p.z0 + TOP_THICK; }
    }
    for (const p of rebuilt) delete p.pending;
    const tops = set.filter(p => kindFromName(p.name) === 'top'
      || (kindFromName(p.name) === undefined && p.z1 - p.z0 <= 0.06 && p.x1 - p.x0 >= 0.3 && p.y1 - p.y0 >= 0.3)).length;
    const all = union(set);
    if (!tops && set.length < 2) continue;               // a stray piece, not a workstation
    products.push({ boxes: set, width: all.x1 - all.x0, depth: all.y1 - all.y0, tops });
  }
  return products.sort((a, b) => b.boxes.length - a.boxes.length);
}

/** Is the drawing one of workstations, for the designer to read part by part, rather than one piece of
 *  furniture? 3D solids that make up a workstation with a tabletop (a manufacturer's blocks), or a drawing
 *  in views whose parts include a tabletop at desk height (65–80 cm: a chair's seat is lower). */
export function isWorkstationDrawing(model: { solids: SolidBox[]; kind: '2d' | '3d'; top: number; partBoxes(top: number): PartBox[] | null }): boolean {
  if (model.solids.length) return solidProducts(model.solids).some(p => p.tops > 0);
  if (model.kind !== '2d') return false;
  const boxes = model.partBoxes(model.top);
  return !!boxes && findParts(boxes).some(f => f.kind === 'top' && f.z1 >= 65 && f.z1 <= 80);
}
