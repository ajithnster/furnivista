/** Phase 8, quotations from the office plan: what the plan sends to be priced (by identity only, never a price):
 *  legacy store products (the six Rockworth chairs) by catalog id and finish, workstations by build (different
 *  configurations apart, the same one counted), Furniture Library products by product and variant, and every other
 *  piece by catalog id to be listed as not quoted. Each piece once; symbols never. Also the PDF of a kept quote, the
 *  office site switch, and that the house-plan showroom's quote page link is unchanged. */
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/public';
import { collectPlanQuote, planQuoteEnabled, quoteSections, type PlanQuote, type QuoteLine } from '$lib/services/planQuote';
import { planQuotePdf } from '$lib/services/planQuotePdf';
import { quoteItems, quoteItemsParam, type ShopProduct } from '$lib/services/shopQuote';
import { createDefaultProject } from '$lib/stores/project';
import { WORKSTATION_ID, workstationFields } from '$lib/workstation/workstationItem';
import type { CustomModelDef, FurnitureItem, Project, WorkstationBuild } from '$lib/models/types';

const publicEnv = env as Record<string, string | undefined>;
afterEach(() => { delete publicEnv.PUBLIC_TEMPLATE_SET; delete publicEnv.PUBLIC_CATALOG_ENDPOINT; });

let n = 0;
const at = { position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } };
const piece = (catalogId: string, extra: Partial<FurnitureItem> = {}): FurnitureItem => ({ id: `f${n++}`, catalogId, ...at, ...extra });
const ROCKWORTH = ['rockworth_aurex', 'rockworth_clutch_gt', 'rockworth_ergion', 'rockworth_ergion_mid_back', 'rockworth_poise', 'rockworth_tryst'];
const B4: WorkstationBuild = { name: 'B1 4-seat', sides: 'double', seats: 4, pedestal: true, privacy: 'glass', wireTray: true, flipbox: false, namePlate: false,
  config: { id: 'cfg-b4', priced: { price: 84500, at: 1 } } };
const B6: WorkstationBuild = { ...B4, name: 'B1 6-seat', seats: 6, config: { id: 'cfg-b6', priced: { price: 120000, at: 1 } } };
const workstation = (build: WorkstationBuild, partColors?: Record<string, string>) =>
  piece(WORKSTATION_ID, { ...workstationFields(build as never), ...(partColors ? { partColors } : {}) });
const model = (id: string, productId: string | null, variantId?: string): CustomModelDef => ({
  id, name: `Model ${id}`, sha256: 'a'.repeat(64), sourceUrl: `opasset:${id}`, ...(productId ? { catalogProduct: { id: productId, sku: `SKU-${id}`, name: `Product ${id}`, ...(variantId ? { variantId } : {}) } } : {}),
} as CustomModelDef);

function plan(furniture: FurnitureItem[], customModels: CustomModelDef[] = [], floors = 1): Project {
  const p = createDefaultProject('HQ');
  p.floors[0].furniture = furniture;
  for (let i = 1; i < floors; i++) p.floors.push({ ...p.floors[0], id: `floor${i}`, furniture: furniture.map(f => ({ ...f, id: `${f.id}-${i}` })) });
  p.customModels = customModels;
  return p;
}

