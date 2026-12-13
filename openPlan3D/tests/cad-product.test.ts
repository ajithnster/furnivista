import { describe, expect, it } from 'vitest';
import { dxfToModel, type PartBox } from '$lib/services/cadFurniture';
import { findParts, inInventory, layoutParts } from '$lib/workstation/cadProduct';
import { freeSize, seatsOf } from '$lib/workstation/workstationGeometry';

// The desk sheet of cad-furniture.test.ts: top view, front elevation (with a modesty panel drawn in it
// only) and side elevation, in millimetres.
const dxf = (entities: string) => ['0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC',
  '0\nSECTION\n2\nENTITIES', entities, '0\nENDSEC\n0\nEOF'].join('\n');
const line = (a: number[], b: number[], layer = 'OBJECT') => `0\nLINE\n8\n${layer}\n10\n${a[0]}\n20\n${a[1]}\n30\n0\n11\n${b[0]}\n21\n${b[1]}\n31\n0`;
const r = (x0: number, y0: number, x1: number, y1: number) =>
  [line([x0, y0], [x1, y0]), line([x1, y0], [x1, y1]), line([x1, y1], [x0, y1]), line([x0, y1], [x0, y0])].join('\n');
const text = (x: number, y: number, t: string) => `0\nTEXT\n8\nNOTES\n10\n${x}\n20\n${y}\n30\n0\n40\n30\n1\n${t}`;
const desk = dxf([
  r(0, 0, 1200, 600), r(60, 60, 110, 110), r(60, 490, 110, 540), r(1090, 60, 1140, 110), r(1090, 490, 1140, 540),
  line([0, 720], [1200, 720], 'DIMS'),
  r(0, -325, 1200, -300), r(60, -1025, 110, -325), r(1090, -1025, 1140, -325), r(110, -700, 1090, -682),
  r(1500, 0, 2100, 25), r(1560, -700, 1610, 0), r(1990, -700, 2040, 0),
  text(0, 650, 'TOP VIEW - 1200 x 600'), text(0, -250, 'FRONT ELEVATION'), text(1500, 90, 'SIDE ELEVATION'),
].join('\n'));

describe('a finished product from a drawing', () => {
  it('names the desk drawing\'s parts: a tabletop, two leg pairs, and the modesty bars marked to check', () => {
    const m = dxfToModel(desk), found = findParts(m.partBoxes(m.top)!);
    const kinds = found.map(f => `${f.kind}${f.unsure ? '?' : ''}`).sort();
    expect(kinds).toEqual(['b1Leg', 'b1Leg', 'modesty?', 'modesty?', 'top']);
    const parts = layoutParts(found);
    const top = parts.find(p => p.kind === 'top')!;
    expect(top).toMatchObject({ x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0 });
    // Leg pairs run across the depth, 480 mm outside to outside: the sheet's B1 leg, already a part.
    const legs = parts.filter(p => p.kind === 'b1Leg');
    expect(legs.map(p => [p.x, p.w, p.d, p.h, p.rot])).toEqual([[-51.5, 5, 48, 70, 0], [51.5, 5, 48, 70, 0]]);
    expect(legs.every(inInventory)).toBe(true);
    expect(inInventory(top)).toBe(true);
    // The 980 mm modesty is not a size the sheet has: saving offers it as a new part.
    const modesty = parts.filter(p => p.kind === 'modesty');
    expect(modesty[0]).toMatchObject({ w: 98, rot: 0 });
    expect(inInventory(modesty[0])).toBe(false);
    expect(freeSize(parts)).toMatchObject({ width: 120, depth: 60 });
  });

  it('a part left out (kind null) is not laid out', () => {
    const m = dxfToModel(desk), found = findParts(m.partBoxes(m.top)!).map(f => f.unsure ? { ...f, kind: null } : f);
    expect(layoutParts(found).map(p => p.kind).sort()).toEqual(['b1Leg', 'b1Leg', 'top']);
  });

  it('a double-sided cluster: back tops face the back, screens on the top, end panels and a pedestal', () => {
    const mBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): PartBox =>
      ({ x0: x0 / 100, x1: x1 / 100, y0: y0 / 100, y1: y1 / 100, z0: z0 / 100, z1: z1 / 100 });
    const found = findParts([
      mBox(0, 120, 0, 60, 72.5, 75), mBox(0, 120, 60, 120, 72.5, 75),       // tops, front and back
      mBox(0, 120, 59.6, 60.4, 75, 110),                                    // glass screen between them
      mBox(-2.5, 0, 0, 120, 0, 75), mBox(120, 122.5, 0, 120, 0, 75),        // end panels
      mBox(70, 115, 5, 50, 0, 65),                                          // pedestal under the front top
    ]);
    expect(found.map(f => f.kind).sort()).toEqual(['endPanel', 'endPanel', 'glass', 'pedestal', 'top', 'top']);
    expect(found.every(f => !f.unsure)).toBe(true);
    const parts = layoutParts(found);
    const tops = parts.filter(p => p.kind === 'top').sort((a, b) => b.y - a.y);
    expect(tops.map(p => p.rot)).toEqual([0, 180]);                         // front (+y) faces front, back faces back
    expect(seatsOf(parts)).toHaveLength(2);
    expect(parts.find(p => p.kind === 'glass')).toMatchObject({ w: 120, rot: 0 });
    expect(parts.filter(p => p.kind === 'endPanel').map(p => [p.w, p.d, p.rot])).toEqual([[2.5, 120, 0], [2.5, 120, 0]]);
  });
});
