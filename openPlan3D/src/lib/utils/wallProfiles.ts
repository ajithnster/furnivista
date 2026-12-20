import { getWallStartHeight, getWallEndHeight, type Wall, type Door, type Window, type Point } from '$lib/models/types';

export interface WallOpening { left: number; right: number; bottom: number; top: number }
export interface WallSegment { width: number; bottomY: number; topYLeft: number; topYRight: number; offsetX: number }
const at = (length: number, start: number, end: number, x: number) => start + (end - start) * Math.max(0, Math.min(1, x / length));

/** Rectangular openings must fit under BOTH ends of their span, not just their
 * centre. Rendering is clipped; the stored opening dimensions are never changed.
 */
export function openingOnWall(length: number, start: number, end: number, position: number, width: number, bottom: number, height: number): WallOpening | null {
  if (![length, start, end, position, width, bottom, height].every(Number.isFinite) || length <= 0 || width <= 0 || height <= 0) return null;
  const left = Math.max(0, position * length - width / 2);
  const right = Math.min(length, position * length + width / 2);
  const top = Math.min(bottom + height, at(length, start, end, left), at(length, start, end, right));
  bottom = Math.max(0, bottom);
  return right > left && top > bottom ? { left, right, bottom, top } : null;
}

/** Subtract the union of all openings from a trapezoidal wall face. Splitting
 * at each opening edge handles overlaps and clipped end openings consistently.
 */
export function buildWallSegments(length: number, start: number, end: number, doors: Door[], windows: Window[]): WallSegment[] {
  if (![length, start, end].every(Number.isFinite) || length <= 0) return [];
  const openings = [
    ...doors.map(d => openingOnWall(length, start, end, d.position, d.width, 0, d.height ?? 210)),
    ...windows.map(w => openingOnWall(length, start, end, w.position, w.width, w.sillHeight ?? 90, w.height)),
  ].filter((o): o is WallOpening => o !== null);
  return segmentsAroundOpenings(length, start, end, openings);
}

function segmentsAroundOpenings(length: number, start: number, end: number, openings: WallOpening[]): WallSegment[] {
  const edges = [...new Set([0, length, ...openings.flatMap(o => [o.left, o.right])])].sort((a, b) => a - b);
  const result: WallSegment[] = [];
  for (let i = 1; i < edges.length; i++) {
    const left = edges[i - 1], right = edges[i];
    const hLeft = at(length, start, end, left), hRight = at(length, start, end, right);
    const holes = openings.filter(o => o.left < right && o.right > left).sort((a, b) => a.bottom - b.bottom);
    let bottom = 0;
    const append = (topLeft: number, topRight: number) => {
      if (Math.max(topLeft, topRight) > bottom) result.push({ width: right - left, offsetX: (left + right) / 2, bottomY: bottom, topYLeft: topLeft, topYRight: topRight });
    };
    for (const hole of holes) {
      if (hole.bottom > bottom) append(hole.bottom, hole.bottom);
      bottom = Math.max(bottom, hole.top);
    }
    append(hLeft, hRight);
  }
  return result;
}

/** Baseboards stand 1 cm proud of both wall faces. At the wall's own ends they also reach 1 cm
 * past it, and at openings they stop 0.5 cm short of the reveal, so no end face is coplanar with
 * a wall face. Joints between spans of a curved wall stay as they are. The cuts at openings come
 * first: a piece they use up (narrower than 0.5 cm next to one opening, or 1 cm between two) comes
 * out with no width, and callers skip it, rather than an end extension moving what is left of it
 * past the wall end. */
export function baseboardSegment(segment: { width: number; offsetX: number }, span: { from: number; length: number }, pathLength: number) {
  const left = span.from + segment.offsetX - segment.width / 2, right = left + segment.width;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const cutLeft = near(left, 0) || near(left, span.from) ? 0 : 0.5;
  const cutRight = near(right, pathLength) || near(right, span.from + span.length) ? 0 : 0.5;
  if (segment.width - cutLeft - cutRight <= 0) return { width: 0, offsetX: segment.offsetX };
  const l = near(left, 0) ? 1 : -cutLeft, r = near(right, pathLength) ? 1 : -cutRight;
  return { width: segment.width + l + r, offsetX: segment.offsetX + (r - l) / 2 };
}

