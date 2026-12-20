/** Workstations made with the AI generator (aigen/b123d, officein-aigen.service) and added to products: a
 * shared list kept by the generator (everyone behind the officein login sees it), like the designer's saved
 * workstations. A plan gets one when it is placed: its GLB goes through the checked model import once
 * (remembered by its source URL), then places like any imported model. */
import { env } from '$env/dynamic/public';
import { get, writable } from 'svelte/store';
import type { Project } from '$lib/models/types';
import { commitItemDetails, currentProject } from '$lib/stores/project';
import { getSnapshots } from '$lib/stores/versionHistory';

/** The generator's address on this site, e.g. /officein/aigen/; empty when the site has none. */
export const workstationAiUrl = (): string => env.PUBLIC_WORKSTATION_AI_URL ?? '';

export interface AiWorkstation {
  id: string; name: string; summary: string;
  width_mm: number; depth_mm: number; work_surface_height_mm: number;
  glb: string; added_at: string;
}

export const aiWorkstations = writable<AiWorkstation[]>([]);

function api(path: string): string {
  return new URL(path, new URL(workstationAiUrl(), location.href)).href;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(api(path), { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
  if (!response.ok) throw new Error(`AI workstations: ${response.status}`);
  return response.json() as Promise<T>;
}

export async function loadAiWorkstations(): Promise<void> {
  if (!workstationAiUrl()) return;
  try { aiWorkstations.set((await call<{ products: AiWorkstation[] }>('api/products')).products); }
  catch { /* the generator is down: the section stays as it was */ }
}

/** Add a finished build to the shared products. `added` is false when it was there already. */
export async function addAiWorkstation(buildId: string): Promise<{ product: AiWorkstation; added: boolean }> {
  const result = await call<{ product: AiWorkstation; added: boolean }>('api/products', { method: 'POST', body: JSON.stringify({ build_id: buildId }) });
  await loadAiWorkstations();
  return result;
}

export async function removeAiWorkstation(id: string): Promise<void> {
  await call(`api/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await loadAiWorkstations();
}

export const aiWorkstationGlb = (product: AiWorkstation): string => api(product.glb);

/** A card picture, rendered from the GLB once per product. */
const thumbnails = new Map<string, Promise<string | null>>();
export function aiWorkstationThumbnail(product: AiWorkstation, size?: number): Promise<string | null> {
  const key = `${product.id}@${size ?? ''}`;
  let promise = thumbnails.get(key);
  if (!promise) {
    promise = (async () => {
      const [{ loadLocalGLBModel }, { renderThumbnail }] = await Promise.all([
        import('$lib/services/customModelLoader'), import('$lib/utils/furnitureThumbnails')]);
      const response = await fetch(aiWorkstationGlb(product), { credentials: 'same-origin' });
      if (!response.ok) return null;
      const model = await loadLocalGLBModel(new Uint8Array(await response.arrayBuffer()));
      try { return renderThumbnail(model.scene, size); } finally { model.dispose(); }
    })().catch(() => null);
    thumbnails.set(key, promise);
  }
  return promise;
}

/** The plan's imported model for this product, imported now if the plan has none yet. Returns its id. */
export async function aiWorkstationInPlan(product: AiWorkstation): Promise<string> {
  const project = get(currentProject);
  if (!project) throw new Error('Open a plan first.');
  const source = aiWorkstationGlb(product);
  const existing = project.customModels?.find(model => model.sourceUrl === source);
  if (existing) return existing.id;
  const response = await fetch(source, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('The workstation model could not be downloaded. Try again.');
  const file = new File([await response.blob()], `${product.name}.glb`, { type: 'model/gltf-binary' });
  const [{ prepareCustomModel, attachCustomModel }, { normalizeImportedGLB }] = await Promise.all([
    import('$lib/services/customModelImport'), import('$lib/services/glbTextureConversion')]);
  const prepared = await prepareCustomModel(await normalizeImportedGLB(file));
  try {
    const history = await getSnapshots(project.id);
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    if (get(currentProject) !== project) throw new Error('The plan changed. Try again.');
    // True size: the generator exports in metres, so no width is given.
    const result = attachCustomModel(project as Project, prepared, { name: product.name, attribution: product.summary || undefined, sourceUrl: source }, history, estimate);
    if (!result.reused) commitItemDetails(project, result.project, 'Added AI workstation to the plan');
    return result.model.id;
  } finally { prepared.dispose(); }
}
