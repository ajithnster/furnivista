import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachCustomModel, prepareCustomModel } from '$lib/services/customModelImport';
import { placeCustomModel } from '$lib/services/customModels';
import { validateCustomModelDefinitions } from '$lib/utils/customModelDefinitions';
import { readProject } from '$lib/utils/projectValidation';
import { checkDraft, copySku, distinct, filterProducts, formatMoney, placementWidth, priceOf, replacedBuiltins, productMatches, proportionMismatch, sizeCm, sortProducts, toCm,
  type CatalogueCategory, type CatalogueProduct } from '$lib/catalog/catalogueQuery';
import { roomProject } from './fixtures/project';

const cats: CatalogueCategory[] = [
  { id: 'cat-chairs0000', name: 'Office chairs', parent: null, sort: 0 },
  { id: 'cat-mesh000000', name: 'Mesh chairs', parent: 'cat-chairs0000', sort: 1 },
  { id: 'cat-storage000', name: 'Storage cabinets', parent: null, sort: 2 },
];
const product = (over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  id: 'cp-000000000001', status: 'active', createdAt: 1, updatedAt: 1, name: 'Aero task chair', sku: 'AC-100', category: 'cat-chairs0000',
  subcategory: null, brand: 'Acme', type: 'Task chair', unit: 'mm', width: 650, depth: 600, height: 1100, model: null, variants: [], ...over,
});

describe('catalogue prices and shop link', () => {
  const p = product({ price: 19399, listPrice: 22000, currency: 'INR', url: 'https://shop.example.com/ergion',
    variants: [{ id: 'v-00000001', name: 'Black', sku: 'AC-100-B', swatch: '#333333' },
      { id: 'v-00000002', name: 'Grey', sku: 'AC-100-G', price: 21000, listPrice: 23000 }] });
  it('shows a variant\'s own price, else the product\'s, and the range when none is chosen', () => {
    expect(priceOf(p)).toEqual({ from: 19399, to: 21000, list: null });
    expect(priceOf(p, 'v-00000001')).toEqual({ from: 19399, to: 19399, list: 22000 });
    expect(priceOf(p, 'v-00000002')).toEqual({ from: 21000, to: 21000, list: 23000 });
    expect(priceOf(product())).toBeNull();
    expect(priceOf(product({ price: 5, currency: 'INR' }))).toEqual({ from: 5, to: 5, list: null });
  });
  it('places a near-real-size model of another shape at its own size, else scales it to the listed width', () => {
    const m = (w: number, d: number, h: number) => ({ hash: 'a'.repeat(64), filename: 'm.glb', bytes: 1, width: w, depth: d, height: h });
    // Listed 600 × 620 × 1265 mm; the model measures 73.7 × 70 × 105.8 cm: kept at 73.7 cm.
    expect(placementWidth(product({ width: 600, depth: 620, height: 1265, model: m(73.7, 70, 105.8) }))).toBe(73.7);
    // Same shape: scaled to the listed width.
    expect(placementWidth(product({ width: 650, depth: 600, height: 1100, model: m(130, 120, 220) }))).toBe(65);
    // Another shape but far from real size (a model in other units): scaled to the listed width.
    expect(placementWidth(product({ width: 600, depth: 620, height: 1265, model: m(7370, 7000, 10580) }))).toBe(60);
    // No model size known: the listed width.
    expect(placementWidth(product({ model: { hash: 'a'.repeat(64), filename: 'm.glb', bytes: 1 } }))).toBe(65);
  });
  it('formats rupees with Indian grouping', () => {
    expect(formatMoney(115000, 'INR')).toBe('₹1,15,000');
    expect(formatMoney(19399, 'INR')).toBe('₹19,399');
  });
  it('checks prices, the currency, swatches and the link', () => {
    expect(checkDraft(p, cats, [])).toEqual([]);
    const fields = (over: Partial<CatalogueProduct>) => checkDraft({ ...p, ...over }, cats, []).map(x => x.field);
    expect(fields({ currency: null })).toEqual(['currency']);
    expect(fields({ currency: 'rs' })).toEqual(['currency']);
    expect(fields({ listPrice: 100 })).toEqual(['listPrice']);
    expect(fields({ price: -1 })).toEqual(['price']);
    expect(fields({ url: 'javascript:alert(1)' })).toEqual(['url']);
    expect(fields({ swatch: 'grey' })).toEqual(['swatch']);
    expect(fields({ variants: [{ name: 'A', sku: 'AC-100-A', swatch: 'grey', price: 9, listPrice: 1 }] })).toEqual(['variants', 'variants']);
    expect(checkDraft(product({ currency: null }), cats, [])).toEqual([]);   // no prices: no currency needed
  });
});

