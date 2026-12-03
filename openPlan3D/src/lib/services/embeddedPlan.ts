/** A plan handed over by the page that embeds the editor (the showroom's Meeting room tab).
 *
 * The parent loads the editor home in an iframe with `?handoff=1`; the editor posts
 * `{ type: 'openplan3d:ready' }` to it, and the parent answers with
 * `{ type: 'openplan3d:open-project', project, labels }` (the same project JSON + room-label points as a
 * floor-plan image import). Only the same-origin parent is listened to. */
import type { PlanJson } from './planImageImport';
import { nameImportedRooms } from './planImageImport';

type Label = { x: number; y: number; name: string; type: string };
export type EmbeddedPlan = { project: PlanJson; labels: Label[] };

export function listenForEmbeddedPlan(open: (plan: EmbeddedPlan) => void): () => void {
  if (typeof window === 'undefined' || window.parent === window) return () => {};
  if (new URL(window.location.href).searchParams.get('handoff') !== '1') return () => {};
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== 'openplan3d:open-project' || !data.project || !Array.isArray(data.project.floors)) return;
    const project = data.project as PlanJson;
    const labels = (Array.isArray(data.labels) ? data.labels : []) as Label[];
    nameImportedRooms(project, labels);
    open({ project, labels });
  };
  window.addEventListener('message', onMessage);
  window.parent.postMessage({ type: 'openplan3d:ready' }, window.location.origin);
  return () => window.removeEventListener('message', onMessage);
}
