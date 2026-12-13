import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPTIONS, PARTS, PACKING, OVERHEAD_PER_SEAT, clusterCosting, clusterParts, pedestalCosting, recipeCost, requirements,
  assemblyFlags, fillKind, pedestalCount, resizeAssembly, standardAssembly, togglePart,
  type ClusterOrder, type Sides, type WorkstationConfig,
} from '$lib/workstation/workstationBom';

/** The project in "Modular Furniture BOQ.xlsx", sheet B1 Count: cluster types and how many of each.
 *  Its 6-seat double clusters have no pedestals. */
const DOUBLE: [number, number][] = [[2, 1], [4, 5], [6, 16], [8, 18], [10, 1]];
const SINGLE: [number, number][] = [[1, 5], [2, 1], [3, 6], [4, 7]];
const order = (sides: Sides, mix: [number, number][]): ClusterOrder[] =>
  mix.map(([seats, qty]) => ({ config: { ...DEFAULT_OPTIONS, sides, seats, pedestal: !(sides === 'double' && seats === 6) }, qty }));
const total = (orders: ClusterOrder[], id: string) => orders.reduce((sum, o) => sum + (clusterParts(o.config)[id] ?? 0) * o.qty, 0);
const partsCost = (orders: ClusterOrder[]) => orders.reduce((sum, o) => sum + clusterCosting(o.config).parts * o.qty, 0);

describe('B1 workstation, against the BOQ spreadsheet', () => {
  const ds = order('double', DOUBLE), ss = order('single', SINGLE);

  it('counts the parts as sheet B1 Count does (columns U and V)', () => {
    // [B1 Count row, part ids, double total (U), single total (V)]
    const rows: [string, string[], number, number][] = [
      ['Tabletop', ['tabletop'], 272, 53],
      ['Main privacy panel', ['glass350', 'glass300'], 136, 53],
      ['End leg', ['b1LegDouble'], 82, 38],
      ['End panel', ['endPanel1200', 'endPanel600'], 82, 38],
      ['MS mid leg', ['midLegDouble', 'midLegSingle'], 95, 39],
      ['MS mast cover', ['mastCover'], 76, 32],
      ['MS wire tray', ['wireTrayDouble', 'wireTraySingle'], 136, 53],
      ['MS mid modesty', ['modestyDouble', 'modestySingle'], 136, 53],
      ['MS end modesty', ['endModesty'], 82, 38],
      ['MS tie bar', ['tieBar'], 272, 53],
      ['Flipbox', ['flipbox'], 272, 53],
      ['Scallop cutting', ['scallopCut'], 190, 34],
      ['Glass holders', ['glassHolder'], 272, 106],
      ['Grommet / vertebrae', ['grommetVertebrae'], 272, 53],
    ];
    for (const [row, ids, double, single] of rows) {
      expect([row, ids.reduce((s, id) => s + total(ds, id), 0)]).toEqual([row, double]);
      expect([row, ids.reduce((s, id) => s + total(ss, id), 0)]).toEqual([row, single]);
    }
    // Pencil tray / pedestal: one per seat where chosen (none in the 6-seat doubles).
    expect(requirements(ds).pedestals).toBe(176);
    expect(requirements(ss).pedestals).toBe(53);
  });

  it('costs the parts as sheet B1 WS does', () => {
    expect(partsCost(ds)).toBeCloseTo(1238860.562, 2);           // G41
    expect(partsCost(ss)).toBeCloseTo(330906.4, 2);              // G73
    // Per workstation (rounded up as the sheet does), + 3% packing + ₹900 overhead
    const perWs = (orders: ClusterOrder[], seats: number) => Math.ceil(partsCost(orders) / seats);
    expect(perWs(ds, 272)).toBe(4555);                           // G42
    expect(perWs(ss, 53)).toBe(6244);                            // G74
    expect(perWs(ds, 272) * (1 + PACKING) + OVERHEAD_PER_SEAT).toBeCloseTo(5591.65, 2);   // G46
    expect(perWs(ss, 53) * (1 + PACKING) + OVERHEAD_PER_SEAT).toBeCloseTo(7331.32, 2);    // G78
  });

  it('gives each made part the cost of its breakdown in the sheet', () => {
    expect(recipeCost(PARTS.tabletop)).toBeCloseTo(726.8, 6);       // M30 (listed for double-sided at ₹765)
    expect(recipeCost(PARTS.b1LegDouble)).toBeCloseTo(730.7, 6);    // M36
    expect(recipeCost(PARTS.endPanel1200)).toBeCloseTo(1232, 6);    // S31
    expect(recipeCost(PARTS.endPanel600)).toBeCloseTo(786, 6);      // S63
    expect(recipeCost(PARTS.midLegDouble)).toBeCloseTo(1126.71, 6); // M46
    expect(recipeCost(PARTS.midLegSingle)).toBeCloseTo(844.11, 6);  // M78 (listed at ₹752)
    expect(recipeCost(PARTS.woodSupport)).toBeCloseTo(286.4, 6);    // R87
    expect(recipeCost(PARTS.accRail)).toBeCloseTo(145.216, 6);      // F39
  });

  it('costs the mobile pedestal as sheet Pedestal does', () => {
    const plain = pedestalCosting({ cushionTop: false }), cushion = pedestalCosting({ cushionTop: true });
    expect(plain.parts).toBeCloseTo(3256.158875, 4);              // G54
    expect(plain.parts + plain.packing).toBeCloseTo(3353.8436412, 4);   // G56
    expect(plain.cost).toBeCloseTo(3803.8436412, 4);              // G58
    expect(cushion.parts + cushion.packing).toBeCloseTo(4360.6686412, 4);  // G34
    expect(cushion.cost).toBeCloseTo(4810.6686412, 4);            // G36
  });
});

