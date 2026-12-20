/** Phase 7, manufacturing bill of materials: generated from a saved configuration (its saved parts, identities and
 *  versions), counted as the price counts (no double counting), grouped into subassemblies, visual-only objects and
 *  processes kept out of the quantities, checked for manufacturing readiness (errors apart from warnings), kept as
 *  generated, and exported (CSV, Excel, PDF). Also the Parts Library's size and finish settings it relies on. */
import { afterEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  PARTS, PIECES, applyCatalog, clusterCosting, clusterPartLines, pedestalCosting,
  type CatalogPart, type CatalogPiece, type PartKind, type WorkstationConfig,
} from '$lib/workstation/workstationBom';
import { assemblyToFree, withSnapshot } from '$lib/workstation/workstationGeometry';
import { bomDiff, bomReady, generateBom, groupPath, savedParts, type BomSource } from '$lib/workstation/manufacturingBom';
import { bomCsv, bomPdf, bomSheets, bomXlsx } from '$lib/workstation/bomExport';
import { resolvePiece } from '$lib/workstation/workstationParams';
import { slotFinish } from '$lib/workstation/workstationItem';
import type { WorkstationBuild } from '$lib/models/types';

const baseParts = new Set(Object.keys(PARTS));
const basePieces = Object.fromEntries(Object.entries(PIECES).map(([k, v]) => [k, [...v]])) as Record<PartKind, typeof PIECES[PartKind]>;
const baseInfo = new Map(Object.entries(PARTS).map(([id, p]) => [id, { info: p.info, status: p.status }]));
afterEach(() => {
  for (const id of Object.keys(PARTS)) if (!baseParts.has(id)) delete PARTS[id];
  for (const [id, { info, status }] of baseInfo) { PARTS[id].info = info; PARTS[id].status = status; }
  for (const k of Object.keys(PIECES) as PartKind[]) PIECES[k] = [...basePieces[k]];
});
const part = (id: string, over: Partial<CatalogPart> = {}): CatalogPart =>
  ({ id, name: id, kind: 'bought', priceDouble: 1000, priceSingle: 1000, ...over });
function catalogue(parts: CatalogPart[], pieces: CatalogPiece[] = []) { applyCatalog({ materials: [], parts, pieces }); }
/** The pedestal as a component (Phase 5 seeds it in the database). */
const withPedestal = () => catalogue([part('pedestal', { name: 'Mobile pedestal', kind: 'uncosted', priceDouble: null, priceSingle: null })],
  [{ part: 'pedestal', kind: 'pedestal', w: 45, d: 45, h: 65 }]);
/** Every part given an SKU (and a material where its recipe gives none). */
function allSkus() { for (const p of Object.values(PARTS)) p.info = { ...(p.info ?? {}), sku: `SKU-${p.id.toUpperCase()}` }; }

const say = (k: string, v?: Record<string, string | number>) => v ? `${k} ${JSON.stringify(v)}` : k;
const standard = (sides: 'double' | 'single', seats: number, over: Partial<WorkstationConfig> = {}): WorkstationConfig =>
  ({ sides, seats, pedestal: true, privacy: 'glass', wireTray: true, flipbox: true, namePlate: true, ...over });
const source = (build: WorkstationConfig, over: Partial<BomSource> = {}): BomSource =>
  ({ productId: 'wsp-1', name: 'Test workstation', revision: 1, status: 'approved', build: build as WorkstationBuild, partColors: {}, ...over });
const bom = (build: WorkstationConfig, over: Partial<BomSource> = {}) => generateBom(source(build, over), { say, now: 1_700_000_000_000 });
const codes = (l: { code: string }[]) => l.map(i => i.code);

