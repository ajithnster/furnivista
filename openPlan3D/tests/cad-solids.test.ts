import { describe, expect, it } from 'vitest';
import { dxfToModel } from '$lib/services/cadFurniture';
import { findParts, isWorkstationDrawing, kindFromName, solidProducts, topSizeFromName } from '$lib/workstation/cadProduct';

/** A DXF as the server's DWG converter writes it: 3D solids with their outline as extended data. */
const g = (...pairs: (string | number)[]) => pairs.join('\n');
const solid = (outline: string) => g(0, '3DSOLID', 8, 'RW', 1001, 'OFFICEIN', 1000, outline);
const block = (name: string, ...ents: string[]) => g(0, 'BLOCK', 2, name, 10, 0, 20, 0, 30, 0, ...ents, 0, 'ENDBLK');
const insert = (name: string, x: number, y: number, rot = 0) => g(0, 'INSERT', 2, name, 10, x, 20, y, 30, 0, 50, rot);
function drawing(offset: number) {
  return [insert('Top S-750D1500W 01', offset, 0), insert('S-End leg 4-10i', offset, 0), insert('S-End leg 4-10i', offset + 1404, 0),
    insert('beam - 1500', offset, 0)];
}
const dxf = g(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC',
  0, 'SECTION', 2, 'BLOCKS',
  // The tabletop's shape wasn't kept: only a point near its middle (and a small cable flap with a box).
  block('Top S-750D1500W 01', solid('PT 750 375 740'), solid('BOX 150 580 728 546 696 743')),
  block('S-End leg 4-10i', solid('BOX 0 0 13 40 40 38'), solid('BOX 0 706 13 40 746 38'), solid('BOX 20 0 700 96 746 745'), solid('BOX 0 0 0 1 1 1')),
  block('beam - 1500', solid('BOX 58 240 675 1439 274 745')),
  0, 'ENDSEC',
  0, 'SECTION', 2, 'ENTITIES', ...drawing(0), ...drawing(10000), insert('Top S-750D1500W 01', 10000, 3000), 0, 'ENDSEC', 0, 'EOF');

describe('workstations from a DWG of 3D solids', () => {
  it('reads the solids and their blocks, and builds a 3D model of boxes', () => {
    const model = dxfToModel(dxf);
    expect(model.kind).toBe('3d');
    expect(model.solidsSkipped).toBe(0);
    expect(model.solids.filter(s => s.name === 'S-End leg 4-10i')).toHaveLength(16);
    expect(model.solids[0].point).toEqual({ x: 0.75, y: 0.375, z: 0.74 });
  });

  it('reads a millimetre drawing whose units say inches (an inch template) in millimetres', () => {
    const model = dxfToModel(dxf.replace("'$INSUNITS'", '').replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n1'));
    expect(model.unit.name).toBe('millimetres');
    expect(model.unit.guessed).toBe(true);
    expect(Math.round(solidProducts(model.solids)[0].width * 1000)).toBe(1500);
    expect(dxfToModel(dxf).unit).toMatchObject({ name: 'millimetres', guessed: false });
  });

  it('tells a drawing of workstations (for the designer) from one piece of furniture', () => {
    expect(isWorkstationDrawing(dxfToModel(dxf))).toBe(true);
    // The same legs and beam with no tabletop: not a workstation.
    const noTops = dxf.replace(/0\nINSERT\n2\nTop S-750D1500W 01\n10\n[^\n]*\n20\n[^\n]*\n30\n0\n50\n0\n/g, '');
    expect(noTops).not.toContain('INSERT\n2\nTop S');
    expect(isWorkstationDrawing(dxfToModel(noTops))).toBe(false);
  });

  it('names parts by their block and gives each workstation apart', () => {
    const products = solidProducts(dxfToModel(dxf).solids);
    expect(products).toHaveLength(3);                   // two desks, and the lone tabletop at (10, 3) m
    const [desk] = products;
    expect(desk.tops).toBe(1);
    expect(Math.round(desk.width * 1000)).toBe(1500);
    const found = findParts(desk.boxes);
    const top = found.find(f => f.kind === 'top')!;
    expect([top.sx, top.sy].map(Math.round)).toEqual([150, 75]);
    expect(top.z0).toBeCloseTo(73.2, 1);                 // on the legs (745 mm, floor at 13 mm)
    expect(found.filter(f => f.kind === 'b1Leg').map(f => Math.round(f.sy))).toEqual([75, 75]);
    expect(found.filter(f => f.kind === null)).toHaveLength(1);   // the beam: left out
  });

  it('reads part kinds and tabletop sizes from block names', () => {
    expect(kindFromName('D-End leg 4-10i')).toBe('b1Leg');
    expect(kindFromName('Single tower leg 750')).toBe('midLeg');
    expect(kindFromName('tower share legs')).toBe('midLeg');
    expect(kindFromName('beam - 1500')).toBeNull();
    expect(kindFromName('Top S-750D1500W 01')).toBe('top');
    expect(kindFromName('Part 7')).toBeUndefined();
    expect(topSizeFromName('Top S-750D1500W 01')).toEqual({ w: 1.5, d: 0.75 });
    expect(topSizeFromName('Desk top 1400 x 700')).toEqual({ w: 1.4, d: 0.7 });
  });
});
