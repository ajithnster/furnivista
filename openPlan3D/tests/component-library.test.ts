/** The Parts Library's component model (componentQuery.ts): search and filters, the edit form's checks and
 *  what is sent, sizes, versions of a placed part, usage; and that designs keep working with and without
 *  the new part identity (placePiece, readProject). */
import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { addWorkstation, createDefaultProject, currentProject } from '$lib/stores/project';
import { readProject } from '$lib/utils/projectValidation';
import { DEFAULT_WORKSTATION } from '$lib/workstation/workstationItem';
import { PARTS, PIECES, applyCatalog, pieceOf, type CatalogPiece, type FreePart } from '$lib/workstation/workstationBom';
import { placePiece, resizePart, stampParts } from '$lib/workstation/workstationLayout';
import {
  asComponent, categoryTree, checkComponent, draftOf, filterComponents, infoOf, kindsOf, piecesOf, placedVersion, searchText,
  sizeMm, sizeText, usageCount, type Component,
} from '$lib/catalog/componentQuery';
import type { CatalogueCategory } from '$lib/catalog/catalogueQuery';

afterEach(() => currentProject.set(null));

const cats: CatalogueCategory[] = [
  { id: 'cat-surface000', name: 'Work surfaces', parent: null, sort: 1 },
  { id: 'cat-tabletops0', name: 'Tabletops', parent: 'cat-surface000', sort: 0 },
  { id: 'cat-struct0000', name: 'Structural components', parent: null, sort: 0 },
  { id: 'cat-legs000000', name: 'Legs', parent: 'cat-struct0000', sort: 0 },
];
const names = new Map(cats.map(c => [c.id, c.name]));
const pieces: CatalogPiece[] = [
  { part: 'tabletop', kind: 'top', w: 120, d: 60, h: 2.5 },
  { part: 'b1LegDouble', kind: 'b1Leg', w: 6, d: 108, h: 72.5 },
];
const comp = (over: Partial<Component> = {}): Component => asComponent({
  id: 'tabletop', name: 'Tabletop, 25 mm OSL', size: '1200 × 600', kind: 'made', priceDouble: 1000, priceSingle: 900,
  info: { sku: 'WS-TOP-1200', manufacturer: 'In-house', category: 'cat-surface000', subcategory: 'cat-tabletops0', material: 'Pre-laminated board', finish: 'Oak' },
  status: 'active', updatedAt: 5, ...over,
});
const leg = comp({ id: 'b1LegDouble', name: 'B1 leg double', size: undefined, info: { category: 'cat-struct0000', subcategory: 'cat-legs000000', material: 'Aluminium' } });
const fixing = comp({ id: 'clamp', name: 'Clamp', size: undefined, kind: 'bought', info: {}, status: 'archived' });

