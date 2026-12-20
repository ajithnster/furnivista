/**
 * Manufacturing bill of materials (Phase 7): what is needed to build a saved workstation configuration, component by
 * component, derived from the configuration itself, not from its 3D drawing:
 *
 * - Placed components (tabletops, frames, screens, ...) are the saved layout's parts (the configuration's snapshot,
 *   or a Parts-mode design's own parts) with the component id, SKU and model version each was saved with.
 * - Quantities are the cost sheet's (clusterPartLines, the same lines the price is made of), so a BOM never counts
 *   differently from the price; the parts the cost sheet counts with them (tie bars, holders, clamps, ...) come from
 *   the same lines. A placed part is matched to its line the way the price matches it (lineKeyOf).
 * - Lines are grouped into a shallow hierarchy (worksurface, frame assembly with its end and mid frames, screens,
 *   cable management, ...). Groups carry no quantity of their own, so nothing is counted twice; a component that is
 *   itself an assembly (a B1 leg pair, a pedestal) is one line, its own make-up is not repeated.
 * - Components marked visual only are listed apart and not counted; processes (scallop cutting) are listed as
 *   operations, not components.
 * - Everything a manufacturer needs and the data does not say (an SKU, a material, ...) is reported, never invented.
 *
 * Pure: no DOM, no three.js. Texts come from `say` (the caller's language) and are kept in the BOM as generated.
 */
import {
  MATERIALS, PARTS, bomRole, bomUom, clusterCosting, clusterPartLines, isParametric, lineKeyOf, partInfo, pedestalCosting, pedestalCount,
  type BomRole, type FreePart, type PartKind, type Uom, type WorkstationConfig,
} from './workstationBom';
import { assemblyToFree, snapshotStale } from './workstationGeometry';
import { checkAssembly } from './workstationAssembly';
import { buildIssues } from './workstationConfigCheck';
import { dimsOf, type ProductFamily } from './workstationParams';
import { finishName, slotFinish, workstationColors, workstationSize, type WorkstationPart } from './workstationItem';
import type { WorkstationBuild } from '$lib/models/types';

export const BOM_SCHEMA = 1;

/** A saved configuration a BOM is generated from (a product at a revision). */
export interface BomSource {
  productId: string; name: string; revision: number;
  /** The revision's lifecycle status (draft, submitted, approved, superseded, archived). */
  status: string;
  build: WorkstationBuild; partColors: Record<string, string>;
  createdAt?: number; updatedAt?: number;
}
type Say = (key: string, vars?: Record<string, string | number>) => string;

export interface BomGroup { id: string; parent: string | null; name: string }
export interface BomLine {
  /** Stable within the configuration: group, component, size and model version (the same line in a later BOM keeps it). */
  id: string; no: number; group: string;
  component: string | null; sku: string | null; name: string; category: string;
  kind: PartKind | null; role: BomRole; qty: number; uom: Uom;
  /** mm: length (along), depth, height. Null where the data has no size for it (a fixing, a kit). */
  size: { l: number; d: number; h: number } | null; sizeText: string;
  material: string | null; finish: string | null; finishColour: string | null;
  /** The component's 3D model version the configuration was saved with (null: no model). */
  version: number | null;
  /** Where each placed instance is (the frame's slots: top:f:0, end:L, ...), as saved. */
  instances: string[];
  /** Cost-sheet price per unit at generation (null: not priced there). */
  unitCost: number | null;
  notes: string[];
}
export type BomLevel = 'error' | 'warning' | 'note';
export interface BomIssue { level: BomLevel; code: string; message: string; line?: string; component?: string }
export interface BomSummary {
  productId: string; name: string; configId: string; revision: number; status: string;
  family: string | null; familyName: string | null; use: 'standard' | 'customer'; customer: string | null; project: string | null;
  basedOn: string | null; sides: string; seats: number; layout: 'standard' | 'parametric' | 'parts';
  /** mm */ overall: { w: number; d: number; h: number };
  /** mm (standard and parametric builds) */ tabletop: { w: number; d: number } | null; workHeight: number | null; screenHeight: number | null;
  pedestalSide: string | null; finishes: { part: string; finish: string }[];
  createdAt: number | null; updatedAt: number | null;
}
export interface BomCost {
  /** Components at the cost sheet's prices (the workstation's parts, then its pedestals as products of their own). */
  components: number; pedestals: number; uncosted: string[];
  /** The cost estimate as the designer prices it: parts + packing + overhead (no margin, not a quotation). */
  estimate: { parts: number; packing: number; overhead: number; cost: number; pedestals: number; total: number };
}
export interface Bom {
  schema: number; generatedAt: number; language: string;
  /** Set from the kept record (the server numbers a product's BOMs): its BOM revision and status. */
  revision?: number; status?: string;
  summary: BomSummary; groups: BomGroup[];
  /** Counted components, in hierarchy order. */ lines: BomLine[];
  /** Listed, not counted: visual-only objects and processes (operations). */ excluded: BomLine[];
  validation: { errors: BomIssue[]; warnings: BomIssue[]; notes: BomIssue[] };
  cost: BomCost;
}

