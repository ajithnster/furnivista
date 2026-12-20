/**
 * Everything checked about a standard build's configuration (Phase 6), in one list: its family's ranges and
 * offers, the component swaps and sizes nothing meets, the parts it makes checked as an assembly, a saved design
 * the library has moved on from, and a price that changed since it was saved. Errors stop it being saved or
 * placed; warnings and notes do not. Nothing here changes the build.
 */
import { PARTS, PIECES, clusterCosting, snapshotKey, type PartKind, type WorkstationConfig } from './workstationBom';
import { assemblyToFree, configChanges, snapshotStale } from './workstationGeometry';
import { checkAssembly, type IssueCode } from './workstationAssembly';
import { checkConfiguration, resolvePiece, type ConfigIssue, type ProductFamily } from './workstationParams';

export type BuildIssue = ConfigIssue
  | { level: 'error'; code: 'assembly'; data: { code: IssueCode } & Record<string, string | number> }
  | { level: 'info'; code: 'stale' | 'repriced'; data: Record<string, string | number> };

export function buildIssues(c: WorkstationConfig, family: ProductFamily | undefined): BuildIssue[] {
  if (c.parts) return [];
  const out: BuildIssue[] = checkConfiguration(c, family, configChanges(c));
  // (A pedestal too tall for the top is said once, by the configuration's own check.)
  const said = (code: IssueCode) => code === 'too-tall' && out.some(o => o.code === 'pedestal-clearance');
  for (const i of checkAssembly(assemblyToFree(c)).filter(i => i.level === 'error' && i.code !== 'missing' && !said(i.code)))
    if (!out.some(o => o.code === 'assembly' && o.data.code === i.code)) out.push({ level: 'error', code: 'assembly', data: { ...(i.data ?? {}), code: i.code } });
  if (snapshotStale(c)) out.push({ level: 'info', code: 'stale', data: {} });
  const was = c.config?.priced?.price;
  if (was !== undefined && c.config?.snapshot?.of === snapshotKey(c)) {
    const now = Math.round(clusterCosting(c).price);
    if (Math.abs(now - was) >= 1) out.push({ level: 'info', code: 'repriced', data: { was, now } });
  }
  return out;
}
export const hasErrors = (issues: BuildIssue[]) => issues.some(i => i.level === 'error');

/** Components of a kind that meet a size the chosen one cannot (made to it, scaled to it, or a variant of it). */
export function componentsFor(kind: PartKind, size: { w: number; d: number; h: number }, except: string): string[] {
  return [...new Set(PIECES[kind].map(q => q.part))]
    .filter(id => id !== except && PARTS[id] && PARTS[id].status !== 'archived' && resolvePiece(kind, size, id).how !== 'unresolved');
}
