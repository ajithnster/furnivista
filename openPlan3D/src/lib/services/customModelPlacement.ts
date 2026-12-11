/** Placing an imported model on the active floor and selecting it: from its card or list entry (at the
 * view centre) or dropped on the plan (at the drop point). One undo step. */
import { get } from 'svelte/store';
import { currentProject, commitItemDetails, selectedElementId, selectedElementIds, selectedTool } from '$lib/stores/project';
import { placeCustomModel } from './customModels';

/** placingFurnitureId for an imported model's card: `custom:<model id>` (catalogue cards use their catalogue id). */
export const CUSTOM_PLACING = 'custom:';
export const customPlacingId = (placingId: string | null | undefined): string | null =>
  placingId?.startsWith(CUSTOM_PLACING) ? placingId.slice(CUSTOM_PLACING.length) : null;

/** Place model `id` at `position`, turned `rotation` degrees. With `keepPlacing` the furniture tool stays
 *  on (click-to-place from its card, as catalogue cards do); otherwise it switches to Select. */
export function placeCustomModelAt(id: string, position: { x: number; y: number }, rotation = 0, keepPlacing = false): string | null {
  const project = get(currentProject); if (!project) return null;
  const next = placeCustomModel(project, id, position);
  const item = next.floors.find(floor => floor.id === next.activeFloorId)!.furniture.at(-1)!;
  if (rotation) item.rotation = ((rotation % 360) + 360) % 360;
  commitItemDetails(project, next, 'Placed custom model');
  if (!keepPlacing) selectedTool.set('select');
  selectedElementId.set(item.id); selectedElementIds.set(new Set());
  return item.id;
}
