/**
 * The parts and products database (server/officein_catalog.py, PUBLIC_CATALOG_ENDPOINT, e.g.
 * /officein/api/catalog): loaded once in the browser over the built-in catalogue (the cost sheet), so
 * parts added there price and lay out like the sheet's; stretched sizes can be added to it as parts of
 * their own. Without an endpoint (or while it cannot be reached) the built-in catalogue is used as is.
 */
import { env } from '$env/dynamic/public';
import { derived, get, writable } from 'svelte/store';
import { applyCatalog, type Catalog, type StretchedPart } from './workstationBom';
import type { WorkstationBuild } from '$lib/models/types';
import type { FamilyRules, ProductFamily } from './workstationParams';

export const catalogEndpoint = (): string => (env.PUBLIC_CATALOG_ENDPOINT ?? '').replace(/\/+$/, '');

/** A finished product as the database holds it. */
export interface StoredProduct {
  id: string; build: WorkstationBuild & { name: string }; partColors: Record<string, string>;
  /** Phase 7: its lifecycle status and the revision it is at (older databases: none, i.e. draft, revision 1). */
  status?: ConfigStatus; revision?: number; createdAt?: number; updatedAt?: number;
}
export type ConfigStatus = 'draft' | 'submitted' | 'approved' | 'superseded' | 'archived';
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
export interface NewComponent { name: string; kind: string; w: number; d: number; h: number; make: 'bought' | 'uncosted'; price?: number; info?: Record<string, unknown>;
  /** Its first cost record (Phase 8 Step 2A), kept with it in one change. */ cost?: Record<string, unknown> }
export async function addComponent(c: NewComponent): Promise<string> {
  const { added, ...catalog } = await request('/components', { method: 'POST', body: JSON.stringify(c) }) as CatalogResponse & { added: string };
  take(catalog);
  return added;
}

export const saveProductRemote = (p: { id?: string; name: string; build: WorkstationBuild; partColors: Record<string, string>; newRevision?: boolean }): Promise<StoredProduct> =>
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

// ---- Configuration lifecycle and bills of materials (Phase 7) ----

/** A revision kept when it was submitted for review (then approved or superseded). */
export interface ProductRevision {
  product: string; revision: number; name: string; build: WorkstationBuild & { name: string }; partColors: Record<string, string>;
  status: 'submitted' | 'approved' | 'superseded'; createdAt: number; decidedAt: number | null; decidedBy: string; note: string;
}
/** A kept bill of materials (data: the BOM as generated, manufacturingBom's Bom). */
export interface StoredBom<T = unknown> {
  id: string; product: string; productRevision: number; revision: number; status: 'draft' | 'final' | 'superseded';
  buildSha: string; createdAt: number; finalAt: number | null; finalBy: string; data: T;
}
const id = (s: string) => encodeURIComponent(s);
function takeProduct(p: StoredProduct) {
  catalogData.update(c => c && { ...c, products: c.products.some(q => q.id === p.id) ? c.products.map(q => q.id === p.id ? p : q) : [...c.products, p] });
  for (const fn of listeners) { const c = get(catalogData); if (c) fn(c); }
}
/** Step 2B.1: save a configuration's reviewed component identities (only the parts' identity changes). A draft's
 *  revision is first submitted, so it is kept exactly as it was (submitting does not approve it), and the identities are
 *  saved as its next revision, a draft; a submitted, approved or superseded one gets its next revision directly. */
export async function saveIdentities(p: StoredProduct | { id: string; status?: ConfigStatus; build: WorkstationBuild; partColors: Record<string, string> },
  build: WorkstationBuild, by?: string): Promise<StoredProduct> {
  if (p.status === 'archived') throw new Error('An archived configuration is kept as it is.');
  if ((p.status ?? 'draft') === 'draft') await setProductStatus(p.id, 'submitted', { by, note: 'Kept as it was before its component identities were reviewed (Step 2B.1).' });
  const saved: StoredProduct = await saveProductRemote({ id: p.id, name: build.name ?? "", build, partColors: p.partColors, newRevision: true });
  takeProduct(saved);
  return saved;
}
/** Move a configuration through its lifecycle (submit, approve, return to draft, supersede, archive, restore). */
export async function setProductStatus(productId: string, status: ConfigStatus | 'restore', o: { by?: string; note?: string; revision?: number } = {}): Promise<StoredProduct> {
  const p: StoredProduct = await request(`/products/${id(productId)}/status`, { method: 'POST', body: JSON.stringify({ status, ...o }) });
  takeProduct(p);
  return p;
}
/** A copy of a configuration as a new draft (new configuration id, based on the original). */
export async function cloneProduct(productId: string, name: string, revision?: number,
  as?: { use: 'standard' | 'customer'; customer?: string; project?: string }): Promise<StoredProduct> {
  const p: StoredProduct = await request(`/products/${id(productId)}/clone`, { method: 'POST', body: JSON.stringify({ name, ...(revision ? { revision } : {}), ...(as ?? {}) }) });
  takeProduct(p);
  return p;
}
export const productRevisions = (productId: string): Promise<ProductRevision[]> => request(`/products/${id(productId)}/revisions`);
export const listBoms = <T>(productId: string): Promise<StoredBom<T>[]> => request(`/boms?product=${id(productId)}`);
export const saveBom = <T>(product: string, revision: number, data: T): Promise<StoredBom<T>> =>
  request('/boms', { method: 'POST', body: JSON.stringify({ product, revision, data }) });
export const finaliseBom = <T>(bomId: string, by?: string): Promise<StoredBom<T>> =>
  request(`/boms/${id(bomId)}/final`, { method: 'POST', body: JSON.stringify(by ? { by } : {}) });

/** Phase 7, predefined sizes: add a size a component is made at (cm), or take one away. */
export async function changePiece(partId: string, piece: { kind: string; w: number; d: number; h: number }, remove = false): Promise<void> {
  take(await request(`/parts/${encodeURIComponent(partId)}/pieces${remove ? '/remove' : ''}`, { method: 'POST', body: JSON.stringify(piece) }));
}
