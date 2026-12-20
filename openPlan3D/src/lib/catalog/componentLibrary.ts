/**
 * The Parts Library as the browser sees it: the workstation catalogue's parts (workstationCatalog.ts, the
 * same load the designer uses) with their library description, and the component categories. Edits go to
 * the catalogue service (PUT /parts/<id>, POST /parts/<id>/archive|restore, /categories?scope=component);
 * pictures and models are uploaded with the furniture catalogue's helpers (furnitureCatalogue.ts).
 */
import { derived, get, writable } from 'svelte/store';
import { catalogData, catalogEndpoint, loadCatalog, request, takePart } from '$lib/workstation/workstationCatalog';
import type { CatalogueCategory } from './catalogueQuery';
import { asComponent, infoOf, type Component, type ComponentDraft } from './componentQuery';

export const components = derived(catalogData, c => (c?.parts ?? []).map(asComponent));
export const componentPieces = derived(catalogData, c => c?.pieces ?? []);
export const componentProducts = derived(catalogData, c => c?.products ?? []);
export const componentCategories = writable<CatalogueCategory[]>([]);
export const componentById = derived(components, list => new Map(list.map(c => [c.id, c])));

export const componentsAvailable = (): boolean => !!catalogEndpoint();

let categoriesLoading: Promise<void> | null = null;
/** Load the parts (once; again with force) and the component categories. */
export async function loadComponents(force = false): Promise<void> {
  if (!componentsAvailable()) return;
  if (!categoriesLoading || force) {
    categoriesLoading = request('/categories?scope=component').then((c: CatalogueCategory[]) => componentCategories.set(c))
      .catch(e => { categoriesLoading = null; throw e; });
  }
  await Promise.all([loadCatalog(force), categoriesLoading]);
  if (!get(catalogData)) throw new Error('Could not reach the catalogue. Check your connection and try again.');
}

/** Save a component's name and description; refused when it changed elsewhere since it was loaded. */
export async function updateComponent(c: Component, draft: ComponentDraft): Promise<Component> {
  const row = await request(`/parts/${encodeURIComponent(c.id)}`, { method: 'PUT',
    body: JSON.stringify({ name: draft.name.trim(), info: infoOf(draft), updatedAt: c.updatedAt }) });
  takePart(row);
  return asComponent(row);
}

/** Archive (no longer offered for new designs; designs using it keep it) or restore. */
export async function setComponentArchived(c: Component, archived: boolean): Promise<Component> {
  const row = await request(`/parts/${encodeURIComponent(c.id)}/${archived ? 'archive' : 'restore'}`, { method: 'POST' });
  takePart(row);
  return asComponent(row);
}

const setCats = (c: CatalogueCategory[]) => componentCategories.set(c);
export const componentCategoryApi = {
  add: async (name: string, parent: string | null) => setCats(await request('/categories', { method: 'POST', body: JSON.stringify({ name, parent, scope: 'component' }) })),
  update: async (id: string, change: { name?: string; parent?: string | null; sort?: number }) => setCats(await request(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(change) })),
  remove: async (id: string) => setCats(await request(`/categories/${id}`, { method: 'DELETE' })),
};