// ---- Hierarchy ----

/** The subassemblies a B1 workstation's BOM is grouped into (groups carry no quantity). */
const GROUPS: [string, string | null, string][] = [
  ['worksurface', null, 'bom.group.worksurface'],
  ['frame', null, 'bom.group.frame'],
  ['frame-ends', 'frame', 'bom.group.frameEnds'],
  ['frame-mid', 'frame', 'bom.group.frameMid'],
  ['frame-rails', 'frame', 'bom.group.frameRails'],
  ['screens', null, 'bom.group.screens'],
  ['modesty', null, 'bom.group.modesty'],
  ['cable', null, 'bom.group.cable'],
  ['storage', null, 'bom.group.storage'],
  ['accessories', null, 'bom.group.accessories'],
  ['other', null, 'bom.group.other'],
];
const KIND_GROUP: Record<PartKind, string> = {
  top: 'worksurface', endPanel: 'frame-ends', b1Leg: 'frame-ends', midLeg: 'frame-mid', glass: 'screens', fabric: 'screens',
  modesty: 'modesty', wireTray: 'cable', flipbox: 'cable', pedestal: 'storage', namePlate: 'accessories',
};
/** The cost sheet's parts that are counted with the placed ones (not laid out), by the subassembly they belong to. */
const SHEET_GROUP: Record<string, string> = {
  woodSupport: 'worksurface', scallopCut: 'worksurface', tieBar: 'frame-rails', accRail: 'frame-rails', endModesty: 'frame-ends',
  glassHolder: 'screens', endClamp: 'cable', mastCover: 'cable', grommetVertebrae: 'cable', grommetCap: 'cable', hardware: 'accessories',
};
/** Which finish a kind of part is made in (the designer's finish parts). */
const FINISH_OF: Record<PartKind, WorkstationPart | null> = {
  top: 'top', endPanel: 'panel', modesty: 'panel', b1Leg: 'frame', midLeg: 'frame', glass: 'screen', fabric: 'screen', pedestal: 'pedestal',
  wireTray: null, flipbox: null, namePlate: null,
};

// ---- Generation ----

const mm = (cm: number) => Math.round(cm * 10);
const baseId = (key: string) => key.split('@')[0];
const kindOfPart = (id: string, parts: FreePart[]): PartKind | null => parts.find(p => p.partId === id)?.kind ?? null;

/** The parts the configuration is made of, as saved: its own (Parts mode), else its snapshot (or its layout now). */
export function savedParts(c: WorkstationConfig): FreePart[] {
  return c.parts ? c.parts.map(p => ({ ...p })) : assemblyToFree(c);
}

/** The material a component is made of: as the Parts Library gives it, else what its recipe is made from (boards,
 *  metal, fabric: not the fixings counted in pieces). */
function materialOf(id: string): string | null {
  const part = PARTS[id];
  if (!part) return null;
  const given = (part.info as { material?: string } | undefined)?.material;
  if (given) return given;
  const names = (part.recipe ?? []).map(r => MATERIALS[r.material]).filter(m => m && m.unit !== 'pcs').map(m => m.name);
  return names.length ? [...new Set(names)].join(', ') : null;
}
/** A size the data gives for a part not laid out (its Parts Library dimensions, in mm), or null. */
function givenSize(id: string): { l: number; d: number; h: number } | null {
  const i = PARTS[id]?.info as { dimensions?: { l?: number; w?: number; h?: number }; unit?: string } | undefined;
  if (!i?.dimensions) return null;
  const k = { mm: 1, cm: 10, m: 1000, in: 25.4 }[i.unit ?? 'cm'] ?? 10;
  const v = (x?: number) => x === undefined ? 0 : Math.round(x * k);
  return { l: v(i.dimensions.l), d: v(i.dimensions.w), h: v(i.dimensions.h) };
}
const sizeText = (s: { l: number; d: number; h: number } | null, sheet?: string) =>
  s ? [s.l, s.d, s.h].filter(v => v > 0).join(' × ') : sheet ?? '';

