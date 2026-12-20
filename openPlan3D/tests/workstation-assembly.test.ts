/** Phase 5, workstation assembly: attachment points that reproduce the standard build, the assembly tree and
 *  its checks, replacing a component (anchored, identity updated, others untouched) and the compatible
 *  alternatives, which component model version a part is drawn with and how a model may be sized, component
 *  identity through moves, turns, copies and saving, and pricing by component where two share a size. */
import { afterEach, describe, expect, it } from 'vitest';
import {
  PARTS, PIECES, applyCatalog, pieceOf, piecePrice, requirements,
  type CatalogPart, type CatalogPiece, type FreePart, type PartKind, type WorkstationConfig,
} from '$lib/workstation/workstationBom';
import { assemblyToFree, withParts } from '$lib/workstation/workstationGeometry';
import { duplicateOf, placePiece, stampParts, turnPart } from '$lib/workstation/workstationLayout';
import {
  alignToParent, alternativesFor, assemblyTree, attachPoint, checkAssembly, parentOf, replacePart,
} from '$lib/workstation/workstationAssembly';
import { fitModel, modelFor } from '$lib/workstation/componentModelFit';
import { readProject } from '$lib/utils/projectValidation';
import { get } from 'svelte/store';
import { addWorkstation, createDefaultProject, currentProject } from '$lib/stores/project';
import { DEFAULT_WORKSTATION } from '$lib/workstation/workstationItem';

// ---- A catalogue for the tests: added parts and pieces are taken out again after each test ----
const baseParts = new Set(Object.keys(PARTS));
const basePieces = Object.fromEntries(Object.entries(PIECES).map(([k, v]) => [k, [...v]])) as Record<PartKind, typeof PIECES[PartKind]>;
const baseInfo = new Map(Object.entries(PARTS).map(([id, p]) => [id, { info: p.info, status: p.status }]));
afterEach(() => {
  for (const id of Object.keys(PARTS)) if (!baseParts.has(id)) delete PARTS[id];
  for (const [id, { info, status }] of baseInfo) { PARTS[id].info = info; PARTS[id].status = status; }
  for (const k of Object.keys(PIECES) as PartKind[]) PIECES[k] = [...basePieces[k]];
});
const part = (id: string, over: Partial<CatalogPart> = {}): CatalogPart =>
  ({ id, name: id, kind: 'bought', priceDouble: 1000, priceSingle: 1000, ...over });
function catalogue(parts: CatalogPart[], pieces: CatalogPiece[]) { applyCatalog({ materials: [], parts, pieces }); }
const MODEL = (hash: string) => ({ hash, filename: `${hash}.glb`, bytes: 2000 });

const standard = (sides: 'double' | 'single', seats: number): WorkstationConfig =>
  ({ sides, seats, pedestal: true, privacy: 'glass', wireTray: true, flipbox: true, namePlate: true });

describe('attachment points', () => {
  for (const [sides, seats] of [['double', 4], ['double', 6], ['single', 3], ['single', 1]] as const) {
    it(`put every part of a ${sides}-sided ${seats}-seat standard build back where the standard build puts it`, () => {
      catalogue([part('pedestal', { kind: 'uncosted', priceDouble: null, priceSingle: null })], [{ part: 'pedestal', kind: 'pedestal', w: 45, d: 45, h: 65 }]);
      const parts = assemblyToFree(standard(sides, seats));
      for (const p of parts) {
        if (p.kind === 'top') { expect(alignToParent(p, parts)).toBeNull(); continue; }
        // Moved away a little, then aligned: back where it was.
        const moved = { ...p, x: p.x + 3, y: p.y + 1 }, list = parts.map(q => q.id === p.id ? moved : q);
        const back = alignToParent(moved, list);
        expect(back, `${p.kind} ${p.slot}`).not.toBeNull();
        const tol = p.kind === 'namePlate' ? 0.5 : 0.01;
        expect(Math.abs(back!.x - p.x), `${p.kind} ${p.slot} x`).toBeLessThanOrEqual(tol);
        expect(Math.abs(back!.y - p.y), `${p.kind} ${p.slot} y`).toBeLessThanOrEqual(tol);
        expect((back!.rot - p.rot) % 360, `${p.kind} ${p.slot} turn`).toBe(0);
      }
    });
  }

  it('finds what a part is attached to, and nothing for a part placed on its own', () => {
    const parts = assemblyToFree(standard('double', 2));
    const ped = parts.find(p => p.kind === 'pedestal' && p.slot === 'seat:b:0')!;
    expect(parentOf(ped, parts)).toMatchObject({ kind: 'top', slot: 'top:b:0' });
    const plate = parts.find(p => p.kind === 'namePlate')!;
    expect(parentOf(plate, parts)?.kind).toBe('glass');
    const far = { ...ped, x: 900 };
    expect(parentOf(far, [...parts.filter(p => p.id !== ped.id), far])).toBeNull();
    expect(attachPoint({ kind: 'top', w: 120, d: 60, h: 2.5 }, parts[0], parts)).toBeNull();
  });
});

