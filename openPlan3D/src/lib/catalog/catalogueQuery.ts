/**
 * The Furniture Library's catalogue, without the network: the product shapes the server keeps
 * (server/officein_catalog.py, /items and /categories), units, search, filters, sorting and the checks
 * a product form makes before it is sent (the server checks the same again).
 */

export type Unit = 'mm' | 'cm' | 'm' | 'in';
export const UNITS: Unit[] = ['mm', 'cm', 'm', 'in'];
const TO_CM: Record<Unit, number> = { mm: 0.1, cm: 1, m: 100, in: 2.54 };
export const toCm = (value: number, unit: Unit): number => value * TO_CM[unit];
export const fromCm = (cm: number, unit: Unit): number => cm / TO_CM[unit];

/** An uploaded GLB: its asset hash and its own size in cm, measured when it was checked. */
export interface CatalogueModel { hash: string; filename: string; bytes: number; width?: number; depth?: number; height?: number }

export interface CatalogueVariant {
  id?: string; name: string; sku: string;
  colour?: string | null; finish?: string | null; material?: string | null; upholstery?: string | null;
  /** Its own size (in the product's unit) where it differs from the product's. */
  width?: number | null; depth?: number | null; height?: number | null;
  image?: string | null; model?: CatalogueModel | null;
}

/** What a product form edits. */
export interface CatalogueDraft {
  name: string; sku: string; category: string; subcategory?: string | null;
  brand?: string | null; type?: string | null; description?: string | null;
  /** The editor's furniture type drawn for it on the 2D plan (e.g. 'office_chair'); none: a plain outline. */
  symbol?: string | null;
  material?: string | null; finish?: string | null; colour?: string | null;
  unit: Unit; width: number | null; depth: number | null; height: number | null; weight?: number | null;
  image?: string | null; model?: CatalogueModel | null;
  variants: CatalogueVariant[];
}

export interface CatalogueProduct extends CatalogueDraft {
  id: string; status: 'active' | 'archived';
  /** Seconds since 1970 (the server's clock). */
  createdAt: number; updatedAt: number;
  width: number; depth: number; height: number;
}

export interface CatalogueCategory { id: string; name: string; parent: string | null; sort: number }

export const MAX_VARIANTS = 50;
export const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]{0,47}$/;

