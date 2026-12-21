/**
 * Components (the Parts Library): the parts the workstation designer lays out, described for reuse — SKU,
 * manufacturer, category, size, material, finish, price, a picture and a versioned 3D model. Pure: no
 * stores or requests, so it is tested on its own (tests/component-library.test.ts).
 *
 * A component *is* a catalogue part (server/officein_catalog.py `parts`): same id, name, cost-sheet prices
 * and laid-out sizes (`pieces`). The library adds `info` (all optional) and `status`; nothing is copied, so
 * a component is never a second record of a part. Saved designs keep naming parts by kind and size (and,
 * from Phase 4, the part id and model version they were placed with), so archiving a component never
 * changes a design.
 */
import type { BomRole, CatalogPart, CatalogPiece, Connection, FinishSlotGroup, FreePart, Mounting, PartInfo, PartKind, Uom } from '$lib/workstation/workstationBom';
import { CURRENCY_PATTERN, type CatalogueCategory } from './catalogueQuery';

export const COMPONENT_UNITS = ['mm', 'cm', 'm', 'in'] as const;
export type ComponentUnit = (typeof COMPONENT_UNITS)[number];
const TO_MM: Record<ComponentUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

export interface ComponentModel { hash: string; filename: string; bytes: number; width?: number; depth?: number; height?: number }
export interface ComponentModelVersion extends ComponentModel { version: number; replacedAt: number }

/** What the library knows of a part beyond the cost sheet. Every field is optional. The SKU, model (with its
 *  versions) and how it fits an assembly (Phase 5: model sizing and turn, connection, mounting, compatible
 *  components) are PartInfo, which the workstation reads. */
export interface ComponentInfo extends PartInfo {
  manufacturer?: string; category?: string; subcategory?: string; description?: string;
  material?: string; finish?: string; colour?: string;
  /** Length × width × height in `unit` (the specified size; the laid-out sizes are the pieces). */
  dimensions?: { l?: number; w?: number; h?: number }; unit?: ComponentUnit;
  /** kg */ weight?: number; unitPrice?: number; currency?: string;
  /** Picture: an uploaded asset hash. */ image?: string;
}

export type ComponentStatus = 'active' | 'archived';
/** A catalogue part as the library shows it. */
export interface Component extends CatalogPart {
  source?: string; info: ComponentInfo; status: ComponentStatus; createdAt?: number; updatedAt?: number;
}

/** A part as the catalogue sends it, normalised: an older catalogue sends no info or status. */
export function asComponent(p: CatalogPart & Partial<Component>): Component {
  return { ...p, info: p.info && typeof p.info === 'object' ? p.info : {}, status: p.status === 'archived' ? 'archived' : 'active' };
}

/** The sizes a part is laid out at in the designer. */
export const piecesOf = (id: string, pieces: CatalogPiece[]): CatalogPiece[] => pieces.filter(p => p.part === id);
/** The kinds of piece a part is laid out as (none for a part the designer only costs, e.g. a fixing). */
export const kindsOf = (id: string, pieces: CatalogPiece[]): PartKind[] => [...new Set(piecesOf(id, pieces).map(p => p.kind))];

/** Its size in mm: the specified dimensions, else its first laid-out size (pieces are in cm, w × d × h). */
export function sizeMm(c: Component, pieces: CatalogPiece[]): { l: number; w: number; h: number } | null {
  const d = c.info.dimensions;
  if (d && (d.l || d.w || d.h)) {
    const k = TO_MM[c.info.unit ?? 'cm'];
    return { l: (d.l ?? 0) * k, w: (d.w ?? 0) * k, h: (d.h ?? 0) * k };
  }
  const p = piecesOf(c.id, pieces)[0];
  return p ? { l: p.w * 10, w: p.d * 10, h: p.h * 10 } : null;
}
export const sizeText = (s: { l: number; w: number; h: number } | null): string =>
  s ? [s.l, s.w, s.h].map(v => `${Math.round(v * 10) / 10}`).join(' × ') + ' mm' : '';

export interface ComponentFilter { query?: string; status?: ComponentStatus | 'all'; category?: string; subcategory?: string; withModel?: boolean }

/** The words a component is found by: name, id (part code), SKU, manufacturer, category, material,
 *  finish, colour, size (as written in the cost sheet) and the kinds it is laid out as. */
export function searchText(c: Component, categoryNames: Map<string, string>, kinds: string[] = []): string {
  const i = c.info;
  return [c.name, c.id, c.size, c.size?.replace(/\s*×\s*/g, 'x'), i.sku, i.manufacturer, i.material, i.finish, i.colour, i.description,
    i.category && categoryNames.get(i.category), i.subcategory && categoryNames.get(i.subcategory), ...kinds]
    .filter(Boolean).join(' ').toLowerCase().replace(/×/g, 'x');
}

