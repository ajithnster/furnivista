import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { dxfToModel } from '$lib/services/cadFurniture';

/** A small DXF writer: group code / value pairs. */
const dxf = (opts: { units?: number; layers?: [string, number, number][]; blocks?: string; entities: string }) => [
  '0\nSECTION\n2\nHEADER', ...(opts.units !== undefined ? [`9\n$INSUNITS\n70\n${opts.units}`] : []), '0\nENDSEC',
  '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n' + (opts.layers?.length ?? 0),
  ...(opts.layers ?? []).map(([name, flags, colour]) => `0\nLAYER\n2\n${name}\n70\n${flags}\n62\n${colour}\n6\nCONTINUOUS`),
  '0\nENDTAB\n0\nENDSEC',
  '0\nSECTION\n2\nBLOCKS', opts.blocks ?? '', '0\nENDSEC',
  '0\nSECTION\n2\nENTITIES', opts.entities, '0\nENDSEC\n0\nEOF',
].filter(Boolean).join('\n');
const lwpoly = (pts: [number, number][], closed = true, extra = '') =>
  `0\nLWPOLYLINE\n8\n0\n${extra}90\n${pts.length}\n70\n${closed ? 1 : 0}\n` + pts.map(([x, y]) => `10\n${x}\n20\n${y}`).join('\n');
const line = (a: number[], b: number[], extra = '') => `0\nLINE\n8\n0\n${extra}10\n${a[0]}\n20\n${a[1]}\n30\n${a[2] ?? 0}\n11\n${b[0]}\n21\n${b[1]}\n31\n${b[2] ?? 0}`;
const face = (layer: string, ...p: number[][]) => `0\n3DFACE\n8\n${layer}\n` + [0, 1, 2, 3].map(i => { const q = p[i] ?? p[2];
  return `1${i}\n${q[0]}\n2${i}\n${q[1]}\n3${i}\n${q[2]}`; }).join('\n');
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const size = (g: THREE.Object3D) => new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());

describe('2D drawings (top-view symbols)', () => {
  it('raises the outline of a chair drawn in millimetres to the chosen height', () => {
    const text = dxf({ units: 4, entities: [lwpoly(rect(0, 0, 500, 550)), lwpoly(rect(50, 50, 450, 400)), line([60, 480], [440, 480])].join('\n') });
    const m = dxfToModel(text);
    expect(m.kind).toBe('2d');
    expect(m.unit).toEqual({ metres: 0.001, name: 'millimetres', guessed: false });
    expect(m.size.width).toBeCloseTo(0.5); expect(m.size.depth).toBeCloseTo(0.55);
    const s = size(m.build(0.45));
    expect(s.x).toBeCloseTo(0.5); expect(s.y).toBeCloseTo(0.45); expect(s.z).toBeCloseTo(0.55);
    expect(m.build(0.45).children).toHaveLength(1);        // the seat inside the outline is drawn, not raised
  });

  it('closes outlines drawn as separate lines and arcs, and guesses units when none are stated', () => {
    const lines = [line([0, 0], [120, 0]), line([120, 0], [120, 60]), line([0, 60], [120, 60]), line([0, 0], [0, 60])].join('\n');
    const m = dxfToModel(dxf({ entities: lines }));
    expect(m.unit.guessed).toBe(true);
    expect(m.unit.name).toBe('centimetres');
    const s = size(m.build(0.75));
    expect(s.x).toBeCloseTo(1.2); expect(s.z).toBeCloseTo(0.6); expect(s.y).toBeCloseTo(0.75);
  });

  it('keeps two separate pieces (a desk with a return) as two outlines', () => {
    const m = dxfToModel(dxf({ units: 4, entities: [lwpoly(rect(0, 0, 1600, 800)), lwpoly(rect(1600, 0, 2200, 1800))].join('\n') }));
    expect(m.build(0.75).children).toHaveLength(2);
  });

  it('ignores paper space and frozen layers', () => {
    const text = dxf({ units: 4, layers: [['0', 0, 7], ['OLD', 1, 3]], entities: [lwpoly(rect(0, 0, 500, 500)),
      lwpoly(rect(0, 0, 9000, 9000), true, '67\n1\n'), lwpoly(rect(0, 0, 7000, 7000)).replace('8\n0', '8\nOLD')].join('\n') });
    expect(dxfToModel(text).size.width).toBeCloseTo(0.5);
  });
});

