import { afterEach, beforeEach, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { env } from '$env/dynamic/public';
import { furnitureCatalog, isProduct, offeredInCatalog } from '$lib/utils/furnitureCatalog';
import { currentFinish, finishAppearance, productFinishes } from '$lib/utils/productFinishes';
import { quoteItems, quoteItemsParam, type ShopProduct } from '$lib/services/shopQuote';
import { currentProject, createDefaultProject, selectedTool, selectedElementId, swapSeats, activeFloor } from '$lib/stores/project';
import { layoutLocked, setWorkplaceStage, workplaceStage } from '$lib/stores/workplaceStage';
import { readProject } from '$lib/utils/projectValidation';
import type { FurnitureItem, Project } from '$lib/models/types';

const publicEnv = env as Record<string, string | undefined>;
beforeEach(() => { publicEnv.PUBLIC_TEMPLATE_SET = 'workplace'; });
afterEach(() => { setWorkplaceStage('layout'); delete publicEnv.PUBLIC_TEMPLATE_SET; currentProject.set(null); });

/** As products.json lists a Rockworth chair (pipeline/products.py rockworth_products). */
const aurex: ShopProduct = {
  code: 'RW-LC-04-BLK', productId: 'RW-aurex', name: 'Aurex', url: 'https://example.test/aurex', priceFrom: 15002, priceTo: 17002,
  planId: 'rockworth_aurex', options: [{ name: 'Colour', values: ['Black', 'White'] }], pictured: { Colour: 'Black' },
  variants: [
    { id: 'RW-LC-04-BLK', title: 'Black', options: ['Black'], price: 15002, sku: 'RW-LC-04-BLK' },
    { id: 'RW-LC-04-WHT', title: 'White', options: ['White'], price: 17002, sku: 'RW-LC-04-WHT' },
  ],
};
const clutch: ShopProduct = { code: 'UV-CHRI-01HB-BLK', productId: 'RW-clutch', name: 'Clutch GT', url: '', priceFrom: 11499, priceTo: 11499,
  planId: 'rockworth_clutch_gt', options: [], variants: [{ id: 'UV-CHRI-01HB-BLK', title: 'Standard', options: [], price: 11499 }] };

it('treats the Rockworth chairs as finished products and the rest of the office catalogue as layout furniture', () => {
  const offered = furnitureCatalog.filter(offeredInCatalog);
  const products = offered.filter(f => f.product).map(f => f.id);
  expect(products).toEqual(['rockworth_aurex', 'rockworth_clutch_gt', 'rockworth_ergion', 'rockworth_ergion_mid_back', 'rockworth_poise', 'rockworth_tryst']);
  expect(isProduct('workstation_single')).toBe(false);
  expect(isProduct('chair_spot')).toBe(false);
  expect(offered.filter(f => !f.product).map(f => f.id)).toEqual(expect.arrayContaining(['desk', 'workstation_single', 'meeting_table']));
});

it('reads a product\'s real finishes with prices, the photographed one first', () => {
  const finishes = productFinishes(aurex);
  expect(finishes.map(f => [f.value, f.price, f.pictured])).toEqual([['Black', 15002, true], ['White', 17002, false]]);
  expect(productFinishes(clutch).map(f => f.value)).toEqual(['Standard']);
  expect(productFinishes(undefined)).toEqual([]);
  expect(currentFinish({}, finishes)?.value).toBe('Black');
  expect(currentFinish({ finish: 'White' }, finishes)?.value).toBe('White');
  // The photographed finish is the model as made; another finish recolours it and drops free colours.
  expect(finishAppearance(finishes[0])).toEqual({ finish: undefined, color: undefined, partColors: undefined, material: undefined });
  expect(finishAppearance(finishes[1])).toMatchObject({ finish: 'White', color: '#ecebe6', partColors: undefined, material: undefined });
});

it('quotes each product in its finish', () => {
  const project = createDefaultProject('Office');
  const chair = (finish?: string): FurnitureItem => ({ id: crypto.randomUUID(), catalogId: 'rockworth_aurex', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, ...(finish ? { finish } : {}) });
  project.floors[0].furniture = [chair(), chair(), chair('White'),
    { id: 'spot', catalogId: 'chair_spot', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } }];
  const counts = quoteItems(project, { rockworth_aurex: aurex });
  expect(counts).toEqual({ rockworth_aurex: 2, 'rockworth_aurex|White': 1 });
  expect(quoteItemsParam(counts)).toBe('rockworth_aurex:2,rockworth_aurex:1:o-White');
});

it('keeps a chosen finish in saved plans', () => {
  const project = createDefaultProject('Office');
  project.floors[0].furniture = [{ id: 'c1', catalogId: 'rockworth_aurex', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, finish: 'White', color: '#ecebe6' }];
  const read = readProject(JSON.parse(JSON.stringify(project))) as Project;
  expect(read.floors[0].furniture[0].finish).toBe('White');
});

it('drops the old finish when a chair is swapped for another model', () => {
  const project = createDefaultProject('Office');
  project.floors[0].furniture = [{ id: 'c1', catalogId: 'rockworth_aurex', position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, finish: 'White', color: '#ecebe6' }];
  currentProject.set(project);
  swapSeats('c1', 'rockworth_ergion', false);
  const chair = get(activeFloor)!.furniture[0];
  expect(chair.catalogId).toBe('rockworth_ergion');
  expect(chair.finish).toBeUndefined();
  expect(chair.color).toBeUndefined();
});

it('locks the layout tools in the Products stage and remembers the stage per project', () => {
  const project = createDefaultProject('Office');
  currentProject.set(project);
  expect(get(workplaceStage)).toBe('layout');
  selectedTool.set('wall');
  selectedElementId.set('some-wall');
  setWorkplaceStage('products');
  expect(get(layoutLocked)).toBe(true);
  expect(get(selectedTool)).toBe('select');           // the wall tool was put down
  expect(get(selectedElementId)).toBeNull();          // the layout's selection was cleared
  selectedTool.set('door');                           // e.g. a keyboard shortcut
  expect(get(selectedTool)).toBe('select');
  selectedTool.set('measure');                        // measuring changes nothing
  expect(get(selectedTool)).toBe('measure');

  currentProject.set(createDefaultProject('Another'));
  expect(get(workplaceStage)).toBe('layout');         // a new project starts in Layout
  currentProject.set(project);
  expect(get(workplaceStage)).toBe('products');       // and this one is remembered
});

it('does not lock anything on the House plan', () => {
  delete publicEnv.PUBLIC_TEMPLATE_SET;
  setWorkplaceStage('products');
  expect(get(layoutLocked)).toBe(false);
});