describe('the assembly', () => {
  it('groups the parts by what they do, each with what it is attached to', () => {
    const parts = assemblyToFree(standard('double', 2));
    const tree = assemblyTree(parts);
    expect(tree.map(b => b.group)).toEqual(['surface', 'frame', 'screen', 'storage', 'cable', 'accessory']);
    expect(tree[0].entries.every(e => e.parent === null)).toBe(true);
    expect(tree.find(b => b.group === 'storage')!.entries.every(e => e.parent?.kind === 'top')).toBe(true);
    expect(tree.flatMap(b => b.entries).length).toBe(parts.length);
  });

  for (const [sides, seats] of [['double', 2], ['double', 8], ['single', 1], ['single', 4]] as const) {
    it(`finds nothing wrong with a ${sides}-sided ${seats}-seat standard build`, () => {
      expect(checkAssembly(assemblyToFree(standard(sides, seats)), false)).toEqual([]);
    });
  }

  it('finds a screen longer than its tops, a pedestal too tall or out from under its top, overlapping tops and an unsupported end', () => {
    const parts = assemblyToFree(standard('single', 1));
    const edit = (kind: PartKind, change: Partial<FreePart>) => parts.map(p => p.kind === kind ? { ...p, ...change } : p);
    const codes = (list: FreePart[]) => checkAssembly(list, false).map(i => i.code);
    expect(codes(edit('glass', { w: 150 }))).toContain('longer-than-run');
    expect(codes(edit('pedestal', { h: 80 }))).toContain('too-tall');
    expect(codes(edit('pedestal', { x: parts.find(p => p.kind === 'top')!.x + 70 }))).toContain('outside-zone');
    expect(codes([...parts, { ...parts.find(p => p.kind === 'top')!, id: 'p99', x: 30 }])).toContain('tops-overlap');
    expect(codes(parts.filter(p => p.kind !== 'endPanel' && p.kind !== 'b1Leg' || p.slot !== 'end:R'))).toContain('unsupported-end');
    // A part on its own: placed by hand, not validated (information, not an error).
    const lone = { ...parts.find(p => p.kind === 'pedestal')!, x: 500 };
    expect(checkAssembly([...parts.filter(p => p.kind !== 'pedestal'), lone], false)).toEqual([{ id: lone.id, level: 'info', code: 'unattached' }]);
  });

  it('holds a component to how it says it mounts and what it says it fits', () => {
    const parts = assemblyToFree(standard('single', 1));
    PARTS.glass300.info = { mounting: 'under-top' };
    expect(checkAssembly(parts, false).map(i => i.code)).toContain('mounting');
    catalogue([part('other-top')], [{ part: 'other-top', kind: 'top', w: 120, d: 60, h: 2.5 }]);
    PARTS.glass300.info = { mounting: 'top-edge', fitsWith: ['other-top'] };
    expect(checkAssembly(parts, false)).toContainEqual(expect.objectContaining({ code: 'not-listed', level: 'error' }));
    PARTS.glass300.info = { fitsWith: ['tabletop'] };
    expect(checkAssembly(parts, false)).toEqual([]);
  });

  it('notes archived components and, with the catalogue loaded, missing ones', () => {
    const parts = assemblyToFree(standard('single', 1));
    PARTS.glass300.status = 'archived';
    const gone = { ...parts[0], partId: 'deleted-part' };
    const issues = checkAssembly([gone, ...parts.slice(1)], true);
    expect(issues).toContainEqual(expect.objectContaining({ code: 'archived', level: 'info' }));
    expect(issues).toContainEqual(expect.objectContaining({ id: gone.id, code: 'missing' }));
    expect(checkAssembly([gone, ...parts.slice(1)], false).some(i => i.code === 'missing')).toBe(false);
  });
});

