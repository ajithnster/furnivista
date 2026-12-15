import { describe, expect, it } from 'vitest';
import type { Wall } from '$lib/models/types';
import { AISLE, CHAIR_ZONE, seatSides, snapWorkstation, type SnapRect } from '$lib/workstation/workstationSnap';

const wall = (x1: number, y1: number, x2: number, y2: number): Wall =>
  ({ id: 'w', start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 20, height: 280, color: '#fff' }) as Wall;
const desk = (x: number, y: number, rotation = 0, width = 450, depth = 150): SnapRect => ({ position: { x, y }, rotation, width, depth });
const double = { front: true, back: true }, single = { front: true, back: false };
const r = (n: number) => Math.round(n * 10) / 10;

describe('snapping a workstation on the plan', () => {
  it('joins a row end to end, lined up', () => {
    const s = snapWorkstation(desk(470, 20, 10), double, [desk(0, 0)], [])!;
    expect(s.kind).toBe('row');
    expect([r(s.position.x), r(s.position.y), s.rotation]).toEqual([450, 0, 0]);
  });

  it('starts the next row with a walkway between', () => {
    const s = snapWorkstation(desk(20, 330), double, [desk(0, 0)], [])!;
    expect(s.kind).toBe('aisle');
    expect([r(s.position.x), r(s.position.y)]).toEqual([0, 150 + AISLE]);     // middles lined up
    const free = snapWorkstation(desk(120, 330, 0, 300), double, [desk(0, 0)], [])!;
    expect(r(free.position.x)).toBe(120);                 // far from any line-up: stays where dropped along
  });

  it('puts a single-sided desk back to the wall, seats facing the room', () => {
    // A wall along y = 0 (room below, +y). Dropped facing the wall: turned round.
    const s = snapWorkstation(desk(300, 60, 180, 450, 75), single, [], [wall(0, 0, 1000, 0)])!;
    expect(s.kind).toBe('wall');
    expect([r(s.position.x), r(s.position.y), s.rotation]).toEqual([300, 10 + 37.5, 0]);
  });

  it('keeps a chair zone between a double-sided desk and the wall, or puts its end to it', () => {
    const side = snapWorkstation(desk(300, 160), double, [], [wall(0, 0, 1000, 0)])!;
    expect([r(side.position.y), side.gap]).toEqual([10 + CHAIR_ZONE + 75, CHAIR_ZONE]);
    const end = snapWorkstation(desk(220, 300, 90), double, [], [wall(0, 0, 1000, 0)], );
    expect(end).toBeNull();                               // end-on, too far from the wall
    const near = snapWorkstation(desk(300, 250, 90), double, [], [wall(0, 0, 1000, 0)])!;
    expect([r(near.position.y), near.rotation % 180]).toEqual([10 + 225, 90]);
  });

  it('prefers a lined-up next row to a nearer unaligned one', () => {
    // Two in a row at x 0 and 450; dropped below, 20 cm right of the first's middle.
    const s = snapWorkstation(desk(20, 330), double, [desk(0, 0), desk(450, 0)], [])!;
    expect([r(s.position.x), r(s.position.y)]).toEqual([0, 150 + AISLE]);
  });

  it('does not snap onto another workstation, and lets go out of reach', () => {
    expect(snapWorkstation(desk(2000, 2000), double, [desk(0, 0)], [wall(0, -500, 1000, -500)])).toBeNull();
  });

  it('reads the seated sides of a build', () => {
    expect(seatSides({ sides: 'double' })).toEqual({ front: true, back: true });
    expect(seatSides({ sides: 'single' })).toEqual({ front: true, back: false });
    const top = (rot: 0 | 180, y: number) => ({ id: 't', kind: 'top' as const, x: 0, y, w: 150, d: 75, h: 2.5, rot });
    expect(seatSides({ sides: 'double', parts: [top(0, 37.5)] })).toEqual({ front: true, back: false });
    expect(seatSides({ sides: 'single', parts: [top(0, 37.5), top(180, -37.5)] })).toEqual({ front: true, back: true });
  });
});
