/**
 * Quotations from the office plan (Phase 8, Workplace plan with the catalogue server).
 *
 * The plan names what it holds, by identity only; the catalogue server (server/officein_catalog.py /quotes) looks up
 * every price, so nothing here prices anything:
 * - a Furniture Library product: its catalogue product and variant (the plan's model names it, CustomModelDef.catalogProduct)
 * - a workstation: its build (the server finds the saved workstation product and its price when saved)
 * - any other piece: its catalog id and finish (a legacy store product, e.g. a Rockworth chair in products.json, is
 *   priced from that file; a generic piece, a drawn table or a plant, is no product and is listed as not quoted)
 * Each piece is counted once, under the first of these it is. The same product (and variant, finish or build) placed
 * several times is one entry with its count.
 */
import { env } from '$env/dynamic/public';
import type { FurnitureItem, Project, WorkstationBuild } from '$lib/models/types';
import { catalogEndpoint } from '$lib/workstation/workstationCatalog';
import { WORKSTATION_ID } from '$lib/workstation/workstationItem';
import { freePartsOf } from '$lib/workstation/workstationGeometry';
import type { FreePart, WorkstationConfig } from '$lib/workstation/workstationBom';
import { getCatalogItem } from '$lib/utils/furnitureCatalog';

export type QuoteEntry =
  | { kind: 'plan'; catalogId: string; finish?: string; name: string; qty: number }
  | { kind: 'library'; productId: string; variantId?: string; name: string; sku?: string; qty: number }
  | { kind: 'workstation'; build: WorkstationBuild; partColors?: Record<string, string>; layout?: QuoteLayoutPart[]; qty: number };
/** A laid-out workstation part, as sent to match a placement made before configurations were recorded. */
export type QuoteLayoutPart = Pick<FreePart, 'kind' | 'x' | 'y' | 'w' | 'd' | 'h' | 'rot' | 'slot' | 'partId'>;

export type QuoteLineStatus = 'priced' | 'price_on_request' | 'unavailable';
export type QuotePriceSource = 'legacy' | 'library' | 'workstation';
/** Why a line has no price: no price in the catalogue; a workstation not saved as a product (or changed since) or
 *  saved before prices were kept; a product archived, deleted, a variant or finish no longer offered. */
export type QuoteReason = 'no_price' | 'not_saved' | 'saved_without_price' | 'archived' | 'deleted' | 'variant_gone'
  | 'finish_unavailable' | 'not_offered';

export interface QuoteLine {
  key: string; status: QuoteLineStatus; name: string; sku: string | null;
  /** A Furniture Library picture (plan asset hash) or a store product's picture URL. */
  image: { asset: string } | { url: string } | null;
  description: string; qty: number; unitPrice: number | null; lineTotal: number | null; currency: string | null;
  priceSource: QuotePriceSource | null; priceAsOf: string | null; reason: QuoteReason | null;
  ref: { kind: 'library' | 'workstation' | 'legacy'; productId?: string | null; variantId?: string | null; configId?: string | null;
    revision?: number; productStatus?: string; catalogId?: string; code?: string; url?: string; finish?: string | null; category?: string };
  configuration: { build?: WorkstationBuild; partColors?: Record<string, string>; variant?: string;
    width?: number | null; depth?: number | null; height?: number | null; unit?: string } | null;
}

export interface QuotePricing {
  lines: QuoteLine[];
  /** Pieces that are no product (generic furniture, drawn pieces, imported models): not in the quote. */
  notQuoted: { name: string; qty: number }[];
  /** The priced lines' total per currency: lines awaiting a price are never in it. */
  subtotals: Record<string, number>;
  counts: Record<QuoteLineStatus, number>;
  legacyPriceNote: string | null;
}

export interface QuoteContact { name: string; email: string; phone?: string; company?: string; notes?: string }

export interface PlanQuote extends QuotePricing {
  number: string; createdAt: string; validUntil: string; status: 'priced' | 'awaiting_pricing'; source: string;
  project: { id: string | null; name: string | null }; contact: Required<QuoteContact>;
}

export interface PlanQuoteSummary {
  number: string; createdAt: string; validUntil: string; status: PlanQuote['status']; project: PlanQuote['project'];
  subtotals: Record<string, number>; counts: Record<QuoteLineStatus, number>; customer: string; company: string; items: number;
}

