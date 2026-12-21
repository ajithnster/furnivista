/** Step 2B.1: a configuration's component identity review. Each laid-out part's Parts Library component is chosen by a
 *  person, never inferred from its size: the candidates are every active component made in the part's kind, with
 *  their sizes, SKUs, 3D model and whether their dimensions are confirmed. A size equal to the part's is shown, not
 *  chosen. Applying the choices sets only the identity (component, model version, SKU, confirmed): the part's place,
 *  turn, size and the quantities stay exactly as they are. */
import { PARTS, PIECES, componentIdentity, type FreePart, type PartKind } from './workstationBom';
import { atComponentSize } from './bomReadiness';

export interface IdentityCandidate {
  id: string; name: string; sku: string | null; officialSku: string | null;
  /** The component's own sizes in this kind (mm, w × d × h). */
  sizes: { w: number; d: number; h: number }[];
  /** One of its sizes is the part's, in all three dimensions: shown as information, never chosen for the user. */
  sameSize: boolean;
  /** Its 3D model's current version (null: no model; the designer draws it from its size). */
  modelVersion: number | null; modelFile: string | null;
  dimensionStatus: 'verified' | 'pending' | null;
}
export interface IdentityRow {
  part: FreePart;
  /** linked and confirmed; linked by an earlier save (from its size) but not confirmed; or not linked. */
  state: 'confirmed' | 'unconfirmed' | 'unlinked';
  /** Its linked component's sizes do not include the part's (stretched, or linked by one dimension only). */
  offSize: boolean;
  candidates: IdentityCandidate[];
}

const mm = (cm: number) => Math.round(cm * 10);

export function identityCandidates(p: Pick<FreePart, 'kind' | 'w' | 'd' | 'h'>): IdentityCandidate[] {
  const byPart = new Map<string, { w: number; d: number; h: number }[]>();
  for (const q of PIECES[p.kind as PartKind] ?? []) {
    const c = PARTS[q.part];
    if (!c || c.status === 'archived') continue;
    byPart.set(q.part, [...(byPart.get(q.part) ?? []), { w: q.w, d: q.d, h: q.h }]);
  }
  const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
  return [...byPart].map(([id, sizes]) => {
    const i = PARTS[id].info ?? {};
    return {
      id, name: PARTS[id].name, sku: i.sku ?? null, officialSku: i.officialSku ?? null,
      sizes: sizes.map(s => ({ w: mm(s.w), d: mm(s.d), h: mm(s.h) })),
      sameSize: sizes.some(s => same(s.w, p.w) && same(s.d, p.d) && same(s.h, p.h)),
      modelVersion: i.model ? i.modelVersion ?? 1 : null, modelFile: i.model?.filename ?? null,
      dimensionStatus: i.dimensionStatus ?? null,
    };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

export function identityRows(parts: FreePart[]): IdentityRow[] {
  return parts.map(p => ({
    part: p,
    state: !p.partId || !PARTS[p.partId] ? 'unlinked' : p.confirmed ? 'confirmed' : 'unconfirmed',
    offSize: !!p.partId && !!PARTS[p.partId] && !atComponentSize(p),
    candidates: identityCandidates(p),
  }));
}

/** The parts with the chosen components (part id → component id). Only identity changes; a part keeps the model version
 *  it was placed with when it stays the same component. A choice that is not a candidate for the part is refused. */
export function applyIdentity(parts: FreePart[], choices: Record<string, string>): FreePart[] {
  const ids = new Set(parts.map(p => p.id));
  for (const id of Object.keys(choices)) if (!ids.has(id)) throw new Error(`No part ${id} in this configuration.`);
  return parts.map(p => {
    const chosen = choices[p.id];
    if (!chosen) return p;
    if (!identityCandidates(p).some(c => c.id === chosen)) throw new Error(`${chosen} is not made as a ${p.kind}: choose one of its candidates.`);
    const { partId: _i, partVersion: _v, sku: _s, confirmed: _c, ...rest } = p;
    const identity = componentIdentity(chosen);
    // The same component: the model version it was placed with is kept (a newer model is the designer's to adopt).
    if (p.partId === chosen && p.partVersion !== undefined) identity.partVersion = p.partVersion;
    return { ...rest, ...identity, confirmed: true };
  });
}