describe('replacing a component', () => {
  const setup = () => {
    catalogue([
      part('oak-top-1400', { info: { sku: 'OAK-1400', connection: 'bolt', mounting: 'on-frame', model: MODEL('a'.repeat(64)), modelVersion: 3 } }),
      part('screen-1500', { info: { connection: 'clamp' } }),
      part('screen-1200-bolt', { info: { connection: 'bolt' } }),
      part('screen-1200', {}),
      part('ped-tall', {}),
      part('ped-3d', { info: { connection: 'freestanding', mounting: 'floor' } }),
      part('old-top', { status: 'archived' }),
    ], [
      { part: 'oak-top-1400', kind: 'top', w: 140, d: 70, h: 2.5 },
      { part: 'screen-1500', kind: 'glass', w: 150, d: 0.8, h: 30 },
      { part: 'screen-1200-bolt', kind: 'glass', w: 120, d: 0.8, h: 40 },
      { part: 'screen-1200', kind: 'fabric', w: 120, d: 2.5, h: 30 },
      { part: 'ped-tall', kind: 'pedestal', w: 45, d: 45, h: 80 },
      { part: 'ped-3d', kind: 'pedestal', w: 40, d: 50, h: 60 },
      { part: 'old-top', kind: 'top', w: 140, d: 60, h: 2.5 },
    ]);
    PARTS.glass300.info = { connection: 'clamp' };
    return assemblyToFree(standard('single', 1));
  };

  it('keeps the instance, place and turn; keeps a top\'s back edge; takes the new component\'s identity', () => {
    const parts = setup(), top = parts.find(p => p.kind === 'top')!;
    const piece = PIECES.top.find(p => p.part === 'oak-top-1400')!;
    const next = replacePart({ ...top, sku: 'OLD' }, 'top', piece);
    expect(next).toMatchObject({ id: top.id, rot: top.rot, slot: top.slot, w: 140, d: 70, partId: 'oak-top-1400', partVersion: 3, sku: 'OAK-1400', x: top.x });
    expect(next.y - next.d / 2).toBeCloseTo(top.y - top.d / 2);               // the back edge stays
    const bare = replacePart({ ...top, sku: 'OLD', partVersion: 4 }, 'top', PIECES.top.find(p => p.part === 'old-top')!);
    expect(bare.sku).toBeUndefined(); expect(bare.partVersion).toBeUndefined();
  });

  it('offers compatible alternatives first, then unvalidated ones, then incompatible ones with the reason', () => {
    const parts = setup(), screen = parts.find(p => p.kind === 'glass')!;
    const alts = alternativesFor(screen, parts, false);
    const by = (id: string) => alts.find(a => a.piece.part === id)!;
    expect(by('screen-1500')).toMatchObject({ status: 'incompatible' });     // longer than its 1200 top
    expect(by('screen-1500').reasons.map(r => r.code)).toEqual(['longer-than-run']);
    expect(by('screen-1200-bolt').reasons.map(r => r.code)).toEqual(['connection']);
    expect(by('screen-1200')).toMatchObject({ status: 'unchecked', kind: 'fabric' });   // the other privacy screen
    expect(by('glass350')).toMatchObject({ status: 'unchecked' });
    expect(alts.some(a => a.piece.part === 'glass300' && a.piece.h === screen.h)).toBe(false);   // not itself
    expect(alts.map(a => a.status)).toEqual([...alts.map(a => a.status)].sort((a, b) => ['ok', 'unchecked', 'incompatible'].indexOf(a) - ['ok', 'unchecked', 'incompatible'].indexOf(b)));
    // A pedestal: one too tall for under the top is refused; one that says how it stands is compatible.
    const ped = parts.find(p => p.kind === 'pedestal')!;
    const peds = alternativesFor(ped, parts, false);
    expect(peds.find(a => a.piece.part === 'ped-tall')).toMatchObject({ status: 'incompatible' });
    expect(peds.find(a => a.piece.part === 'ped-3d')).toMatchObject({ status: 'ok', moved: true });
    // Archived components are not offered.
    expect(alternativesFor(parts.find(p => p.kind === 'top')!, parts, false).some(a => a.piece.part === 'old-top')).toBe(false);
  });

  it('leaves every other part as it was, and prices the replacement', () => {
    const parts = setup(), top = parts.find(p => p.kind === 'top')!;
    const alt = alternativesFor(top, parts, false).find(a => a.piece.part === 'oak-top-1400')!;
    const after = parts.map(p => p.id === top.id ? alt.part : p);
    expect(after.filter(p => p.id !== top.id)).toEqual(parts.filter(p => p.id !== top.id));
    expect(pieceOf(alt.part).piece.part).toBe('oak-top-1400');
    const build = withParts(standard('single', 1), after);
    const lines = requirements([{ config: build, qty: 2 }]).parts;
    expect(lines.find(l => l.part.id === 'oak-top-1400')).toMatchObject({ qty: 2 });
    expect(lines.some(l => l.part.id === 'tabletop')).toBe(false);
  });
});

