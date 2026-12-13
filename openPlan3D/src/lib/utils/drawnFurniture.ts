/**
 * Furniture taken from an imported office drawing as it is drawn (catalogue 'drawn_furniture'): the sofas,
 * lounge chairs, round tables, poufs and counters the layout import does not read as a chair or a table.
 * Each keeps its footprint (FurnitureItem.outline: cm from its centre, plan axes, unturned); the 2D plan
 * draws that outline and the 3D view raises it to the piece's height as one solid. They are not
 * products, so never quoted.
 */
import * as THREE from 'three';
import type { FurnitureItem, Point } from '$lib/models/types';

export const DRAWN_FURNITURE = 'drawn_furniture';
const COLOR = '#b9ae9e';

export const isDrawnFurniture = (fi: FurnitureItem): fi is FurnitureItem & { outline: Point[] } =>
  fi.catalogId === DRAWN_FURNITURE && Array.isArray(fi.outline) && fi.outline.length >= 3;

/** The 2D symbol: the outline, filled, in the item's frame (ctx at its centre and turned), `zoom` px per cm. */
export function drawDrawnFurniture(ctx: CanvasRenderingContext2D, outline: Point[], zoom: number, fill: string, stroke: string) {
  ctx.beginPath();
  outline.forEach((p, i) => i ? ctx.lineTo(p.x * zoom, p.y * zoom) : ctx.moveTo(p.x * zoom, p.y * zoom));
  ctx.closePath();
  ctx.save(); ctx.globalAlpha *= 0.35; ctx.fillStyle = fill; ctx.fill(); ctx.restore();
  ctx.strokeStyle = stroke; ctx.stroke();
}

/** The 3D piece: the outline raised to its height (centred on its base, front +z like the other models). */
export function createDrawnFurnitureModel(item: FurnitureItem & { outline: Point[] }): THREE.Group {
  const group = new THREE.Group();
  const height = Math.max(5, item.height ?? 72);
  // Shape x = plan x, shape y = -plan y: laid flat (rotated -90° about x) the plan's y becomes world +z.
  const shape = new THREE.Shape(item.outline.map(p => new THREE.Vector2(p.x, -p.y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: item.color ?? COLOR, roughness: 0.85, metalness: 0 }));
  mesh.castShadow = true; mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}