/** Same quadratic parameterization for active and inactive curved walls. */
export function wallPathSpans(wall: Wall): { start: Point; end: Point; startHeight: number; endHeight: number }[] {
  const count = wall.curvePoint ? 16 : 1;
  const startH = getWallStartHeight(wall), endH = getWallEndHeight(wall);
  const point = (t: number): Point => wall.curvePoint ? {
    x: (1 - t) ** 2 * wall.start.x + 2 * (1 - t) * t * wall.curvePoint.x + t * t * wall.end.x,
    y: (1 - t) ** 2 * wall.start.y + 2 * (1 - t) * t * wall.curvePoint.y + t * t * wall.end.y,
  } : { x: wall.start.x + (wall.end.x - wall.start.x) * t, y: wall.start.y + (wall.end.y - wall.start.y) * t };
  return Array.from({ length: count }, (_, i) => ({ start: point(i / count), end: point((i + 1) / count), startHeight: startH + (endH - startH) * i / count, endHeight: startH + (endH - startH) * (i + 1) / count }));
}

/** Distances on the same faceted curve used by the viewer. Saved positions are
 * quadratic parameters, so they must be converted before applying physical widths.
 */
export function wallPathProfile(wall: Wall) {
  let length = 0;
  const spans = wallPathSpans(wall).map(span => {
    const from = length, size = Math.hypot(span.end.x - span.start.x, span.end.y - span.start.y);
    length += size;
    return { ...span, from, to: length, length: size };
  });
  const sample = (distance: number) => {
    const d = Math.max(0, Math.min(length, distance));
    const span = spans.find(s => s.length > 0 && d <= s.to) ?? spans[spans.length - 1];
    const t = span.length > 0 ? Math.max(0, Math.min(1, (d - span.from) / span.length)) : 0;
    return { point: { x: span.start.x + (span.end.x - span.start.x) * t,
      y: span.start.y + (span.end.y - span.start.y) * t }, height: span.startHeight + (span.endHeight - span.startHeight) * t };
  };
  return { length, spans, sample, distanceAt(position: number) {
    if (!Number.isFinite(position)) return NaN;
    const scaled = Math.max(0, Math.min(1, position)) * spans.length;
    const index = Math.min(spans.length - 1, Math.floor(scaled));
    return spans[index].from + (scaled - index) * spans[index].length;
  } };
}

export function pathOpening(path: ReturnType<typeof wallPathProfile>, center: number, width: number, bottom: number, height: number): WallOpening | null {
  if (![path.length, center, width, bottom, height].every(Number.isFinite) || path.length <= 0 || width <= 0 || height <= 0) return null;
  const left = Math.max(0, center - width / 2), right = Math.min(path.length, center + width / 2);
  const top = Math.min(bottom + height, path.sample(left).height, path.sample(right).height);
  bottom = Math.max(0, bottom);
  return right > left && top > bottom ? { left, right, bottom, top } : null;
}

/** Cut the union of the full openings before distributing them across curve
 * spans. A shared head height keeps a sloped aperture level across facet joins.
 */