export interface BomOptions {
  say: Say; language?: string;
  family?: ProductFamily;
  /** Component category names by id (Parts Library), for the category column. */
  categories?: Map<string, string>;
  /** Kind names (translated). */
  kindName?: (k: PartKind) => string;
  now?: number;
}

/** The BOM of a saved configuration revision. */
export function generateBom(src: BomSource, o: BomOptions): Bom {
  const { say } = o;
  const c = src.build as WorkstationConfig;
  const parts = savedParts(c);
  const colors = workstationColors(c, src.partColors);
  const errors: BomIssue[] = [], warnings: BomIssue[] = [], notes: BomIssue[] = [];
  const issue = (level: BomLevel, code: string, vars: Record<string, string | number> = {}, at: { line?: string; component?: string } = {}) =>
    (level === 'error' ? errors : level === 'warning' ? warnings : notes).push({ level, code, message: say(`bom.issue.${code}`, vars), ...at });

  // Placed parts by the cost line they count in.
  const placed = new Map<string, FreePart[]>();
  for (const p of parts) {
    if (p.kind === 'pedestal') continue;
    const key = lineKeyOf(p);
    placed.set(key, [...(placed.get(key) ?? []), p]);
  }

  const lines: BomLine[] = [], excluded: BomLine[] = [];
  const category = (id: string, kind: PartKind | null) => {
    const cat = (PARTS[id]?.info as { category?: string } | undefined)?.category;
    return (cat && o.categories?.get(cat)) || (kind ? o.kindName?.(kind) ?? kind : '') || say('bom.uncategorised');
  };
  const finishOf = (kind: PartKind | null, id: string): { text: string | null; colour: string | null } => {
    const which = kind ? FINISH_OF[kind] : null;
    if (!which) return { text: null, colour: null };
    const chosen = colors[which];
    const slots = partInfo(id)?.finishSlots;
    // A component whose model names its finishable materials is made in the finish it offers (else its default).
    const colour = slots?.length ? slots.map(s => slotFinish(s, which, chosen)).find(Boolean) ?? null : chosen;
    if (!colour) return { text: null, colour: null };
    const key = finishName(which, colour);
    return { text: key ? say(key) : colour, colour };
  };

  function addLine(key: string, qty: number, unitCost: number | null, inst: FreePart[], sheetSize?: string) {
    const id = baseId(key), part = PARTS[id];
    const kind = inst[0]?.kind ?? kindOfPart(id, parts) ?? null;
    const role = bomRole(id), uom = bomUom(id);
    // Identity as saved where the parts carry it (all the same), else the library's now.
    const skus = [...new Set(inst.map(p => p.sku).filter(Boolean))] as string[];
    const versions = [...new Set(inst.map(p => p.partVersion).filter(v => v !== undefined))] as number[];
    const sku = skus.length === 1 ? skus[0] : skus.length ? null : (partInfo(id)?.sku ?? null);
    const version = versions.length === 1 ? versions[0] : versions.length ? null : (partInfo(id)?.model ? partInfo(id)?.modelVersion ?? null : null);
    const size = inst.length ? { l: mm(inst[0].w), d: mm(inst[0].d), h: mm(inst[0].h) } : givenSize(id);
    const finish = finishOf(kind, id);
    const group = kind ? KIND_GROUP[kind] : SHEET_GROUP[id] ?? 'other';
    const lineId = [group, id, size ? `${size.l}x${size.d}x${size.h}` : (sheetSize ?? '-').replace(/\s+/g, ''), version ? `v${version}` : 'v0'].join(':');
    const line: BomLine = {
      id: lineId, no: 0, group, component: part ? id : null, sku, name: part?.name ?? id, category: category(id, kind),
      kind, role, qty, uom, size, sizeText: sizeText(size, sheetSize ?? part?.size), material: materialOf(id),
      finish: finish.text, finishColour: finish.colour, version,
      instances: inst.map(p => p.slot ?? p.id), unitCost: unitCost === null ? null : Math.round(unitCost * 100) / 100, notes: [],
    };
    // The cost sheet's own size where it says another than the layout (a glass panel narrower than its top).
    if (part?.size && size && !key.includes('@')) {
      const nums = (part.size.match(/\d+/g) ?? []).map(Number), have = [size.l, size.d, size.h];
      if (nums.some(n => !have.includes(n))) line.notes.push(say('bom.note.sheetSize', { size: part.size }));
    }
    if (skus.length > 1) line.notes.push(say('bom.note.skus', { skus: skus.join(', ') }));
    if (versions.length > 1) line.notes.push(say('bom.note.versions', { versions: versions.join(', ') }));
    if (role === 'component') lines.push(line); else excluded.push(line);
    return line;
  }

  // The cost sheet's lines (what the price is made of), each with the placed parts it counts.
  const costLines = clusterPartLines(c);
  for (const l of costLines) {
    const inst = placed.get(l.key) ?? [];
    placed.delete(l.key);
    const line = addLine(l.key, l.qty, l.price ?? null, inst, l.key.includes('@') ? l.key.split('@')[1] : undefined);
    if (inst.length && inst.length !== l.qty)
      issue('warning', 'count', { name: line.name, counted: l.qty, placed: inst.length }, { line: line.id, component: line.component ?? undefined });
  }
  // Placed parts no cost line counts (should not happen; said, never dropped).
  for (const [key, inst] of placed) {
    const line = addLine(key, inst.length, null, inst);
    issue('warning', 'uncounted', { name: line.name }, { line: line.id, component: line.component ?? undefined });
  }
  // Pedestals: products of their own (the cost sheet's Pedestal sheet), one line, not their own make-up.
  const peds = parts.filter(p => p.kind === 'pedestal');
  const nPed = pedestalCount(c);
  if (nPed) {
    const id = peds[0]?.partId ?? 'pedestal';
    const line = addLine(id, nPed, Math.round(pedestalCosting({ cushionTop: false }).cost * 100) / 100, peds);
    line.notes.push(say('bom.note.pedestal'));
  }

  // Order: by group (hierarchy order), then as the cost sheet lists them; line numbers.
  const order = new Map(GROUPS.map(([id], i) => [id, i]));
  const sort = (l: BomLine[]) => l.sort((a, b) => (order.get(a.group)! - order.get(b.group)!));
  sort(lines); sort(excluded);
  lines.forEach((l, i) => l.no = i + 1);
  excluded.forEach((l, i) => l.no = lines.length + i + 1);
  const used = new Set([...lines, ...excluded].map(l => l.group));
  const groups: BomGroup[] = GROUPS.filter(([id]) => used.has(id) || GROUPS.some(([g, parent]) => parent === id && used.has(g)))
    .map(([id, parent, key]) => ({ id, parent, name: say(key) }));

  // ---- Manufacturing readiness ----
  if (src.status !== 'approved') issue('error', 'unapproved', { revision: src.revision, status: say(`config.status.${src.status}`) });
  if (!c.config?.id) issue('warning', 'noConfigId');
  for (const l of lines) {
    const at = { line: l.id, component: l.component ?? undefined };
    if (!l.component) { issue('error', 'identity', { name: l.name }, at); continue; }
    if (!l.sku) issue('error', 'sku', { name: l.name }, at);
    if (!(l.qty > 0) || (l.uom === 'pcs' && !Number.isInteger(l.qty))) issue('error', 'qty', { name: l.name }, at);
    if (l.kind && l.kind !== 'pedestal' && (!l.size || !(l.size.l > 0 && l.size.d > 0 && l.size.h > 0))) issue('error', 'size', { name: l.name }, at);
    if (PARTS[l.component]?.status === 'archived') issue('error', 'archived', { name: l.name }, at);
    if (!l.material) issue('warning', 'material', { name: l.name }, at);
    if (l.kind && FINISH_OF[l.kind] && !l.finish) issue('warning', 'finish', { name: l.name }, at);
  }
  // Each placed part's own identity and model version.
  const unlinked = parts.filter(p => !p.partId);
  if (unlinked.length) issue('error', 'unlinked', { count: unlinked.length });
  for (const p of parts) {
    const info = partInfo(p.partId);
    if (!p.partId || p.partVersion === undefined || !info?.model) continue;
    const kept = p.partVersion === info.modelVersion || (info.modelHistory ?? []).some(h => h.version === p.partVersion);
    if (!kept) issue('warning', 'versionGone', { name: PARTS[p.partId]?.name ?? p.partId, version: p.partVersion }, { component: p.partId });
  }
  // The finish chosen for a part its component does not offer (it is made in its default).
  for (const l of lines) {
    const which = l.kind ? FINISH_OF[l.kind] : null, slots = partInfo(l.component ?? undefined)?.finishSlots;
    if (which && slots?.some(s => s.options?.length) && colors[which] && l.finishColour !== colors[which])
      issue('warning', 'finishNotOffered', { name: l.name }, { line: l.id, component: l.component ?? undefined });
  }
  // The configuration's own checks (family ranges, sizes no component meets, parts that do not fit together).
  const family = o.family;
  for (const i of buildIssues(c, family)) if (i.level === 'error') issue('error', 'incompatible', { detail: i.code === 'assembly' ? String(i.data.code) : i.code });
  if (c.parts) for (const i of checkAssembly(c.parts)) if (i.level === 'error' && i.code !== 'missing') issue('error', 'incompatible', { detail: i.code });
  if (snapshotStale(c)) issue('note', 'stale');
  for (const l of excluded) issue('note', l.role === 'visual' ? 'visual' : 'process', { name: l.name, qty: l.qty }, { line: l.id, component: l.component ?? undefined });

  // ---- Cost (the cost sheet's; the BOM is not a quotation) ----
  const costing = clusterCosting(c);
  const pedCost = nPed ? pedestalCosting({ cushionTop: false }).cost * nPed : 0;
  const components = lines.filter(l => l.group !== 'storage').reduce((s, l) => s + (l.unitCost ?? 0) * l.qty, 0);
  const uncosted = [...lines, ...excluded].filter(l => l.unitCost === null).map(l => l.name);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const cost: BomCost = {
    components: r2(components), pedestals: r2(pedCost), uncosted: [...new Set(uncosted)],
    estimate: { parts: r2(costing.parts), packing: r2(costing.packing), overhead: r2(costing.overhead), cost: r2(costing.cost), pedestals: r2(pedCost), total: r2(costing.cost + pedCost) },
  };

  // ---- Summary ----
  const size = workstationSize(c), d = c.parts ? null : dimsOf(c);
  const cfg = c.config;
  const finishes = (['top', 'panel', 'frame', 'screen', 'pedestal'] as WorkstationPart[])
    .filter(p => p !== 'pedestal' || nPed)
    .map(p => ({ part: say(`bom.finishPart.${p}`), finish: finishName(p, colors[p]) ? say(finishName(p, colors[p])!) : colors[p] }));
  const summary: BomSummary = {
    productId: src.productId, name: src.name, configId: cfg?.id ?? src.productId, revision: src.revision, status: src.status,
    family: cfg?.family ?? null, familyName: family?.name ?? null, use: cfg?.use ?? 'standard', customer: cfg?.customer ?? null,
    project: cfg?.project ?? null, basedOn: cfg?.basedOn ?? null, sides: c.sides, seats: c.seats,
    layout: c.parts ? 'parts' : isParametric(c) ? 'parametric' : 'standard',
    overall: { w: mm(size.width), d: mm(size.depth), h: mm(size.height ?? 0) },
    tabletop: d ? { w: mm(d.seatW), d: mm(d.seatD) } : null, workHeight: d ? mm(d.height) : null, screenHeight: d ? mm(d.screenH) : null,
    pedestalSide: d && nPed ? d.pedestal : null, finishes,
    createdAt: src.createdAt ?? null, updatedAt: src.updatedAt ?? null,
  };
  return { schema: BOM_SCHEMA, generatedAt: o.now ?? Date.now(), language: o.language ?? 'en', summary, groups, lines, excluded, validation: { errors, warnings, notes }, cost };
}

