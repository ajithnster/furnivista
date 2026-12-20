/**
 * The furniture catalogue (Furniture Library) as the browser sees it: products of any manufacturer with
 * SKU, category, sizes, finishes, variants, a picture and a GLB model, kept by the catalogue service
 * (server/officein_catalog.py: PUBLIC_CATALOG_ENDPOINT /items and /categories; shared by everyone behind
 * the login). Pictures and models are uploaded to the plan asset store (PUBLIC_PROJECTS_ENDPOINT /assets)
 * and named by hash.
 *
 * A product placed in a plan goes through the plan's checked GLB import (customModelImport.ts), like an
 * AI workstation: the plan keeps its own copy of the model, so plans open the same even after the product
 * is changed or archived, and the model names the product (CustomModelDef.catalogProduct) for a bill of
 * materials.
 */
import { derived, get, writable } from 'svelte/store';
import { shopProducts } from '$lib/services/shopQuote';
import type { Project } from '$lib/models/types';
import { isCustomModelType } from '$lib/utils/furnitureCatalog';
import { catalogEndpoint } from '$lib/workstation/workstationCatalog';
import { projectsEndpoint } from '$lib/services/datastore';
import { commitItemDetails, currentProject } from '$lib/stores/project';
import { getSnapshots } from '$lib/stores/versionHistory';
import type { PreparedCustomModel } from '$lib/services/customModelImport';
import { OPTIMIZE_ABOVE_BYTES, OPTIMIZE_MAX_BYTES, type OptimizeReport } from './modelOptimizer';
import { modelOf, placementWidth, replacedBuiltins, variantOf, type CatalogueCategory, type CatalogueDraft, type CatalogueModel, type CatalogueProduct } from './catalogueQuery';

export const catalogueProducts = writable<CatalogueProduct[]>([]);
export const catalogueCategories = writable<CatalogueCategory[]>([]);
/** off: this site has no catalogue service. */
/** Built-in products a catalogue product now stands for (same SKU): hidden from the library and the editor's lists,
 *  so a product is offered once. Plans already using the built-in piece keep it unchanged. */
export const replacedBuiltinIds = derived([catalogueProducts, shopProducts], ([products, shop]) =>
  replacedBuiltins(products, Object.fromEntries(Object.entries(shop).map(([id, p]) => [id, [p.code, ...(p.variants ?? []).flatMap(v => [v.sku ?? '', v.id])]]))));

export const catalogueState = writable<'idle' | 'loading' | 'ready' | 'offline' | 'off'>('idle');

export const catalogueAvailable = (): boolean => !!catalogEndpoint() && !!projectsEndpoint();

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(catalogEndpoint() + path, { cache: 'no-store', credentials: 'same-origin', ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers } });
  } catch { throw new Error('Could not reach the catalogue. Check your connection and try again.'); }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error('Your login has expired. Reload the page and sign in again.');
  if (!res.ok) throw new Error(body?.error || `The catalogue answered ${res.status}. Try again.`);
  return body as T;
}

let loading: Promise<void> | null = null;
/** Load (once; again with `force`) every product and category. */
export function loadCatalogue(force = false): Promise<void> {
  if (!catalogueAvailable()) { catalogueState.set('off'); return Promise.resolve(); }
  if (loading && !force) return loading;
  if (get(catalogueState) !== 'ready') catalogueState.set('loading');
  loading = request<{ items: CatalogueProduct[]; categories: CatalogueCategory[] }>('/items')
    .then(r => { catalogueProducts.set(r.items); catalogueCategories.set(r.categories); catalogueState.set('ready'); })
    .catch(e => { if (get(catalogueState) !== 'ready') catalogueState.set('offline'); loading = null; throw e; });
  return loading;
}

const put = (p: CatalogueProduct) => catalogueProducts.update(list => list.some(x => x.id === p.id) ? list.map(x => x.id === p.id ? p : x) : [...list, p]);

export async function addProduct(draft: CatalogueDraft): Promise<CatalogueProduct> {
  const p = await request<CatalogueProduct>('/items', { method: 'POST', body: JSON.stringify({ item: draft }) });
  put(p); return p;
}
/** Save changes to `product`; refused when it changed elsewhere since it was loaded. */
export async function updateProduct(product: CatalogueProduct, draft: CatalogueDraft): Promise<CatalogueProduct> {
  const p = await request<CatalogueProduct>(`/items/${product.id}`, { method: 'PUT', body: JSON.stringify({ item: draft, updatedAt: product.updatedAt }) });
  put(p); return p;
}
export async function setArchived(product: CatalogueProduct, archived: boolean): Promise<CatalogueProduct> {
  const p = await request<CatalogueProduct>(`/items/${product.id}/${archived ? 'archive' : 'restore'}`, { method: 'POST' });
  put(p); return p;
}
/** Delete a product no saved plan uses (the server refuses otherwise, asking to archive it). */
export async function deleteProduct(product: CatalogueProduct): Promise<void> {
  await request(`/items/${product.id}`, { method: 'DELETE' });
  catalogueProducts.update(list => list.filter(x => x.id !== product.id));
}

