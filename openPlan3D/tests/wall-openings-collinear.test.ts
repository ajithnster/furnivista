import { describe, expect, it } from 'vitest';
import { buildWallSegments, openingsAlongWall } from '../src/lib/utils/wallProfiles';
import type { Door, Wall } from '../src/lib/models/types';

const wall = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
  ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 15, height: 280 } as Wall);
const door = (id: string, wallId: string, position: number, width = 100): Door =>
  ({ id, wallId, position, width, height: 210, type: 'opening', swingDirection: 'left' } as Door);
/** Spans (cm along the wall) where the wall reaches the floor, i.e. where nobody can walk through. */
const solidAtFloor = (w: Wall, walls: Wall[], doors: Door[]) => {
  const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
  return buildWallSegments(len, 280, 280, openingsAlongWall(w, walls, doors), [])
    .filter(s => s.bottomY === 0).map(s => [Math.round(s.offsetX - s.width / 2), Math.round(s.offsetX + s.width / 2)]);
};

describe('openings through walls drawn on the same line', () => {
  // The bottom wall of a real plan: one wall from x −348 to 101, and three more drawn over it later.
  const walls = [wall('base', -348, 300, 101, 300), wall('a', -252, 300, 1, 300), wall('b', 1, 300, -301, 300), wall('c', -301, 300, -54, 300)];
  const doorway = door('d1', 'b', 0.9); // centre x −271, 100 wide: −321 … −221

  it('cuts the doorway through every overlapping wall, not only its own', () => {
    for (const w of walls) {
      const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
      const blocked = solidAtFloor(w, walls, [doorway]).some(([l, r]) => {
        const xs = [l, r].map(d => w.start.x + (w.end.x - w.start.x) * d / len);
        return Math.max(...xs) > -321 + 1 && Math.min(...xs) < -221 - 1;
      });
      expect(blocked, `wall ${w.id} blocks the doorway`).toBe(false);
    }
  });

  it('leaves parallel walls apart from it, and perpendicular walls, alone', () => {
    const parallel = wall('p', -348, 330, 101, 330);
    const across = wall('x', -271, 300, -271, 0);
    expect(openingsAlongWall(parallel, [...walls, parallel], [doorway])).toEqual([]);
    expect(openingsAlongWall(across, [...walls, across], [doorway])).toEqual([]);
  });

  it('keeps an ordinary door on a single wall as it was', () => {
    const only = wall('w', 0, 0, 400, 0);
    const d = door('d', 'w', 0.5, 90);
    expect(openingsAlongWall(only, [only], [d])).toEqual([d]);
  });
});