describe('quantities: counted as the price counts, nothing twice', () => {
  for (const [sides, seats] of [['double', 2], ['double', 4], ['double', 8], ['double', 16], ['single', 1], ['single', 3], ['single', 8]] as const) {
    it(`${sides} ${seats}: one line per cost line, the same quantities; pedestals one line of their own`, () => {
      withPedestal();
      const c = standard(sides, seats), b = bom(c);
      const cost = clusterPartLines(c);
      const counted = [...b.lines, ...b.excluded].filter(l => l.group !== 'storage');
      expect(counted.map(l => [l.component, l.qty]).sort()).toEqual(cost.map(l => [l.key, l.qty]).sort());
      const ped = b.lines.filter(l => l.group === 'storage');
      expect(ped).toHaveLength(1);
      expect(ped[0]).toMatchObject({ component: 'pedestal', qty: seats });
      // Every placed part is one instance of one line.
      const placed = savedParts(c);
      expect([...b.lines, ...b.excluded].flatMap(l => l.instances).sort()).toEqual(placed.map(p => p.slot ?? p.id).sort());
    });
  }
  it('the counts of placed parts agree with the cost sheet (no count warnings) for every standard build', () => {
    withPedestal();
    for (const [sides, all] of [['double', [2, 4, 6, 8, 10, 12, 14, 16]], ['single', [1, 2, 3, 4, 5, 6, 7, 8]]] as const)
      for (const n of all) expect(codes(bom(standard(sides, n)).validation.warnings).filter(c => c === 'count'), `${sides} ${n}`).toEqual([]);
  });
  it('identical components are one line with their quantity and every instance; groups carry no quantity', () => {
    withPedestal();
    const b = bom(standard('double', 4));
    const top = b.lines.find(l => l.component === 'tabletop')!;
    expect(top).toMatchObject({ qty: 4, uom: 'pcs', group: 'worksurface', size: { l: 1200, d: 600, h: 25 } });
    expect(top.instances.sort()).toEqual(['top:b:0', 'top:b:1', 'top:f:0', 'top:f:1']);
    expect(b.groups.map(g => g.id)).toEqual(expect.arrayContaining(['worksurface', 'frame', 'frame-ends', 'frame-mid', 'screens', 'cable', 'storage']));
    expect(groupPath(b, 'frame-ends')).toBe('bom.group.frame › bom.group.frameEnds');
    expect(b.lines.find(l => l.component === 'endPanel1200')).toMatchObject({ qty: 2, group: 'frame-ends' });
    expect(b.lines.find(l => l.component === 'endPanel1200')!.instances.sort()).toEqual(['end:L', 'end:R']);
  });
  it('a component that is an assembly (B1 leg pair, pedestal) is one line; its make-up is not repeated', () => {
    withPedestal();
    const b = bom(standard('double', 4));
    expect(b.lines.filter(l => l.component === 'b1LegDouble')).toHaveLength(1);
    expect(b.lines.some(l => /aluminium|leveller|castor|slide/i.test(l.component ?? ''))).toBe(false);
  });
  it('a process (scallop cutting) is listed as an operation, not a component; a visual-only component is not counted', () => {
    withPedestal();
    const b = bom(standard('double', 4));
    expect(b.lines.some(l => l.component === 'scallopCut')).toBe(false);
    expect(b.excluded.find(l => l.component === 'scallopCut')).toMatchObject({ role: 'process' });
    PARTS.namePlate.info = { ...(PARTS.namePlate.info ?? {}), bomRole: 'visual' };
    const v = bom(standard('double', 4));
    expect(v.lines.some(l => l.component === 'namePlate')).toBe(false);
    expect(v.excluded.find(l => l.component === 'namePlate')).toMatchObject({ role: 'visual', qty: 4 });
    expect(codes(v.validation.notes)).toContain('visual');
  });
});

