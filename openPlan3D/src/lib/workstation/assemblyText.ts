/** Words for the assembly (Phase 5): a part's name as a component, and what a check found, in the page's language. */
import { PARTS, type FreePart } from './workstationBom';
import type { Issue } from './workstationAssembly';
import type { TranslationKey } from '$lib/i18n';

type T = (key: TranslationKey, params?: Record<string, string | number>) => string;
const key = (k: string) => k as TranslationKey;

/** The component's name, else the kind of part (a part not linked to a component). */
export const partName = (t: T, p: Pick<FreePart, 'kind' | 'partId'>): string =>
  (p.partId && PARTS[p.partId]?.name) || t(key(`workstation.kind.${p.kind}`));

export function issueText(t: T, i: Issue): string {
  const d: Record<string, string | number> = { ...i.data };
  if (i.code === 'mounting') { d.has = t(key(`assembly.mount.${d.has}`)); d.needs = t(key(`assembly.mount.${d.needs}`)); }
  if (i.code === 'connection') { d.has = t(key(`assembly.conn.${d.has}`)); d.needs = t(key(`assembly.conn.${d.needs}`)); }
  if (i.code === 'not-listed') d.parent = PARTS[d.parent as string]?.name ?? d.parent;
  return t(key(`assembly.issue.${i.code}`), d);
}
