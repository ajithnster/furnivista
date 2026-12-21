/** Component costs (Phase 8 Step 2A): the Parts Library's cost form rules, the body sent to the service, and the list
 *  filters and amounts. The service checks the same rules again (tests/test_officein_component_costs.py). */
import { describe, expect, it } from 'vitest';
import { checkCost, costBody, costDraft, costText, matchesCostFilter, sizeKey, type CostDraft, type CostRecord, type CostSummary } from '../src/lib/catalog/componentCost';

const TODAY = '2026-12-21';
const draft = (over: Partial<CostDraft> = {}): CostDraft => ({ ...costDraft(TODAY), classification: 'purchased', basis: 'fixed', status: 'estimated',
  amount: 2530.44, currency: 'INR', unit: 'pcs', ...over });
const check = (d: CostDraft, ctx: Partial<Parameters<typeof checkCost>[1]> = {}) => checkCost(d, { uom: 'pcs', today: TODAY, ...ctx });
const record = (over: Partial<CostRecord> = {}): CostRecord => ({ id: 1, part: 'flipbox', size: null, classification: 'purchased', basis: 'fixed',
  status: 'estimated', amount: 2530.44, currency: 'INR', unit: 'pcs', perBomUnit: null, supplier: null, supplierSku: null, effectiveFrom: TODAY,
  effectiveUntil: null, notes: null, verifiedAt: null, verifiedBy: null, reason: null, changedBy: null, createdAt: 0, replaces: null, ...over });
const summary = (over: Partial<CostSummary> = {}): CostSummary => ({ part: 'p', name: 'P', partStatus: 'active', uom: 'pcs', classification: null,
  costStatus: 'pending', current: null, sizes: [], incomplete: true, ...over });

describe('a new cost record starts pending', () => {
  it('has no amount, no classification and today as its date', () => {
    const d = costDraft(TODAY);
    expect([d.status, d.amount, d.classification, d.effectiveFrom]).toEqual(['pending', null, '', TODAY]);
  });
  it('an update starts from the record it follows, effective today, with a new verification', () => {
    const d = costDraft(TODAY, record({ status: 'verified', effectiveFrom: '2026-01-01', verifiedAt: '2026-01-02', verifiedBy: 'Ravi' }));
    expect([d.amount, d.effectiveFrom, d.verifiedAt, d.verifiedBy]).toEqual([2530.44, TODAY, TODAY, '']);
  });
});

describe('classification, basis and status', () => {
  it('the classification is chosen, never inferred', () => {
    expect(check(draft({ classification: '' })).classification).toBeTruthy();
  });
  it('a non-costed component is not applicable; not applicable is only for non-costed components and assemblies', () => {
    expect(check(draft({ classification: 'non_costed' })).status).toBeTruthy();
    expect(check(draft({ classification: 'non_costed', status: 'not_applicable', amount: null }))).toEqual({});
    expect(check(draft({ classification: 'assembly', status: 'not_applicable', amount: null }))).toEqual({});
    expect(check(draft({ status: 'not_applicable', amount: null })).status).toMatch(/pending/);
    expect(check(draft({ classification: 'non_costed', status: 'not_applicable', amount: 5 })).amount).toBeTruthy();
  });
  it('an estimated or verified cost has a basis; a size-based one names its size', () => {
    expect(check(draft({ basis: '' })).basis).toBeTruthy();
    expect(check(draft({ basis: 'size' })).size).toBeTruthy();
    expect(check(draft({ basis: 'size', size: 'glass:59.7x30x0.8' }))).toEqual({});
    expect(check(draft({ basis: 'quoted', notes: 'Supplier quote Q-17' }))).toEqual({});
  });
});

describe('amounts: zero is not missing', () => {
  it('pending has no amount, and zero is not allowed as one', () => {
    expect(check(draft({ status: 'pending', amount: null }))).toEqual({});
    expect(check(draft({ status: 'pending', amount: 0 })).amount).toMatch(/not zero/);
  });
  it('estimated needs an amount; negative is refused; zero needs a note', () => {
    expect(check(draft({ amount: null })).amount).toBeTruthy();
    expect(check(draft({ amount: -1 })).amount).toMatch(/negative/);
    expect(check(draft({ amount: 0 })).notes).toMatch(/zero/);
    expect(check(draft({ amount: 0, notes: 'Free with the frame' }))).toEqual({});
  });
});

