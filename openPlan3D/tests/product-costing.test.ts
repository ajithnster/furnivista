/** Phase 8 Step 2B, the Product Costing page's own logic: its filters, how a total is shown (one amount only when the
 *  server gives one; never a sum across currencies), and the additional-cost form's checks and request body. The cost
 *  itself is worked out on the server (tests/test_officein_product_costing.py). */
import { describe, expect, it } from 'vitest';
import { checkExtra, extraBody, extraDraft, matchesCostingFilter, totalParts, type CostingRow, type ExtraLine } from '$lib/catalog/productCosting';

const row = (over: Partial<CostingRow> = {}): CostingRow => ({
  product: 'wsp-1', name: 'B1 4-seat', configId: 'cfg-1', revision: 1, productStatus: 'draft', type: 'standard', family: 'fam-1', familyName: 'B1',
  sides: 'double', seats: 4, bom: { id: 'bom-1', revision: 1, productRevision: 1, status: 'draft' }, boms: 1, latest: null,
  costingStatus: 'not_calculated', needsRecalc: false, recalcReasons: ['never'], ...over,
});

describe('list filters', () => {
  it('by type, status, recalculation and family', () => {
    const std = row(), cust = row({ product: 'wsp-2', type: 'customer', costingStatus: 'indicative', family: null }),
      stale = row({ product: 'wsp-3', costingStatus: 'complete', needsRecalc: true, recalcReasons: ['costs'] }), none = row({ product: 'wsp-4', bom: null, costingStatus: 'no_bom' });
    const all = [std, cust, stale, none];
    const ids = (f: Parameters<typeof matchesCostingFilter>[1], fam = '') => all.filter(r => matchesCostingFilter(r, f, fam)).map(r => r.product);
    expect(ids('')).toEqual(['wsp-1', 'wsp-2', 'wsp-3', 'wsp-4']);
    expect(ids('standard')).toEqual(['wsp-1', 'wsp-3', 'wsp-4']);
    expect(ids('customer')).toEqual(['wsp-2']);
    expect(ids('indicative')).toEqual(['wsp-2']);
    expect(ids('complete')).toEqual(['wsp-3']);
    expect(ids('incomplete')).toEqual([]);
    expect(ids('recalc')).toEqual(['wsp-3']);
    expect(ids('not_calculated')).toEqual(['wsp-1']);
    expect(ids('no_bom')).toEqual(['wsp-4']);
    expect(ids('', 'fam-1')).toEqual(['wsp-1', 'wsp-3', 'wsp-4']);
  });
  it('a never-calculated product is not "requiring recalculation"', () => {
    expect(matchesCostingFilter(row(), 'recalc')).toBe(false);
  });
});

describe('totals as shown', () => {
  const t = (total: number) => ({ purchased: 0, manufactured: 0, custom: 0, assembly: 0, components: total, additional: 0, total });
  it('one total when the server gives one', () => {
    expect(totalParts({ total: 1234.5, currency: 'INR', totals: { INR: t(1234.5) } })).toEqual([{ amount: 1234.5, currency: 'INR' }]);
  });
  it('mixed currencies: each currency apart, never added', () => {
    expect(totalParts({ total: null, currency: null, totals: { INR: t(1000), USD: t(30) } })).toEqual([{ amount: 1000, currency: 'INR' }, { amount: 30, currency: 'USD' }]);
  });
  it('incomplete: the known amount, still not a total (the server gave none)', () => {
    expect(totalParts({ total: null, currency: null, totals: { INR: t(800) } })).toEqual([{ amount: 800, currency: 'INR' }]);
    expect(totalParts({ total: null, currency: null, totals: {} })).toEqual([]);
  });
});

describe('additional cost form', () => {
  const ok = { ...extraDraft('2026-12-21'), category: 'labour' as const, description: 'Frame welding', amount: 450 };
  it('accepts a complete line and sends it as entered', () => {
    expect(checkExtra(ok)).toEqual({});
    expect(extraBody({ ...ok, currency: 'inr ' })).toEqual({ category: 'labour', description: 'Frame welding', amount: 450, currency: 'INR', basis: 'per_product',
      status: 'estimated', effectiveFrom: '2026-12-21' });
  });
  it('refuses what the server refuses', () => {
    expect(Object.keys(checkExtra(extraDraft('2026-12-21')))).toEqual(['category', 'description', 'amount']);
    expect(checkExtra({ ...ok, amount: -1 }).amount).toMatch(/negative/);
    expect(checkExtra({ ...ok, amount: 0 }).notes).toMatch(/zero/);
    expect(checkExtra({ ...ok, amount: 0, notes: 'Done by the supplier' })).toEqual({});
    expect(checkExtra({ ...ok, description: 'Transport to Kochi' }).description).toMatch(/commercial/);
    expect(checkExtra({ ...ok, description: 'Installation on site' }).description).toMatch(/commercial/);
    expect(checkExtra({ ...ok, currency: 'RUPEE' }).currency).toBeTruthy();
    expect(checkExtra({ ...ok, effectiveFrom: '' }).effectiveFrom).toBeTruthy();
  });
  it('a change names the line and the record it replaces; the date is today, not the old one', () => {
    const line: ExtraLine = { id: 9, product: 'wsp-1', line: 'x-abc', category: 'packaging', description: 'Carton', amount: 80, currency: 'INR', basis: 'per_product',
      status: 'actual', notes: null, effectiveFrom: '2026-01-01', removed: false, reason: null, changedBy: 'admin', createdAt: 1, replaces: null };
    const d = extraDraft('2026-12-21', line);
    expect(d.effectiveFrom).toBe('2026-12-21');
    expect(extraBody({ ...d, amount: 95, reason: 'New supplier' })).toMatchObject({ line: 'x-abc', replaces: 9, amount: 95, reason: 'New supplier', status: 'actual' });
  });
});