describe('collecting the plan', () => {
  it('sends all six Rockworth chairs by catalog id, counted, with their finish apart', () => {
    const items = collectPlanQuote(plan([...ROCKWORTH.map(id => piece(id)), piece('rockworth_aurex'), piece('rockworth_aurex', { finish: 'White' })]));
    expect(items).toEqual([
      { kind: 'plan', catalogId: 'rockworth_aurex', name: 'rockworth_aurex', qty: 2 },
      ...ROCKWORTH.slice(1).map(id => ({ kind: 'plan', catalogId: id, name: id, qty: 1 })),
      { kind: 'plan', catalogId: 'rockworth_aurex', finish: 'White', name: 'rockworth_aurex', qty: 1 },
    ]);
    expect(items.some(i => 'price' in i || 'unitPrice' in i)).toBe(false);
  });

  it('sends workstations by build: the same configuration counted, different ones apart, colours apart', () => {
    const items = collectPlanQuote(plan([workstation(B4), workstation(B4), workstation(B6), workstation(B4, { top: '#7a5236' })]));
    expect(items.map(i => [i.kind, i.kind === 'workstation' ? i.build.config?.id : '', i.qty, i.kind === 'workstation' ? i.partColors : undefined]))
      .toEqual([['workstation', 'cfg-b4', 2, undefined], ['workstation', 'cfg-b6', 1, undefined], ['workstation', 'cfg-b4', 1, { top: '#7a5236' }]]);
    // The build goes as placed; its price when saved is checked on the server against the saved product, not trusted.
    expect((items[0] as { build: WorkstationBuild }).build).toEqual(B4);
    expect(items.some(i => 'layout' in i)).toBe(false);
  });

  it('a workstation placed before configurations were recorded also sends what it lays out to', () => {
    const { config: _, ...older } = B4;
    const [entry] = collectPlanQuote(plan([workstation(older as WorkstationBuild), workstation(older as WorkstationBuild)]));
    expect(entry.kind === 'workstation' && entry.qty).toBe(2);
    const layout = entry.kind === 'workstation' ? entry.layout ?? [] : [];
    expect(layout.length).toBeGreaterThan(5);
    for (const p of layout) {
      expect(Object.keys(p).every(k => ['kind', 'x', 'y', 'w', 'd', 'h', 'rot', 'slot', 'partId'].includes(k))).toBe(true);
      expect([p.x, p.y, p.w, p.d, p.h].every(Number.isFinite)).toBe(true);
    }
    expect(layout.some(p => p.kind === 'top') && layout.some(p => p.kind === 'pedestal')).toBe(true);
  });

  it('sends Furniture Library products (desks, tables, storage) by product and variant, counted over every floor', () => {
    const models = [model('m-desk', 'cp-000000000001'), model('m-table', 'cp-000000000002'), model('m-store-w', 'cp-000000000003', 'v-0000000a'),
      model('m-store-o', 'cp-000000000003', 'v-0000000b'), model('m-desk2', 'cp-000000000001')];
    const items = collectPlanQuote(plan([piece('desk_basic', { customModelId: 'm-desk' }), piece('desk_basic', { customModelId: 'm-desk2' }),
      piece('table_meeting', { customModelId: 'm-table' }), piece('bookshelf', { customModelId: 'm-store-w' }), piece('bookshelf', { customModelId: 'm-store-o' })], models, 2));
    expect(items).toEqual([
      { kind: 'library', productId: 'cp-000000000001', name: 'Product m-desk', sku: 'SKU-m-desk', qty: 4 },
      { kind: 'library', productId: 'cp-000000000002', name: 'Product m-table', sku: 'SKU-m-table', qty: 2 },
      { kind: 'library', productId: 'cp-000000000003', variantId: 'v-0000000a', name: 'Product m-store-w', sku: 'SKU-m-store-w', qty: 2 },
      { kind: 'library', productId: 'cp-000000000003', variantId: 'v-0000000b', name: 'Product m-store-o', sku: 'SKU-m-store-o', qty: 2 },
    ]);
  });

  it('counts each piece once, under the first identity it has, and leaves symbols out', () => {
    // A library product placed as a chair symbol id is the library product, not a generic chair; a priced detail is ignored.
    const items = collectPlanQuote(plan([
      piece('rockworth_aurex', { customModelId: 'm-lib' }),
      piece('desk_basic', { details: { price: 999 } as never }),
      piece('desk_basic', { customModelId: 'm-own' }),
      piece('chair_spot'),
      workstation(B4),
    ], [model('m-lib', 'cp-00000000000a'), model('m-own', null)]), id => `Name of ${id}`);
    expect(items).toEqual([
      { kind: 'library', productId: 'cp-00000000000a', name: 'Product m-lib', sku: 'SKU-m-lib', qty: 1 },
      { kind: 'plan', catalogId: 'desk_basic', name: 'Name of desk_basic', qty: 1 },
      { kind: 'plan', catalogId: 'desk_basic', name: 'Model m-own', qty: 1 },
      { kind: 'workstation', build: B4, qty: 1 },
    ]);
    expect(items.reduce((s, i) => s + i.qty, 0)).toBe(4);
  });

  it('is empty for no plan or an empty plan', () => {
    expect(collectPlanQuote(null)).toEqual([]);
    expect(collectPlanQuote(plan([]))).toEqual([]);
  });
});

