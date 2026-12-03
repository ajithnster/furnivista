/**
 * A small picture of a plan's floor, drawn from its own data with the editor's plan renderer (rooms,
 * walls, doors, windows, furniture), for template cards. On a branded site it uses the brand's canvas
 * colours. Cached per key; browser only.
 */
import type { Project } from '$lib/models/types';
import type { ProjectSettings } from '$lib/stores/settings';
import { drawRooms, drawWall, drawDoorOnWall, drawWindowOnWall, drawFurnitureItem } from './canvasRenderer';
import type { CanvasState } from './canvasInteraction';
import { resolveRoomGeometry } from './roomDetection';
import { brandContext } from './brandCanvas';
import { siteBrand } from './siteMode';
import { getCatalogItem } from './furnitureCatalog';

const cache = new Map<string, string>();
const NO_DIMENSIONS = {
  units: 'metric', showDimensions: false, showExternalDimensions: false, showInternalDimensions: false,
  showExtensionLines: false, showObjectDistance: false, dimensionLineColor: '#252925', wallMeasureMode: 'centerline',
  snapToGrid: false, snapToWalls: false, gridSize: 25,
} as const satisfies Partial<ProjectSettings> as unknown as ProjectSettings;

/** A PNG data URL of the plan's first floor, `width` × `height` CSS pixels at twice the density. */
export function planPreview(key: string, create: () => Project, width = 320, height = 220): string | null {
  const cached = cache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;
  const floor = create().floors[0];
  if (!floor || (!floor.walls.length && !floor.furniture.length)) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const extend = (x: number, y: number, r = 0) => { minX = Math.min(minX, x - r); minY = Math.min(minY, y - r); maxX = Math.max(maxX, x + r); maxY = Math.max(maxY, y + r); };
  for (const w of floor.walls) { extend(w.start.x, w.start.y, w.thickness / 2); extend(w.end.x, w.end.y, w.thickness / 2); }
  for (const f of floor.furniture) {
    const def = getCatalogItem(f.catalogId);
    extend(f.position.x, f.position.y, Math.max(def?.width ?? 50, def?.depth ?? 50) / 2);
  }

  const scale = 2, canvas = document.createElement('canvas');
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (siteBrand()) brandContext(ctx);
  ctx.scale(scale, scale);
  ctx.fillStyle = '#f8f9fa';   // the canvas ground (warm ivory on a branded site)
  ctx.fillRect(0, 0, width, height);

  const margin = 14;
  const zoom = Math.min((width - margin * 2) / (maxX - minX), (height - margin * 2) / (maxY - minY));
  const cs: CanvasState = { ctx, width, height, zoom, camX: (minX + maxX) / 2, camY: (minY + maxY) / 2 };
  const geometry = resolveRoomGeometry(floor);
  drawRooms(cs, floor, geometry.map(g => g.room), null, false, false, NO_DIMENSIONS, new Map(geometry.map(g => [g.room.id, g.polygon])));
  for (const w of floor.walls) drawWall(cs, w, false, false, NO_DIMENSIONS, floor.walls);
  for (const d of floor.doors) { const w = floor.walls.find(x => x.id === d.wallId); if (w) drawDoorOnWall(cs, w, d); }
  for (const win of floor.windows) { const w = floor.walls.find(x => x.id === win.wallId); if (w) drawWindowOnWall(cs, w, win); }
  for (const item of floor.furniture) drawFurnitureItem(cs, item, false, '');

  const url = canvas.toDataURL('image/png');
  cache.set(key, url);
  return url;
}
