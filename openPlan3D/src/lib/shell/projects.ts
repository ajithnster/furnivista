/** The project library as the dashboard shows it: every saved plan with its thumbnail and details, shared
 *  by the shell's pages and its search. Plans are read and changed only through the editor's own store. */
import { writable, get } from 'svelte/store';
import { localStore, storageErrorMessage } from '$lib/services/datastore';
import { openProject } from '$lib/services/projectOpening';
import { createDefaultProject } from '$lib/stores/project';
import { houseTemplates } from '$lib/utils/houseTemplates';
import { convertPlanFile } from '$lib/services/planFileImport';
import type { Project } from '$lib/models/types';
import { emptyMeta, loadProjectMeta, saveProjectMeta, templateType, type ProjectMeta, type ProjectType } from './projectMeta';

export interface ShellProject { id: string; name: string; updatedAt: string; thumbnail: string | null; meta: ProjectMeta }

export const shellProjects = writable<{ loaded: boolean; loading: boolean; error: string | null; items: ShellProject[] }>(
  { loaded: false, loading: false, error: null, items: [] });

let pending: Promise<void> | null = null;

/** Load (or reload) the library. Details failing to load leave the plans listed without them. */
export function refreshProjects(): Promise<void> {
  if (pending) return pending;
  shellProjects.update(s => ({ ...s, loading: true }));
  pending = (async () => {
    try {
      const [list, thumbs, meta] = await Promise.all([
        localStore.list(),
        localStore.getThumbnails().catch(() => ({} as Record<string, string>)),
        loadProjectMeta().catch(() => ({} as Record<string, ProjectMeta>)),
      ]);
      const items = list.map(p => ({ ...p, thumbnail: thumbs[p.id] ?? null, meta: { ...emptyMeta(), ...meta[p.id] } }))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      shellProjects.set({ loaded: true, loading: false, error: null, items });
    } catch (error) {
      shellProjects.update(s => ({ ...s, loaded: true, loading: false, error: storageErrorMessage(error) }));
    } finally { pending = null; }
  })();
  return pending;
}

/** Change a plan's details and show them at once. */
export async function updateMeta(id: string, patch: Partial<ProjectMeta>) {
  const meta = await saveProjectMeta(id, patch);
  shellProjects.update(s => ({ ...s, items: s.items.map(p => p.id === id ? { ...p, meta } : p) }));
}

/** Rename a plan and set its description (both kept in the plan itself, as the library does). */
export async function updatePlan(id: string, name: string, description: string) {
  const project = await localStore.load(id);
  if (!project) throw new Error('This project was deleted in another tab or by someone else.');
  project.name = name;
  if (description) project.description = description; else delete project.description;
  project.updatedAt = new Date();
  await localStore.save(project);
}

export type ProjectStart = { kind: 'blank' } | { kind: 'template'; index: number } | { kind: 'file'; file: File };

export interface NewProject {
  name: string; customer: string; type: ProjectType; description: string; start: ProjectStart;
}

/** Make a plan the way the library always has (a blank plan, a template, or an imported floor plan or
 *  DWG / DXF layout), named and described as asked, and save its details. Returns the plan, opened. */
export async function createProject(req: NewProject, signal: AbortSignal, say: Parameters<typeof convertPlanFile>[2],
  onStep: (text: string) => void): Promise<Project | null> {
  const { start } = req;
  const make = async (): Promise<Project> => {
    const p: Project = start.kind === 'blank' ? createDefaultProject(req.name || 'Untitled Project')
      : start.kind === 'template' ? houseTemplates[start.index].create()
      // An imported plan is checked and completed by openProject (readProject), which keeps name and description.
      : await convertPlanFile(start.file, signal, say, onStep) as unknown as Project;
    if (req.name) p.name = req.name;
    if (req.description) p.description = req.description;
    return p;
  };
  const project = await openProject(make, start.kind === 'file' ? 'import' : 'new', signal);
  if (!project) return null;
  const type = req.type || (start.kind === 'template' ? templateType(houseTemplates[start.index].tags) : '');
  // The plan is saved; its details failing to save must not lose it.
  await saveProjectMeta(project.id, { customer: req.customer, type, status: 'draft' }).catch(() => {});
  return project;
}

/** The plan's description, for editing its details. */
export async function planDescription(id: string): Promise<string> {
  return (await localStore.load(id))?.description ?? '';
}

export const projectById = (id: string) => get(shellProjects).items.find(p => p.id === id);
