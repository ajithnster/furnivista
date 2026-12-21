/** Phase 8 Step 2B.1: BOM readiness and the explicit component identity review. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PARTS, PIECES, applyCatalog, clusterCosting, type FreePart, type WorkstationConfig } from '$lib/workstation/workstationBom';
import { bomReadiness, duplicateParts } from '$lib/workstation/bomReadiness';
import { applyIdentity, identityCandidates, identityRows } from '$lib/workstation/componentIdentity';
import type { Bom } from '$lib/workstation/manufacturingBom';

// Test components of their own (removed afterwards): two trays (one with pending dimensions), one archived.
const IDS = ['zzTrayA', 'zzTrayB', 'zzTrayOld'];
beforeAll(() => applyCatalog({
  materials: [],
  parts: [
    { id: 'zzTrayA', name: 'Tray A', kind: 'made', priceDouble: 500, priceSingle: 500, info: { sku: 'OI-ZZ-A', dimensionStatus: 'verified' } },
    { id: 'zzTrayB', name: 'Tray B', kind: 'made', priceDouble: 800, priceSingle: 800, info: { sku: 'OI-ZZ-B', officialSku: 'RW-1', dimensionStatus: 'pending',
      model: { hash: 'h', filename: 'b.glb', bytes: 9 }, modelVersion: 3 } },
    { id: 'zzTrayOld', name: 'Old tray', kind: 'made', priceDouble: 1, priceSingle: 1, info: {}, status: 'archived' },
  ] as never,
  pieces: [
    { part: 'zzTrayA', kind: 'wireTray', w: 112, d: 24, h: 6 },
    { part: 'zzTrayB', kind: 'wireTray', w: 140.1, d: 39.3, h: 9.7 },
    { part: 'zzTrayOld', kind: 'wireTray', w: 112, d: 24, h: 6 },
  ],
}));
afterAll(() => {
  applyCatalog({ materials: [], parts: IDS.map(id => ({ id, name: id, kind: 'made', priceDouble: null, priceSingle: null })) as never, pieces: [] });
  for (const id of IDS) delete PARTS[id];
  PIECES.wireTray.splice(0, PIECES.wireTray.length, ...PIECES.wireTray.filter(q => !IDS.includes(q.part)));
});

const tray = (over: Partial<FreePart> = {}): FreePart => ({ id: 'p1', kind: 'wireTray', x: 0, y: 17, w: 112, d: 24, h: 6, rot: 0, ...over });
const bom = (over: Partial<Bom> = {}): Bom => ({
  lines: [], excluded: [], validation: { errors: [], warnings: [], notes: [] }, ...over,
} as unknown as Bom);
const line = (over: Record<string, unknown>) => ({ name: 'Tray', component: 'zzTrayA', sku: 'OI-ZZ-A', qty: 1, uom: 'pcs', instances: ['p1'], ...over });
const codes = (r: ReturnType<typeof bomReadiness>) => r.errors.map(e => e.code);

describe('BOM readiness', () => {
  it('is ready only when every part is chosen, at its component size, with SKUs and confirmed dimensions', () => {
    const ok = bomReadiness({ status: 'draft', revision: 1, parts: [tray({ partId: 'zzTrayA', confirmed: true })] }, bom({ lines: [line({})] as never }));
    expect(ok.ready).toBe(true);
    expect(ok.approval).toEqual({ status: 'draft', revision: 1, approved: false });       // approval reported apart
    expect(ok.identity).toBe('parts');
  });

  it('blocks unlinked, unconfirmed (linked from a size) and unknown components', () => {
    const r = bomReadiness({ status: 'draft', revision: 1, parts: [tray(), tray({ id: 'p2', x: 50, partId: 'zzTrayA' }), tray({ id: 'p3', x: 99, partId: 'gone' })] }, bom());
    expect(codes(r)).toEqual(expect.arrayContaining(['unlinked', 'unconfirmed', 'unknownComponent']));
    expect(r.errors.find(e => e.code === 'unconfirmed')?.parts).toEqual(['p2']);
    expect(r.ready).toBe(false);
  });

  it('blocks a duplicate part, a part off its component size, mixed sizes in one line, pending dimensions and missing SKUs', () => {
    const parts = [tray({ partId: 'zzTrayA', confirmed: true }), tray({ id: 'p2', partId: 'zzTrayA', confirmed: true }),
      tray({ id: 'p3', x: 80, d: 18.5, partId: 'zzTrayB', confirmed: true })];
    expect(duplicateParts(parts)).toEqual([['p1', 'p2']]);
    const r = bomReadiness({ status: 'approved', revision: 2, parts },
      bom({ lines: [line({ qty: 2, instances: ['p1', 'p3'] }), line({ name: 'Tray B', component: 'zzTrayB', sku: null, instances: ['p3'] })] as never }));
    expect(codes(r)).toEqual(expect.arrayContaining(['duplicate', 'size', 'mixedSizes', 'pendingDimensions', 'sku']));
    expect(r.errors.find(e => e.code === 'size')?.parts).toEqual(['p3']);
    expect(r.errors.find(e => e.code === 'pendingDimensions')?.components).toEqual(['zzTrayB']);
    expect(r.approval.approved).toBe(true);                                             // approved, yet not ready
    expect(r.ready).toBe(false);
  });

  it('reports archived configurations and the generator\'s own errors, but not approval as a structural error', () => {
    const r = bomReadiness({ status: 'archived', revision: 1 }, bom({ validation: { errors: [
      { code: 'unapproved', message: 'not approved' }, { code: 'incompatible', message: 'Incompatible combination: tops-overlap' }], warnings: [], notes: [] } as never }));
    expect(r.archived).toBe(true);
    expect(r.identity).toBe('rules');
    expect(r.errors).toEqual([expect.objectContaining({ code: 'bom', detail: 'Incompatible combination: tops-overlap' })]);
  });
});

describe('component identity review', () => {
  it('offers every active component of the kind with its sizes, SKU, model and dimension status, choosing none', () => {
    const c = identityCandidates(tray());
    const ids = c.map(x => x.id);
    expect(ids).toEqual(expect.arrayContaining(['zzTrayA', 'zzTrayB']));
    expect(ids).not.toContain('zzTrayOld');                                             // archived: not offered
    const a = c.find(x => x.id === 'zzTrayA')!, b = c.find(x => x.id === 'zzTrayB')!;
    expect(a).toMatchObject({ sameSize: true, sku: 'OI-ZZ-A', modelVersion: null, dimensionStatus: 'verified', sizes: [{ w: 1120, d: 240, h: 60 }] });
    expect(b).toMatchObject({ sameSize: false, officialSku: 'RW-1', modelVersion: 3, modelFile: 'b.glb', dimensionStatus: 'pending', sizes: [{ w: 1401, d: 393, h: 97 }] });
    const [row] = identityRows([tray({ partId: 'zzTrayB' })]);
    expect(row).toMatchObject({ state: 'unconfirmed', offSize: true });
    expect(identityRows([tray()])[0].state).toBe('unlinked');
  });

  it('sets only the chosen identity: geometry, place and the kept model version stay', () => {
    const parts = [tray({ partId: 'zzTrayB', partVersion: 2 }), tray({ id: 'p2', x: 60, d: 18.5 }), tray({ id: 'p3', x: 90 })];
    const next = applyIdentity(parts, { p1: 'zzTrayB', p2: 'zzTrayA' });
    expect(next[0]).toEqual({ ...parts[0], sku: 'OI-ZZ-B', confirmed: true });          // version 2 kept, not 3
    const { partId: _, sku: __, confirmed: ___, partVersion: ____, ...geom } = next[1];
    expect(geom).toEqual(parts[1]);                                                     // a 185 mm tray stays 185 mm
    expect(next[1]).toMatchObject({ partId: 'zzTrayA', confirmed: true });
    expect(next[2]).toBe(parts[2]);                                                     // not chosen: untouched
  });

  it('refuses a component not made in the part\'s kind, an archived one, or an unknown part', () => {
    expect(() => applyIdentity([tray()], { p1: 'tabletop' })).toThrow(/not made as a wireTray/);
    expect(() => applyIdentity([tray()], { p1: 'zzTrayOld' })).toThrow();
    expect(() => applyIdentity([tray()], { p9: 'zzTrayA' })).toThrow(/No part p9/);
  });

  it('shows when a choice would change a priced configuration\'s designer price (the review refuses it)', () => {
    // A part not at any component's size is priced from its own component: choosing another one changes the price.
    const config = { sides: 'single', seats: 1, parts: [
      { id: 'p1', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0, partId: 'tabletop' },
      tray({ id: 'p2', w: 100, d: 30, h: 8, partId: 'zzTrayA' })] } as unknown as WorkstationConfig;
    const before = Math.round(clusterCosting(config).price);
    const after = Math.round(clusterCosting({ ...config, parts: applyIdentity(config.parts!, { p2: 'zzTrayB' }) }).price);
    expect(after).not.toBe(before);
    // ... while confirming the component it already has does not.
    expect(Math.round(clusterCosting({ ...config, parts: applyIdentity(config.parts!, { p2: 'zzTrayA' }) }).price)).toBe(before);
  });
});