describe('component identity', () => {
  it('prices by the component a part names where two components share a size; older designs as before', () => {
    catalogue([part('rival-top', { priceDouble: 9999, priceSingle: 9999 })], [{ part: 'rival-top', kind: 'top', w: 120, d: 60, h: 2.5 }]);
    const p: FreePart = { id: 'p1', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0 };
    expect(pieceOf(p).piece.part).toBe('tabletop');                           // no name: the first, as before
    expect(pieceOf({ ...p, partId: 'rival-top' }).piece.part).toBe('rival-top');
    expect(pieceOf({ ...p, partId: 'tabletop' }).piece.part).toBe('tabletop');
    // Stretched: from its own component's size (not the nearest of all).
    const wide = { ...p, w: 150, partId: 'rival-top' };
    expect(pieceOf(wide)).toMatchObject({ piece: { part: 'rival-top' }, ratio: 1.25 });
    expect(piecePrice('top', PIECES.top.findIndex(q => q.part === 'rival-top'))).toBe(9999);
  });

  it('survives moving, turning, copying and saving', () => {
    catalogue([part('x-top', { info: { sku: 'XT', model: MODEL('b'.repeat(64)), modelVersion: 2 } })], [{ part: 'x-top', kind: 'top', w: 160, d: 80, h: 2.5 }]);
    const placed = placePiece([], 'top', PIECES.top.findIndex(q => q.part === 'x-top'), 10, 20);
    expect(placed).toMatchObject({ partId: 'x-top', partVersion: 2, sku: 'XT' });
    const moved = turnPart({ ...placed, x: 99, y: -5 }), copy = duplicateOf(moved, 'p9');
    for (const q of stampParts([moved, copy])) expect(q).toMatchObject({ partId: 'x-top', partVersion: 2, sku: 'XT' });
    // The component's model replaced since: the saved part keeps the version it was placed with.
    PARTS['x-top'].info = { ...PARTS['x-top'].info, model: MODEL('c'.repeat(64)), modelVersion: 3 };
    expect(stampParts([moved])[0].partVersion).toBe(2);
  });

  it('gives standard-build parts their component and slot, and opens designs with and without them', () => {
    const parts = assemblyToFree(standard('double', 4));
    expect(parts.find(p => p.kind === 'top')).toMatchObject({ partId: 'tabletop', slot: 'top:f:0' });
    expect(parts.find(p => p.kind === 'midLeg')).toMatchObject({ partId: 'midLegDouble', slot: 'mid:1' });
    const project = (list: unknown[]) => {
      currentProject.set(createDefaultProject());
      addWorkstation({ ...DEFAULT_WORKSTATION, ...standard('double', 4), parts: list } as never, { x: 400, y: 400 });
      const saved = JSON.parse(JSON.stringify(get(currentProject)));
      currentProject.set(null);
      return saved;
    };
    expect(() => readProject(project(parts))).not.toThrow();
    expect(() => readProject(project(parts.map(({ slot: _s, sku: _k, partId: _i, ...p }) => p)))).not.toThrow();
    expect(() => readProject(project([{ ...parts[0], slot: 'roof:1' }, ...parts.slice(1)]))).toThrow(/slot/);
    expect(() => readProject(project([{ ...parts[0], sku: '' }, ...parts.slice(1)]))).toThrow(/sku/);
  });
});

