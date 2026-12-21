/** Step 2B.1: whether a configuration is ready for a manufacturing BOM. Read-only: it changes nothing and keeps no
 *  BOM. Structural and master-data checks (errors block a BOM; warnings do not) are reported apart from approval:
 *  a draft configuration may be structurally ready for a draft BOM, but its BOM cannot be final until approved. */
import type { Bom } from './manufacturingBom';
import { PARTS, PIECES, type FreePart } from './workstationBom';

export type ReadinessCode =
  | 'sku' | 'unlinked' | 'unconfirmed' | 'unknownComponent' | 'duplicate' | 'size' | 'mixedSizes' | 'pendingDimensions'
  | 'qty' | 'uom' | 'bom' | 'modelVersion' | 'modelChanged' | 'bomWarning';
export interface ReadinessIssue {
  level: 'error' | 'warning'; code: ReadinessCode;
  /** Placed parts (ids), components (ids) or BOM line names it concerns; detail: the generator's own message. */
  parts?: string[]; components?: string[]; lines?: string[]; detail?: string;
}
export interface Readiness {
  /** No blocking error: a draft BOM may be generated (approval aside). */
  ready: boolean;
  /** Archived configurations are not made: not assessed. */
  archived: boolean;
  approval: { status: string; revision: number; approved: boolean };
  /** How component identity is known: chosen per laid-out part, or by the standard build's rules (no laid-out parts). */
  identity: 'parts' | 'rules';
  errors: ReadinessIssue[]; warnings: ReadinessIssue[];
}

const close = (a: number, b: number, tol: number) => Math.abs(a - b) < tol;
const sameSize = (a: Pick<FreePart, 'w' | 'd' | 'h'>, b: Pick<FreePart, 'w' | 'd' | 'h'>) =>
  close(a.w, b.w, 0.05) && close(a.d, b.d, 0.05) && close(a.h, b.h, 0.05);

/** Pairs of parts of the same kind and size at the same place and turn: one is probably laid twice. */
export function duplicateParts(parts: FreePart[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const a = parts[i], b = parts[j];
    if (a.kind === b.kind && a.rot === b.rot && sameSize(a, b) && close(a.x, b.x, 0.5) && close(a.y, b.y, 0.5)) out.push([a.id, b.id]);
  }
  return out;
}

/** Whether a placed part is at one of its component's own sizes (all three dimensions). */
export const atComponentSize = (p: FreePart): boolean =>
  !!p.partId && (PIECES[p.kind] ?? []).some(q => q.part === p.partId && sameSize(q, p));

/** The readiness of a configuration from its parts (none: a standard build) and a BOM generated from it now (not kept). */
export function bomReadiness(src: { status: string; revision: number; parts?: FreePart[] | null }, bom: Bom): Readiness {
  const errors: ReadinessIssue[] = [], warnings: ReadinessIssue[] = [];
  const err = (i: Omit<ReadinessIssue, 'level'>) => errors.push({ level: 'error', ...i });
  const warn = (i: Omit<ReadinessIssue, 'level'>) => warnings.push({ level: 'warning', ...i });
  const parts = src.parts ?? null;

  // Master data: every counted line's component has a SKU.
  const noSku = bom.lines.filter(l => !l.sku);
  if (noSku.length) err({ code: 'sku', lines: noSku.map(l => l.name), components: [...new Set(noSku.map(l => l.component).filter((c): c is string => !!c))] });

  // Component identity of laid-out parts: chosen explicitly, never inferred from a size.
  if (parts) {
    const unlinked = parts.filter(p => !p.partId);
    if (unlinked.length) err({ code: 'unlinked', parts: unlinked.map(p => p.id) });
    const unknown = parts.filter(p => p.partId && !PARTS[p.partId]);
    if (unknown.length) err({ code: 'unknownComponent', parts: unknown.map(p => p.id), components: [...new Set(unknown.map(p => p.partId!))] });
    const unconfirmed = parts.filter(p => p.partId && PARTS[p.partId] && !p.confirmed);
    if (unconfirmed.length) err({ code: 'unconfirmed', parts: unconfirmed.map(p => p.id) });
    const dups = duplicateParts(parts);
    if (dups.length) err({ code: 'duplicate', parts: dups.map(d => d.join(' = ')) });
    const off = parts.filter(p => p.partId && PARTS[p.partId] && !atComponentSize(p));
    if (off.length) err({ code: 'size', parts: off.map(p => p.id), components: [...new Set(off.map(p => p.partId!))] });
    // A BOM line counts parts of one size: parts of different sizes in one line hide a size.
    const byId = new Map(parts.map(p => [p.slot ?? p.id, p]));      // as the BOM names its instances
    const mixed = bom.lines.filter(l => {
      const inst = (l.instances ?? []).map(id => byId.get(id)).filter((p): p is FreePart => !!p);
      return inst.some(p => !sameSize(p, inst[0]));
    });
    if (mixed.length) err({ code: 'mixedSizes', lines: mixed.map(l => l.name) });
    // Model versions: a component with a 3D model is placed with the version it was placed with.
    const noVersion = parts.filter(p => p.partId && PARTS[p.partId]?.info?.model && p.partVersion === undefined);
    if (noVersion.length) warn({ code: 'modelVersion', parts: noVersion.map(p => p.id) });
    const changed = parts.filter(p => p.partId && p.partVersion !== undefined && PARTS[p.partId]?.info?.modelVersion !== undefined
      && PARTS[p.partId].info!.modelVersion !== p.partVersion);
    if (changed.length) warn({ code: 'modelChanged', parts: changed.map(p => p.id) });
  }

  // Physical dimensions not yet confirmed for manufacturing.
  const used = [...new Set([...bom.lines, ...bom.excluded].map(l => l.component).filter((c): c is string => !!c))];
  const pending = used.filter(c => PARTS[c]?.info?.dimensionStatus === 'pending');
  if (pending.length) err({ code: 'pendingDimensions', components: pending });

  // Quantities and units.
  const badQty = bom.lines.filter(l => !(l.qty > 0) || (l.uom === 'pcs' && !Number.isInteger(l.qty)));
  if (badQty.length) err({ code: 'qty', lines: badQty.map(l => l.name) });
  const units = new Map<string, Set<string>>();
  for (const l of bom.lines) if (l.component) units.set(l.component, (units.get(l.component) ?? new Set()).add(l.uom));
  const mixedUnits = [...units].filter(([, u]) => u.size > 1).map(([c]) => c);
  if (mixedUnits.length) err({ code: 'uom', components: mixedUnits });

  // The generator's own blocking errors not covered above (approval is reported apart).
  const covered = new Set(['unapproved', 'sku', 'unlinked', 'identity', 'qty']);
  for (const i of bom.validation.errors) if (!covered.has(i.code)) err({ code: 'bom', detail: i.message, lines: i.line ? [i.line] : undefined });
  for (const i of bom.validation.warnings) warn({ code: 'bomWarning', detail: i.message });

  return {
    ready: errors.length === 0, archived: src.status === 'archived',
    approval: { status: src.status, revision: src.revision, approved: src.status === 'approved' },
    identity: parts ? 'parts' : 'rules', errors, warnings,
  };
}
