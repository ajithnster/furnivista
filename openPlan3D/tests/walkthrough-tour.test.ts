import { describe, expect, it } from 'vitest';
import type { Door, Floor, FurnitureItem, Wall } from '$lib/models/types';
import { detectRooms } from '$lib/utils/roomDetection';
import { checkTour, cleanName, EYE, findEntrance, inPolygon, OPEN_AREA, planTour, roomContents, roomOutline, shotKind, tourPoses, WalkGrid } from '$lib/utils/walkthroughTour';

const wall = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
  ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 15, height: 280, color: '#fff' }) as Wall;
const door = (id: string, wallId: string, position: number, width = 90, type: Door['type'] = 'single'): Door =>
  ({ id, wallId, position, width, height: 210, type, swingDirection: 'left', flipSide: false }) as Door;

/** Two rooms side by side (0–500 and 500–1000 by 0–600): the way in is in the front of the left one, and a
 *  door in the wall between leads to the right one. */
function office(extra: Partial<Floor> = {}): Floor {
  const walls = [
    wall('n1', 0, 0, 500, 0), wall('n2', 500, 0, 1000, 0), wall('e', 1000, 0, 1000, 600),
    wall('s2', 1000, 600, 500, 600), wall('s1', 500, 600, 0, 600), wall('w', 0, 600, 0, 0), wall('mid', 500, 0, 500, 600),
  ];
  const rooms = detectRooms(walls).map((r, i) => ({ ...r, name: i === 0 ? 'A' : 'B' }));
  return {
    id: 'f', name: 'Ground', level: 0, walls, rooms,
    doors: [door('front', 's1', 0.5, 100), door('inner', 'mid', 0.5)],
    windows: [], furniture: [], stairs: [], columns: [], guides: [], measurements: [], annotations: [], textAnnotations: [], groups: [],
    ...extra,
  } as Floor;
}
const roomAt = (f: Floor, x: number, y: number) => f.rooms.find(r => inPolygon({ x, y }, roomOutline(r, f)))!;