describe('B1 workstation options and requirements', () => {
  const six: WorkstationConfig = { ...DEFAULT_OPTIONS, sides: 'double', seats: 6 };

  it('leaves out what an option removes', () => {
    const bare = clusterParts({ ...six, wireTray: false, flipbox: false, namePlate: false, privacy: 'fabric' });
    expect(bare.wireTrayDouble).toBeUndefined();
    expect(bare.endClamp).toBeUndefined();
    expect(bare.flipbox).toBeUndefined();
    expect(bare.namePlate).toBeUndefined();
    expect(bare.glass350).toBeUndefined();
    expect(bare.glassHolder).toBeUndefined();
    expect(bare.fabricPrivacy).toBe(3);
    expect(clusterCosting({ ...six, privacy: 'fabric' }).uncosted).toContain('fabricPrivacy');
  });

  it('refuses seat counts the sheet does not have', () => {
    expect(() => clusterParts({ ...six, seats: 5 })).toThrow();
    expect(() => clusterParts({ ...six, sides: 'single', seats: 9 })).toThrow();
  });

  it('works out the materials, labour and products for a project', () => {
    const req = requirements([{ config: six, qty: 2 }]);
    expect(req.products.map(p => [p.name, p.qty])).toEqual([
      ['Linear workstation B1 · 6 seat double-sided', 2], ['Mobile pedestal, 2 drawer, 450 × 450 × 650', 12]]);
    const qty = (id: string) => req.materials.find(m => m.material.id === id)?.qty ?? 0;
    expect(qty('board25osl')).toBeCloseTo(12 * 8, 6);              // 12 tabletops, 8 sq ft each
    expect(qty('aluminium')).toBeCloseTo(4 * 2.002, 6);             // 4 B1 legs (2 per cluster)
    expect(qty('castor')).toBe(60);                                 // 12 pedestals × 5
    expect(req.parts.find(p => p.part.id === 'flipbox')?.qty).toBe(12);
    // A cluster's cost: parts + 3% packing + ₹900 a seat
    const c = clusterCosting(six);
    expect(c.cost).toBeCloseTo(c.parts * 1.03 + 6 * 900, 6);
  });
});

