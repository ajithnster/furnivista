/** What the dashboard shows beside each plan: customer, project type and status. Kept apart from the plan
 *  (the server's /projects/meta, or this browser when plans are saved here), so the plan format is
 *  unchanged. A plan's description is the plan's own `description`. */
import { projectsEndpoint } from '$lib/services/datastore';

export const PROJECT_TYPES = ['open_plan', 'executive_office', 'meeting_room', 'conference_room', 'collaborative', 'other'] as const;
export const PROJECT_STATUSES = ['draft', 'in_progress', 'in_review', 'completed'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number] | '';
export type ProjectStatus = (typeof PROJECT_STATUSES)[number] | '';

export interface ProjectMeta { customer: string; type: ProjectType; status: ProjectStatus }
export const emptyMeta = (): ProjectMeta => ({ customer: '', type: '', status: '' });

const KEY = 'officein.projectMeta';

function readLocal(): Record<string, ProjectMeta> {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return all && typeof all === 'object' ? all : {};
  } catch { return {}; }
}

/** Every plan's details. A server without the details store (older deploy) gives none, not an error. */
export async function loadProjectMeta(): Promise<Record<string, ProjectMeta>> {
  const endpoint = projectsEndpoint();
  if (!endpoint) return readLocal();
  const res = await fetch(`${endpoint}/meta`, { cache: 'no-store', credentials: 'same-origin' });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`Project details could not be loaded (${res.status}).`);
  return res.json();
}

/** Set some of a plan's details; the others are kept. */
export async function saveProjectMeta(id: string, patch: Partial<ProjectMeta>): Promise<ProjectMeta> {
  const endpoint = projectsEndpoint();
  if (!endpoint) {
    const all = readLocal();
    const next = { ...emptyMeta(), ...all[id], ...patch };
    all[id] = next;
    localStorage.setItem(KEY, JSON.stringify(all));
    return next;
  }
  const res = await fetch(`${endpoint}/${encodeURIComponent(id)}/meta`, {
    method: 'PUT', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  });
  if (!res.ok) {
    let message = `Project details could not be saved (${res.status}).`;
    try { message = (await res.json()).error || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  return res.json();
}

/** The type a workplace template makes, from its tags. */
export function templateType(tags: readonly string[]): ProjectType {
  if (tags.includes('meeting room')) return 'meeting_room';
  if (tags.includes('open-plan')) return 'open_plan';
  return '';
}
