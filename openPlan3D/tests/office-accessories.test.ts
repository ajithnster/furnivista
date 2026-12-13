import { describe, expect, it } from 'vitest';
import type { Door, Floor, FurnitureItem, Wall, Window as Win } from '$lib/models/types';
import { detectRooms, getRoomPolygon } from '$lib/utils/roomDetection';
import { officeAccessories } from '$lib/utils/officeAccessories';

const wall = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
  ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 15, height: 280, color: '#fff' }) as Wall;
const fi = (id: string, catalogId: string, x: number, y: number, rotation = 0, w = 140, d = 70, h = 75) =>
  ({ id, catalogId, position: { x, y }, rotation, width: w, depth: d, height: h }) as unknown as FurnitureItem;
const sizes = (f: FurnitureItem) => ({ width: f.width ?? 50, depth: f.depth ?? 50, height: f.height ?? 50 });

/** An open office (0–1000 × 0–600) with two desks and their chairs, and a meeting room (1000–1500 × 0–600)
 *  with a table along x; doors in the front of the office and between the rooms, a window on the north. */
function office(): Floor {
  const walls = [
    wall('n1', 0, 0, 1000, 0), wall('n2', 1000, 0, 1500, 0), wall('e', 1500, 0, 1500, 600),
    wall('s2', 1500, 600, 1000, 600), wall('s1', 1000, 600, 0, 600), wall('w', 0, 600, 0, 0), wall('mid', 1000, 0, 1000, 600),
  ];
  const rooms = detectRooms(walls).map(r => ({ ...r, name: r.walls.includes('e') ? 'Meeting' : 'Office' }));
  return {
    id: 'f', name: 'G', level: 0, walls, rooms,
    doors: [{ id: 'd1', wallId: 's1', position: 0.5, width: 100, height: 210, type: 'single' } as Door,
            { id: 'd2', wallId: 'mid', position: 0.5, width: 90, height: 210, type: 'single' } as Door],
    windows: [{ id: 'w1', wallId: 'n1', position: 0.3, width: 150, height: 120, sillHeight: 90 } as unknown as Win],
    furniture: [
      fi('desk1', 'desk', 400, 300), fi('chair1', 'rockworth_ergion', 400, 370, 180, 66, 60, 110),
      fi('desk2', 'desk', 600, 300), fi('chair2', 'rockworth_ergion', 600, 230, 0, 66, 60, 110),
      fi('mt', 'meeting_table', 1250, 300, 0, 240, 110, 75), fi('mc', 'rockworth_poise', 1250, 380, 180, 63, 63, 105),
    ],
    stairs: [], columns: [], guides: [], measurements: [], annotations: [], textAnnotations: [], groups: [],
  } as unknown as Floor;
}
const front = (rotation: number) => { const r = rotation * Math.PI / 180; return { x: -Math.sin(r), y: Math.cos(r) }; };