describe('identity, sizes, materials and finishes', () => {
  it('a parametric build: its parts at their sizes, priced by size', () => {
    withPedestal();
    const b = bom(standard('double', 4, { dims: { seatW: 160, seatD: 75 } }));
    const top = b.lines.find(l => l.kind === 'top')!;
    expect(top.size).toEqual({ l: 1600, d: 750, h: 25 });
    expect(top.unitCost).toBeCloseTo(765 * (160 / 120) * (75 / 60), 2);
    expect(b.summary).toMatchObject({ layout: 'parametric', tabletop: { w: 1600, d: 750 } });
    expect(b.lines.find(l => l.kind === 'endPanel')!.size).toEqual({ l: 25, d: 1500, h: 750 });
  });
  it('identity as saved: a component\'s SKU changed after saving does not change the BOM of the saved configuration', () => {
    withPedestal(); allSkus();
    const saved = withSnapshot(standard('double', 4), { id: 'cfg-1' });
    PARTS.tabletop.info = { ...PARTS.tabletop.info, sku: 'CHANGED-LATER' };
    expect(bom(saved).lines.find(l => l.component === 'tabletop')!.sku).toBe('SKU-TABLETOP');
  });
  it('model versions as saved; a version no longer kept is a warning', () => {
    withPedestal(); allSkus();
    PARTS.tabletop.info = { ...PARTS.tabletop.info, model: { hash: 'a', filename: 'a.glb', bytes: 9 }, modelVersion: 1 };
    const saved = withSnapshot(standard('double', 2), { id: 'cfg-1' });
    expect(bom(saved).lines.find(l => l.component === 'tabletop')!.version).toBe(1);
    PARTS.tabletop.info = { ...PARTS.tabletop.info, model: { hash: 'b', filename: 'b.glb', bytes: 9 }, modelVersion: 3, modelHistory: [] };
    const b = bom(saved);
    expect(b.lines.find(l => l.component === 'tabletop')!.version).toBe(1);
    expect(codes(b.validation.warnings)).toContain('versionGone');
  });
  it('material from the Parts Library, else the materials of its recipe (not its fixings); finish as chosen', () => {
    withPedestal();
    PARTS.endPanel1200.info = { ...(PARTS.endPanel1200.info ?? {}), material: 'Particle board, E1' } as never;
    const b = generateBom(source(standard('double', 4), { partColors: { top: '#7a5236' } }), { say });
    expect(b.lines.find(l => l.component === 'tabletop')).toMatchObject({ material: '25 mm OSL board (E2), Edge banding', finish: 'workstation.walnut', finishColour: '#7a5236' });
    expect(b.lines.find(l => l.component === 'b1LegDouble')!.material).toBe('Aluminium (B1 leg)');      // levellers are fixings
    expect(b.lines.find(l => l.component === 'glass350')!.notes).toContain('bom.note.sheetSize {"size":"1050 × 350"}');
    expect(b.lines.find(l => l.component === 'endPanel1200')!.material).toBe('Particle board, E1');
    expect(b.lines.find(l => l.component === 'b1LegDouble')!.finish).toBe('workstation.silver');
  });
  it('a finish the component does not offer: made in its default, and said', () => {
    withPedestal(); allSkus();
    PARTS.tabletop.info = { ...PARTS.tabletop.info, finishSlots: [{ material: 'Top', group: 'wood', options: ['#c9a77c', '#d9c39a'], default: '#c9a77c' }] };
    const b = generateBom(source(standard('double', 2), { partColors: { top: '#7a5236' } }), { say });
    expect(b.lines.find(l => l.component === 'tabletop')).toMatchObject({ finish: 'workstation.oak', finishColour: '#c9a77c' });
    expect(codes(b.validation.warnings)).toContain('finishNotOffered');
  });
});

describe('manufacturing readiness', () => {
  it('missing SKUs and an unapproved configuration are blocking; with them it is ready', () => {
    withPedestal();
    const draft = bom(standard('double', 4), { status: 'draft' });
    expect(codes(draft.validation.errors)).toEqual(expect.arrayContaining(['sku', 'unapproved']));
    expect(draft.validation.errors.find(e => e.code === 'sku')).toMatchObject({ component: expect.any(String), line: expect.any(String) });
    expect(bomReady(draft)).toBe(false);
    allSkus();
    const ok = bom(standard('double', 4));
    expect(ok.validation.errors).toEqual([]);
    expect(bomReady(ok)).toBe(true);
  });
  it('an archived component is blocking, and named', () => {
    withPedestal(); allSkus();
    PARTS.flipbox.status = 'archived';
    const b = bom(standard('double', 4));
    expect(b.validation.errors.find(e => e.code === 'archived')).toMatchObject({ component: 'flipbox' });
  });
  it('a configuration its checks find wrong (out of its family\'s range) is blocking', () => {
    withPedestal(); allSkus();
    const family = { id: 'f', name: 'F', status: 'active' as const, version: 1, rules: { width: { min: 1200, max: 1400 } } };
    const c = standard('double', 4, { dims: { seatW: 160 }, config: { id: 'cfg', family: 'f', familyVersion: 1 } });
    expect(codes(generateBom(source(c), { say, family }).validation.errors)).toContain('incompatible');
  });
  it('a part laid out without its component (an older design) is blocking: no identity is invented', () => {
    withPedestal(); allSkus();
    const parts = assemblyToFree(standard('double', 2)).map(({ partId: _p, partVersion: _v, sku: _s, ...p }) => p);
    const b = bom(standard('double', 2, { parts }));
    expect(codes(b.validation.errors)).toContain('unlinked');
    expect(b.lines.find(l => l.kind === 'top')!.sku).toBe('SKU-TABLETOP');     // the line's component is still the one its size is
  });
  it('a missing material is a warning, not blocking', () => {
    withPedestal(); allSkus();
    const b = bom(standard('double', 2));
    expect(b.validation.warnings.filter(w => w.code === 'material').length).toBeGreaterThan(0);
    expect(b.validation.errors).toEqual([]);
  });
});

