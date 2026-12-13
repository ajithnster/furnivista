/** Workplace plan stages. 1 · Layout: build the floor (walls, partitions, doors, windows, columns) and
 * lay out the furniture (desks, workstations, tables, chair and table spots). 2 · Products: furnish the
 * finished layout with products (chairs, in their real finishes); walls, doors, windows, columns,
 * rooms, notes and the drawing underneath are locked, while furniture can still be moved.
 * The stage is remembered per project in this browser; a project starts in Layout. */
import { derived, get, writable } from 'svelte/store';
import { isWorkplace } from '$lib/utils/siteMode';
import { currentProject, selectedTool, selectedElementId, selectedElementIds, selectedRoomId, placingStair, placingColumn, type Tool } from './project';

export type WorkplaceStage = 'layout' | 'products';
export const workplaceStage = writable<WorkplaceStage>('layout');

/** The floor's layout can't be changed (Products stage of the Workplace plan). */
export const layoutLocked = derived(workplaceStage, stage => isWorkplace() && stage === 'products');

const storageKey = (projectId: string) => `workplaceStage:${projectId}`;
let projectId: string | null = null;

/** This visit's choices, kept too where the browser's storage is blocked (then only for this visit). */
const visit = new Map<string, WorkplaceStage>();
function remembered(id: string | null): WorkplaceStage {
  if (!id) return 'layout';
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(storageKey(id)) : null;
    if (stored === 'products' || stored === 'layout') return stored;
  } catch { /* blocked storage */ }
  return visit.get(id) ?? 'layout';
}

currentProject.subscribe(project => {
  const id = project?.id ?? null;
  if (id === projectId) return;
  projectId = id;
  workplaceStage.set(remembered(id));
});

/** Tools that change the layout; off in the Products stage (selecting, panning and measuring stay). */
const LAYOUT_TOOLS = new Set<Tool>(['wall', 'door', 'window', 'text', 'annotate']);

export function setWorkplaceStage(stage: WorkplaceStage) {
  if (get(workplaceStage) === stage) return;
  workplaceStage.set(stage);
  if (projectId) {
    visit.set(projectId, stage);
    try { localStorage.setItem(storageKey(projectId), stage); } catch { /* blocked storage: kept for this visit */ }
  }
  // What was selected belonged to the other stage (a wall can't stay selected while walls are locked).
  selectedElementId.set(null);
  selectedElementIds.set(new Set());
  selectedRoomId.set(null);
  if (stage === 'products') {
    if (LAYOUT_TOOLS.has(get(selectedTool))) selectedTool.set('select');
    placingStair.set(false);
    placingColumn.set(false);
  }
}

// A layout tool chosen in the Products stage (a keyboard shortcut, the top bar) goes back to Select.
selectedTool.subscribe(tool => { if (LAYOUT_TOOLS.has(tool) && get(layoutLocked)) selectedTool.set('select'); });
placingStair.subscribe(on => { if (on && get(layoutLocked)) placingStair.set(false); });
placingColumn.subscribe(on => { if (on && get(layoutLocked)) placingColumn.set(false); });
