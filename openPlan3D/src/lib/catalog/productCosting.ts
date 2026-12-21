/**
 * Product manufacturing cost (Phase 8 Step 2B): what a workstation configuration costs to make, worked out by the
 * catalogue service (never here) from a kept bill of materials, the component costs that apply on the costing date
 * (Step 2A) and the product's additional manufacturing cost lines. A kept calculation (snapshot) is never changed; a
 * recalculation is a new one. Internal: only the Product Costing page reads this. Prices, quotes and BOMs do not.
 *
 * This module fetches, filters and words what the server returns; it adds up nothing.
 */
import { request } from '$lib/workstation/workstationCatalog';
import type { Uom } from '$lib/workstation/workstationBom';
import type { CostClass, CostStatus } from './componentCost';

export const COSTING_STATUSES = ['complete', 'indicative', 'incomplete', 'mixed_currency'] as const;
export type CostingStatus = typeof COSTING_STATUSES[number];
export type CostingListStatus = CostingStatus | 'not_calculated' | 'no_bom';
export const EXTRA_CATEGORIES = ['labour', 'machine', 'assembly', 'packaging', 'other'] as const;
export type ExtraCategory = typeof EXTRA_CATEGORIES[number];
export const EXTRA_BASES = ['per_product', 'fixed'] as const;
export const EXTRA_STATUSES = ['estimated', 'actual'] as const;
export const COST_GROUPS = ['purchased', 'manufactured', 'custom', 'assembly'] as const;

export type LineState = 'verified' | 'estimated' | 'missing' | 'excluded';
export type LineReason = 'visual' | 'identity' | 'no_cost' | 'no_size_cost' | 'pending' | 'non_costed' | 'non_costed_physical'
  | 'assembly_no_cost' | 'conversion';
export interface CostedLine {
  line: string; no: number | null; component: string | null; sku: string | null; name: string; kind: string | null;
  role: 'component' | 'process' | 'visual'; qty: number; uom: Uom; size: { l: number; d: number; h: number } | null; sizeText: string;
  version: number | null; record: number | null; classification: CostClass | null; basis: string | null; costStatus: CostStatus | null;
  amount: number | null; currency: string | null; costUnit: Uom | null; perBomUnit: number | null;
  /** Per BOM unit and the line's cost, exact (not rounded). */ unitCost: number | null; lineCost: number | null;
  state: LineState; reason: LineReason | null;
}
export interface ExtraLine {
  id: number; product: string; line: string; category: ExtraCategory; description: string; amount: number; currency: string;
  basis: typeof EXTRA_BASES[number]; status: typeof EXTRA_STATUSES[number]; notes: string | null; effectiveFrom: string;
  removed: boolean; reason: string | null; changedBy: string | null; createdAt: number; replaces: number | null;
}
export type Totals = Record<string, Record<'purchased' | 'manufactured' | 'custom' | 'assembly' | 'components' | 'additional' | 'total', number>>;
export interface Calculation {
  product: string; name: string; productRevision: number; currentRevision: number; productStatus: string; configId: string;
  use: 'standard' | 'customer'; family: string | null; familyName: string | null;
  bom: { id: string; revision: number; productRevision: number; status: string; createdAt: number; buildSha: string; errors: number };
  costingDate: string; status: CostingStatus; currencies: string[]; currency: string | null;
  /** The total, only when every cost is known and in one currency. */ total: number | null;
  /** Rounded to 2 places per currency; exact beside it. */ totals: Totals; exact: Totals;
  lines: CostedLine[]; extras: ExtraLine[];
  /** BOM validation errors that make its quantities untrustworthy (parts left out, incompatible combination...): incomplete. */
  bomProblems?: { code: string; message: string }[];
  counts: { lines: number; verified: number; estimated: number; missing: number; excluded: number };
  warnings: ('no_additional' | 'mixed_currency' | 'earlier_revision' | 'bom_problems')[];
}
export interface Changes {
  costs: { line: string; name: string; from: { unitCost: number | null; currency: string | null; state: LineState }; to: { unitCost: number | null; currency: string | null; state: LineState } }[];
  newlyMissing: { line: string; name: string; reason: LineReason }[];
  nowCosted: { line: string; name: string; state: LineState }[];
  quantities: { line: string; name: string; from: number; to: number; uom: Uom }[];
  added: { line: string; name: string; qty: number }[]; removed: { line: string; name: string; qty: number }[];
  additional: { line: string; description: string; from: { amount: number; currency: string; status: string } | null; to: { amount: number; currency: string; status: string } | null }[];
  totals: Record<string, { from: number | null; to: number | null }>;
  status: { from: CostingStatus; to: CostingStatus } | null; changed: boolean;
}
export interface Snapshot {
  id: string; product: string; productRevision: number; configId: string | null; bom: string; bomRevision: number; costingDate: string;
  status: CostingStatus; currency: string | null; total: number | null; calculatedBy: string | null; note: string | null; createdAt: number;
  previous: string | null; totals: Totals; counts: Calculation['counts']; data?: Calculation; changes?: Changes | null;
}
export type RecalcReason = 'never' | 'bom' | 'revision' | 'costs' | 'additional';
export interface CostingRow {
  product: string; name: string; configId: string; revision: number; productStatus: string; type: 'standard' | 'customer';
  family: string | null; familyName: string | null; sides: string; seats: number;
  bom: { id: string; revision: number; productRevision: number; status: string } | null; boms: number;
  latest: Snapshot | null; costingStatus: CostingListStatus; needsRecalc: boolean; recalcReasons: RecalcReason[];
}
export interface CostingList { today: string; user: string | null; canEdit: boolean; products: CostingRow[] }
export interface CostingDetail {
  product: string; name: string; revision: number; productStatus: string; type: 'standard' | 'customer'; today: string; at: string;
  user: string | null; canEdit: boolean;
  boms: { id: string; revision: number; productRevision: number; status: string; createdAt: number }[];
  current: Calculation | null; latest: (Snapshot & { data: Calculation }) | null; snapshots: Snapshot[]; changes: Changes | null;
  recalcReasons: RecalcReason[]; extras: ExtraLine[]; extraHistory: ExtraLine[];
}