export function filterComponents(list: Component[], f: ComponentFilter, categoryNames = new Map<string, string>(), pieces: CatalogPiece[] = []): Component[] {
  const terms = (f.query ?? '').toLowerCase().replace(/×/g, 'x').split(/\s+/).filter(Boolean);
  const status = f.status ?? 'active';
  return list.filter(c =>
    (status === 'all' || c.status === status)
    && (!f.category || c.info.category === f.category)
    && (!f.subcategory || c.info.subcategory === f.subcategory)
    && (!f.withModel || !!c.info.model)
    && (!terms.length || (() => { const s = searchText(c, categoryNames, kindsOf(c.id, pieces)); return terms.every(t => s.includes(t)); })()));
}

/** Categories as a tree, in order (the server's component categories). */
export function categoryTree(cats: CatalogueCategory[]): { top: CatalogueCategory; subs: CatalogueCategory[] }[] {
  const order = (a: CatalogueCategory, b: CatalogueCategory) => a.sort - b.sort || a.name.localeCompare(b.name);
  return cats.filter(c => !c.parent).sort(order).map(top => ({ top, subs: cats.filter(c => c.parent === top.id).sort(order) }));
}

// ---- Editing ----

/** A number field: text from the API or a text box, a number (or null) from a number input. */
export type NumText = string | number | null;

/** The form's fields, as text where the user types. */
export interface ComponentDraft {
  name: string; sku: string; manufacturer: string; category: string;
  /** Step 2B.1: Rockworth's official SKU (mapped onto the internal one when known), the manufacturer's own code, and
   *  whether its physical dimensions are confirmed for manufacturing ('' : not said), with the reason. */
  officialSku: string; manufacturerSku: string; dimensionStatus: '' | 'verified' | 'pending'; dimensionNote: string; subcategory: string; description: string;
  material: string; finish: string; colour: string; unit: ComponentUnit; l: NumText; w: NumText; h: NumText;
  weight: NumText; unitPrice: NumText; currency: string; image: string | null; model: ComponentModel | null;
  /** Assembly (Phase 5): how its model may be sized and turned, how it is fixed, where it mounts, and the
   *  components it is explicitly compatible with ('' and 0: not given). */
  modelFit: '' | NonNullable<PartInfo['modelFit']>; modelTurn: 0 | 90 | 180 | 270; connection: '' | Connection; mounting: '' | Mounting;
  fitsWith: string[];
  /** Phase 7, sizes: how it meets another size ('' : from its model), the scaling range (ratios), the sizes it may
   *  change ([] : its kind's), the least and most of each (mm, as typed) and components offered as its variants. */
  resize: '' | 'parametric' | 'scale' | 'variants'; scaleMin: NumText; scaleMax: NumText; scaleAxes: Axis[];
  limits: Record<Axis, [NumText, NumText]>; variants: string[];
  /** Phase 7, finishes: its model's finishable materials, the finishes offered on each and the one it comes in. */
  finishSlots: { material: string; group: FinishSlotGroup; options: string[]; default: string }[];
  /** Phase 7, manufacturing: what it is in a bill of materials and the unit it is counted in ('' : the default). */
  bomRole: '' | BomRole; uom: '' | Uom;
}
export type Axis = 'w' | 'd' | 'h';
export const AXES: Axis[] = ['w', 'd', 'h'];
export const RESIZES = ['variants', 'parametric', 'scale'] as const;
export const FINISH_SLOT_GROUPS: FinishSlotGroup[] = ['wood', 'solid', 'metal', 'glass', 'fabric'];
export const BOM_ROLES: BomRole[] = ['component', 'visual', 'process'];
export const UOMS: Uom[] = ['pcs', 'set', 'pair', 'm', 'sqm', 'kg'];
export const MODEL_FITS = ['fixed', 'uniform', 'stretch'] as const;
export const MODEL_TURNS = [0, 90, 180, 270] as const;
export const CONNECTIONS: Connection[] = ['bolt', 'clamp', 'bracket', 'cutout', 'clip', 'freestanding'];
export const MOUNTINGS: Mounting[] = ['floor', 'on-frame', 'top-edge', 'under-top', 'in-top', 'on-screen'];
export type ComponentField = keyof ComponentDraft;

