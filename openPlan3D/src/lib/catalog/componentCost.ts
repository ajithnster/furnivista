/**
 * Component costs (Phase 8 Step 2A): what a component costs the business to buy or make, kept by the catalogue
 * service as effective-dated records that are never changed (GET /costs, GET|POST /parts/<id>/costs). Internal: only
 * the Parts Library reads them. The designer's part prices, a component's supplier unit price, Furniture Library
 * prices, BOMs and quotes are separate and do not read these.
 *
 * A component with no cost record is pending: its cost is unknown, never zero.
 */
import { writable } from 'svelte/store';
import { request } from '$lib/workstation/workstationCatalog';
import type { Uom } from '$lib/workstation/workstationBom';

export const COST_CLASSES = ['purchased', 'manufactured', 'custom', 'assembly', 'non_costed'] as const;
export const COST_BASES = ['fixed', 'size', 'quoted'] as const;
export const COST_STATUSES = ['pending', 'estimated', 'verified', 'not_applicable'] as const;
export const COST_UNITS: Uom[] = ['pcs', 'set', 'pair', 'm', 'sqm', 'kg'];
export type CostClass = typeof COST_CLASSES[number];
export type CostBasis = typeof COST_BASES[number];
export type CostStatus = typeof COST_STATUSES[number];

export interface CostSize { kind: string; w: number; d: number; h: number }
export interface CostRecord {
  id: number; part: string; size: CostSize | null; classification: CostClass; basis: CostBasis | null; status: CostStatus;
  amount: number | null; currency: string | null; unit: Uom | null; perBomUnit: number | null;
  supplier: string | null; supplierSku: string | null; effectiveFrom: string; effectiveUntil: string | null; notes: string | null;
  verifiedAt: string | null; verifiedBy: string | null; reason: string | null; changedBy: string | null; createdAt: number;
  replaces: number | null; previous?: { amount: number | null; currency: string | null; status: CostStatus };
}
export interface CostSummary {
  part: string; name: string; sku?: string | null; category?: string | null; subcategory?: string | null; partStatus: string; uom: Uom;
  classification: CostClass | null; costStatus: CostStatus; current: CostRecord | null; sizes: CostRecord[]; incomplete: boolean;
}
export interface ComponentCosts { part: string; at: string; today: string; summary: CostSummary; current: CostRecord[]; scheduled: CostRecord[]; history: CostRecord[] }

/** The cost list of every component (the Parts Library's columns and filters), by part id. */
export const costSummaries = writable<Map<string, CostSummary>>(new Map());
export const costsToday = writable<string>('');
/** Who is signed in (a verified cost is recorded as them) and whether they may record costs. */
export const costAccess = writable<{ user: string | null; canEdit: boolean }>({ user: null, canEdit: true });

export async function loadCostSummaries(): Promise<void> {
  const out = await request('/costs') as { today: string; user: string | null; canEdit: boolean; components: CostSummary[] };
  costsToday.set(out.today);
  costAccess.set({ user: out.user, canEdit: out.canEdit });
  costSummaries.set(new Map(out.components.map(c => [c.part, c])));
}

export const loadComponentCosts = (part: string, at?: string): Promise<ComponentCosts> =>
  request(`/parts/${encodeURIComponent(part)}/costs${at ? `?at=${at}` : ''}`);

export async function saveComponentCost(part: string, body: CostBody): Promise<ComponentCosts> {
  const out = await request(`/parts/${encodeURIComponent(part)}/costs`, { method: 'POST', body: JSON.stringify(body) }) as ComponentCosts;
  costSummaries.update(m => new Map(m).set(part, out.summary));
  return out;
}

// ---- The form ----

export interface CostDraft {
  classification: CostClass | ''; basis: CostBasis | ''; status: CostStatus; amount: number | null; currency: string; unit: Uom | '';
  perBomUnit: number | null; size: string; supplier: string; supplierSku: string; effectiveFrom: string; effectiveUntil: string;
  notes: string; verifiedAt: string; verifiedBy: string; reason: string; currencyChange: boolean;
}
export type CostBody = Record<string, unknown>;
export type CostField = 'classification' | 'basis' | 'status' | 'amount' | 'currency' | 'unit' | 'perBomUnit' | 'size' | 'effectiveFrom'
  | 'effectiveUntil' | 'notes' | 'verifiedAt' | 'verifiedBy' | 'currencyChange';

export const sizeKey = (s: CostSize | null | undefined): string => s ? `${s.kind}:${+s.w}x${+s.d}x${+s.h}` : '';

/** A new record's form, starting from the record it follows (or empty: pending, not yet classified). */
export function costDraft(today: string, from?: CostRecord | null, uom: Uom = 'pcs'): CostDraft {
  return {
    classification: from?.classification ?? '', basis: from?.basis ?? '', status: from?.status ?? 'pending',
    amount: from?.amount ?? null, currency: from?.currency ?? 'INR', unit: from?.unit ?? uom, perBomUnit: from?.perBomUnit ?? null,
    size: sizeKey(from?.size), supplier: from?.supplier ?? '', supplierSku: from?.supplierSku ?? '', effectiveFrom: today,
    effectiveUntil: '', notes: from?.notes ?? '', verifiedAt: from?.status === 'verified' ? today : '', verifiedBy: '', reason: '', currencyChange: false,
  };
}

const takesAmount = (s: CostStatus) => s === 'estimated' || s === 'verified';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: string) => DATE.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

/**
 * What is wrong with a draft, by field (the service checks the same rules and has the last word).
 * previousCurrency: the currency of the record it follows, so a change of currency is confirmed.
 */