const q = (o: Record<string, string | undefined | null>) => {
  const p = Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  return p ? `?${p}` : '';
};
export const loadCostingList = (): Promise<CostingList> => request('/costing');
export const loadProductCosting = (id: string, o: { bom?: string | null; at?: string | null } = {}): Promise<CostingDetail> =>
  request(`/costing/${encodeURIComponent(id)}${q({ bom: o.bom, at: o.at })}`);
export const calculateProductCost = (id: string, body: { bom?: string; at?: string; note?: string }): Promise<Snapshot> =>
  request(`/costing/${encodeURIComponent(id)}/calculate`, { method: 'POST', body: JSON.stringify(body) });
export const loadSnapshot = (id: string): Promise<Snapshot & { data: Calculation }> => request(`/costing/snapshots/${encodeURIComponent(id)}`);
export const saveExtraCost = (id: string, body: Record<string, unknown>): Promise<CostingDetail> =>
  request(`/costing/${encodeURIComponent(id)}/additional`, { method: 'POST', body: JSON.stringify(body) });

// ---- The list's filters ----

export const COSTING_FILTERS = ['', 'standard', 'customer', 'complete', 'indicative', 'incomplete', 'mixed_currency', 'not_calculated', 'no_bom', 'recalc'] as const;
export type CostingFilter = typeof COSTING_FILTERS[number];
export function matchesCostingFilter(r: CostingRow, f: CostingFilter, family = ''): boolean {
  if (family && r.family !== family) return false;
  if (!f) return true;
  if (f === 'standard' || f === 'customer') return r.type === f;
  if (f === 'recalc') return r.needsRecalc;
  return r.costingStatus === f;
}

/** The total to show: one amount when the calculation has one, else each currency's known amount (never one sum). */
export function totalParts(c: { total: number | null; currency: string | null; totals: Totals }): { amount: number; currency: string }[] {
  if (c.total !== null && c.currency) return [{ amount: c.total, currency: c.currency }];
  return Object.entries(c.totals).map(([currency, t]) => ({ amount: t.total, currency }));
}

// ---- An additional cost line, as entered (the server checks it again) ----

export interface ExtraDraft {
  line: string | null; replaces: number | null; category: ExtraCategory | ''; description: string; amount: number | null; currency: string;
  basis: typeof EXTRA_BASES[number]; status: typeof EXTRA_STATUSES[number]; notes: string; effectiveFrom: string; reason: string;
}
export type ExtraField = 'category' | 'description' | 'amount' | 'currency' | 'notes' | 'effectiveFrom';
export function extraDraft(today: string, from?: ExtraLine | null): ExtraDraft {
  return from
    ? { line: from.line, replaces: from.id, category: from.category, description: from.description, amount: from.amount, currency: from.currency,
        basis: from.basis, status: from.status, notes: from.notes ?? '', effectiveFrom: today, reason: '' }
    : { line: null, replaces: null, category: '', description: '', amount: null, currency: 'INR', basis: 'per_product', status: 'estimated',
        notes: '', effectiveFrom: today, reason: '' };
}
const NOT_MANUFACTURING = /\b(transport|freight|shipping|delivery|installation|install|carriage)\b/i;
export function checkExtra(d: ExtraDraft): Partial<Record<ExtraField, string>> {
  const p: Partial<Record<ExtraField, string>> = {};
  if (!d.category) p.category = 'Choose the kind of cost.';
  if (!d.description.trim()) p.description = 'Describe the cost.';
  else if (NOT_MANUFACTURING.test(d.description)) p.description = 'Transport, delivery and installation are commercial costs, not manufacturing costs.';
  if (typeof d.amount !== 'number' || !Number.isFinite(d.amount)) p.amount = 'Give the amount.';
  else if (d.amount < 0) p.amount = 'A cost cannot be negative.';
  else if (d.amount === 0 && !d.notes.trim()) p.notes = 'A cost of zero needs a note saying why it is zero.';
  if (!/^[A-Za-z]{3}$/.test(d.currency.trim())) p.currency = 'Give the currency as an ISO code (e.g. INR).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.effectiveFrom)) p.effectiveFrom = 'Give the date the cost applies from.';
  return p;
}
export function extraBody(d: ExtraDraft): Record<string, unknown> {
  return { ...(d.line ? { line: d.line, replaces: d.replaces } : {}), category: d.category, description: d.description.trim(), amount: d.amount,
    currency: d.currency.trim().toUpperCase(), basis: d.basis, status: d.status, ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
    effectiveFrom: d.effectiveFrom, ...(d.reason.trim() ? { reason: d.reason.trim() } : {}) };
}
