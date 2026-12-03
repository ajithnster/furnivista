/** Store products in the plan → quote. Active when the hosting site sets PUBLIC_QUOTE_URL (its quote
 * page, e.g. /showroom/quote/) and PUBLIC_PRODUCTS_URL (product ids and prices, keyed by catalog id). */
import { env } from '$env/dynamic/public';
import { writable } from 'svelte/store';
import type { Project } from '$lib/models/types';

export interface ShopProduct { code: string; productId: string; name: string; url: string; priceFrom: number; priceTo: number; planId: string | null }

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

/** Count the store pieces placed on every floor. */
export function quoteItems(project: Project | null, known: Record<string, ShopProduct>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const floor of project?.floors ?? []) for (const item of floor.furniture ?? []) {
    if (known[item.catalogId]) counts[item.catalogId] = (counts[item.catalogId] ?? 0) + 1;
  }
  return counts;
}

export function openQuote(counts: Record<string, number>) {
  const items = Object.entries(counts).map(([id, n]) => `${encodeURIComponent(id)}:${n}`).join(',');
  window.open(`${quoteUrl()}#items=${items}&from=houseplan`, '_blank', 'noopener');
}

/** Currency of the hosting site's product file (e.g. INR for the Indian showrooms); USD until it loads. */
let currency = 'USD';
export const formatPrice = (n: number) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