export function checkCost(d: CostDraft, ctx: { uom: Uom; today: string; previousCurrency?: string | null; signedIn?: boolean }): Partial<Record<CostField, string>> {
  const p: Partial<Record<CostField, string>> = {};
  if (!d.classification) p.classification = 'Choose how the component is procured.';
  if (d.classification === 'non_costed' && d.status !== 'not_applicable') p.status = 'A non-costed component has no cost of its own: not applicable.';
  if (d.status === 'not_applicable' && d.classification && d.classification !== 'non_costed' && d.classification !== 'assembly')
    p.status = 'Only a non-costed component or an assembly has no cost of its own. Use pending until the cost is known.';
  if (takesAmount(d.status)) {
    if (d.amount === null || !Number.isFinite(d.amount)) p.amount = 'Give the cost.';
    else if (d.amount < 0) p.amount = 'A cost cannot be negative.';
    else if (d.amount === 0 && !d.notes.trim()) p.notes = 'A cost of zero needs a note saying why it is zero.';
    if (!d.basis) p.basis = 'Choose the cost basis.';
    if (!/^[A-Za-z]{3}$/.test(d.currency.trim())) p.currency = 'Give the currency as an ISO code (e.g. INR).';
    if (!d.unit) p.unit = 'Choose the cost unit.';
    else if (d.unit !== ctx.uom && !(d.perBomUnit !== null && d.perBomUnit > 0)) p.perBomUnit = `Give how many ${d.unit} make one ${ctx.uom}.`;
    if (d.basis === 'size' && !d.size) p.size = 'Choose the size this cost is for.';
    if (ctx.previousCurrency && d.currency.trim().toUpperCase() !== ctx.previousCurrency && !d.currencyChange)
      p.currencyChange = `The currency changes from ${ctx.previousCurrency}: confirm it (costs are not converted).`;
  } else if (d.amount !== null) p.amount = d.status === 'pending' ? 'A pending cost has no amount (it is not zero).' : 'A not-applicable cost has no amount.';
  if (!validDate(d.effectiveFrom)) p.effectiveFrom = 'Give the date the cost applies from.';
  if (d.effectiveUntil && (!validDate(d.effectiveUntil) || d.effectiveUntil < d.effectiveFrom)) p.effectiveUntil = 'The expiry date is on or after the effective date.';
  if (d.status === 'verified') {
    if (!validDate(d.verifiedAt)) p.verifiedAt = 'Give the date the cost was verified.';
    else if (d.verifiedAt > ctx.today) p.verifiedAt = 'The verification date cannot be in the future.';
    if (!ctx.signedIn && !d.verifiedBy.trim()) p.verifiedBy = 'Give who verified it.';
  }
  return p;
}

/** The body the service takes for a draft (empty fields left out). replaces: the record the form started from. */
export function costBody(d: CostDraft, sizes: CostSize[], replaces?: number | null): CostBody {
  const amount = takesAmount(d.status);
  const size = d.basis === 'size' && amount ? sizes.find(s => sizeKey(s) === d.size) : undefined;
  const out: CostBody = { classification: d.classification, status: d.status, effectiveFrom: d.effectiveFrom };
  if (d.basis) out.basis = d.basis;
  if (amount) {
    Object.assign(out, { amount: d.amount, currency: d.currency.trim().toUpperCase(), unit: d.unit });
    if (d.perBomUnit !== null && d.unit !== '' && d.perBomUnit !== 1) out.perBomUnit = d.perBomUnit;
  }
  if (size) out.size = size;
  for (const k of ['supplier', 'supplierSku', 'notes', 'reason', 'effectiveUntil'] as const) if (d[k].trim()) out[k] = d[k].trim();
  if (d.status === 'verified') { out.verifiedAt = d.verifiedAt; if (d.verifiedBy.trim()) out.verifiedBy = d.verifiedBy.trim(); }
  if (d.currencyChange) out.currencyChange = true;
  if (replaces != null) out.replaces = replaces;
  return out;
}

// ---- The list ----

export type CostFilter = '' | CostClass | 'unclassified' | `status:${CostStatus}` | 'incomplete';
export const COST_FILTERS: CostFilter[] = ['', 'purchased', 'manufactured', 'custom', 'assembly', 'non_costed', 'status:pending', 'status:estimated', 'status:verified', 'incomplete'];

export function matchesCostFilter(s: CostSummary | undefined, f: CostFilter): boolean {
  if (!f) return true;
  const classification = s?.classification ?? null, status = s?.costStatus ?? 'pending';
  if (f === 'incomplete') return !s || s.incomplete;
  if (f === 'unclassified') return classification === null;
  if (f.startsWith('status:')) return status === f.slice(7);
  return classification === f;
}

/** The amount shown for a component: its whole-component cost, else its size costs' range; '' when there is none. */
export function costText(s: CostSummary | undefined, money: (amount: number, currency: string) => string): string {
  if (!s) return '';
  const one = (r: CostRecord) => r.amount === null ? '' : `${money(r.amount, r.currency ?? '')} / ${r.unit}`;
  if (s.current && s.current.basis !== 'size') return one(s.current);
  const priced = s.sizes.filter(r => r.amount !== null);
  if (!priced.length) return '';
  if (priced.length === 1) return one(priced[0]);
  const amounts = priced.map(r => r.amount!), cur = priced[0].currency ?? '';
  return priced.every(r => r.currency === cur)
    ? `${money(Math.min(...amounts), cur)}–${money(Math.max(...amounts), cur)} (${priced.length} sizes)`
    : `${priced.length} sizes`;
}
