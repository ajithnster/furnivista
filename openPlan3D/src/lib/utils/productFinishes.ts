/** Real finishes of a finished product (Workplace plan): the values of its Colour option in the site's
 * products.json, each with its price, and how a finish shows on the plan and in 3D. The finish the
 * product was photographed in (products.json `pictured`) is the 3D model as made; another finish
 * recolours the model (shading kept) to the finish's swatch. */
import type { FurnitureItem } from '$lib/models/types';
import type { ShopProduct } from '$lib/services/shopQuote';

export interface ProductFinish { value: string; price: number; sku?: string; swatch: string; pictured: boolean }

/** Swatch per finish name; a finish not listed here shows the model as made. */
const SWATCHES: Record<string, string> = {
  black: '#262626', white: '#ecebe6', grey: '#8b8e91', gray: '#8b8e91', 'light grey': '#b9bbbd', 'dark grey': '#4a4c4f',
  blue: '#2f4d7a', navy: '#1f2b47', red: '#9b2b2b', green: '#4f6b3a', beige: '#d8ccb4', brown: '#6b4a32', tan: '#b08a5c',
};
export const finishSwatch = (value: string): string | undefined => SWATCHES[value.trim().toLowerCase()];

const colourOption = (p: ShopProduct) => (p.options ?? []).findIndex(o => /colou?r|finish/i.test(o.name));

/** The product's finishes, photographed one first. One entry when the product comes one way only. */
export function productFinishes(p: ShopProduct | undefined): ProductFinish[] {
  if (!p?.variants?.length) return [];
  const i = colourOption(p);
  if (i < 0) {
    const v = p.variants[0];
    return [{ value: v.title || 'Standard', price: v.price, sku: v.sku, swatch: finishSwatch(v.title) ?? '#8b8e91', pictured: true }];
  }
  const option = p.options![i], pictured = p.pictured?.[option.name];
  const list = option.values.map((value, k): ProductFinish => {
    const variants = p.variants!.filter(v => v.options[i] === value).sort((a, b) => a.price - b.price);
    return { value, price: variants[0]?.price ?? p.priceFrom, sku: variants[0]?.sku, swatch: finishSwatch(value) ?? '#8b8e91',
      pictured: pictured ? value === pictured : k === 0 };
  });
  return list.sort((a, b) => Number(b.pictured) - Number(a.pictured));
}

/** The finish a placed product is in: its chosen one, else the photographed one. */
export function currentFinish(item: Pick<FurnitureItem, 'finish'>, finishes: ProductFinish[]): ProductFinish | undefined {
  return finishes.find(f => f.value === item.finish) ?? finishes.find(f => f.pictured) ?? finishes[0];
}

/** What choosing `finish` sets on a piece: the finish (quoted as that variant) and its look. Free colours,
 *  part colours and materials go: a product shows only as it is made. */
export function finishAppearance(finish: ProductFinish): Pick<FurnitureItem, 'finish' | 'color' | 'partColors' | 'material'> {
  return { finish: finish.pictured ? undefined : finish.value, color: finish.pictured ? undefined : finish.swatch, partColors: undefined, material: undefined };
}