/** The office site's quotes: Workplace plan with the catalogue server. Elsewhere (the house-plan showrooms) the
 *  hosting site's quote page is used, as before. */
export const planQuoteEnabled = (): boolean => env.PUBLIC_TEMPLATE_SET === 'workplace' && !!catalogEndpoint();

/** 2D symbols (sockets, water points) are drawing marks, not furniture to quote. */
const isSymbol = (fi: FurnitureItem) => !!getCatalogItem(fi.catalogId)?.symbol;

/** A workstation placed before configurations were recorded (no configuration id) also says what it lays out to:
 *  the product may have been saved again since (part links, a layout snapshot, a slot list written out as parts),
 *  and the server then finds it by these parts. Laid out with the catalogue as loaded (the plan's own geometry). */
function layoutOf(build: WorkstationBuild): QuoteLayoutPart[] | undefined {
  try {
    return freePartsOf(build as WorkstationConfig).map(({ kind, x, y, w, d, h, rot, slot, partId }) =>
      ({ kind, x, y, w, d, h, rot, ...(slot ? { slot } : {}), ...(partId ? { partId } : {}) }));
  } catch { return undefined; }
}

/** What the plan holds, every floor, by identity and count. nameOf names a generic piece (its catalog name). */
export function collectPlanQuote(project: Project | null, nameOf: (catalogId: string) => string = id => id): QuoteEntry[] {
  const entries = new Map<string, QuoteEntry>();
  const add = (key: string, make: () => QuoteEntry) => {
    const have = entries.get(key);
    if (have) have.qty += 1;
    else entries.set(key, make());
  };
  const models = new Map((project?.customModels ?? []).map(m => [m.id, m]));
  for (const floor of project?.floors ?? []) for (const fi of floor.furniture ?? []) {
    if (fi.catalogId === WORKSTATION_ID && fi.workstation) {
      const build = fi.workstation, partColors = fi.partColors ?? {};
      add(`ws|${JSON.stringify([build, partColors])}`, () => ({ kind: 'workstation', build, ...(Object.keys(partColors).length ? { partColors } : {}),
        ...(build.config?.id ? {} : { layout: layoutOf(build) }), qty: 1 }));
      continue;
    }
    const model = fi.customModelId ? models.get(fi.customModelId) : undefined;
    const product = model?.catalogProduct;
    if (product) {
      add(`lib|${product.id}|${product.variantId ?? ''}`, () => ({ kind: 'library', productId: product.id,
        ...(product.variantId ? { variantId: product.variantId } : {}), name: product.name ?? model!.name, sku: product.sku, qty: 1 }));
      continue;
    }
    if (isSymbol(fi)) continue;
    const name = model?.name ?? nameOf(fi.catalogId);
    add(`plan|${fi.catalogId}|${fi.finish ?? ''}|${model ? name : ''}`, () => ({ kind: 'plan', catalogId: fi.catalogId,
      ...(fi.finish ? { finish: fi.finish } : {}), name, qty: 1 }));
  }
  return [...entries.values()];
}

// ---- The catalogue server ----

async function call<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${catalogEndpoint()}${path}`, body === undefined ? { credentials: 'same-origin', cache: 'no-store' }
      : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('Could not reach the catalogue server. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string })?.error || `The catalogue server answered with error ${res.status}.`);
  return data as T;
}

/** Prices as of now; nothing is kept. */
export const previewPlanQuote = (items: QuoteEntry[]) => call<QuotePricing>('/quotes/preview', { items });
/** Price the plan again on the server and keep the quote as it is now (a snapshot never changed afterwards). */
export const createPlanQuote = (items: QuoteEntry[], contact: QuoteContact, project: { id?: string; name?: string }) =>
  call<PlanQuote>('/quotes', { items, contact, project });
export const listPlanQuotes = () => call<PlanQuoteSummary[]>('/quotes');
export const getPlanQuote = (number: string) => call<PlanQuote>(`/quotes/${encodeURIComponent(number)}`);

/** Lines by status, in the order a quote shows them. */
export function quoteSections(lines: QuoteLine[]): Record<QuoteLineStatus, QuoteLine[]> {
  const out: Record<QuoteLineStatus, QuoteLine[]> = { priced: [], price_on_request: [], unavailable: [] };
  for (const l of lines) out[l.status].push(l);
  return out;
}