describe('component models', () => {
  const hist = (v: number, h: string) => ({ ...MODEL(h.repeat(64)), version: v, replacedAt: 1 });
  it('draws the version a part names, from the history once replaced; nothing newer by itself', () => {
    PARTS.tabletop.info = { model: MODEL('3'.repeat(64)), modelVersion: 3, modelHistory: [hist(1, '1'), hist(2, '2')], modelFit: 'stretch', modelTurn: 90 };
    expect(modelFor({ partId: 'tabletop', partVersion: 3 })).toMatchObject({ ref: { hash: '3'.repeat(64), version: 3, fit: 'stretch', turn: 90 } });
    expect(modelFor({ partId: 'tabletop', partVersion: 2 })).toMatchObject({ ref: { hash: '2'.repeat(64), version: 2 } });
    expect(modelFor({ partId: 'tabletop', partVersion: 7 })).toEqual({ ref: null, why: 'version-gone', latest: 3 });
    expect(modelFor({ partId: 'tabletop' })).toEqual({ ref: null, why: 'not-pinned', latest: 3 });
    expect(modelFor({ partId: 'b1LegDouble', partVersion: 1 })).toEqual({ ref: null, why: 'no-model' });
    expect(modelFor({})).toEqual({ ref: null, why: 'no-component' });
    expect(modelFor({ partId: 'tabletop', partVersion: 2 })).toMatchObject({ ref: { fit: 'stretch' } });
  });

  it('sizes a model only as its component allows', () => {
    const top = { kind: 'top' as const, w: 120, d: 60, h: 2.5 };
    const exact = { width: 120.4, depth: 60, height: 2.5 };
    expect(fitModel(exact, top, 'fixed', null)).toEqual({ ok: true, scale: [1, 1, 1], turn: 0 });
    // Drawn along its depth: turned a quarter, found either way round when it says no turn of its own.
    expect(fitModel({ width: 60, depth: 120, height: 2.5 }, top, 'fixed', null)).toMatchObject({ ok: true, turn: 90 });
    expect(fitModel({ width: 60, depth: 120, height: 2.5 }, top, 'fixed', 0)).toMatchObject({ ok: false });
    // Fixed: not at another size. Uniform: same proportions only. Stretch: along the kind's stretching sizes.
    const wide = { ...top, w: 160 };
    expect(fitModel(exact, wide, 'fixed', 0).ok).toBe(false);
    expect(fitModel({ width: 60, depth: 30, height: 1.25 }, top, 'uniform', 0)).toMatchObject({ ok: true, scale: [2, 2, 2] });
    expect(fitModel(exact, wide, 'uniform', 0).ok).toBe(false);
    const st = fitModel(exact, { ...wide, d: 80 }, 'stretch', 0);
    expect(st.ok && st.scale.map(v => Math.round(v * 100) / 100)).toEqual([1.33, 1, 1.33]);
    expect(fitModel(exact, { ...top, h: 5 }, 'stretch', 0).ok).toBe(false);   // a top's thickness does not stretch
    // A model a little over its nominal size (handles, castors) is still drawn as it; one of another size is not.
    const ped = { kind: 'pedestal' as const, w: 45, d: 45, h: 65 };
    expect(fitModel({ width: 45, depth: 47, height: 65 }, ped, 'fixed', 0).ok).toBe(true);
    expect(fitModel({ width: 45, depth: 60, height: 65 }, ped, 'fixed', 0).ok).toBe(false);
    expect(fitModel({ width: 140, depth: 60, height: 2.5 }, top, 'fixed', 0).ok).toBe(false);
  });
});
