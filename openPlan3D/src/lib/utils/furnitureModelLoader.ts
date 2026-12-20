/** Lazy GLB furniture with an immediate procedural fallback. */
import { createDrawnFurnitureModel, isDrawnFurniture } from './drawnFurniture';
import * as THREE from 'three';
import { createFurnitureModel } from './furnitureModels3d';
import { getCatalogItem, type FurnitureDef } from './furnitureCatalog';
import type { FurnitureItem, Project } from '$lib/models/types';
import { getModelFile } from './furnitureModelFiles';
import { placedFurnitureY } from './furnitureElevation';
import { furnitureFinishes } from './furnitureFinishes';
import { disposeModel, isModelDisposed, loadCatalogModel, ownTexture, releaseWithModel } from './furnitureModelResources';
import type { DepthOffset } from './depthOrder';
import { bakeRegionColors, regionInfo, regionMaterial } from './furnitureParts';
import { WORKSTATION_ID, chosenFinishes, workstationColors } from '$lib/workstation/workstationItem';
import { createWorkstationModel } from '$lib/workstation/workstationModel3d';

/** A workstation built from its parts, in a container like the catalogue's pieces. */
function wrapWorkstation(model: THREE.Group): THREE.Group {
  const container = new THREE.Group();
  container.name = `furniture_${WORKSTATION_ID}`;
  container.add(model);
  return container;
}

/** A placed workstation: drawn at once, then its components' own 3D models put in as they load (Phase 5);
 *  onLoaded is told when any were, so the view redraws. */
function placedWorkstation(item: FurnitureItem, onLoaded?: (model: THREE.Group) => void): THREE.Group {
  const model = createWorkstationModel(item.workstation!, workstationColors(item.workstation!, item.partColors, item.color), chosenFinishes(item.workstation!, item.partColors));
  const container = wrapWorkstation(model);
  void import('$lib/workstation/componentModels3d').then(m => m.attachComponentModels(model)).then(status => {
    if (!isModelDisposed(container) && Object.values(status).some(s => s.state === 'model')) onLoaded?.(container);
  }).catch(() => {});
  return container;
}

export interface FurnitureAppearance { color?: string; material?: string; partColors?: Record<string, string>; ghost?: boolean; depthOffset?: DepthOffset }

/** Grey version of a photo-textured model's base colour: same shading, folds and seams, no hue,
 * normalized so the mean is light. Multiplying a chosen colour onto it then shows that colour
 * even when the source texture is dark (e.g. tan leather). One canvas per source image. */
const neutralImages = new WeakMap<object, HTMLCanvasElement>();
function neutralImage(image: { width: number; height: number } & CanvasImageSource): HTMLCanvasElement | null {
  const cached = neutralImages.get(image);
  if (cached) return cached;
  if (typeof document === 'undefined' || !image.width || !image.height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
  let sum = 0, count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]) { sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; count++; }
  const scale = count && sum ? (0.82 * 255) / (sum / count) : 1;
  for (let i = 0; i < data.length; i += 4) {
    const grey = Math.min(255, (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * scale);
    data[i] = data[i + 1] = data[i + 2] = grey;
  }
  context.putImageData(pixels, 0, 0);
  neutralImages.set(image, canvas);
  return canvas;
}

/** A copy of `map` showing `image`. Its own THREE.Source: a plain clone shares the source with
 * the cached catalogue model, so setting its image would change every copy of the piece. */
function withImage(map: THREE.Texture, image: HTMLCanvasElement): THREE.Texture {
  const copy = ownTexture(map.clone());
  copy.source = new THREE.Source(image); copy.needsUpdate = true;
  return copy;
}

