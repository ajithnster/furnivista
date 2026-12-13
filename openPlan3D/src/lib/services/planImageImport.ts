/** Floor-plan image → editable project, through the hosting site's converter
 * (PUBLIC_PLAN_IMPORT_ENDPOINT, e.g. /showroom/api/plan-import). The server returns walls, doors and
 * windows plus room-label points; rooms are named here with the editor's own detection, so each
 * saved room record carries exactly the wall set the editor will detect. */
import { env } from '$env/dynamic/public';
import type { Point, Wall } from '$lib/models/types';
import { detectRooms, getRoomPolygon } from '$lib/utils/roomDetection';

export const planImportEndpoint = (): string => env.PUBLIC_PLAN_IMPORT_ENDPOINT ?? '';

type Label = { x: number; y: number; name: string; type: string };
/** The project as JSON (dates as ISO text); openProject's import validates and converts it. */
export type PlanJson = { id: string; name: string; description?: string; createdAt?: string; updatedAt?: string;
  floors: { walls: Wall[]; rooms?: unknown[] }[] };
const TEXTURE: Record<string, string> = { bathroom: 'ceramic-white', kitchen: 'porcelain', laundryRoom: 'ceramic-gray', bedroom: 'carpet-beige' };
const ROOM_TYPES = new Set(['livingRoom', 'bedroom', 'kitchen', 'bathroom', 'diningRoom', 'laundryRoom', 'office', 'hallway', 'garage', 'closet', 'pantry', 'entryway']);

function inside(p: Point, poly: Point[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Give each detected room the label that lies inside it (name, floor finish, room type). A label inside a
 *  room drawn within a bigger one belongs to the smaller room only. A room holding several different labels
 *  is, with `openAreas` (office drawings), an open area round other spaces: none of them names it. */
export function nameImportedRooms(project: Pick<PlanJson, 'floors'>, labels: Label[], openAreas = false) {
  const floor = project.floors[0];
  const detected = detectRooms(floor.walls).map(room => ({ room, poly: getRoomPolygon(room, floor.walls), area: polygonArea(getRoomPolygon(room, floor.walls)) }));
  let open = 0;
  const isOpen = (mine: Label[]) => openAreas && mine.length >= 3 && new Set(mine.map(l => l.name)).size >= 3;
  const opens = detected.filter(d => isOpen(own(d))).length;
  function own(d: (typeof detected)[number]) {
    return labels.filter(l => inside(l, d.poly) && !detected.some(o => o !== d && o.area < d.area && inside(l, o.poly)));
  }
  floor.rooms = detected.map(({ room, ...d }, i) => {
    const mine = own({ room, ...d });
    const many = isOpen(mine);
    const label = many ? undefined : mine[0];
    const type = label?.type ?? 'other';
    const name = many ? (opens > 1 ? `Open area ${++open}` : 'Open area') : label?.name || `Room ${i + 1}`;
    return {
      id: `r${i + 1}`, name, walls: room.walls, area: room.area, roomType: 'indoor',
      floorTexture: TEXTURE[type] ?? 'light-oak',
      ...(ROOM_TYPES.has(type) ? { details: { roomType: type } } : {}),
    };
  });
}
function polygonArea(poly: Point[]) {
  return Math.abs(poly.reduce((n, p, i) => { const q = poly[(i + 1) % poly.length]; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;
}

/** Large photos are scaled down before upload (the server works at ~1000 px anyway). */
async function prepare(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This image could not be read. Choose a JPG, PNG or WebP file.'); });
  try {
    const k = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    if (k === 1 && file.size < 4_500_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * k); canvas.height = Math.round(bitmap.height * k);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'));
    if (png && png.size < 4_500_000) return png;
    const jpg = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.92));
    if (!jpg) throw new Error('This image could not be prepared. Try a smaller file.');
    return jpg;
  } finally { bitmap.close(); }
}

export async function convertPlanImage(file: File, signal?: AbortSignal): Promise<PlanJson> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP image of a floor plan.');
  const body = await prepare(file);
  const response = await fetch(planImportEndpoint(), {
    method: 'POST', body, headers: { 'Content-Type': body.type || file.type },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(150_000)]) : AbortSignal.timeout(150_000),
  });
  if (!response.ok) {
    let message = '';
    try { message = (await response.json()).error ?? ''; } catch { /* not JSON */ }
    throw new Error(message || `The plan could not be converted (${response.status}). Please try again.`);
  }
  const data = await response.json() as { project: PlanJson; labels: Label[]; scaleFrom?: string };
  const project = data.project;
  nameImportedRooms(project, data.labels ?? []);
  project.id = `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  project.name = file.name.replace(/\.[^.]+$/, '').trim() || 'Imported plan';
  const now = new Date().toISOString();
  project.createdAt = now; project.updatedAt = now;
  project.description = data.scaleFrom && !/room dimensions/.test(data.scaleFrom)
    ? `Imported from an image. No room sizes were printed on the plan, so the scale was estimated from ${/wall thickness/.test(data.scaleFrom) ? 'the wall thickness' : 'door widths'}: check the sizes.`
    : 'Imported from an image. Check walls, doors and windows against the original.';
  return project;
}
