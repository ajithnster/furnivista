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

it('paints the Workplace canvas in the Rockworth colours, keeping alpha and leaving other colours', async () => {
  const { brandColor, brandFont } = await import('$lib/utils/brandCanvas');
  expect(brandColor('#3b82f6')).toBe('#6b7a45');
  expect(brandColor('#3B82F680')).toBe('#6b7a4580');
  expect(brandColor('#444')).toBe('#2b2a27');
  expect(brandColor('rgba(59, 130, 246, 0.1)')).toBe('rgba(107, 122, 69, 0.1)');
  expect(brandColor('#ef4444')).toBe('#ef4444');
  expect(brandFont('bold 12px sans-serif')).toBe('bold 12px "DM Sans Variable", sans-serif');
});

it('offers meeting tables and meeting room layouts on the Workplace plan', async () => {
  publicEnv.PUBLIC_TEMPLATE_SET = 'workplace';
  const offered = furnitureCatalog.filter(offeredInCatalog).map(f => f.id);
  expect(offered).toEqual(expect.arrayContaining(['meeting_table', 'conference_table', 'meeting_table_round']));
  const { workplaceTemplateList } = await import('$lib/utils/houseTemplates');
  const room = workplaceTemplateList.find(t => t.name.startsWith('Meeting Room'))!.create();
  const furniture = room.floors[0].furniture;
  expect(furniture.filter(f => f.catalogId === 'rockworth_poise')).toHaveLength(8);
  expect(furniture.some(f => f.catalogId === 'meeting_table')).toBe(true);
  expect(room.floors[0].walls).toHaveLength(4);
});
