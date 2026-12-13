/**
 * Recessed LED ceiling panels for a room, laid out as offices usually have them: 600 × 600 mm panels on an even
 * grid about 2.4 m apart, lined up with the room's longest wall, kept clear of the walls, none over a room inside
 * this one (a hole). The 3D view draws them under each room's ceiling.
 */
import type { Point } from '$lib/models/types';

export interface CeilingPanel { x: number; y: number; /** Radians, the grid's turn on the plan. */ angle: number; size: number }

export const PANEL_SIZE = 60;      // cm
const SPACING = 240;               // cm between panel centres
const WALL_CLEAR = 45;             // cm from a panel's centre to the nearest wall, at least

function inside(p: Point, poly: Point[]): boolean {
  let inPoly = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inPoly = !inPoly;
  }
  return inPoly;
}
function edgeDistance(p: Point, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i], dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** The panels of a room with this outline (cm), less any holes. */
export function ceilingPanels(poly: Point[], holes: Point[][] = []): CeilingPanel[] {
  if (poly.length < 3) return [];
  // The grid follows the longest wall.
  let angle = 0, longest = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const len = Math.hypot(poly[i].x - poly[j].x, poly[i].y - poly[j].y);
    if (len > longest + 1e-6) { longest = len; angle = Math.atan2(poly[i].y - poly[j].y, poly[i].x - poly[j].x); }
  }
  angle = ((angle % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);   // a quarter turn is the same grid
  if (angle > Math.PI / 4) angle -= Math.PI / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const toGrid = (p: Point) => ({ x: p.x * cos + p.y * sin, y: -p.x * sin + p.y * cos });
  const toPlan = (p: Point) => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos });
  const local = poly.map(toGrid);
  const x0 = Math.min(...local.map(p => p.x)), x1 = Math.max(...local.map(p => p.x));
  const y0 = Math.min(...local.map(p => p.y)), y1 = Math.max(...local.map(p => p.y));
  const nx = Math.max(1, Math.round((x1 - x0) / SPACING)), ny = Math.max(1, Math.round((y1 - y0) / SPACING));
  const half = PANEL_SIZE / 2, out: CeilingPanel[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = toPlan({ x: x0 + (x1 - x0) * (i + 0.5) / nx, y: y0 + (y1 - y0) * (j + 0.5) / ny });
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => toPlan({ x: toGrid(c).x + a * half, y: toGrid(c).y + b * half }));
    if (!inside(c, poly) || corners.some(k => !inside(k, poly)) || edgeDistance(c, poly) < WALL_CLEAR) continue;
    if (holes.some(h => h.length > 2 && (inside(c, h) || corners.some(k => inside(k, h)) || edgeDistance(c, h) < WALL_CLEAR))) continue;
    out.push({ x: c.x, y: c.y, angle, size: PANEL_SIZE });
  }
  return out;
}