describe('built-in products a catalogue product stands for', () => {
  it('matches by any shared SKU (case ignored), only for active products that can be placed', () => {
    const shop = { builtin_a: ['X-1', 'X-1-BLK'], builtin_b: ['Y-9'], builtin_c: [''] };
    const active = product({ sku: 'Z-1', variants: [{ id: 'v-00000001', name: 'Black', sku: 'x-1-blk', model: { hash: 'b'.repeat(64), filename: 'b.glb', bytes: 1 } }] });
    expect(replacedBuiltins([product({ sku: 'Y-9' })], shop).size).toBe(0);   // no 3D model: the built-in stays
    expect([...replacedBuiltins([active], shop)]).toEqual(['builtin_a']);
    expect(replacedBuiltins([{ ...active, status: 'archived' }], shop).size).toBe(0);
    expect(replacedBuiltins([], shop).size).toBe(0);
  });
});

describe('catalogue search, filters and sorting', () => {
  const a = product();
  const b = product({ id: 'cp-000000000002', name: 'Low cabinet', sku: 'ST-20/B', category: 'cat-storage000', brand: 'Other', createdAt: 5,
    model: { hash: 'f'.repeat(64), filename: 'c.glb', bytes: 100 }, variants: [{ id: 'v-00000001', name: 'Oak', sku: 'ST-20/OAK', finish: 'Oak' }] });
  const c = product({ id: 'cp-000000000003', name: 'Old chair', sku: 'OC-1', status: 'archived', createdAt: 9 });
  it('finds by name, SKU (spaces and punctuation ignored), a variant SKU and finish', () => {
    expect(productMatches(a, 'aero')).toBe(true);
    expect(productMatches(a, 'ac100')).toBe(true);
    expect(productMatches(b, 'st 20 oak')).toBe(true);
    expect(productMatches(b, 'oak')).toBe(true);
    expect(productMatches(a, 'cabinet')).toBe(false);
  });
  it('filters by category, brand, model and status; sorts by name, category and recently added', () => {
    const all = [a, b, c];
    expect(filterProducts(all, {}).map(p => p.sku)).toEqual(['AC-100', 'ST-20/B']);
    expect(filterProducts(all, { status: 'all' })).toHaveLength(3);
    expect(filterProducts(all, { status: 'archived' }).map(p => p.sku)).toEqual(['OC-1']);
    expect(filterProducts(all, { category: 'cat-storage000' }).map(p => p.sku)).toEqual(['ST-20/B']);
    expect(filterProducts(all, { brand: 'acme' }).map(p => p.sku)).toEqual(['AC-100']);
    expect(filterProducts(all, { model: 'with' }).map(p => p.sku)).toEqual(['ST-20/B']);
    expect(filterProducts(all, { model: 'without' }).map(p => p.sku)).toEqual(['AC-100']);
    expect(sortProducts(all, 'name').map(p => p.sku)).toEqual(['AC-100', 'ST-20/B', 'OC-1']);
    expect(sortProducts(all, 'recent').map(p => p.sku)).toEqual(['OC-1', 'ST-20/B', 'AC-100']);
    expect(sortProducts([{ name: 'b', categoryName: 'Z' }, { name: 'a', categoryName: 'Z' }, { name: 'c', categoryName: 'A' }], 'category').map(p => p.name)).toEqual(['c', 'a', 'b']);
    expect(distinct(['Acme', 'acme ', 'Other', null])).toEqual(['Acme', 'Other']);
  });
  it('converts units and lets a variant override a size', () => {
    expect(toCm(650, 'mm')).toBeCloseTo(65);
    expect(toCm(2, 'in')).toBeCloseTo(5.08);
    const p = product({ variants: [{ id: 'v-00000002', name: 'Wide', sku: 'AC-100-W', width: 800 }] });
    expect(sizeCm(p)).toEqual({ width: 65, depth: 60, height: 110 });
    expect(sizeCm(p, 'v-00000002').width).toBeCloseTo(80);
  });
});

