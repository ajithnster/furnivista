import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { roomContents, withPlanRooms, OPEN_AREA } from '../src/lib/utils/walkthroughTour';
import type { Floor } from '../src/lib/models/types';

const wall = (id: string, x1: number, y1: number, x2: number, y2: number) =>
  ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 15, height: 280 });
const chair = (id: string, x: number, y: number) =>
  ({ id, catalogId: 'office_chair', position: { x, y }, rotation: 0, width: 50, depth: 50, height: 90 });

function twoRooms(): Floor {
  return {
    id: 'f', name: 'F', level: 0, height: 280,
    walls: [wall('a', 0, 0, 800, 0), wall('b', 800, 0, 800, 400), wall('c', 800, 400, 0, 400), wall('d', 0, 400, 0, 0), wall('m', 400, 0, 400, 400)],
    rooms: [], doors: [], windows: [], stairs: [], columns: [],
    furniture: [chair('c1', 200, 200), chair('c2', 600, 200), chair('c3', 1200, 200)],
  } as unknown as Floor;
}

describe('walkthrough rooms follow the 2D plan', () => {
  it('finds rooms from the walls when none are saved', () => {
    const f = withPlanRooms(twoRooms());
    expect(f.rooms).toHaveLength(2);
    const c = roomContents(f);
    expect([...c.keys()].filter(k => k !== OPEN_AREA)).toHaveLength(2);
    expect(c.get(OPEN_AREA)?.chairs).toBe(1);
  });

  it('keeps saved names and gives unsaved rooms ids that do not change', () => {
    const base = twoRooms();
    const first = withPlanRooms(base), again = withPlanRooms(base);
    expect(first.rooms.map(r => r.id)).toEqual(again.rooms.map(r => r.id));
    const named = { ...base, rooms: [{ ...first.rooms[0], id: 'saved1', name: 'Board room' }] };
    const f = withPlanRooms(named);
    expect(f.rooms).toHaveLength(2);
    expect(f.rooms.find(r => r.id === 'saved1')?.name).toBe('Board room');
  });
});