/** Text for search: lower case, accents and punctuation folded away. */
export const fold = (s: string | null | undefined): string =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Matches by name, SKU / product code (a variant's too), brand, type, material, finish or colour. */
export function productMatches(p: CatalogueDraft, query: string): boolean {
  const q = fold(query);
  if (!q) return true;
  const compact = q.replace(/ /g, '');
  const fields = [p.name, p.brand, p.type, p.material, p.finish, p.colour, p.sku, ...p.variants.flatMap(v => [v.name, v.sku, v.colour, v.finish])];
  return fields.some(f => { const t = fold(f); return t.includes(q) || (compact.length > 1 && t.replace(/ /g, '').includes(compact)); });
}

/** A product's variant, the product itself when variantId is absent or unknown. */
export function variantOf(p: CatalogueDraft, variantId?: string | null): CatalogueVariant | undefined {
  return variantId ? p.variants.find(v => v.id === variantId) : undefined;
}

/** Size in cm of a product or one of its variants (a variant's own sizes override the product's). */
export function sizeCm(p: CatalogueDraft, variantId?: string | null): { width: number; depth: number; height: number } {
  const v = variantOf(p, variantId);
  const pick = (k: 'width' | 'depth' | 'height') => toCm((v?.[k] ?? p[k]) ?? 0, p.unit);
  return { width: pick('width'), depth: pick('depth'), height: pick('height') };
}

/** The GLB a product or variant is placed with: the variant's own, else the product's. */
export const modelOf = (p: CatalogueDraft, variantId?: string | null): CatalogueModel | null =>
  variantOf(p, variantId)?.model ?? p.model ?? null;

export type SortKey = 'name' | 'category' | 'recent';
export interface CatalogueFilter {
  query?: string; category?: string; subcategory?: string; type?: string; brand?: string;
  model?: 'any' | 'with' | 'without'; status?: 'active' | 'archived' | 'all';
}

export function filterProducts(products: CatalogueProduct[], f: CatalogueFilter): CatalogueProduct[] {
  return products.filter(p =>
    (f.status === 'all' || p.status === (f.status ?? 'active')) &&
    (!f.category || p.category === f.category) &&
    (!f.subcategory || p.subcategory === f.subcategory) &&
    (!f.type || fold(p.type) === fold(f.type)) &&
    (!f.brand || fold(p.brand) === fold(f.brand)) &&
    (!f.model || f.model === 'any' || (f.model === 'with') === !!(p.model || p.variants.some(v => v.model))) &&
    productMatches(p, f.query ?? ''));
}

export function sortProducts<T extends { name: string; createdAt?: number; categoryName?: string }>(items: T[], key: SortKey): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  return [...items].sort(key === 'recent' ? (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || byName(a, b)
    : key === 'category' ? (a, b) => (a.categoryName ?? '').localeCompare(b.categoryName ?? '') || byName(a, b)
    : byName);
}

/** Distinct values of a text field, for a filter's choices. */
export function distinct(values: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) if (v?.trim() && !seen.has(fold(v))) seen.set(fold(v), v.trim());
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export type DraftField = 'name' | 'sku' | 'category' | 'subcategory' | 'width' | 'depth' | 'height' | 'weight' | 'variants' | 'model';
export interface DraftProblem { field: DraftField; message: string; variant?: number }

/** Every problem in a product form, in the order of the form. `others` are the catalogue's other products
 *  (SKU clashes, case ignored, with them and between this product and its variants). */
export function checkDraft(d: CatalogueDraft, categories: CatalogueCategory[], others: CatalogueProduct[]): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!d.name.trim()) out.push({ field: 'name', message: 'Enter the product name.' });
  else if (d.name.trim().length > 120) out.push({ field: 'name', message: 'Use at most 120 characters for the name.' });
  const taken = new Map<string, string>();
  for (const o of others) for (const code of [o.sku, ...o.variants.map(v => v.sku)]) taken.set(code.trim().toLowerCase(), o.name);
  const skuProblem = (code: string): string | null => {
    if (!code.trim()) return 'Enter the SKU / product code.';
    if (!SKU_PATTERN.test(code.trim())) return 'Use 1–48 letters, digits, spaces or . _ / # -, starting with a letter or digit.';
    const owner = taken.get(code.trim().toLowerCase());
    return owner ? `The SKU ${code.trim()} is already used by ${owner}.` : null;
  };
  const s = skuProblem(d.sku);
  if (s) out.push({ field: 'sku', message: s });
  const top = categories.find(c => c.id === d.category && !c.parent);
  if (!top) out.push({ field: 'category', message: 'Choose a category.' });
  if (d.subcategory && !categories.some(c => c.id === d.subcategory && c.parent === d.category))
    out.push({ field: 'subcategory', message: 'Choose a subcategory of the chosen category.' });
  for (const k of ['width', 'depth', 'height'] as const) {
    const v = d[k];
    if (v === null || v === undefined || !Number.isFinite(v)) out.push({ field: k, message: `Enter the ${k}.` });
    else if (v <= 0 || v > 100000) out.push({ field: k, message: `The ${k} must be above 0 (and at most 100000).` });
  }
  if (d.weight !== null && d.weight !== undefined && (!Number.isFinite(d.weight) || d.weight < 0 || d.weight > 100000))
    out.push({ field: 'weight', message: 'The weight must be 0 kg or more.' });
  if (d.variants.length > MAX_VARIANTS) out.push({ field: 'variants', message: `A product has at most ${MAX_VARIANTS} variants.` });
  const own = new Set([d.sku.trim().toLowerCase()]);
  d.variants.forEach((v, i) => {
    if (!v.name.trim()) out.push({ field: 'variants', variant: i, message: `Variant ${i + 1}: enter its name.` });
    const vs = skuProblem(v.sku);
    if (vs) out.push({ field: 'variants', variant: i, message: `Variant ${i + 1}: ${vs.charAt(0).toLowerCase()}${vs.slice(1)}` });
    else if (own.has(v.sku.trim().toLowerCase())) out.push({ field: 'variants', variant: i, message: `Variant ${i + 1}: give it its own SKU, different from the product's and the other variants'.` });
    own.add(v.sku.trim().toLowerCase());
    for (const k of ['width', 'depth', 'height'] as const) {
      const n = v[k];
      if (n !== null && n !== undefined && (!Number.isFinite(n) || n <= 0)) out.push({ field: 'variants', variant: i, message: `Variant ${i + 1}: the ${k} must be above 0, or left empty to use the product's.` });
    }
  });
  return out;
}

/** How far a model's proportions are from the product's size (0: the same shape). Placing scales the model
 *  to the product's width, keeping its proportions, so a large difference shows a squashed or stretched piece. */
export function proportionMismatch(model: CatalogueModel | null | undefined, size: { width: number; depth: number; height: number }): number {
  if (!model?.width || !model.depth || !model.height || !size.width) return 0;
  const k = size.width / model.width;
  return Math.max(Math.abs(model.depth * k - size.depth) / size.depth, Math.abs(model.height * k - size.height) / size.height);
}

/** A free SKU for a duplicated product: "<sku>-COPY", then "-COPY-2"… */
export function copySku(sku: string, taken: Set<string>): string {
  const base = `${sku.slice(0, 40)}-COPY`;
  for (let n = 1; ; n++) {
    const code = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(code.toLowerCase())) return code;
  }
}
