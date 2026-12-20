/**
 * Components drawn with their own 3D models in an assembled workstation (Phase 5).
 *
 * createWorkstationModel draws every part from its kind and size at once, and marks each part's node with the
 * part and its height (userData.workstationPart, userData.level). attachComponentModels then puts each part's
 * component model in, where the part names a model version that can be used at its size (componentModelFit.ts):
 * the generic drawing stays in the node, hidden, so a model that is missing, fails to load or does not fit
 * leaves the part as it was.
 *
 * Each model file is loaded once per page (by its hash, so every instance of a component version shares it),
 * checked as a plan import is (customModelLoader), centred on its footprint with its base at the floor, in cm.
 * Instances are clones that share the template's geometry, materials and textures; their meshes are marked
 * (userData.sharedComponent) so disposing a workstation leaves the template intact. A failed file is retried
 * after 30 s at the earliest.
 */
import * as THREE from 'three';
import type { FreePart } from './workstationBom';
import { fitModel, modelFor, type ModelSize, type NoModel } from './componentModelFit';
import { isModelDisposed } from '$lib/utils/furnitureModelResources';

interface Template { root: THREE.Group; size: ModelSize }
const templates = new Map<string, Promise<Template>>();
const failedAt = new Map<string, number>();
const RETRY_MS = 30_000;

/** Counts for checking that models are loaded once and shared (shown in tests and the browser checks). */
export const componentModelStats = { loads: 0, failures: 0, instances: 0 };
if (typeof window !== 'undefined') (window as unknown as { __componentModelStats?: typeof componentModelStats }).__componentModelStats = componentModelStats;

/** How a part is drawn: with its component's model (version), or generic, and why. */
export type PartModelStatus =
  | { state: 'model'; version: number }
  | { state: 'generic'; why: NoModel | 'size' | 'failed'; latest?: number; model?: ModelSize };

async function loadTemplate(hash: string): Promise<Template> {
  componentModelStats.loads++;
  const [{ modelBytes }, { loadLocalGLBModel }] = await Promise.all([
    import('$lib/catalog/furnitureCatalogue'), import('$lib/services/customModelLoader')]);
  const { scene, bounds } = await loadLocalGLBModel(await modelBytes(hash));
  const centre = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3());
  scene.position.set(-centre.x, -bounds.min.y, -centre.z);          // centred on its footprint, standing on y = 0
  const unit = new THREE.Group(); unit.scale.setScalar(100); unit.add(scene);   // metres → cm
  const root = new THREE.Group(); root.name = `component_${hash.slice(0, 12)}`; root.add(unit);
  root.traverse(o => {
    if ((o as THREE.Mesh).isMesh) { o.userData.sharedComponent = true; o.castShadow = true; o.receiveShadow = true; }
  });
  return { root, size: { width: size.x * 100, depth: size.z * 100, height: size.y * 100 } };
}

function template(hash: string): Promise<Template> {
  const failed = failedAt.get(hash);
  if (failed !== undefined && Date.now() - failed >= RETRY_MS) { templates.delete(hash); failedAt.delete(hash); }
  let p = templates.get(hash);
  if (!p) {
    p = loadTemplate(hash);
    p.catch(() => { componentModelStats.failures++; failedAt.set(hash, Date.now()); });
    templates.set(hash, p);
  }
  return p;
}

/** Put the component models into a workstation built by createWorkstationModel. Resolves with how each part
 *  (by its id) is drawn; also kept on the group (userData.componentStatus). Nothing happens to a group that
 *  was disposed meanwhile. */
export async function attachComponentModels(group: THREE.Object3D): Promise<Record<string, PartModelStatus>> {
  const nodes: THREE.Object3D[] = [];
  group.traverse(o => { if (o.userData.workstationPart) nodes.push(o); });
  const status: Record<string, PartModelStatus> = {};
  await Promise.all(nodes.map(async node => {
    const part = node.userData.workstationPart as FreePart, level = (node.userData.level as number) ?? 0;
    const choice = modelFor(part);
    if (!choice.ref) { status[part.id] = { state: 'generic', why: choice.why, ...(choice.latest ? { latest: choice.latest } : {}) }; return; }
    let t: Template;
    try { t = await template(choice.ref.hash); } catch { status[part.id] = { state: 'generic', why: 'failed' }; return; }
    const fit = fitModel(t.size, part, choice.ref.fit, choice.ref.turn);
    if (!fit.ok) { status[part.id] = { state: 'generic', why: 'size', model: t.size }; return; }
    if (isModelDisposed(group)) return;
    const holder = new THREE.Group();
    holder.name = 'component_model';
    holder.position.y = level;
    holder.scale.set(...fit.scale);
    const turned = new THREE.Group();
    turned.rotation.y = -fit.turn * Math.PI / 180;
    turned.add(t.root.clone(true));
    holder.add(turned);
    for (const child of node.children) child.visible = false;      // the generic drawing, kept as the fallback
    node.add(holder);
    componentModelStats.instances++;
    status[part.id] = { state: 'model', version: choice.ref.version };
  }));
  group.userData.componentStatus = status;
  return status;
}

/** For tests: forget the loaded models. */
export function clearComponentModels() { templates.clear(); failedAt.clear(); Object.assign(componentModelStats, { loads: 0, failures: 0, instances: 0 }); }
