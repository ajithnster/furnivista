import { describe, expect, it, vi } from 'vitest';
import type { Wall } from '$lib/models/types';

vi.mock('$env/dynamic/public', () => ({ env: {} }));
const { nameImportedRooms } = await import('$lib/services/planImageImport');

const wall = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
  ({ id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 15, height: 280, color: '#fff' }) as Wall;

/** An open office (0–1000 by 0–600) with a closed room drawn inside it (100–300 by 100–300). */
function plan() {
  const walls = [
    wall('n', 0, 0, 1000, 0), wall('e', 1000, 0, 1000, 600), wall('s', 1000, 600, 0, 600), wall('w', 0, 600, 0, 0),
    wall('in', 100, 100, 300, 100), wall('ie', 300, 100, 300, 300), wall('is', 300, 300, 100, 300), wall('iw', 100, 300, 100, 100),
  ];
  return { floors: [{ walls, rooms: [] as { name: string; area: number }[] }] };
}
const labels = [
  { x: 200, y: 200, name: 'Toilet', type: 'bathroom' },
  { x: 500, y: 100, name: 'Executive Dining', type: 'other' },
  { x: 700, y: 400, name: 'Pantry', type: 'other' },
  { x: 900, y: 500, name: 'Lobby', type: 'other' },
];
const names = (p: ReturnType<typeof plan>) => p.floors[0].rooms.map(r => r.name).sort();

describe('imported room names', () => {
  it('an office drawing: the open floor round other spaces is an open area, the room within keeps its label', () => {
    const p = plan();
    nameImportedRooms(p, labels, true);
    expect(names(p)).toEqual(['Open area', 'Toilet']);
  });

  it('one label in the open floor still names it', () => {
    const p = plan();
    nameImportedRooms(p, labels.slice(0, 2), true);
    expect(names(p)).toEqual(['Executive Dining', 'Toilet']);
  });

  it('a house plan keeps its first label', () => {
    const p = plan();
    nameImportedRooms(p, labels);
    expect(names(p)).toEqual(['Executive Dining', 'Toilet']);
  });
});