describe('assembled part by part', () => {
  const base = (sides: 'double' | 'single', seats: number) => ({ sides, seats, pedestal: true, privacy: 'glass' as const, wireTray: true, flipbox: true, namePlate: true });

  it('prices the standard build fitted part by part exactly as the sheet prices it', () => {
    for (const [sides, seats] of [['double', 2], ['double', 4], ['double', 16], ['single', 2], ['single', 8]] as const) {
      const c = base(sides, seats), assembled = { ...c, assembly: standardAssembly(c) };
      expect(clusterCosting(assembled).price).toBeCloseTo(clusterCosting(c).price, 6);
      expect(pedestalCount(assembled)).toBe(seats);
    }
  });

  it('fits, swaps and takes off parts in their slots only', () => {
    const c = base('double', 4);
    let parts = togglePart([], { kind: 'top', slot: 'top:f:0' }, c);
    parts = togglePart(parts, { kind: 'glass', slot: 'spine:1' }, c);
    parts = togglePart(parts, { kind: 'fabric', slot: 'spine:1' }, c);          // fabric replaces glass there
    parts = togglePart(parts, { kind: 'top', slot: 'top:f:5' }, c);             // no such bay: refused
    parts = togglePart(parts, { kind: 'endPanel', slot: 'spine:0' }, c);        // wrong slot type: refused
    expect(parts).toEqual([{ kind: 'top', slot: 'top:f:0' }, { kind: 'fabric', slot: 'spine:1' }]);
    expect(togglePart(parts, { kind: 'top', slot: 'top:f:0' }, c)).toEqual([{ kind: 'fabric', slot: 'spine:1' }]);
    expect(fillKind(parts, 'glass', c, true).filter(p => p.slot.startsWith('spine')).map(p => p.kind)).toEqual(['glass', 'glass']);
    expect(assemblyFlags(parts)).toMatchObject({ privacy: 'fabric', pedestal: false });
  });

  it('counts only what is fitted, with the fixings each part needs', () => {
    const c = { ...base('double', 4), assembly: [
      { kind: 'top' as const, slot: 'top:f:0' }, { kind: 'top' as const, slot: 'top:b:0' }, { kind: 'endPanel' as const, slot: 'end:L' },
      { kind: 'glass' as const, slot: 'spine:0' }, { kind: 'pedestal' as const, slot: 'seat:f:0' },
    ] };
    expect(clusterParts(c)).toMatchObject({ tabletop: 2, endPanel1200: 1, glass350: 1, glassHolder: 2, woodSupport: 4, hardware: 2, accRail: 2, endModesty: 1 });
    expect(clusterParts(c)).not.toHaveProperty('wireTrayDouble');
    const cost = clusterCosting(c);
    expect(cost.overhead).toBe(2 * OVERHEAD_PER_SEAT);                          // two seats fitted
    expect(pedestalCount(c)).toBe(1);
  });

  it('keeps an assembly when the frame grows or shrinks', () => {
    const two = base('double', 2), parts = standardAssembly(two).filter(p => p.kind !== 'flipbox' || p.slot === 'seat:f:0');
    const grown = resizeAssembly(parts, two, base('double', 6));
    expect(grown.filter(p => p.kind === 'top')).toHaveLength(6);
    expect(grown.filter(p => p.kind === 'midLeg').map(p => p.slot)).toEqual(['mid:1', 'mid:2']);
    expect(grown.filter(p => p.kind === 'flipbox').map(p => p.slot)).toEqual(['seat:f:0', 'seat:f:1', 'seat:f:2']);
    const single = resizeAssembly(grown, base('double', 6), base('single', 3));
    expect(single.some(p => p.slot.includes(':b:'))).toBe(false);
    expect(single.filter(p => p.kind === 'top')).toHaveLength(3);
  });
});
