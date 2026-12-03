import type { Handle } from '@sveltejs/kit';
import { siteBrand } from '$lib/utils/siteMode';

/** Marks <html> with the site's brand look (data-brand, styled in app.css) before the page paints. */
export const handle: Handle = async ({ event, resolve }) => {
  const brand = siteBrand();
  if (!brand) return resolve(event);
  return resolve(event, { transformPageChunk: ({ html }) => html.replace('<html lang="en"', `<html lang="en" data-brand="${brand}"`) });
};
