import { describe, expect, it } from 'vitest';
import { ceilingPanels } from '$lib/utils/ceilingLights';

const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

describe('ceiling lights', () => {
  it('an even grid about 2.4 m apart, inside the room and clear of the walls', () => {
    const panels = ceilingPanels(rect(0, 0, 1200, 720));
    expect(panels).toHaveLength(5 * 3);
    expect(panels.map(p => Math.round(p.x)).filter((x, i, a) => a.indexOf(x) === i)).toEqual([120, 360, 600, 840, 1080]);
    expect(panels.map(p => Math.round(p.y)).filter((y, i, a) => a.indexOf(y) === i)).toEqual([120, 360, 600]);
    expect(panels.every(p => p.angle === 0 && p.size === 60)).toBe(true);
  });

  it('one panel in a small room; none in a cupboard', () => {
    expect(ceilingPanels(rect(0, 0, 250, 200))).toEqual([{ x: 125, y: 100, angle: 0, size: 60 }]);
    expect(ceilingPanels(rect(0, 0, 80, 80))).toEqual([]);
  });

  it('follows a turned room and skips a room inside it', () => {
    const a = Math.PI / 6, turn = (p: { x: number; y: number }) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
    const turned = ceilingPanels(rect(0, 0, 960, 480).map(turn));
    expect(turned).toHaveLength(4 * 2);
    expect(turned[0].angle).toBeCloseTo(a);
    const withHole = ceilingPanels(rect(0, 0, 960, 480), [rect(0, 0, 480, 480)]);
    expect(withHole.every(p => p.x > 480)).toBe(true);
    expect(withHole).toHaveLength(4);
  });

  it('L-shaped room: no panel over the missing corner', () => {
    const L = [{ x: 0, y: 0 }, { x: 960, y: 0 }, { x: 960, y: 480 }, { x: 480, y: 480 }, { x: 480, y: 960 }, { x: 0, y: 960 }];
    const panels = ceilingPanels(L);
    expect(panels.some(p => p.x > 480 && p.y > 480)).toBe(false);
    expect(panels.length).toBeGreaterThan(8);
  });
});
