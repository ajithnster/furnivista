import { afterEach, expect, it } from 'vitest';
import { env } from '$env/dynamic/public';
import { furnitureCatalog, offeredInCatalog } from '$lib/utils/furnitureCatalog';
import { siteBrand } from '$lib/utils/siteMode';

const publicEnv = env as Record<string, string | undefined>;
afterEach(() => { delete publicEnv.PUBLIC_TEMPLATE_SET; });

it('offers only office furniture, in the Rockworth look, on the Workplace plan', () => {
  publicEnv.PUBLIC_TEMPLATE_SET = 'workplace';
  const offered = furnitureCatalog.filter(offeredInCatalog);
  expect(new Set(offered.map(f => f.category))).toEqual(new Set(['Office']));
  expect(offered.map(f => f.id)).toEqual(expect.arrayContaining(['rockworth_aurex', 'workstation_single']));
  expect(offered.some(f => f.hidden)).toBe(false);
  expect(siteBrand()).toBe('rockworth');
});

it('keeps the whole catalogue and the default look on the House plan', () => {
  const offered = furnitureCatalog.filter(offeredInCatalog);
  expect(offered.some(f => f.category === 'Living Room')).toBe(true);
  expect(offered.some(f => f.category === 'Office')).toBe(true);
  expect(siteBrand()).toBeNull();
});