describe('the office site and the showroom', () => {
  it('uses plan quotes only on the office site with the catalogue server', () => {
    expect(planQuoteEnabled()).toBe(false);
    publicEnv.PUBLIC_TEMPLATE_SET = 'workplace';
    expect(planQuoteEnabled()).toBe(false);
    publicEnv.PUBLIC_CATALOG_ENDPOINT = '/officein/api/catalog';
    expect(planQuoteEnabled()).toBe(true);
    delete publicEnv.PUBLIC_TEMPLATE_SET;
    expect(planQuoteEnabled()).toBe(false);
  });

  it('keeps the house-plan showroom quote page link as it was', () => {
    const shop: ShopProduct = { code: 'VH-1', productId: '1', name: 'Nash Sofa', url: '', priceFrom: 1, priceTo: 1, planId: 'verona_nash_sofa' };
    const counts = quoteItems(plan([piece('verona_nash_sofa'), piece('verona_nash_sofa'), piece('sofa_generic')]), { verona_nash_sofa: shop });
    expect(quoteItemsParam(counts)).toBe('verona_nash_sofa:2');
  });
});

const line = (over: Partial<QuoteLine>): QuoteLine => ({ key: `k${n++}`, status: 'priced', name: 'Aurex', sku: 'RW-1', image: null, description: 'Rockworth',
  qty: 2, unitPrice: 15002, lineTotal: 30004, currency: 'INR', priceSource: 'legacy', priceAsOf: '2026-11-23', reason: null,
  ref: { kind: 'legacy', catalogId: 'rockworth_aurex' }, configuration: null, ...over });

describe('a kept quote', () => {
  const quote: PlanQuote = {
    number: 'OQ-261221-AB12', createdAt: '2026-12-21T10:00:00Z', validUntil: '2027-01-20', status: 'awaiting_pricing', source: 'officein-plan',
    project: { id: 'p1', name: 'HQ fit-out' }, contact: { name: 'Asha Rao', email: 'asha@example.com', phone: '', company: 'Acme', notes: 'Floor 3' },
    lines: [line({}), line({ name: 'B1 4-seat', sku: 'cfg-b4', priceSource: 'workstation', unitPrice: 84500, lineTotal: 84500, qty: 1, ref: { kind: 'workstation', revision: 2 } }),
      line({ status: 'price_on_request', name: 'Lounge sofa', unitPrice: null, lineTotal: null, currency: null, priceSource: null, reason: 'no_price', ref: { kind: 'library' } }),
      line({ status: 'unavailable', name: 'Old cabinet', unitPrice: null, lineTotal: null, priceSource: null, reason: 'archived', ref: { kind: 'library' } })],
    notQuoted: [{ name: 'Plant', qty: 3 }], subtotals: { INR: 114504 }, counts: { priced: 2, price_on_request: 1, unavailable: 1 }, legacyPriceNote: null,
  };

  it('groups lines by status, priced first', () => {
    const s = quoteSections(quote.lines);
    expect([s.priced.length, s.price_on_request.length, s.unavailable.length]).toEqual([2, 1, 1]);
  });

  it('prints a PDF with the priced subtotal apart from the lines awaiting a price', async () => {
    const say = (k: string, v?: Record<string, string | number>) => k + (v ? JSON.stringify(v) : '');
    const pdf = await planQuotePdf(quote, say);
    const text = new TextDecoder('latin1').decode(new Uint8Array(pdf));
    expect(text.startsWith('%PDF')).toBe(true);
    for (const s of ['planQuote.sectionPriced', 'planQuote.sectionRequest', 'planQuote.sectionUnavailable', 'Lounge sofa', 'OQ-261221-AB12', 'Rs. 1,14,504', 'Rs. 84,500'])
      expect(text).toContain(s);
    // No price is printed for the line on request.
    expect(text).not.toContain('Rs. 0');
  });
});
