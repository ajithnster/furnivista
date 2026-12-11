/** Placing an imported model on the active floor and selecting it: from its card or list entry (at the
 * view centre) or dropped on the plan (at the drop point). One undo step. */
import { get } from 'svelte/store';
import { currentProject, commitItemDetails, selectedElementId, selectedElementIds, selectedTool } from '$lib/stores/project';
import { placeCustomModel } from './customModels';

export function placeCustomModelAt(id: string, position: { x: number; y: number }): string | null {
  const project = get(currentProject); if (!project) return null;
  const next = placeCustomModel(project, id, position);
  const item = next.floors.find(floor => floor.id === next.activeFloorId)!.furniture.at(-1)!;
  commitItemDetails(project, next, 'Placed custom model');
  selectedTool.set('select'); selectedElementId.set(item.id); selectedElementIds.set(new Set());
  return item.id;
}