function applyAppearance(model: THREE.Group, appearance: FurnitureAppearance, tint: boolean, recolor = false) {
  const seen = new Set<THREE.Material>();
  const parts = tint ? appearance.partColors : undefined;
  // Colour regions of a one-texture model: baked into its texture (furnitureParts.ts).
  const regions = parts && Object.keys(parts).some(key => key.startsWith('r:')) ? regionMaterial(model) : null;
  const regionData = regions && regionInfo(regions.material.map!.image as { width: number; height: number } & CanvasImageSource, regions.meshes);
  model.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      if (seen.has(material)) continue;
      seen.add(material);
      if (appearance.depthOffset) Object.assign(material, appearance.depthOffset);
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      const partColor = parts?.[`m:${material.name || ''}`];
      if (regionData && material === regions!.material) {
        const colors = regionData.centroids.map((_, k) => parts![`r:${k}`]);
        // The whole-piece colour is baked in too, for the regions without a colour of their own.
        const baked = bakeRegionColors(material.map!.image as { width: number; height: number } & CanvasImageSource, regionData, colors,
          appearance.color, recolor);
        if (baked) material.map = withImage(material.map!, baked);
      } else if (partColor) {
        // A part's own colour replaces the original (a textured part keeps its shading, in grey).
        if (material.map?.image) {
          const neutral = neutralImage(material.map.image as { width: number; height: number } & CanvasImageSource);
          if (neutral) material.map = withImage(material.map, neutral);
        }
        material.color.set(partColor);
      } else
      // A tint keeps the source model's texture and contrasting material detail.
      if (tint && appearance.color && recolor && material.map?.image) {
        const neutral = neutralImage(material.map.image as { width: number; height: number } & CanvasImageSource);
        if (neutral) material.map = withImage(material.map, neutral);
      }
      if (tint && appearance.color && !partColor && !(regionData && material === regions!.material)) material.color.multiply(new THREE.Color(appearance.color));
      const finish = appearance.material && Object.hasOwn(furnitureFinishes, appearance.material) ? furnitureFinishes[appearance.material] : undefined;
      if (finish) {
        material.roughness = finish.roughness; material.metalness = finish.metalness;
        if (finish.opacity !== undefined) {
          material.opacity *= finish.opacity; material.transparent = true; material.depthWrite = false;
        }
      }
      if (appearance.ghost) {
        material.transparent = true; material.opacity *= 0.5; material.depthWrite = false;
        material.emissive.set(0x4488ff); material.emissiveIntensity = 0.3;
      }
    }
  });
}

/** Match the complete model's footprint, center it, and place its bottom at zero. */
export function fitFurnitureModel(model: THREE.Group, def: FurnitureDef) {
  const bounds = new THREE.Box3().setFromObject(model), size = bounds.getSize(new THREE.Vector3());
  if ([size.x, size.y, size.z, def.width, def.height, def.depth].some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error('Furniture model has invalid dimensions.');
  }
  model.scale.multiply(new THREE.Vector3(def.width / size.x, def.height / size.y, def.depth / size.z));
  model.updateMatrixWorld(true);
  bounds.setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x, bounds.min.y, center.z));
  model.updateMatrixWorld(true);
}

export function createFurnitureModelWithGLB(
  catalogId: string, def: FurnitureDef, onLoaded?: (model: THREE.Group) => void,
  appearance: FurnitureAppearance = {},
): THREE.Group {
  const container = new THREE.Group();
  container.name = `furniture_${catalogId}`;
  const procedural = createFurnitureModel(catalogId, def);
  applyAppearance(procedural, appearance, false);
  container.add(procedural);
  const file = getModelFile(catalogId);
  if (file) void loadCatalogModel(file).then(model => {
    if (!model) return;
    if (isModelDisposed(container)) { disposeModel(model); return; }
    try {
      fitFurnitureModel(model, def);
      applyAppearance(model, appearance, true, def.recolor);
    } catch {
      disposeModel(model);
      return; // The original fallback remains intact and usable.
    }
    container.remove(procedural); disposeModel(procedural);
    container.add(model);
    onLoaded?.(container);
  }).catch(error => { console.warn(`[FurnitureLoader] Model unavailable for ${catalogId}:`, error); });
  return container;
}


