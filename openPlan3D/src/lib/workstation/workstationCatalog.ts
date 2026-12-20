/**
 * The parts and products database (server/officein_catalog.py, PUBLIC_CATALOG_ENDPOINT, e.g.
 * /officein/api/catalog): loaded once in the browser over the built-in catalogue (the cost sheet), so
 * parts added there price and lay out like the sheet's; stretched sizes can be added to it as parts of
 * their own. Without an endpoint (or while it cannot be reached) the built-in catalogue is used as is.
 */
import { env } from '$env/dynamic/public';
import { derived, writable } from 'svelte/store';
import { applyCatalog, type Catalog, type StretchedPart } from './workstationBom';
import type { WorkstationBuild } from '$lib/models/types';
import type { FamilyRules, ProductFamily } from './workstationParams';

export const catalogEndpoint = (): string => (env.PUBLIC_CATALOG_ENDPOINT ?? '').replace(/\/+$/, '');

/** A finished product as the database holds it. */
export interface StoredProduct { id: string; build: WorkstationBuild & { name: string }; partColors: Record<string, string> }
export type CatalogResponse = Catalog & { products: StoredProduct[]; families?: ProductFamily[] };

/** The catalogue as last loaded, parts with their Parts Library description (see componentLibrary). */
export const catalogData = writable<CatalogResponse | null>(null);

/** Bumped whenever a catalogue is loaded: what lists parts or prices reads it to follow. */
export const catalogVersion = writable(0);
export const catalogState = writable<'builtin' | 'loading' | 'ready' | 'offline'>('builtin');

const listeners: ((c: CatalogResponse) => void)[] = [];
/** Called with every catalogue loaded (the product library keeps its products from it). */
export function onCatalog(fn: (c: CatalogResponse) => void) { listeners.push(fn); }

function take(c: CatalogResponse) {
  applyCatalog(c);
  catalogData.set(c);
  catalogVersion.update(v => v + 1);
  catalogState.set('ready');
  for (const fn of listeners) fn(c);
}

/** Take one part as changed in the Parts Library (its name, description or status) into the catalogue. */
export function takePart(part: CatalogResponse['parts'][number]) {
  catalogData.update(c => {
    if (!c) return c;
    const next = { ...c, parts: c.parts.some(p => p.id === part.id) ? c.parts.map(p => p.id === part.id ? part : p) : [...c.parts, part] };
    applyCatalog({ materials: [], parts: [part], pieces: [] });
    return next;
  });
  catalogVersion.update(v => v + 1);
}

export async function request(path: string, init?: RequestInit) {
  const res = await fetch(catalogEndpoint() + path, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `The catalogue answered ${res.status}.`);
  return body;
}

let loading: Promise<void> | null = null;
/** Load the catalogue (once; again with force). */
export function loadCatalog(force = false): Promise<void> {
  if (!catalogEndpoint() || typeof fetch === 'undefined') return Promise.resolve();
  if (loading && !force) return loading;
  catalogState.set('loading');
  loading = request('/').then(take).catch(() => { catalogState.set('offline'); loading = null; });
  return loading;
}

/** Add stretched sizes to the database as parts of their own; the catalogue then offers and prices them. */
export async function addParts(list: StretchedPart[]): Promise<void> {
  if (!list.length) return;
  take(await request('/parts', { method: 'POST', body: JSON.stringify({ parts: list.map(s => ({ part: s.part, piece: s.piece })) }) }));
}

/** A new component (Parts Library): a part bought in at a price or not costed, the size the designer lays it
 *  out at (a piece of a kind) and its description, in one change. Resolves with its part code. */
export interface NewComponent { name: string; kind: string; w: number; d: number; h: number; make: 'bought' | 'uncosted'; price?: number; info?: Record<string, unknown> }
export async function addComponent(c: NewComponent): Promise<string> {
  const { added, ...catalog } = await request('/components', { method: 'POST', body: JSON.stringify(c) }) as CatalogResponse & { added: string };
  take(catalog);
  return added;
}

export const saveProductRemote = (p: { id?: string; name: string; build: WorkstationBuild; partColors: Record<string, string> }): Promise<StoredProduct> =>
  request('/products', { method: 'POST', body: JSON.stringify(p) });
export const deleteProductRemote = (id: string): Promise<unknown> => request(`/products/${encodeURIComponent(id)}`, { method: 'DELETE' });

// ---- Product families (Phase 6) ----

/** The product families in the database (archived ones too; none without a database). */
export const productFamilies = derived(catalogData, c => c?.families ?? []);
function takeFamily(f: ProductFamily) {
  catalogData.update(c => c && { ...c, families: (c.families ?? []).some(q => q.id === f.id) ? c.families!.map(q => q.id === f.id ? f : q) : [...(c.families ?? []), f] });
}
/** Add a family, or change one (version: the one edited; changed elsewhere since is refused). */
export async function saveFamily(f: { id?: string; name: string; description?: string; rules: FamilyRules; version?: number }): Promise<ProductFamily> {
  const saved: ProductFamily = f.id
    ? await request(`/families/${encodeURIComponent(f.id)}`, { method: 'PUT', body: JSON.stringify({ name: f.name, description: f.description ?? '', rules: f.rules, version: f.version }) })
    : await request('/families', { method: 'POST', body: JSON.stringify({ name: f.name, description: f.description, rules: f.rules }) });
  takeFamily(saved);
  return saved;
}
export async function setFamilyStatus(id: string, status: 'active' | 'archived'): Promise<ProductFamily> {
  const saved: ProductFamily = await request(`/families/${encodeURIComponent(id)}/${status === 'archived' ? 'archive' : 'restore'}`, { method: 'POST' });
  takeFamily(saved);
  return saved;
}
