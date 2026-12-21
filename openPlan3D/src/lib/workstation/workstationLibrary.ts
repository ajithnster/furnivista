/**
 * Finished workstation products (Workplace plan): designs saved from the workstation builder, offered
 * in the Products stage like the chairs. Kept in the parts and products database when there is one
 * (workstationCatalog.ts), shared by every browser; this browser keeps a copy (localStorage) to work
 * without it, and products saved here before the database are added to it once it is reached. Every
 * placed piece carries its full build and colours, so a plan does not depend on the library.
 */
import { get, writable } from 'svelte/store';
import type { WorkstationBuild } from '$lib/models/types';
import { catalogEndpoint, deleteProductRemote, loadCatalog, onCatalog, saveProductRemote, type ConfigStatus } from './workstationCatalog';
import { stampParts } from './workstationLayout';

export interface WorkstationProduct {
  id: string; build: WorkstationBuild & { name: string }; partColors: Record<string, string>;
  /** Phase 7: lifecycle status and revision, as the database keeps them (none: a draft at revision 1). */
  status?: ConfigStatus; revision?: number; createdAt?: number; updatedAt?: number;
}
/** A configuration is changed only as its next revision once submitted, approved or superseded (Phase 7). */
export const isFrozen = (p: Pick<WorkstationProduct, 'status'> | undefined) => !!p?.status && ['submitted', 'approved', 'superseded'].includes(p.status);
/** Offered for placing in plans: not archived. */
export const isOffered = (p: Pick<WorkstationProduct, 'status'>) => p.status !== 'archived';

const KEY = 'officein.workstationProducts';
const valid = (p: any): p is WorkstationProduct => p && typeof p.id === 'string' && p.build && typeof p.build.name === 'string';

function load(): WorkstationProduct[] {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch { return []; }
}

export const workstationProducts = writable<WorkstationProduct[]>(load());
workstationProducts.subscribe(list => { try { globalThis.localStorage?.setItem(KEY, JSON.stringify(list)); } catch { /* private mode */ } });
/** The finished product open in the designer for editing (saving updates it), or null: a new design. */
export const editingProduct = writable<{ id: string; name: string } | null>(null);
/** The last failure to keep a change in the database (shown where products are saved). */
export const librarySyncError = writable<string>('');

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A product id the database gave (wsp- and 12 hex digits): the product was in the database. */
const DATABASE_ID = /^wsp-[0-9a-f]{12}$/;
/** The products only this browser has: designs saved here before the database was reached (an id made here, no
 *  product of the same id or name there). A product the database gave its id to is never sent back from this
 *  browser's copy: renamed, archived or deleted there since, the database's version stands. (Matching by name only
 *  sent a renamed product back under its old name on every load, renaming it again.) */
export function onlyInThisBrowser(local: WorkstationProduct[], remote: WorkstationProduct[]): WorkstationProduct[] {
  return local.filter(p => !DATABASE_ID.test(p.id) && !remote.some(r => r.id === p.id || sameName(r.build.name, p.build.name)));
}

// The database's products become the library; ones only this browser has are added to it.
let merged = false;
onCatalog(c => {
  const local = get(workstationProducts), remote = (c.products ?? []).filter(valid);
  const onlyHere = merged ? [] : onlyInThisBrowser(local, remote);
  merged = true;
  workstationProducts.set([...remote, ...onlyHere]);
  for (const p of onlyHere) push(p);
});
if (typeof window !== 'undefined') loadCatalog();

/** Keep a product in the database; the library then holds it under the database's id. */
function push(p: WorkstationProduct, newRevision = false) {
  if (!catalogEndpoint()) return;
  saveProductRemote({ id: p.id, name: p.build.name, build: p.build, partColors: p.partColors, ...(newRevision ? { newRevision } : {}) })
    .then(stored => {
      librarySyncError.set('');
      workstationProducts.update(list => list.map(q => sameName(q.build.name, stored.build.name)
        ? { id: stored.id, build: stored.build, partColors: stored.partColors, status: stored.status, revision: stored.revision, createdAt: stored.createdAt, updatedAt: stored.updatedAt } : q));
      editingProduct.update(e => e && (e.id === p.id || sameName(e.name, stored.build.name)) ? { id: stored.id, name: stored.build.name } : e);
    })
    .catch(e => librarySyncError.set(e instanceof Error ? e.message : String(e)));
}

/** Save a design as a finished product; a product of the same name is replaced. Returns it.
 *  `id`: the product being edited, updated (and renamed) in place; a name another product has is refused. */
export function saveWorkstationProduct(build: WorkstationBuild, name: string, partColors: Record<string, string> = {}, id?: string,
  /** Phase 7: the product is submitted, approved or superseded: the change is saved as its next revision. */
  newRevision = false): WorkstationProduct {
  const clean = name.trim();
  const list = get(workstationProducts), editing = id ? list.find(p => p.id === id) : undefined;
  const named = list.find(p => sameName(p.build.name, clean));
  if (editing && named && named.id !== editing.id) throw new NameTakenError(named.build.name);
  let saved!: WorkstationProduct;
  workstationProducts.update(list => {
    const old = editing ?? list.find(p => sameName(p.build.name, clean));
    saved = { id: old?.id ?? `wsp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, build: { ...build, name: clean, ...(build.parts ? { parts: stampParts(build.parts) } : {}) }, partColors: { ...partColors },
      ...(old ? { status: newRevision ? 'draft' : old.status, revision: newRevision ? (old.revision ?? 1) + 1 : old.revision, createdAt: old.createdAt } : {}) };
    return old ? list.map(p => p.id === old.id ? saved : p) : [...list, saved];
  });
  push(saved, newRevision);
  return saved;
}

/** A card picture of a product, rendered from its build and colours the way the plan's 3D view builds it.
 *  Loaded on demand (three.js stays out of whatever imports the library); cached per build. */
const thumbnails = new Map<string, Promise<string | null>>();
export function workstationProductThumbnail(product: WorkstationProduct, size?: number): Promise<string | null> {
  const key = JSON.stringify([product.build, product.partColors, size]);
  let promise = thumbnails.get(key);
  if (!promise) {
    promise = (async () => {
      const [{ createWorkstationModel }, { workstationColors, chosenFinishes }, { renderThumbnail }, { disposeModel }, { attachComponentModels }] = await Promise.all([
        import('./workstationModel3d'), import('./workstationItem'),
        import('$lib/utils/furnitureThumbnails'), import('$lib/utils/furnitureModelResources'), import('./componentModels3d')]);
      const model = createWorkstationModel(product.build, workstationColors(product.build, product.partColors), chosenFinishes(product.build, product.partColors));
      try {
        await attachComponentModels(model).catch(() => {});   // the components' own models, where they have them
        return renderThumbnail(model, size);
      } finally { disposeModel(model); }
    })().catch(() => null);
    thumbnails.set(key, promise);
  }
  return promise;
}

/** Editing a product under a name another product already has. */
export class NameTakenError extends Error {
  constructor(public taken: string) { super(`Another product is already called ${taken}.`); }
}

export function removeWorkstationProduct(id: string) {
  workstationProducts.update(list => list.filter(p => p.id !== id));
  if (get(editingProduct)?.id === id) editingProduct.set(null);
  if (catalogEndpoint()) deleteProductRemote(id).then(() => librarySyncError.set('')).catch(e => {
    // Not in the database (saved before it was reached): nothing more to do.
    if (!/No such product/.test(String(e))) librarySyncError.set(e instanceof Error ? e.message : String(e));
  });
}