/** Retain the procedural fallback until a verified project source is ready. */
function createProjectFurniture(item: FurnitureItem, def: FurnitureDef, project?: Project, onLoaded?: (model: THREE.Group) => void, depth?: DepthOffset) {
  const container = new THREE.Group();
  container.name = `furniture_${item.customModelId}`;
  // Units only, no slope factor: an imported model (a CAD export, say) has its frame right under the top,
  // and the factor pulls faces seen edge-on (the rails' sides, from above) forward by centimetres, through
  // the 25 mm top, as lines across it. The units still settle coplanar overlaps with other furniture.
  const offset = depth && { ...depth, polygonOffsetFactor: 0 };
  const appearance = { color: item.color, material: item.material, partColors: item.partColors, depthOffset: offset };
  const fallback = createFurnitureModel(item.catalogId, def);
  applyAppearance(fallback, appearance, false); container.add(fallback);
  if (!project) return container;
  void import('$lib/services/customModelResources').then(async ({ acquireCustomModel }) => {
    if (isModelDisposed(container)) return;
    const lease = acquireCustomModel(project, item.customModelId!);
    releaseWithModel(container, lease.release);
    try {
      const model = await lease.model;
      if (!model) return;
      if (isModelDisposed(container)) { disposeModel(model); return; }
      try { fitFurnitureModel(model, def); applyAppearance(model, appearance, true); }
      catch { disposeModel(model); lease.release(); return; }
      container.remove(fallback); disposeModel(fallback); container.add(model);
      try { onLoaded?.(container); }
      catch (error) { console.warn('[FurnitureLoader] Custom model redraw failed:', error); }
    } catch (error) {
      lease.release();
      if (!isModelDisposed(container)) console.warn('[FurnitureLoader] Custom model unavailable:', error);
    }
  }).catch(error => {
    if (!isModelDisposed(container)) console.warn('[FurnitureLoader] Custom model loader unavailable:', error);
  });
  return container;
}

/** Build a saved item even when its original catalog is unavailable. */
export function createPlacedFurnitureModel(item: FurnitureItem, onLoaded?: (model: THREE.Group) => void, project?: Project, depth?: DepthOffset): THREE.Group | null {
  const catalog = getCatalogItem(item.catalogId);
  const custom = project?.customModels?.find(model => model.id === item.customModelId);
  if (catalog?.symbol && !item.customModelId) return null;
  const definition: FurnitureDef = {
    id: item.catalogId, name: custom?.name ?? 'Unknown furniture', category: 'Unknown', icon: '🪑',
    ...catalog,
    width: item.width ?? custom?.width ?? catalog?.width ?? 50,
    depth: item.depth ?? custom?.depth ?? catalog?.depth ?? 50,
    height: item.height ?? custom?.height ?? catalog?.height ?? 50,
    color: item.color ?? catalog?.color ?? '#888888',
  };
  const model = isDrawnFurniture(item) && !item.customModelId ? createDrawnFurnitureModel(item)
    : item.workstation && item.catalogId === WORKSTATION_ID && !item.customModelId
    ? placedWorkstation(item, onLoaded)
    : item.customModelId ? createProjectFurniture(item, definition, project, onLoaded, depth) : createFurnitureModelWithGLB(item.catalogId, definition, onLoaded, {
    color: item.color, material: item.material, partColors: item.partColors, depthOffset: depth,
  });
  model.position.set(item.position.x, placedFurnitureY(item), item.position.y);
  model.rotation.y = -item.rotation * Math.PI / 180;
  // The plan's Y scale is world Z; height uses the saved Z magnitude.
  model.scale.set(item.scale?.x ?? 1, Math.abs(item.scale?.z ?? 1), item.scale?.y ?? 1);
  return model;
}
