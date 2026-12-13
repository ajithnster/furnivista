/** Store products in the plan → quote. Active when the hosting site sets PUBLIC_QUOTE_URL (its quote
 * page, e.g. /showroom/quote/) and PUBLIC_PRODUCTS_URL (product ids and prices, keyed by catalog id). */
import { env } from '$env/dynamic/public';
import { writable } from 'svelte/store';
import type { Project } from '$lib/models/types';

export interface ShopVariant { id: string; title: string; options: string[]; price: number; sku?: string }
export interface ShopProduct {
  code: string; productId: string; name: string; url: string; priceFrom: number; priceTo: number; planId: string | null;
  image?: string;
  /** e.g. [{ name: 'Colour', values: ['Black', 'White'] }]; empty when the product comes one way only. */
  options?: { name: string; values: string[] }[];
  variants?: ShopVariant[];
  /** The option values of the product photo (and so of the 3D model), e.g. { Colour: 'Black' }. */
  pictured?: Record<string, string>;
}

export const quoteUrl = (): string => env.PUBLIC_QUOTE_URL ?? '';
const productsUrl = (): string => env.PUBLIC_PRODUCTS_URL ?? '';

/** Store products by House plan catalog id; filled once on first use. */
export const shopProducts = writable<Record<string, ShopProduct>>({});
let loading: Promise<void> | null = null;
export function loadShopProducts() {
  if (loading || !productsUrl()) return;
  loading = fetch(productsUrl(), { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : { products: [] }))
    .then((data: { products?: ShopProduct[]; currency?: string }) => {
      if (data.currency) currency = data.currency;
      const map: Record<string, ShopProduct> = {};
      for (const p of data.products ?? []) if (p.planId) map[p.planId] = p;
      shopProducts.set(map);
    })
    .catch(() => { loading = null; });
}

/** Count the store pieces placed on every floor, by product and finish: keys are the catalogue id,
 *  or `<catalogue id>|<finish>` for a product in a chosen real finish (Workplace plan). */
export function quoteItems(project: Project | null, known: Record<string, ShopProduct>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const floor of project?.floors ?? []) for (const item of floor.furniture ?? []) {
    if (!known[item.catalogId]) continue;
    const key = item.finish ? `${item.catalogId}|${item.finish}` : item.catalogId;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** The quote page's item list: `<id>:<qty>[:o-<finish>]`, the finish selecting that option value. */
export function quoteItemsParam(counts: Record<string, number>): string {
  return Object.entries(counts).map(([key, n]) => {
    const [id, finish] = key.split('|');
    return `${encodeURIComponent(id)}:${n}${finish ? `:o-${encodeURIComponent(finish)}` : ''}`;
  }).join(',');
}

export function openQuote(counts: Record<string, number>) {
  const items = quoteItemsParam(counts);
  window.open(`${quoteUrl()}#items=${items}&from=houseplan`, '_blank', 'noopener');
}

/** Currency of the hosting site's product file (e.g. INR for the Indian showrooms); USD until it loads. */
let currency = 'USD';
export const formatPrice = (n: number) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