describe('components', () => {
  it('reads an older catalogue part (no description, no status) as an active component', () => {
    const c = asComponent({ id: 'x', name: 'X', kind: 'made', priceDouble: null, priceSingle: null });
    expect(c).toMatchObject({ info: {}, status: 'active' });
  });

  it('finds components by name, SKU, code, manufacturer, category, material and laid-out kind', () => {
    const list = [comp(), leg, fixing];
    const find = (query: string, status: 'active' | 'archived' | 'all' = 'all') => filterComponents(list, { query, status }, names, pieces).map(c => c.id);
    expect(find('ws-top')).toEqual(['tabletop']);
    expect(find('b1legdouble')).toEqual(['b1LegDouble']);
    expect(find('in-house')).toEqual(['tabletop']);
    expect(find('legs aluminium')).toEqual(['b1LegDouble']);
    expect(find('1200x600')).toEqual(['tabletop']);          // the sheet's size, × or x
    expect(find('b1Leg')).toEqual(['b1LegDouble']);           // the kind it is laid out as
    expect(find('clamp')).toEqual(['clamp']);
    expect(find('clamp', 'active')).toEqual([]);              // archived is left out of the active list
    expect(filterComponents(list, { category: 'cat-struct0000' }).map(c => c.id)).toEqual(['b1LegDouble']);
    expect(filterComponents(list, { subcategory: 'cat-tabletops0' }).map(c => c.id)).toEqual(['tabletop']);
    expect(filterComponents([comp({ info: { model: { hash: 'h', filename: 'a.glb', bytes: 9 } } }), leg], { withModel: true }).map(c => c.id)).toEqual(['tabletop']);
    expect(searchText(comp(), names)).toContain('work surfaces');
  });

  it('orders categories as a tree', () => {
    expect(categoryTree(cats).map(n => [n.top.name, n.subs.map(s => s.name)])).toEqual([
      ['Structural components', ['Legs']], ['Work surfaces', ['Tabletops']]]);
  });

  it('sizes a component from its specified dimensions, else from how the designer lays it out', () => {
    expect(sizeMm(comp(), pieces)).toEqual({ l: 1200, w: 600, h: 25 });
    expect(sizeMm(comp({ info: { dimensions: { l: 120, w: 60, h: 2.5 }, unit: 'cm' } }), pieces)).toEqual({ l: 1200, w: 600, h: 25 });
    expect(sizeText(sizeMm(leg, pieces))).toBe('60 × 1080 × 725 mm');
    expect(sizeMm(fixing, pieces)).toBeNull();
    expect(piecesOf('b1LegDouble', pieces)).toHaveLength(1);
    expect(kindsOf('tabletop', pieces)).toEqual(['top']);
    expect(kindsOf('clamp', pieces)).toEqual([]);
  });

  it('checks the edit form as the server does', () => {
    const ok = draftOf(comp());
    expect(checkComponent(ok, cats)).toEqual({});
    expect(checkComponent({ ...ok, name: ' ' }, cats).name).toBeTruthy();
    expect(checkComponent({ ...ok, sku: 'bad sku!' }, cats).sku).toBeTruthy();
    expect(checkComponent(ok, cats, new Set(['ws-top-1200'])).sku).toMatch(/already/);
    expect(checkComponent({ ...ok, category: 'cat-tabletops0' }, cats).category).toBeTruthy();       // a subcategory is not a category
    expect(checkComponent({ ...ok, subcategory: 'cat-legs000000' }, cats).subcategory).toBeTruthy(); // nor of another category
    expect(checkComponent({ ...ok, l: '-3' }, cats).l).toBeTruthy();
    expect(checkComponent({ ...ok, unitPrice: '10', currency: '' }, cats).currency).toBeTruthy();
    expect(checkComponent({ ...ok, weight: 'x' }, cats).weight).toBeTruthy();
    // number inputs hand the form numbers, and null when cleared
    expect(checkComponent({ ...ok, l: 1200, w: 600, h: null, weight: 18.5, unitPrice: null }, cats)).toEqual({});
    expect(checkComponent({ ...ok, l: -3 }, cats).l).toBeTruthy();
    expect(infoOf({ ...ok, l: 1200, w: 600, h: null, weight: 18.5 }).dimensions).toEqual({ l: 1200, w: 600 });
    // Everything optional but the name.
    expect(checkComponent({ ...draftOf(fixing), category: '' }, cats)).toEqual({});
  });

  it('sends only what is filled in, and keeps the model and picture through an edit', () => {
    const model = { hash: 'a'.repeat(64), filename: 'top.glb', bytes: 2048, width: 120 };
    const d = { ...draftOf(comp({ info: { ...comp().info, model, image: 'b'.repeat(64) } })), l: '1200', w: '600', h: '', weight: '18.5', unitPrice: '4200', currency: 'INR' };
    expect(infoOf(d)).toEqual({ sku: 'WS-TOP-1200', manufacturer: 'In-house', category: 'cat-surface000', subcategory: 'cat-tabletops0',
      material: 'Pre-laminated board', finish: 'Oak', dimensions: { l: 1200, w: 600 }, unit: 'mm', weight: 18.5, unitPrice: 4200, currency: 'INR',
      image: 'b'.repeat(64), model });
    expect(infoOf(draftOf(fixing))).toEqual({});
  });

  it('keeps the assembly description (sizing, turn, fixing, mounting, compatible list) through an edit', () => {
    const info = { ...comp().info, modelFit: 'uniform' as const, modelTurn: 90 as const, connection: 'clamp' as const, mounting: 'top-edge' as const, fitsWith: ['tabletop'] };
    const d = draftOf(comp({ info }));
    expect(d).toMatchObject({ modelFit: 'uniform', modelTurn: 90, connection: 'clamp', mounting: 'top-edge', fitsWith: ['tabletop'] });
    expect(infoOf(d)).toMatchObject({ modelFit: 'uniform', modelTurn: 90, connection: 'clamp', mounting: 'top-edge', fitsWith: ['tabletop'] });
    // Not given: nothing sent, so the server stores nothing.
    const blank = infoOf({ ...d, modelFit: '', modelTurn: 0, connection: '', mounting: '', fitsWith: [] });
    for (const k of ['modelFit', 'modelTurn', 'connection', 'mounting', 'fitsWith']) expect(blank).not.toHaveProperty(k);
  });

  it('tells a placed part apart from a newer model of its component', () => {
    const c = comp({ info: { model: { hash: 'h', filename: 'a.glb', bytes: 9 }, modelVersion: 3 } });
    const part: FreePart = { id: 'p1', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0 };
    expect(placedVersion({ ...part, partId: 'tabletop', partVersion: 2 }, c)).toMatchObject({ used: 2, current: 3, changed: true, archived: false });
    expect(placedVersion({ ...part, partId: 'tabletop', partVersion: 3 }, c).changed).toBe(false);
    expect(placedVersion(part, c).changed).toBe(false);                         // an older design: no version recorded
    expect(placedVersion(part, comp({ status: 'archived' })).archived).toBe(true);
  });

  it('counts the saved products that lay a part out', () => {
    const top: FreePart = { id: 'p1', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0 };
    const builds = [{ parts: [top] }, { parts: [{ ...top, kind: 'glass' as const, w: 120, d: 0.8, h: 35 }] }, {}, { parts: [{ ...top, partId: 'tabletop' }] }];
    const of = (p: FreePart) => pieceOf(p).piece.part;
    expect(usageCount('tabletop', builds, of)).toBe(2);
    expect(usageCount('glass350', builds, of)).toBe(1);
    expect(usageCount('clamp', builds, of)).toBe(0);
  });
});

