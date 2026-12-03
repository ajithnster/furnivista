import { base } from '$app/paths';
import { isWorkplace } from '$lib/utils/siteMode';

/** Cut-out product photos (static/products/<catalog id>.webp, from the shop's product images) shown in the
 *  Workplace plan's catalogue instead of the 3D render. Pieces without a photo keep their render. */
const PHOTOS = new Set(['rockworth_aurex', 'rockworth_clutch_gt', 'rockworth_ergion', 'rockworth_ergion_mid_back', 'rockworth_poise', 'rockworth_tryst']);

export function productPhoto(catalogId: string): string | null {
  return isWorkplace() && PHOTOS.has(catalogId) ? `${base}/products/${catalogId}.webp` : null;
}