export async function addCategory(name: string, parent: string | null): Promise<void> {
  catalogueCategories.set(await request<CatalogueCategory[]>('/categories', { method: 'POST', body: JSON.stringify({ name, parent }) }));
}
export async function updateCategory(id: string, change: { name?: string; parent?: string | null; sort?: number }): Promise<void> {
  catalogueCategories.set(await request<CatalogueCategory[]>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(change) }));
}
export async function deleteCategory(id: string): Promise<void> {
  catalogueCategories.set(await request<CatalogueCategory[]>(`/categories/${id}`, { method: 'DELETE' }));
}

// ---- Pictures and models (the plan asset store) ----

const assetPath = (hash: string) => `${projectsEndpoint()}/assets/${hash}`;
/** The address a placed model names as its source (absolute, as plan validation wants). */
export const assetUrl = (hash: string) => new URL(assetPath(hash), location.href).href;

async function upload(text: string): Promise<string> {
  let res: Response;
  try { res = await fetch(`${projectsEndpoint()}/assets`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/plain' }, body: text }); }
  catch { throw new Error('Could not upload the file. Check your connection and try again.'); }
  if (res.status === 413) throw new Error('The file is too large to upload.');
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || `The upload failed (error ${res.status}). Try again.`);
  return (await res.json()).hash;
}

const texts = new Map<string, Promise<string>>();
async function assetText(hash: string): Promise<string> {
  let p = texts.get(hash);
  if (!p) {
    p = fetch(assetPath(hash), { credentials: 'same-origin', cache: 'default' }).then(r => {
      if (!r.ok) throw new Error('A file of this product is missing on the server. Upload it again.');
      return r.text();
    });
    p.catch(() => texts.delete(hash));
    texts.set(hash, p);
  }
  return p;
}

/** A product picture as a data URL, for an <img>. */
export const imageSrc = (hash: string): Promise<string> => assetText(hash);

export async function modelBytes(hash: string): Promise<Uint8Array> {
  const text = await assetText(hash);
  const comma = text.indexOf(',');
  const binary = atob(comma >= 0 ? text.slice(comma + 1) : text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGE_MAX_BYTES = 15 * 1024 * 1024, IMAGE_EDGE = 1600;

/** Check a product picture (PNG, JPEG or WebP up to 15 MB) and shrink it to at most 1600 px: a data URL to
 *  preview, uploaded with uploadImage when the product is saved. */
export async function prepareImage(file: File): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture.');
  if (file.size > IMAGE_MAX_BYTES) throw new Error('Choose a picture of at most 15 MB.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('This picture could not be read. Choose another file.'); }
  const k = Math.min(1, IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k)); canvas.height = Math.max(1, Math.round(bitmap.height * k));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/webp', 0.88);
  return url.startsWith('data:image/webp') ? url : canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88);
}

/** Upload a picture made by prepareImage; its asset hash. */
export async function uploadImage(dataUrl: string): Promise<string> {
  const hash = await upload(dataUrl);
  texts.set(hash, Promise.resolve(dataUrl));
  return hash;
}

/** A GLB checked for the catalogue: the same checks as a plan import (static glTF 2.0 binary, embedded
 *  resources, up to 16 MiB; WebP textures converted). A model over 3 MB, or one the checks refuse, is optimised for
 *  plans first (see modelOptimizer); `optimized` then says what changed. Preview it with `prepared`; `upload()` stores it. */
export interface CheckedModel {
  prepared: PreparedCustomModel; size: { width: number; depth: number; height: number };
  optimized?: OptimizeReport;
  upload(): Promise<CatalogueModel>;
}

export async function checkModelFile(file: File, signal?: AbortSignal, onProgress?: (step: 'checking' | 'optimizing') => void): Promise<CheckedModel> {
  if (!/\.glb$/i.test(file.name)) throw new Error('Choose a GLB file (.glb). Other 3D formats are not supported yet.');
  if (file.size > OPTIMIZE_MAX_BYTES) throw new Error(`Choose a GLB file up to ${OPTIMIZE_MAX_BYTES / 1024 / 1024} MB.`);
  const [{ prepareCustomModel }, { normalizeImportedGLB }] = await Promise.all([
    import('$lib/services/customModelImport'), import('$lib/services/glbTextureConversion')]);
  onProgress?.('checking');
  let model = await normalizeImportedGLB(file), optimized: OptimizeReport | undefined, prepared: PreparedCustomModel;
  let refused: unknown = null;
  if (model.size <= OPTIMIZE_ABOVE_BYTES) {
    try { prepared = await prepareCustomModel(model, signal); }
    catch (e) { if (signal?.aborted) throw e; refused = e; }
  }
  if (model.size > OPTIMIZE_ABOVE_BYTES || refused) {
    onProgress?.('optimizing');
    const { optimizeModel, canvasEncodeImage } = await import('./modelOptimizer');
    let result;
    try { result = await optimizeModel(new Uint8Array(await model.arrayBuffer()), { encodeImage: canvasEncodeImage }); }
    catch (e) { throw refused ?? e; }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    optimized = { ...result.report, bytesBefore: file.size };
    model = new File([result.bytes as BlobPart], file.name, { type: 'model/gltf-binary' });
    prepared = await prepareCustomModel(model, signal);
  }
  const ready = model, checked = prepared!;
  const size = { width: checked.dimensions.width * 100, depth: checked.dimensions.depth * 100, height: checked.dimensions.height * 100 };
  return {
    prepared: checked, size, optimized,
    async upload() {
      const bytes = new Uint8Array(await ready.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const text = `data:model/gltf-binary;base64,${btoa(binary)}`;
      const hash = await upload(text);
      texts.set(hash, Promise.resolve(text));
      const r = (v: number) => Math.round(v * 100) / 100;
      return { hash, filename: file.name, bytes: bytes.length, width: r(size.width), depth: r(size.depth), height: r(size.height) };
    },
  };
}

/** A product's model, checked again and ready to preview (the caller disposes it). */
export async function previewModel(model: CatalogueModel, signal?: AbortSignal): Promise<PreparedCustomModel> {
  const { prepareCustomModel } = await import('$lib/services/customModelImport');
  const bytes = await modelBytes(model.hash);
  return prepareCustomModel(new File([bytes as BlobPart], model.filename, { type: 'model/gltf-binary' }), signal);
}

const thumbs = new Map<string, Promise<string | null>>();
/** A card picture: the product's (or variant's) picture, else its model drawn, else null. */
export function productThumbnail(p: CatalogueDraft, variantId?: string | null, size?: number): Promise<string | null> {
  return assetThumbnail(variantOf(p, variantId)?.image ?? p.image, modelOf(p, variantId), size);
}

/** A picture for an uploaded picture or model (the picture if there is one, else the model drawn), or null.
 *  Also used for components in the Parts Library. */
export function assetThumbnail(image: string | null | undefined, model: { hash: string } | null | undefined, size?: number): Promise<string | null> {
  if (image) return imageSrc(image).catch(() => null);
  if (!model) return Promise.resolve(null);
  const key = `${model.hash}@${size ?? ''}`;
  let promise = thumbs.get(key);
  if (!promise) {
    promise = (async () => {
      const [{ loadLocalGLBModel }, { renderThumbnail }] = await Promise.all([
        import('$lib/services/customModelLoader'), import('$lib/utils/furnitureThumbnails')]);
      const loaded = await loadLocalGLBModel(await modelBytes(model.hash));
      try { return renderThumbnail(loaded.scene, size); } finally { loaded.dispose(); }
    })().catch(() => null);
    thumbs.set(key, promise);
  }
  return promise;
}

// ---- Placing in a plan ----

/** The plan's model for this product (or variant), brought into the plan now if it has none yet. Returns its id.
 *  The model is scaled to the product's width, keeping its proportions (see placementWidth). */
export async function catalogueProductInPlan(product: CatalogueProduct, variantId?: string | null): Promise<string> {
  const project = get(currentProject);
  if (!project) throw new Error('Open a plan first.');
  const model = modelOf(product, variantId);
  if (!model) throw new Error('This product has no 3D model yet, so it cannot be placed. Add one in Manage catalogue.');
  const variant = variantOf(product, variantId);
  const source = assetUrl(model.hash);
  const existing = project.customModels?.find(m => m.catalogProduct?.id === product.id
    && (m.catalogProduct.variantId ?? null) === (variant?.id ?? null) && m.sourceUrl === source);
  if (existing) return existing.id;
  const { prepareCustomModel, attachCustomModel } = await import('$lib/services/customModelImport');
  const bytes = await modelBytes(model.hash);
  const prepared = await prepareCustomModel(new File([bytes as BlobPart], model.filename, { type: 'model/gltf-binary' }));
  try {
    const history = await getSnapshots(project.id);
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    if (get(currentProject) !== project) throw new Error('The plan changed. Try again.');
    const name = variant ? `${product.name} – ${variant.name}` : product.name;
    const result = attachCustomModel(project as Project, prepared, {
      name, attribution: product.brand || undefined, sourceUrl: source, width: placementWidth(product, variant?.id),
      ...(isCustomModelType(product.symbol) ? { catalogId: product.symbol } : {}),
      catalogProduct: { id: product.id, sku: variant?.sku ?? product.sku, name, ...(variant?.id ? { variantId: variant.id } : {}) },
    }, history, estimate);
    if (!result.reused) commitItemDetails(project, result.project, 'Added a catalogue product to the plan');
    return result.model.id;
  } finally { prepared.dispose(); }
}