export function wallProfileSpans(wall: Wall, doors: Door[], windows: Window[]) {
  const path = wallPathProfile(wall);
  const holes = [
    ...doors.map(d => pathOpening(path, path.distanceAt(d.position), d.width, 0, d.height ?? 210)),
    ...windows.map(w => pathOpening(path, path.distanceAt(w.position), w.width, w.sillHeight ?? 90, w.height)),
  ].filter((hole): hole is WallOpening => hole !== null);
  return path.spans.filter(span => span.length > 0).map(span => {
    const local: WallOpening[] = holes.flatMap(hole => {
      // Preserve exact span endpoints: converting through position/width can
      // round a full-span hole inward and leave a zero-width blocking face.
      const left = hole.left <= span.from ? 0 : hole.left - span.from;
      const right = hole.right >= span.to ? span.length : hole.right - span.from;
      const top = Math.min(hole.top, at(span.length, span.startHeight, span.endHeight, left), at(span.length, span.startHeight, span.endHeight, right));
      return right > left && top > hole.bottom ? [{ ...hole, left, right, top }] : [];
    });
    return { ...span, segments: segmentsAroundOpenings(span.length, span.startHeight, span.endHeight, local) };
  });
}

export function roomCeilingHeight(wallIds: string[], walls: Wall[]): number | undefined {
  const boundary = wallIds.map(id => walls.find(w => w.id === id));
  if (!boundary.length || boundary.some(w => !w)) return undefined;
  const height = getWallStartHeight(boundary[0]!);
  return height > 0 && boundary.every(w => Math.abs(getWallStartHeight(w!) - height) < 0.01 && Math.abs(getWallEndHeight(w!) - height) < 0.01) ? height : undefined;
}

/** Pose for the slightly open 3D door leaf, in world X/Z coordinates. */
/** How far hinged doors stand open in 3D (radians). Nearly fully open, so rooms read as connected in
 * views and walkthroughs; a little short of 90° so a leaf hinged near a corner clears the next wall. */
export const DOOR_OPEN_ANGLE = (85 * Math.PI) / 180;

export function doorPanelPose(wall: Wall, door: Door): { x: number; z: number; yaw: number } {
  const angle = Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
  const hingeSide = door.swingDirection === 'left' ? 1 : -1;
  const face = door.flipSide ? -1 : 1;
  const hinge = hingeSide * door.width / 2;
  return {
    x: wall.start.x + (wall.end.x - wall.start.x) * door.position + hinge * Math.cos(angle) - Math.sin(angle) * face * 2,
    z: wall.start.y + (wall.end.y - wall.start.y) * door.position + hinge * Math.sin(angle) + Math.cos(angle) * face * 2,
    yaw: angle + (hingeSide === 1 ? Math.PI : 0) - hingeSide * face * DOOR_OPEN_ANGLE,
  };
}

/** The doors (or windows) of `wall` plus those of every other straight wall lying on the same line and
 *  overlapping or touching it, re-expressed as positions along `wall`. A wall drawn over another (or a
 *  door wider than its own segment) then has the opening cut through every wall in that place, so a
 *  doorway is never blocked by a duplicate wall. Openings outside `wall` are clipped by openingOnWall. */
export function openingsAlongWall<T extends { wallId: string; position: number; width: number }>(wall: Wall, walls: readonly Wall[], items: readonly T[]): T[] {
  const own = items.filter(item => item.wallId === wall.id);
  if (wall.curvePoint) return own;
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return own;
  const ux = dx / length, uy = dy / length;
  const offLine = (x: number, y: number) => Math.abs((x - wall.start.x) * uy - (y - wall.start.y) * ux);
  const along = (x: number, y: number) => (x - wall.start.x) * ux + (y - wall.start.y) * uy;
  const result = [...own];
  for (const item of items) {
    if (item.wallId === wall.id) continue;
    const other = walls.find(w => w.id === item.wallId);
    if (!other || other.curvePoint) continue;
    const tolerance = Math.max(wall.thickness, other.thickness) / 2;
    if (offLine(other.start.x, other.start.y) > tolerance || offLine(other.end.x, other.end.y) > tolerance) continue;
    const cx = other.start.x + (other.end.x - other.start.x) * item.position;
    const cy = other.start.y + (other.end.y - other.start.y) * item.position;
    const centre = along(cx, cy);
    if (centre + item.width / 2 <= 0 || centre - item.width / 2 >= length) continue;
    result.push({ ...item, position: centre / length });
  }
  return result;
}