describe('designs and component identity', () => {
  it('keeps a saved part\'s component through stretching, and infers no identity from a size (Step 2B.1)', () => {
    const top = placePiece([], 'top', 0, 0, 0);
    const stretched = resizePart({ ...top, id: 'p2' }, 'w', 157);
    const plain: FreePart = { id: 'p3', kind: 'b1Leg', x: 0, y: 0, w: 6, d: 108, h: 72.5, rot: 0 };   // an older design's part
    const stale = { ...plain, id: 'p4', partId: 'stale', partVersion: 9 };
    const [a, b, c, d] = stampParts([top, stretched, plain, stale]);
    expect(a).toEqual(top);                                                    // unchanged
    expect(top.confirmed).toBe(true);                                          // placed from the library: chosen explicitly
    expect(b.partId).toBe('tabletop');                                         // stretched from the tabletop (Phase 5: kept)
    expect(c).toEqual(plain);                                                  // unnamed stays unnamed: chosen in the identity review
    expect(d.partId).toBe(pieceOf(plain).piece.part);                          // resized to exactly another component (all 3 sizes)
    expect(d.partVersion).toBeUndefined();
    expect(d.confirmed).toBeUndefined();                                       // ... and not confirmed
    // A size matching another component only on its price dimension (a 185 mm deep tray of a 1401 tray's length) is not it.
    const tray: FreePart = { id: 'p5', kind: 'wireTray', x: 0, y: 0, w: 112, d: 18.5, h: 15, rot: 0, partId: 'wireTraySingle' };
    expect(stampParts([tray])[0]).toEqual(tray);
    // A confirmed part keeps its component whatever its size.
    const kept = { ...stale, partId: 'tabletop', confirmed: true };
    expect(stampParts([kept])[0]).toEqual(kept);
  });
  it('places a piece with its component id and the model version it was placed with', () => {
    const before = placePiece([], 'top', 0, 0, 0);
    expect(before).toMatchObject({ kind: 'top', partId: 'tabletop' });
    expect(before.partVersion).toBeUndefined();                                  // no model yet
    const tabletop = { ...PARTS.tabletop, priceDouble: 1, priceSingle: 1, info: { model: { hash: 'h', filename: 'a.glb', bytes: 9 }, modelVersion: 2 } };
    applyCatalog({ materials: [], parts: [tabletop], pieces: [] });
    try {
      expect(placePiece([], 'top', 0, 0, 0)).toMatchObject({ partId: 'tabletop', partVersion: 2 });
      expect(PIECES.top[0].part).toBe('tabletop');
    } finally { delete (PARTS.tabletop as { info?: unknown }).info; }
  });

  it('opens designs with and without part identity, and refuses a broken one', () => {
    const project = createDefaultProject();
    currentProject.set(project);
    const part = (over = {}): FreePart => ({ id: 'p1', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0, ...over });
    addWorkstation({ ...DEFAULT_WORKSTATION, seats: 1, sides: 'single', parts: [part()] } as never, { x: 400, y: 400 });
    const saved = () => JSON.parse(JSON.stringify(get(currentProject)));
    const ws = (p: ReturnType<typeof saved>) => p.floors[0].furniture.find((f: { workstation?: unknown }) => f.workstation).workstation;
    // Older design: no partId.
    expect(ws(readProject(saved())).parts[0].partId).toBeUndefined();
    // Phase 4 design: kept as saved.
    const withId = saved(); ws(withId).parts[0] = part({ partId: 'tabletop', partVersion: 2 });
    expect(ws(readProject(withId)).parts[0]).toMatchObject({ partId: 'tabletop', partVersion: 2 });
    const broken = saved(); ws(broken).parts[0] = part({ partVersion: 0 });
    expect(() => readProject(broken)).toThrow(/partVersion/);
    const blank = saved(); ws(blank).parts[0] = part({ partId: '' });
    expect(() => readProject(blank)).toThrow(/partId/);
  });
});