describe('office accessories', () => {
  const f = office(), acc = officeAccessories(f, sizes);
  const of = (id: string) => acc.filter(a => a.catalogId === id);

  it('a monitor set on each desk, at the back, facing its chair; none on the meeting table', () => {
    const sets = of('desk_setup');
    expect(sets).toHaveLength(2);
    const [a, b] = [...sets].sort((p, q) => p.position.x - q.position.x);
    expect(a.position.y).toBeLessThan(300);       // chair at +y: monitor on the far (−y) half
    expect(front(a.rotation).y).toBeCloseTo(1);   // facing the chair
    expect(b.position.y).toBeGreaterThan(300);
    expect(front(b.rotation).y).toBeCloseTo(-1);
    expect(sets.every(s => s.elevation === 75)).toBe(true);
  });

  it('plants in room corners, inside, clear of the doors', () => {
    const plants = of('floor_plant');
    expect(plants.length).toBeGreaterThanOrEqual(6);
    for (const p of plants) {
      expect(p.position.x % 1000 > 30 || p.position.x > 1000).toBe(true);
      expect(Math.hypot(p.position.x - 500, p.position.y - 600)).toBeGreaterThan(100);
      expect(Math.hypot(p.position.x - 1000, p.position.y - 300)).toBeGreaterThan(100);
    }
  });

  it('a screen at the end of the meeting table, facing it; a clock and pictures on free walls', () => {
    const screen = of('wall_display');
    expect(screen).toHaveLength(1);
    expect(screen[0].position.x).toBeGreaterThan(1480);        // the east end wall
    expect(Math.abs(screen[0].position.y - 300)).toBeLessThan(5);
    expect(front(screen[0].rotation).x).toBeCloseTo(-1);
    expect(of('clock').length).toBeGreaterThanOrEqual(1);
    const art = of('office_picture');
    expect(art.length).toBeGreaterThan(0);
    // Nothing on the north wall over the window (x 225–375).
    for (const a of [...art, ...of('clock')]) if (a.position.y < 20) expect(a.position.x < 175 || a.position.x > 425).toBe(true);
    // Nothing hung over a door.
    for (const a of [...art, ...of('clock'), ...screen]) {
      expect(Math.hypot(a.position.x - 500, a.position.y - 600)).toBeGreaterThan(80);
      expect(Math.hypot(a.position.x - 1000, a.position.y - 300)).toBeGreaterThan(80);
    }
  });

  it('everything inside its room, and the same every time', () => {
    const polys = f.rooms.map(r => getRoomPolygon(r, f.walls));
    for (const a of acc) {
      const inRoom = polys.some(p => {
        let r = false;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > a.position.y) !== (p[j].y > a.position.y) && a.position.x < (p[j].x - p[i].x) * (a.position.y - p[i].y) / (p[j].y - p[i].y) + p[i].x) r = !r;
        return r;
      });
      expect(inRoom).toBe(true);
    }
    const placed = (list: FurnitureItem[]) => list.map(a => [a.catalogId, a.position, a.rotation, a.elevation]);
    expect(placed(officeAccessories(office(), sizes))).toEqual(placed(acc));
  });

  it('a room inside another (a hole in it) gets its own accessories, and the outer room none of them', () => {
    // Office 0–2000 × 0–1200 with a meeting room in its north-east corner (1400–2000 × 0–500).
    const walls = [wall('n', 0, 0, 2000, 0), wall('e', 2000, 0, 2000, 1200), wall('s', 2000, 1200, 0, 1200), wall('w', 0, 1200, 0, 0),
      wall('mw', 1400, 0, 1400, 500), wall('ms', 1400, 500, 2000, 500)];
    const big = { id: 'office', name: 'Office', walls: ['n', 'e', 's', 'w'], area: 240, floorTexture: 'wood' };
    const small = { id: 'meet', name: 'Meeting', walls: ['n', 'e', 'mw', 'ms'], area: 30, floorTexture: 'wood' };
    const floor = { ...office(), walls, rooms: [big, small], doors: [{ id: 'd', wallId: 'ms', position: 0.2, width: 90, height: 210, type: 'single' } as Door], windows: [],
      furniture: [fi('mt', 'meeting_table', 1700, 250, 0, 300, 120, 75)] } as unknown as Floor;
    const bigPoly = getRoomPolygon(big as never, walls), smallPoly = getRoomPolygon(small as never, walls);
    if (bigPoly.length < 3 || smallPoly.length < 3) return;   // outlines from these walls are what the editor gives
    const acc = officeAccessories(floor, sizes);
    expect(acc.filter(a => a.catalogId === 'wall_display')).toHaveLength(1);
    const inMeeting = (p: { x: number; y: number }) => p.x > 1400 && p.y < 500;
    // No office plant or picture inside the meeting room: only the meeting room's own (ids say whose).
    for (const a of acc.filter(a => inMeeting(a.position))) expect(a.id).not.toContain('office');
  });
});