describe('3D drawings', () => {
  // A 1200 x 600 table, 740 mm high: the top as two 3D faces on a red layer, four legs as a block of a
  // circle with a 720 mm thickness (a cylinder), inserted at the corners.
  const leg = '0\nBLOCK\n8\n0\n2\nLEG\n70\n0\n10\n0\n20\n0\n30\n0\n3\nLEG\n0\nCIRCLE\n8\n0\n39\n720\n10\n0\n20\n0\n30\n0\n40\n25\n0\nENDBLK\n8\n0';
  const insert = (x: number, y: number) => `0\nINSERT\n8\n0\n2\nLEG\n10\n${x}\n20\n${y}\n30\n0`;
  const table = dxf({ units: 4, layers: [['0', 0, 7], ['TOP', 0, 1]], blocks: leg, entities: [
    face('TOP', [0, 0, 720], [1200, 0, 720], [1200, 600, 720], [0, 600, 720]),
    face('TOP', [0, 0, 740], [1200, 0, 740], [1200, 600, 740], [0, 600, 740]),
    insert(50, 50), insert(1150, 50), insert(50, 550), insert(1150, 550)].join('\n') });

  it('builds faces, thickness and blocks at their real size, one material per colour', () => {
    const m = dxfToModel(table);
    expect(m.kind).toBe('3d');
    const g = m.build(), s = size(g);
    expect(s.x).toBeCloseTo(1.2, 2); expect(s.y).toBeCloseTo(0.74, 2); expect(s.z).toBeCloseTo(0.6, 2);
    const colours = g.children.map(c => ((c as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHex()).sort();
    expect(colours).toEqual([0xd9d4cc, 0xff0000].sort());   // white legs → a light neutral; the red top keeps its colour
  });

  it('reads MESH entities and polyface meshes', () => {
    const mesh = '0\nMESH\n8\n0\n100\nAcDbSubDMesh\n71\n2\n72\n0\n91\n0\n92\n4\n' +
      [[0, 0, 0], [100, 0, 0], [0, 100, 0], [0, 0, 100]].map(p => `10\n${p[0]}\n20\n${p[1]}\n30\n${p[2]}`).join('\n') +
      '\n93\n16\n' + [[0, 1, 2], [0, 1, 3], [1, 2, 3], [0, 2, 3]].map(f => `90\n3\n${f.map(i => `90\n${i}`).join('\n')}`).join('\n') + '\n94\n0\n95\n0';
    const pface = '0\nPOLYLINE\n8\n0\n66\n1\n70\n64\n71\n4\n72\n1\n' +
      [[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]].map(p => `0\nVERTEX\n8\n0\n10\n${p[0] + 500}\n20\n${p[1]}\n30\n${p[2]}\n70\n192`).join('\n') +
      '\n0\nVERTEX\n8\n0\n10\n0\n20\n0\n30\n0\n70\n128\n71\n1\n72\n2\n73\n3\n74\n4\n0\nSEQEND\n8\n0';
    const g = dxfToModel(dxf({ units: 4, entities: mesh + '\n' + pface })).build();
    const tris = g.children.reduce((n, c) => n + (c as THREE.Mesh).geometry.getAttribute('position').count / 3, 0);
    expect(tris).toBe(4 + 2);
  });

  it('explains what to do with a drawing of AutoCAD 3D solids only', () => {
    const text = dxf({ units: 4, entities: '0\n3DSOLID\n8\n0\n100\nAcDbModelerGeometry\n70\n1\n1\nabc' });
    expect(() => dxfToModel(text)).toThrow(/CONVTOMESH/);
  });

  it('refuses binary DXF and empty drawings with a clear message', () => {
    expect(() => dxfToModel('AutoCAD Binary DXF\r\n\x1a\0')).toThrow(/ASCII DXF/);
    expect(() => dxfToModel(dxf({ entities: '' }))).toThrow(/no furniture shapes/);
  });
});

describe('2D drawings with several views (top, front and side on one sheet)', () => {
  // A 1200 x 600 desk drawn like a manufacturer sheet: top view (top, leg squares) with dimensions on a
  // DIMS layer, front elevation under it (top, two legs, a modesty panel), side elevation to the right.
  const r = (x0: number, y0: number, x1: number, y1: number, layer = 'OBJECT') =>
    [line([x0, y0], [x1, y0]), line([x1, y0], [x1, y1]), line([x1, y1], [x0, y1]), line([x0, y1], [x0, y0])].join('\n').replaceAll('8\n0\n', `8\n${layer}\n`);
  const text = (x: number, y: number, t: string) => `0\nTEXT\n8\nNOTES\n10\n${x}\n20\n${y}\n30\n0\n40\n30\n1\n${t}`;
  const sheet = (titles: boolean) => dxf({ units: 4, layers: [['OBJECT', 0, 7], ['DIMS', 0, 2], ['NOTES', 0, 7]], entities: [
    r(0, 0, 1200, 600), r(60, 60, 110, 110), r(60, 490, 110, 540), r(1090, 60, 1140, 110), r(1090, 490, 1140, 540),
    line([0, 720], [1200, 720]).replace('8\n0', '8\nDIMS'), line([1260, 0], [1260, 600]).replace('8\n0', '8\nDIMS'),
    r(0, -325, 1200, -300), r(60, -1025, 110, -325), r(1090, -1025, 1140, -325), r(110, -700, 1090, -682),
    r(1500, 0, 2100, 25), r(1560, -700, 1610, 0), r(1990, -700, 2040, 0),
    ...(titles ? [text(0, 650, 'TOP VIEW - 1200 x 600'), text(0, -250, 'FRONT ELEVATION'), text(1500, 90, 'SIDE ELEVATION')] : []),
  ].join('\n') });

  it('finds the three views by their titles, leaving dimensions out', () => {
    const m = dxfToModel(sheet(true));
    expect(m.views.map(v => v.label)).toEqual(['TOP VIEW - 1200 x 600', 'SIDE ELEVATION', 'FRONT ELEVATION']);
    expect(m.views[m.top].label).toMatch(/TOP/);
    expect(m.size.width).toBeCloseTo(1.2); expect(m.size.depth).toBeCloseTo(0.6);   // the top view, not the whole sheet
    expect(m.heightFrom(m.top)).toBeCloseTo(0.725);                               // what the elevations show
  });

  it('rebuilds the desk from its front and side views: worktop, four legs, rails', () => {
    const m = dxfToModel(sheet(true)), g = m.assembled(m.top)!, s = size(g);
    expect(s.x).toBeCloseTo(1.2); expect(s.y).toBeCloseTo(0.725); expect(s.z).toBeCloseTo(0.6);
    const parts = g.children.map(c => new THREE.Box3().setFromObject(c).getSize(new THREE.Vector3()));
    expect(parts.filter(p => Math.abs(p.y - 0.7) < 1e-6 && Math.abs(p.x - 0.05) < 1e-6)).toHaveLength(4);      // legs
    expect(parts.filter(p => Math.abs(p.y - 0.025) < 1e-6 && Math.abs(p.x - 1.2) < 1e-6)).toHaveLength(1);    // worktop
    const mats = new Set(g.children.map(c => ((c as THREE.Mesh).material as THREE.Material).name));
    expect([...mats].sort()).toEqual(['frame', 'top']);
  });

  it('without titles: the top view is the highest one, and raising it uses only that view', () => {
    const m = dxfToModel(sheet(false));
    expect(m.views).toHaveLength(3);
    expect(m.top).toBe(0);
    const s = size(m.build(0.75));
    expect(s.x).toBeCloseTo(1.2); expect(s.z).toBeCloseTo(0.6); expect(s.y).toBeCloseTo(0.75);
    expect(m.build(0.75).children).toHaveLength(1);
    expect(m.assembled(m.top)).not.toBeNull();
  });

  it('a single top-view symbol is one view, with nothing to rebuild from', () => {
    const m = dxfToModel(dxf({ units: 4, entities: lwpoly(rect(0, 0, 500, 550)) }));
    expect(m.views).toHaveLength(1);
    expect(m.heightFrom(0)).toBeNull();
    expect(m.assembled(0)).toBeNull();
  });
});


describe('drawings far from the origin', () => {
  it('stand at the origin, base on the floor, in the vertices themselves', async () => {
    const { standAtOrigin } = await import('$lib/services/cadFurniture');
    const at = 5_000_000;                                   // mm: 5 km from the origin, as site plans are
    const m = dxfToModel(dxf({ units: 4, entities: [face('0', [at, at, 0], [at + 1200, at, 0], [at + 1200, at + 600, 750]), face('0', [at, at, 0], [at + 1200, at + 600, 750], [at, at + 600, 750])].join('\n') }));
    const g = standAtOrigin(m.build());
    const box = new THREE.Box3();
    g.traverse(o => { const mesh = o as THREE.Mesh; if (mesh.isMesh) { mesh.geometry.computeBoundingBox(); box.union(mesh.geometry.boundingBox!); } });
    expect(box.min.y).toBeCloseTo(0, 3);
    expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 3); expect((box.min.z + box.max.z) / 2).toBeCloseTo(0, 3);
    expect(box.getSize(new THREE.Vector3()).x).toBeCloseTo(1.2, 3);
  });
});
