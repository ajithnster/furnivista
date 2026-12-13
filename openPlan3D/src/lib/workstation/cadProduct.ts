/**
 * A finished product from a manufacturer's drawing (DWG / DXF with top, front and side views): the boxes
 * the views show (cadFurniture `partBoxes`) are named as designer parts by their shape and height (a thin
 * slab at the top is a tabletop, posts on the floor are legs, a thin sheet hanging under the top is a
 * modesty panel…) and laid out at their places and sizes. Sizes the parts database lacks are then offered
 * as new parts when the product is saved (WorkstationSave), like a stretched part.
 */
import type { PartBox } from '$lib/services/cadFurniture';
import { PARTS, PIECES, pieceOf, stretchedParts, type FreePart, type PartKind, type WorkstationConfig } from './workstationBom';

/** A part found in the drawing, in cm: its centre on the plan (x across, y towards the front, as the
 *  layout has it), its size across (sx) and deep (sy), and its foot and head (z0, z1). `unsure`: the shape
 *  fits no part well, so the kind is a guess to check. */
export interface FoundPart { kind: PartKind | null; x: number; y: number; sx: number; sy: number; z0: number; z1: number; unsure: boolean }

const POST = 12;          // a leg seen from above is at most this across (cm)

/** Name each box as a part. Boxes in metres, as the drawing gives them. */
export function findParts(boxes: PartBox[]): FoundPart[] {
  const cm = boxes.map(b => ({ x0: b.x0 * 100, x1: b.x1 * 100, y0: b.y0 * 100, y1: b.y1 * 100, z0: b.z0 * 100, z1: b.z1 * 100 }));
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
  const isTop = (b: typeof cm[0]) => b.z1 - b.z0 <= 6 && b.x1 - b.x0 >= 30 && b.y1 - b.y0 >= 30 && b.z1 >= height * 0.5;
  const tops = cm.filter(isTop);
  const topZ = tops.length ? Math.max(...tops.map(b => b.z1)) : height;
  const out: FoundPart[] = tops.map(b => part(b, 'top'));
  const posts: typeof cm = [];
  for (const b of cm) {
    if (tops.includes(b)) continue;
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
      z0: Math.min(a.z0, mate.z0), z1: Math.max(a.z1, mate.z1) } : a;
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