const str = (v: number | undefined) => v === undefined || v === null ? '' : String(v);
const cmToMm = (v: number | undefined) => v === undefined ? undefined : Math.round(v * 100) / 10;
export function draftOf(c: Component): ComponentDraft {
  const i = c.info;
  return {
    name: c.name, sku: i.sku ?? '', manufacturer: i.manufacturer ?? '',
    officialSku: i.officialSku ?? '', manufacturerSku: i.manufacturerSku ?? '', dimensionStatus: i.dimensionStatus ?? '', dimensionNote: i.dimensionNote ?? '', category: i.category ?? '', subcategory: i.subcategory ?? '',
    description: i.description ?? '', material: i.material ?? '', finish: i.finish ?? '', colour: i.colour ?? '', unit: i.unit ?? 'mm',
    l: str(i.dimensions?.l), w: str(i.dimensions?.w), h: str(i.dimensions?.h), weight: str(i.weight), unitPrice: str(i.unitPrice),
    currency: i.currency ?? '', image: i.image ?? null, model: i.model ?? null,
    modelFit: i.modelFit ?? '', modelTurn: i.modelTurn ?? 0, connection: i.connection ?? '', mounting: i.mounting ?? '', fitsWith: [...(i.fitsWith ?? [])],
    resize: i.resize ?? '', scaleMin: str(i.scaleRange?.[0]), scaleMax: str(i.scaleRange?.[1]), scaleAxes: [...(i.scaleAxes ?? [])],
    limits: Object.fromEntries(AXES.map(a => [a, [str(cmToMm(i.sizeLimits?.[a]?.[0])), str(cmToMm(i.sizeLimits?.[a]?.[1]))]])) as Record<Axis, [NumText, NumText]>,
    variants: [...(i.variants ?? [])],
    finishSlots: (i.finishSlots ?? []).map(f => ({ material: f.material, group: f.group, options: [...(f.options ?? [])], default: f.default ?? '' })),
    bomRole: i.bomRole ?? '', uom: i.uom ?? '',
  };
}

export const SKU_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]{0,47}$/;
// Number inputs bound with bind:value hand back numbers (or null when empty), text inputs strings.
const num = (v: string | number | null | undefined) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const s = (v ?? '').trim();
  return s === '' ? undefined : Number(s.replace(',', '.'));
};

/** Problems in a draft, by field (as the server checks them). `taken`: other components' SKUs, lower case. */
export function checkComponent(d: ComponentDraft, cats: CatalogueCategory[], taken: Set<string> = new Set()): Partial<Record<ComponentField, string>> {
  const e: Partial<Record<ComponentField, string>> = {};
  if (!d.name.trim()) e.name = 'Give the component a name.';
  else if (d.name.trim().length > 120) e.name = 'Use at most 120 characters.';
  if (d.sku.trim()) {
    if (!SKU_PATTERN.test(d.sku.trim())) e.sku = 'Use 1 to 48 letters, digits, spaces or . _ / # - (starting with a letter or digit).';
    else if (taken.has(d.sku.trim().toLowerCase())) e.sku = 'Another component already has this SKU.';
  }
  if (d.officialSku.trim()) {
    if (!SKU_PATTERN.test(d.officialSku.trim())) e.officialSku = 'Use 1 to 48 letters, digits, spaces or . _ / # - (starting with a letter or digit).';
    else if (taken.has(d.officialSku.trim().toLowerCase())) e.officialSku = 'Another component already has this SKU.';
  }
  if (d.manufacturerSku.trim().length > 60) e.manufacturerSku = 'Use at most 60 characters.';
  if (d.dimensionNote.length > 500) e.dimensionNote = 'Use at most 500 characters.';
  const top = cats.find(c => c.id === d.category && !c.parent);
  if (d.category && !top) e.category = 'Choose a component category.';
  if (d.subcategory && (!d.category || cats.find(c => c.id === d.subcategory)?.parent !== d.category)) e.subcategory = 'The subcategory must belong to the category.';
  for (const k of ['l', 'w', 'h'] as const) {
    const v = num(d[k]);
    if (v !== undefined && !(v > 0 && v <= 100000)) e[k] = 'Enter a size above 0.';
  }
  const weight = num(d.weight);
  if (weight !== undefined && !(weight >= 0 && weight <= 100000)) e.weight = 'Enter a weight of 0 or more (kg).';
  const price = num(d.unitPrice);
  if (price !== undefined && !(price >= 0 && price <= 1e9)) e.unitPrice = 'Enter a price of 0 or more.';
  if (price !== undefined && !CURRENCY_PATTERN.test(d.currency)) e.currency = 'Choose the currency of the unit price.';
  if (d.colour.trim().length > 60) e.colour = 'Use at most 60 characters.';
  if (d.description.length > 2000) e.description = 'Use at most 2000 characters.';
  for (const k of ['manufacturer', 'material', 'finish'] as const) if (d[k].trim().length > 80) e[k] = 'Use at most 80 characters.';
  // Phase 7: sizes and finishes.
  const lo = num(d.scaleMin), hi = num(d.scaleMax);
  if (lo !== undefined || hi !== undefined) {
    if (lo === undefined || hi === undefined || !(lo >= 0.1 && lo <= 1) || !(hi >= 1 && hi <= 10)) e.scaleMin = 'Give the least (0.1 to 1) and the most (1 to 10) it may be scaled.';
  }
  for (const a of AXES) {
    const [l, h] = d.limits[a].map(num);
    if ((l !== undefined && !(l >= 1 && l <= 10000)) || (h !== undefined && !(h >= 1 && h <= 10000)) || (l !== undefined && h !== undefined && l > h)) {
      e.limits = 'Each size limit is a least and a most size (mm), the least not above the most.'; break;
    }
  }
  const seen = new Set<string>();
  for (const f of d.finishSlots) {
    const m = f.material.trim().toLowerCase();
    if (!m) { e.finishSlots = 'Name the model material each finish applies to.'; break; }
    if (seen.has(m)) { e.finishSlots = `${f.material} is named twice.`; break; }
    seen.add(m);
    if (f.default && f.options.length && !f.options.includes(f.default)) { e.finishSlots = `The default finish of ${f.material} must be one of its finishes.`; break; }
  }
  return e;
}