describe('product form checks', () => {
  const others = [product({ id: 'cp-000000000009', name: 'Taken', sku: 'TAKEN-1', variants: [{ id: 'v-1', name: 'x', sku: 'TAKEN-1-B' }] })];
  const draft = () => ({ ...product(), id: undefined });
  it('accepts a complete product', () => expect(checkDraft(draft(), cats, others)).toEqual([]));
  it('explains each problem', () => {
    const problems = checkDraft({ ...draft(), name: ' ', sku: 'taken-1-b', category: 'cat-mesh000000', width: 0, depth: null, weight: -1,
      variants: [{ name: '', sku: 'AC-100-BIG' }, { name: 'Big', sku: 'ac-100-big', height: -5 }] }, cats, others);
    const text = problems.map(p => p.message).join('\n');
    expect(problems.map(p => p.field)).toEqual(['name', 'sku', 'category', 'width', 'depth', 'weight', 'variants', 'variants', 'variants']);
    expect(text).toContain('already used by Taken');
    expect(text).toContain('Variant 1: enter its name');
    expect(text).toContain('Variant 2: give it its own SKU');
    expect(text).toContain("Variant 2: the height must be above 0");
  });
  it('wants a subcategory of the chosen category', () => {
    expect(checkDraft({ ...draft(), subcategory: 'cat-mesh000000' }, cats, [])).toEqual([]);
    expect(checkDraft({ ...draft(), category: 'cat-storage000', subcategory: 'cat-mesh000000' }, cats, [])[0].field).toBe('subcategory');
  });
  it('picks a free SKU for a copy and measures a model that does not fit', () => {
    expect(copySku('AC-100', new Set(['ac-100-copy']))).toBe('AC-100-COPY-2');
    expect(proportionMismatch({ hash: '', filename: '', bytes: 1, width: 65, depth: 60, height: 110 }, { width: 65, depth: 60, height: 110 })).toBe(0);
    expect(proportionMismatch({ hash: '', filename: '', bytes: 1, width: 65, depth: 60, height: 110 }, { width: 130, depth: 60, height: 110 })).toBeGreaterThan(0.9);
  });
});

describe('placing a catalogue product in a plan', () => {
  const bytes = readFileSync('tests/fixtures/local-model-textured-box.glb');
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 32, height: 24, close: vi.fn() }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('names the product on the model, keeps two products with the same GLB apart and scales to the product width', async () => {
    const prepared = await prepareCustomModel(new File([bytes], 'Box.glb'));
    try {
      const link = { id: 'cp-000000000001', sku: 'AC-100', name: 'Aero' };
      const one = attachCustomModel(roomProject(), prepared, { name: 'Aero', sourceUrl: 'https://example.com/a', width: 50, catalogProduct: link }, []);
      expect(one.model.catalogProduct).toEqual(link);
      expect(one.model.width).toBeCloseTo(50);
      expect(one.model.height).toBeCloseTo(25);
      // The same GLB as another product's variant: a second model, the same attachment.
      const two = attachCustomModel(one.project, prepared, { name: 'Other', catalogProduct: { id: 'cp-000000000002', sku: 'X-1', variantId: 'v-00000001' } }, []);
      expect(two.reused).toBe(false);
      expect(two.project.customModels).toHaveLength(2);
      expect(Object.keys(two.project.projectPackage!.assets)).toHaveLength(1);
      // Placing it again reuses its model; a plain import of the same file stays unlinked.
      expect(attachCustomModel(two.project, prepared, { name: 'Aero', catalogProduct: link }, []).reused).toBe(true);
      const plain = attachCustomModel(two.project, prepared, { name: 'Box' }, []);
      expect(plain.model.catalogProduct).toBeUndefined();
      expect(plain.project.customModels).toHaveLength(3);
      // A placed piece leads to its product through its model; the plan still reads back.
      const placed = placeCustomModel(plain.project, one.model.id, { x: 100, y: 100 });
      const item = placed.floors.find(f => f.id === placed.activeFloorId)!.furniture.at(-1)!;
      expect(placed.customModels!.find(m => m.id === item.customModelId)!.catalogProduct!.sku).toBe('AC-100');
      expect(readProject(JSON.parse(JSON.stringify(placed))).customModels!.find(m => m.id === one.model.id)!.catalogProduct).toEqual(link);
    } finally { prepared.dispose(); }
  });

  it('refuses a malformed catalogue link and leaves older models alone', () => {
    const base = { id: 'model-a', name: 'A', assetName: 'a.glb', sourceFilename: 'a.glb', sha256: 'a'.repeat(64), byteLength: 100, width: 1, depth: 1, height: 1 };
    expect(() => validateCustomModelDefinitions([base])).not.toThrow();
    expect(() => validateCustomModelDefinitions([{ ...base, catalogProduct: { id: 'cp-1', sku: 'S' } }])).not.toThrow();
    expect(() => validateCustomModelDefinitions([{ ...base, catalogProduct: { id: '', sku: 'S' } }])).toThrow('catalogue product');
    expect(() => validateCustomModelDefinitions([{ ...base, catalogProduct: 'cp-1' }])).toThrow('catalogue product');
  });
});