describe('currency and unit', () => {
  it('a currency is an ISO code; changing it is confirmed', () => {
    expect(check(draft({ currency: '' })).currency).toBeTruthy();
    expect(check(draft({ currency: 'RUPEES' })).currency).toBeTruthy();
    expect(check(draft({ currency: 'USD' }), { previousCurrency: 'INR' }).currencyChange).toMatch(/INR/);
    expect(check(draft({ currency: 'USD', currencyChange: true }), { previousCurrency: 'INR' })).toEqual({});
    expect(check(draft({ currency: 'inr' }), { previousCurrency: 'INR' })).toEqual({});
  });
  it('a unit other than the BOM unit needs its conversion', () => {
    expect(check(draft({ unit: 'sqm' })).perBomUnit).toMatch(/sqm make one pcs/);
    expect(check(draft({ unit: 'sqm', perBomUnit: 0.18 }))).toEqual({});
    expect(check(draft({ unit: 'sqm' }), { uom: 'sqm' })).toEqual({});
  });
});

describe('dates and verification', () => {
  it('effective dates are real dates, the expiry on or after the start', () => {
    expect(check(draft({ effectiveFrom: '2026-02-30' })).effectiveFrom).toBeTruthy();
    expect(check(draft({ effectiveFrom: '21/12/2026' })).effectiveFrom).toBeTruthy();
    expect(check(draft({ effectiveUntil: '2026-12-01' })).effectiveUntil).toBeTruthy();
    expect(check(draft({ effectiveUntil: '2027-03-31' }))).toEqual({});
  });
  it('verified needs a date (not in the future) and who verified it, unless signed in', () => {
    expect(check(draft({ status: 'verified' })).verifiedAt).toBeTruthy();
    expect(check(draft({ status: 'verified', verifiedAt: '2026-12-22' })).verifiedAt).toMatch(/future/);
    expect(check(draft({ status: 'verified', verifiedAt: TODAY })).verifiedBy).toBeTruthy();
    expect(check(draft({ status: 'verified', verifiedAt: TODAY }), { signedIn: true })).toEqual({});
    expect(check(draft({ status: 'verified', verifiedAt: TODAY, verifiedBy: 'Ravi' }))).toEqual({});
  });
});

describe('the body sent', () => {
  const sizes = [{ kind: 'glass', w: 59.7, d: 30, h: 0.8 }];
  it('pending sends no amount, currency or unit', () => {
    expect(costBody(draft({ status: 'pending', amount: null }), sizes)).toEqual({ classification: 'purchased', status: 'pending', basis: 'fixed', effectiveFrom: TODAY });
  });
  it('estimated sends the amount in upper-case currency, the size, the record it replaces', () => {
    const b = costBody(draft({ basis: 'size', size: sizeKey(sizes[0]), currency: 'inr', supplier: ' Acme ' }), sizes, 7);
    expect(b).toMatchObject({ amount: 2530.44, currency: 'INR', unit: 'pcs', size: sizes[0], supplier: 'Acme', replaces: 7 });
    expect(b).not.toHaveProperty('verifiedAt');
  });
});

describe('the list', () => {
  it('filters by classification and by status; no record counts as pending and not classified', () => {
    const est = summary({ classification: 'purchased', costStatus: 'estimated', incomplete: true });
    const ver = summary({ classification: 'manufactured', costStatus: 'verified', incomplete: false });
    expect(matchesCostFilter(undefined, 'status:pending')).toBe(true);
    expect(matchesCostFilter(undefined, 'unclassified')).toBe(true);
    expect(matchesCostFilter(undefined, 'incomplete')).toBe(true);
    expect(matchesCostFilter(est, 'purchased')).toBe(true);
    expect(matchesCostFilter(est, 'manufactured')).toBe(false);
    expect(matchesCostFilter(est, 'status:estimated')).toBe(true);
    expect(matchesCostFilter(ver, 'incomplete')).toBe(false);
    expect(matchesCostFilter(ver, '')).toBe(true);
  });
  it('shows the amount per unit, a size range, or nothing (never 0) when there is no cost', () => {
    const money = (a: number, c: string) => `${c} ${a}`;
    expect(costText(undefined, money)).toBe('');
    expect(costText(summary({ current: record({ status: 'pending', amount: null }) }), money)).toBe('');
    expect(costText(summary({ current: record() }), money)).toBe('INR 2530.44 / pcs');
    expect(costText(summary({ current: record({ amount: 0, notes: 'free' }) }), money)).toBe('INR 0 / pcs');
    const s = (amount: number, w: number) => record({ basis: 'size', amount, size: { kind: 'glass', w, d: 30, h: 0.8 } });
    expect(costText(summary({ sizes: [s(1200, 120), s(600, 60)] }), money)).toBe('INR 600–INR 1200 (2 sizes)');
  });
});
