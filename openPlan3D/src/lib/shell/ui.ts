import { writable } from 'svelte/store';
import type { ProjectType } from './projectMeta';
import type { ProjectStart } from './projects';

/** The New Project dialog, opened from any page of the shell (top bar, dashboard actions, templates),
 *  optionally with a type and a way to start already chosen. */
export const newProjectRequest = writable<{ type?: ProjectType; start?: ProjectStart } | null>(null);
export const openNewProject = (prefill: { type?: ProjectType; start?: ProjectStart } = {}) => newProjectRequest.set(prefill);