/** What the server is sent for a draft (blank fields left out). */
export function infoOf(d: ComponentDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ['sku', 'officialSku', 'manufacturerSku', 'manufacturer', 'category', 'subcategory', 'description', 'material', 'finish', 'colour', 'dimensionNote'] as const) {
    const v = d[k].trim(); if (v) out[k] = v;
  }
  if (d.dimensionStatus) out.dimensionStatus = d.dimensionStatus;
  const dims = Object.fromEntries((['l', 'w', 'h'] as const).map(k => [k, num(d[k])]).filter(([, v]) => v !== undefined));
  if (Object.keys(dims).length) { out.dimensions = dims; out.unit = d.unit; }
  const weight = num(d.weight), price = num(d.unitPrice);
  if (weight !== undefined) out.weight = weight;
  if (price !== undefined) { out.unitPrice = price; out.currency = d.currency; }
  if (d.image) out.image = d.image;
  if (d.model) out.model = d.model;
  if (d.modelFit) out.modelFit = d.modelFit;
  if (d.modelTurn) out.modelTurn = d.modelTurn;
  if (d.connection) out.connection = d.connection;
  if (d.mounting) out.mounting = d.mounting;
  if (d.fitsWith.length) out.fitsWith = [...d.fitsWith];
  if (d.resize) out.resize = d.resize;
  const lo = num(d.scaleMin), hi = num(d.scaleMax);
  if (lo !== undefined && hi !== undefined) out.scaleRange = [lo, hi];
  if (d.scaleAxes.length) out.scaleAxes = AXES.filter(a => d.scaleAxes.includes(a));
  const limits: Partial<Record<Axis, [number, number]>> = {};
  for (const a of AXES) {
    const [l, h] = d.limits[a].map(num);
    if (l !== undefined || h !== undefined) limits[a] = [(l ?? 1) / 10, (h ?? 10000) / 10];
  }
  if (Object.keys(limits).length) out.sizeLimits = limits;
  if (d.variants.length) out.variants = [...d.variants];
  if (d.finishSlots.length) out.finishSlots = d.finishSlots.map(f => ({ material: f.material.trim(), group: f.group,
    ...(f.options.length ? { options: [...f.options] } : {}), ...(f.default ? { default: f.default } : {}) }));
  if (d.bomRole) out.bomRole = d.bomRole;
  if (d.uom) out.uom = d.uom;
  return out;
}

// ---- Identity and versions in designs ----

/** A part as placed in a design, with the component and model version it was placed with (Phase 4 on;
 *  older designs have neither and resolve by kind and size as before). */
export type PlacedPart = FreePart & { partId?: string; partVersion?: number };

/** How a placed part stands against the library now: the component it is, the model version it was
 *  placed with and the current one. `changed` when the library's model is newer than the design's. */
export function placedVersion(p: PlacedPart, c: Component | undefined): { component?: Component; used?: number; current?: number; changed: boolean; archived: boolean } {
  const current = c?.info.model ? c.info.modelVersion : undefined;
  const used = p.partVersion;
  return { component: c, used, current, changed: used !== undefined && current !== undefined && current !== used, archived: c?.status === 'archived' };
}

/** How many saved workstation products lay this part out (free-layout builds; a part is matched to its
 *  laid-out size the way the bill of materials matches it). */
export function usageCount(id: string, builds: { parts?: FreePart[] }[], pieceOfPart: (p: FreePart) => string): number {
  return builds.filter(b => (b.parts ?? []).some(p => (p as PlacedPart).partId === id || pieceOfPart(p) === id)).length;
}