describe('cost: the cost sheet\'s, apart from the BOM; no quotation', () => {
  it('components at their prices; the estimate is the designer\'s cost, plus pedestals at their cost', () => {
    withPedestal();
    const c = standard('double', 4), b = bom(c), costing = clusterCosting(c);
    expect(b.cost.estimate.cost).toBeCloseTo(costing.cost, 1);
    expect(b.cost.components).toBeCloseTo(costing.parts, 1);
    expect(b.cost.pedestals).toBeCloseTo(4 * pedestalCosting({ cushionTop: false }).cost, 1);
    expect(b.cost.uncosted).toEqual(expect.arrayContaining(['MS tie bar', 'Scallop cutting']));
    expect(JSON.stringify(b.cost)).not.toMatch(/price|margin/i);
  });
  it('generating a BOM changes nothing about the price', () => {
    withPedestal();
    const c = standard('double', 8), before = clusterCosting(c).price;
    bom(c);
    expect(clusterCosting(c).price).toBe(before);
  });
});

describe('kept as generated; revisions compared', () => {
  it('a BOM is plain data: kept and read back it is the same; a later library change does not touch it', () => {
    withPedestal(); allSkus();
    const b = bom(withSnapshot(standard('double', 4), { id: 'cfg' }));
    const kept = JSON.parse(JSON.stringify(b));
    PARTS.tabletop.info = { ...PARTS.tabletop.info, sku: 'NEW' };
    PARTS.tabletop.status = 'archived';
    expect(kept).toEqual(JSON.parse(JSON.stringify(b)));
  });
  it('stable line ids: the next revision of a wider configuration shows what changed', () => {
    withPedestal(); allSkus();
    const a = bom(standard('double', 4)), b = bom(standard('double', 4, { dims: { seatW: 140 } }));
    expect(a.lines.find(l => l.component === 'tabletop')!.id).toBe('worksurface:tabletop:1200x600x25:v0');
    expect(bom(standard('double', 4)).lines.map(l => l.id)).toEqual(a.lines.map(l => l.id));
    const d = bomDiff(a, b);
    expect(d.removed.some(l => l.kind === 'top')).toBe(true);
    expect(d.added.find(l => l.kind === 'top')!.size).toEqual({ l: 1400, d: 600, h: 25 });
  });
});

describe('exports', () => {
  it('CSV: a header and one row per line, formulas never started', () => {
    withPedestal(); allSkus();
    const b = bom(standard('double', 4));
    b.lines[0].notes.push('=cmd()');
    const csv = bomCsv(b, say);
    const rows = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(rows).toHaveLength(1 + b.lines.length + b.excluded.length);
    expect(rows[0].split(',')[4]).toBe('bom.col.sku');
    expect(csv).toContain("'=cmd()");
    expect(rows.find(r => r.includes('SKU-TABLETOP'))).toContain(',4,pcs,1200,600,25,');
  });
  it('Excel: a workbook with Summary, BOM, Validation and Cost sheets, readable back', async () => {
    withPedestal(); allSkus();
    const b = { ...bom(standard('double', 4), { status: 'draft' }), revision: 2 };
    const bytes = await bomXlsx(b, say);
    const zip = await JSZip.loadAsync(bytes);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml',
      'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/worksheets/sheet4.xml']));
    const wb = await zip.file('xl/workbook.xml')!.async('string');
    expect(wb).toContain('name="bom.sheet.summary"');
    const sheet2 = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(sheet2).toContain('SKU-TABLETOP');
    expect(sheet2).toContain('<autoFilter');
    expect(sheet2).toContain('state="frozen"');
    const sheets = bomSheets(b, say);
    expect(sheets[2].data.some(r => String(r[1]).startsWith('bom.issue.unapproved'))).toBe(true);
    expect(sheets[0].data.find(r => (r[0] as { v: string })?.v === 'bom.f.bomRevision')![1]).toBe(2);
  });
  it('PDF: a specification document', async () => {
    withPedestal(); allSkus();
    const pdf = await bomPdf({ ...bom(standard('double', 4)), revision: 1 }, say, null);
    const head = new TextDecoder().decode(new Uint8Array(pdf).slice(0, 5));
    expect(head).toBe('%PDF-');
    expect(pdf.byteLength).toBeGreaterThan(2000);
  });
});