describe('walkthrough tour', () => {
  it('finds the way in: the door with the outside on one side', () => {
    const f = office();
    const e = findEntrance(f)!;
    expect(e.doorId).toBe('front');
    expect(e.outside.y).toBeGreaterThan(600);   // in front of the building
    expect(e.inside.y).toBeLessThan(600);
  });

  it('starts outside the entrance and walks through the door into each chosen room', () => {
    const f = office();
    const a = roomAt(f, 250, 300), b = roomAt(f, 750, 300);
    const plan = planTour(f, [b.id, a.id]);
    expect(plan.unreachable).toEqual([]);
    expect(plan.stops.map(s => s.name)).toEqual(['A', 'B']);   // nearest first
    expect(plan.path[0].y).toBeGreaterThan(600);
    // Through the front door (near x 250) and the inner door (near y 300), never through a wall.
    const crossFront = plan.path.find((p, i) => i && plan.path[i - 1].y > 600 && p.y <= 600)!;
    expect(Math.abs(crossFront.x - 250)).toBeLessThan(40);
    const crossMid = plan.path.find((p, i) => i && plan.path[i - 1].x < 500 && p.x >= 500)!;
    expect(Math.abs(crossMid.y - 300)).toBeLessThan(40);
    expect(inPolygon(plan.stops[1].at, roomOutline(b, f))).toBe(true);
  });

  it('visits only the rooms chosen', () => {
    const f = office();
    const a = roomAt(f, 250, 300);
    const plan = planTour(f, [a.id]);
    expect(plan.stops.map(s => s.name)).toEqual(['A']);
    expect(plan.path.every(p => p.x < 500)).toBe(true);
  });

  it('walks round furniture, keeping clear of it', () => {
    const desk = { id: 'd', catalogId: 'desk', position: { x: 250, y: 420 }, rotation: 0, width: 300, depth: 80, height: 75 } as unknown as FurnitureItem;
    const f = office({ furniture: [desk] });
    const sizeOf = () => ({ width: 300, depth: 80, height: 75 });
    const plan = planTour(f, [roomAt(f, 250, 300).id], sizeOf);
    expect(plan.stops).toHaveLength(1);
    for (const p of plan.path) {
      const inside = Math.abs(p.x - 250) < 150 && Math.abs(p.y - 420) < 40;
      expect(inside).toBe(false);
    }
    const g = new WalkGrid(f, 2, sizeOf);
    expect(g.free(g.index({ x: 250, y: 420 }))).toBe(false);
    expect(g.free(g.index({ x: 250, y: 200 }))).toBe(true);
  });

  it('in a furnished room, stands back from the furniture and faces it', () => {
    const desks = [100, 250, 400].map((x, i) => ({ id: `d${i}`, catalogId: 'desk', position: { x, y: 120 }, rotation: 0 }) as unknown as FurnitureItem);
    const f = office({ furniture: desks });
    const plan = planTour(f, [roomAt(f, 250, 300).id], () => ({ width: 120, depth: 60, height: 75 }));
    const stop = plan.stops[0];
    expect(stop.look!.x).toBeCloseTo(250); expect(stop.look!.y).toBeCloseTo(120);
    expect(stop.at.y).toBeGreaterThan(300);   // across the room from the desks, so they are all in view
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 4, overview: false });
    // At the stop (drifting in a little) the camera faces the desks (towards -y).
    const look = poses.filter(p => Math.hypot(p.x - stop.at.x, p.y - stop.at.y) < 80);
    expect(look.length).toBeGreaterThan(20);
    expect(look.some(p => Math.sin(p.yaw) < -0.95)).toBe(true);
  });

  it('still shows a room whose way in furniture closes, fading across rather than passing through it', () => {
    // A cabinet right across the inner door.
    const cab = { id: 'c', catalogId: 'cabinet', position: { x: 560, y: 300 }, rotation: 90 } as unknown as FurnitureItem;
    const f = office({ furniture: [cab] });
    const sizeOf = () => ({ width: 200, depth: 60, height: 120 });
    const plan = planTour(f, f.rooms.map(r => r.id), sizeOf);
    expect(plan.unreachable).toEqual([]);
    expect(plan.stops.map(s => !!s.cut)).toEqual([false, true]);
    expect(checkTour(tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 2 }), f, sizeOf).furnitureFrames).toBe(0);
  });

  it('frames: a hold outside, the walk, a shot of each room with its name, fades at the ends', () => {
    const f = office();
    const plan = planTour(f, f.rooms.map(r => r.id));
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 4, overview: false });
    expect(poses.length).toBeGreaterThan(100);
    expect(poses[0].fade).toBe(1);
    expect(poses[1].fade).toBeCloseTo(0.9);
    expect(poses[10].fade).toBe(0);
    expect(poses[poses.length - 1].fade).toBeGreaterThan(0.8);
    expect(poses[0].caption).toBeNull();
    // The first look is towards the building, at standing eye height.
    expect(Math.sin(poses[0].yaw)).toBeLessThan(-0.9);
    expect(poses.every(p => p.eye === EYE)).toBe(true);
    const names = new Set(poses.map(p => p.caption).filter(Boolean));
    expect([...names]).toEqual(['A', 'B']);
    // No jumps, no whip pans: at most ~ walking pace and 0.7 rad/s; the horizon level, a natural field of view.
    for (let i = 1; i < poses.length; i++) {
      expect(Math.hypot(poses[i].x - poses[i - 1].x, poses[i].y - poses[i - 1].y)).toBeLessThan(30);
      expect(Math.abs(Math.atan2(Math.sin(poses[i].yaw - poses[i - 1].yaw), Math.cos(poses[i].yaw - poses[i - 1].yaw)))).toBeLessThan(0.071);
    }
    expect(poses.every(p => p.fov >= 60 && p.fov <= 75 && Math.abs(p.pitch) < 0.2)).toBe(true);
  });

  it('opens on an aerial view with the title, cranes down outside the entrance, and closes with a title', () => {
    const f = office();
    const plan = planTour(f, f.rooms.map(r => r.id));
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 4 });
    expect(poses[0].eye).toBeGreaterThan(1000);
    expect(poses[0].pitch).toBeLessThan(-0.5);
    expect(poses.slice(0, 60).some(p => p.title?.kind === 'intro' && p.title.alpha > 0.9)).toBe(true);
    expect(poses.slice(-20).some(p => p.title?.kind === 'outro' && p.title.alpha > 0.9)).toBe(true);
    // Above the walls until outside the way in: nowhere lower over the building.
    for (const p of poses) if (p.eye > EYE + 1 && p.eye < 280 + 200) expect(p.y).toBeGreaterThan(600);
    // Then at eye height the rest of the way, the camera checked clear.
    const check = checkTour(poses, f);
    expect(check.furnitureFrames).toBe(0);
    expect(check.minWall).toBeGreaterThanOrEqual(20);
    expect(check.wallFrames).toBeLessThan(check.frames * 0.05);
  });

  it('films each kind of area its own way, reception first and the executive cabin last', () => {
    const piece = (id: string, catalogId: string, x: number, y: number) =>
      ({ id, catalogId, position: { x, y }, rotation: 0, width: 60, depth: 60, scale: { x: 1, y: 1, z: 1 } }) as FurnitureItem;
    const size = () => ({ width: 60, depth: 60, height: 75 });
    expect(shotKind('Reception', [], 1e6)).toBe('reception');
    expect(shotKind('MD Cabin', [], 1e5)).toBe('executive');
    expect(shotKind('Conference room', [], 1e6)).toBe('meeting');
    expect(shotKind('AI Lab', [], 1e6)).toBe('collaboration');
    expect(shotKind('', [piece('a', 'drawn_furniture', 0, 0), piece('b', 'drawn_furniture', 1, 0), piece('c', 'chair_spot', 2, 0)], Infinity)).toBe('collaboration');
    expect(shotKind('', ['a', 'b', 'c', 'd'].map((id, i) => piece(id, 'table_spot', i * 100, 0)), Infinity)).toBe('workstations');
    expect(shotKind('', [piece('t', 'meeting_table', 0, 0), ...[1, 2, 3, 4].map(i => piece(`c${i}`, 'chair_spot', i, 0))], 2e5, () => ({ width: 240, depth: 100, height: 75 }))).toBe('meeting');
    expect(shotKind('Room 4', [piece('d', 'desk', 0, 0), piece('c', 'chair', 0, 50)], 1.2e5, size)).toBe('cabin');
    // A plan with the executive room nearest the entrance: still filmed last.
    const f = office();
    const a = roomAt(f, 250, 300), b = roomAt(f, 750, 300);
    a.name = 'CEO'; b.name = 'Reception';
    const plan = planTour(f, [a.id, b.id]);
    expect(plan.stops.map(s => s.kind)).toEqual(['reception', 'executive']);
  });

  it('looks at what the area holds on the way in, not only where it walks', () => {
    const desks = [700, 850].map((x, i) => ({ id: `d${i}`, catalogId: 'desk', position: { x, y: 100 }, rotation: 0 }) as unknown as FurnitureItem);
    const f = office({ furniture: desks });
    const plan = planTour(f, [roomAt(f, 750, 300).id], () => ({ width: 120, depth: 60, height: 75 }));
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 2, overview: false });
    const end = poses.findIndex(p => Math.hypot(p.x - plan.stops[0].at.x, p.y - plan.stops[0].at.y) < 5);
    // Shortly before arriving, still moving, the camera already turns from the way it moves to the desks.
    const moving = poses.slice(0, end).filter((p, i, arr) => i > 0 && Math.hypot(p.x - arr[i - 1].x, p.y - arr[i - 1].y) > 2);
    const turned = moving.filter((p, i) => {
      if (!i) return false;
      const q = moving[i - 1], move = Math.atan2(p.y - q.y, p.x - q.x), toDesks = Math.atan2(100 - p.y, 775 - p.x);
      const off = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
      return off(p.yaw, move) > 0.3 && off(p.yaw, toDesks) < off(move, toDesks);
    });
    expect(turned.length).toBeGreaterThan(2);
  });

  it('with no outside door, starts in the first chosen room', () => {
    const f = office({ doors: [door('inner', 'mid', 0.5)] });
    const plan = planTour(f, f.rooms.map(r => r.id));
    expect(plan.entrance).toBeNull();
    expect(plan.stops).toHaveLength(2);
  });

  it('a room with no door is not left out: the video fades into it', () => {
    const f = office({ doors: [door('front', 's1', 0.5, 100)] });          // no door between A and B
    const a = roomAt(f, 250, 300), b = roomAt(f, 750, 300);
    const plan = planTour(f, [a.id, b.id]);
    expect(plan.unreachable).toEqual([]);
    expect(plan.stops.map(s => [s.name, !!s.cut])).toEqual([['A', false], ['B', true]]);
    expect(inPolygon(plan.stops[1].at, roomOutline(b, f))).toBe(true);
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 2 });
    // Somewhere the picture is black, with the camera in A just before and in B just after.
    const dark = poses.findIndex((p, i) => i > 30 && p.fade > 0.95);
    expect(dark).toBeGreaterThan(0);
    expect(poses.slice(0, dark - 2).filter(p => p.fade < 0.5).every(p => p.x < 500)).toBe(true);
    expect(poses.slice(dark + 2).filter(p => p.fade < 0.5 && p.eye < 300).every(p => p.x > 500)).toBe(true);
  });

  it('counts the chairs and tables in each room, a piece in the smaller room when rooms nest', () => {
    const f = office();
    const a = roomAt(f, 250, 300), b = roomAt(f, 750, 300);
    // A room drawn round both, as an imported plan often has.
    f.rooms.push({ ...a, id: 'whole', name: 'Whole', walls: ['n1', 'n2', 'e', 's2', 's1', 'w'] } as typeof a);
    const piece = (id: string, catalogId: string, x: number, y: number) =>
      ({ id, catalogId, position: { x, y }, rotation: 0, width: 60, depth: 60, scale: { x: 1, y: 1, z: 1 } }) as FurnitureItem;
    f.furniture = [piece('c1', 'chair_spot', 200, 200), piece('c2', 'rockworth_ergion_mid_back', 260, 200),
      piece('t1', 'table_spot', 230, 300), piece('m', 'meeting_table', 750, 300), piece('p', 'floor_plant', 900, 100)];
    const c = roomContents(f);
    expect(c.get(a.id)).toEqual({ chairs: 2, tables: 1 });
    expect(c.get(b.id)).toEqual({ chairs: 0, tables: 1 });
    expect(c.has('whole')).toBe(false);
  });

  it('furniture in no room is the open area: counted, and visited like a room', () => {
    const f = office();
    const a = roomAt(f, 250, 300), b = roomAt(f, 750, 300);
    f.rooms = f.rooms.filter(r => r.id === a.id);                          // B was never closed into a room
    const piece = (id: string, catalogId: string, x: number, y: number) =>
      ({ id, catalogId, position: { x, y }, rotation: 0, width: 60, depth: 60, scale: { x: 1, y: 1, z: 1 } }) as FurnitureItem;
    f.furniture = [piece('c1', 'chair_spot', 700, 200), piece('c2', 'chair_spot', 800, 200), piece('t', 'table_spot', 750, 300)];
    expect(roomContents(f).get(OPEN_AREA)).toEqual({ chairs: 2, tables: 1 });
    const plan = planTour(f, [OPEN_AREA], undefined, 'Open area');
    expect(plan.stops.map(s => s.name)).toEqual(['Open area']);
    expect(plan.stops[0].at.x).toBeGreaterThan(500);
    expect(b).toBeTruthy();
    const poses = tourPoses(plan, f, { speed: 100, fps: 10, lookAround: 2 });
    expect(poses.some(p => p.caption === 'Open area' && p.x > 500)).toBe(true);
  });

  it('shows a room name without the drawing sizes and seat counts', () => {
    expect(cleanName('Executive Dining-1 40 Seat 2129 SQ.FT')).toBe('Executive Dining-1');
    expect(cleanName('common area 7355 X 5650 / Work station 6250x885 no 20')).toBe('Common area');
    expect(cleanName('MEETING ROOM 2')).toBe('Meeting Room 2');
    expect(cleanName('Reception')).toBe('Reception');
  });
});