// ---- Reading a BOM ----

/** Totals: counted lines and pieces, and lines per group. */
export function bomTotals(b: Bom): { lines: number; pieces: number; byGroup: Map<string, number> } {
  const byGroup = new Map<string, number>();
  for (const l of b.lines) byGroup.set(l.group, (byGroup.get(l.group) ?? 0) + 1);
  return { lines: b.lines.length, pieces: b.lines.reduce((s, l) => s + (l.uom === 'pcs' ? l.qty : 0), 0), byGroup };
}
/** A group's path from the top: "Frame assembly › End frames". */
export function groupPath(b: Bom, id: string): string {
  const g = b.groups.find(x => x.id === id);
  if (!g) return id;
  return g.parent ? `${groupPath(b, g.parent)} › ${g.name}` : g.name;
}
/** Whether a BOM can be made final (no blocking errors). */
export const bomReady = (b: Bom) => b.validation.errors.length === 0;

/** What differs between two BOMs, line by line (by stable line id): added, removed and changed quantities. */
export function bomDiff(a: Bom, b: Bom): { added: BomLine[]; removed: BomLine[]; changed: { line: BomLine; from: number; to: number }[] } {
  const ia = new Map(a.lines.map(l => [l.id, l])), ib = new Map(b.lines.map(l => [l.id, l]));
  return {
    added: b.lines.filter(l => !ia.has(l.id)),
    removed: a.lines.filter(l => !ib.has(l.id)),
    changed: b.lines.filter(l => ia.has(l.id) && ia.get(l.id)!.qty !== l.qty).map(l => ({ line: l, from: ia.get(l.id)!.qty, to: l.qty })),
  };
}