describe('Parts Library size and finish settings (Phase 7)', () => {
  it('permitted scaling axes and size limits: outside them the component is not resized', () => {
    catalogue([part('panelP', { info: { resize: 'parametric', scaleAxes: ['d'], sizeLimits: { d: [100, 140] } } })],
      [{ part: 'panelP', kind: 'endPanel', w: 2.5, d: 120, h: 75 }]);
    expect(resolvePiece('endPanel', { w: 2.5, d: 140, h: 75 }, 'panelP').how).toBe('resized');
    expect(resolvePiece('endPanel', { w: 2.5, d: 150, h: 75 }, 'panelP').how).toBe('unresolved');    // beyond its most
    expect(resolvePiece('endPanel', { w: 2.5, d: 120, h: 72 }, 'panelP').how).toBe('unresolved');    // height not permitted
  });
  it('named variants are offered before others of the same connection', () => {
    catalogue([
      part('topA', { info: { model: { hash: 'a', filename: 'a.glb', bytes: 9 }, modelVersion: 1, connection: 'bolt', variants: ['topNamed'] } }),
      part('topSameConn', { info: { model: { hash: 'b', filename: 'b.glb', bytes: 9 }, modelVersion: 1, connection: 'bolt' } }),
      part('topNamed', { info: { model: { hash: 'c', filename: 'c.glb', bytes: 9 }, modelVersion: 1, connection: 'clamp' } }),
    ], [
      { part: 'topA', kind: 'top', w: 120, d: 60, h: 2.5 },
      { part: 'topSameConn', kind: 'top', w: 140, d: 70, h: 2.5 },
      { part: 'topNamed', kind: 'top', w: 140, d: 70, h: 2.5 },
    ]);
    expect(resolvePiece('top', { w: 140, d: 70, h: 2.5 }, 'topA')).toMatchObject({ how: 'variant', part: 'topNamed' });
  });
  it('a finish offered on a material is applied; one not offered gives the material\'s default; none gives the model\'s own', () => {
    const slot = { material: 'Top', group: 'wood' as const, options: ['#c9a77c', '#d9c39a'], default: '#d9c39a' };
    expect(slotFinish(slot, 'top', '#c9a77c')).toBe('#c9a77c');
    expect(slotFinish(slot, 'top', '#7a5236')).toBe('#d9c39a');
    expect(slotFinish(slot, 'top', undefined)).toBe('#d9c39a');
    expect(slotFinish({ material: 'Top', group: 'wood' }, 'top', undefined)).toBeUndefined();
    expect(slotFinish({ material: 'Frame', group: 'metal' }, 'top', '#c9a77c')).toBeUndefined();
  });
});

describe('every text the BOM, its view and its exports use is translated', () => {
  it('in English and Portuguese, for all its issues, groups, roles, units and statuses', async () => {
    const { en } = await import('$lib/i18n/locales/en');
    const { pt } = await import('$lib/i18n/locales/pt');
    const used = new Set<string>();
    const record = (k: string, v?: Record<string, string | number>) => { used.add(k); return say(k, v); };
    withPedestal();
    // Builds that raise every kind of issue: unapproved, missing SKUs, archived, a visual-only part, single and double.
    PARTS.flipbox.info = { ...(PARTS.flipbox.info ?? {}), bomRole: 'visual' };
    PARTS.namePlate.status = 'archived';
    for (const [c, over] of [[standard('double', 4), {}], [standard('single', 3), { status: 'draft' }], [standard('double', 2, { pedestal: false }), { status: 'submitted' }]] as const) {
      const b = generateBom(source(c, over), { say: record });
      bomCsv(b, record); bomSheets(b, record);
      await bomPdf(b, record);
    }
    for (const s of ['draft', 'submitted', 'approved', 'superseded', 'archived']) used.add(`config.status.${s}`);
    for (const k of ['component', 'visual', 'process']) used.add(`bom.role.${k}`);
    for (const k of ['pcs', 'set', 'pair', 'm', 'sqm', 'kg']) used.add(`bom.uom.${k}`);
    for (const k of ['draft', 'final', 'superseded']) used.add(`bom.status.${k}`);
    const finishKeys = /^(workstation|bom|config)\./;
    const missingEn = [...used].filter(k => finishKeys.test(k) && !(k in en));
    const missingPt = [...used].filter(k => finishKeys.test(k) && !(k in pt));
    expect(missingEn).toEqual([]);
    expect(missingPt).toEqual([]);
  });
});

describe('export details', () => {
  it('CSV starts with exactly one byte-order mark; unit costs are to the paisa', () => {
    withPedestal();
    const b = bom(standard('double', 4, { dims: { seatW: 140 } }));
    const csv = bomCsv(b, say);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.startsWith('\uFEFF\uFEFF')).toBe(false);
    for (const l of b.lines) if (l.unitCost !== null) expect(Math.round(l.unitCost * 100)).toBe(l.unitCost * 100);
  });
});
