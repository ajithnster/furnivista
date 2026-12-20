/** Phase 6, parametric workstations: a standard build at its own dimensions (tabletop width and depth, work-surface
 *  and divider heights, pedestal side), the dependency rules its parts follow, how each component meets a new size
 *  (parametric, controlled scaling, predefined variants, or reported), pricing at the new sizes, product-family
 *  ranges and presets, and the checks (errors apart from warnings; nothing changed by checking). */
import { afterEach, describe, expect, it } from 'vitest';
import {
  PARTS, PIECES, applyCatalog, clusterCosting, clusterPartLines, isParametric,
  type CatalogPart, type CatalogPiece, type FreePart, type PartKind, type WorkstationConfig,
} from '$lib/workstation/workstationBom';
import { assemblyToFree, configChanges, freeSize, partBox, partLevel, snapshotStale, surfaceHeight, withSnapshot } from '$lib/workstation/workstationGeometry';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { applyFinish } from '$lib/workstation/componentModels3d';
import { readProject } from '$lib/utils/projectValidation';
import { addWorkstation, createDefaultProject, currentProject } from '$lib/stores/project';
import { checkAssembly, followTops } from '$lib/workstation/workstationAssembly';
import { buildIssues, componentsFor, hasErrors } from '$lib/workstation/workstationConfigCheck';
import { DEFAULT_WORKSTATION, chosenFinishes, workstationSize, workstationSpec } from '$lib/workstation/workstationItem';
import {
  HARD_LIMITS, STANDARD_DIMS, applyPreset, checkConfiguration, dimsOf, presetOf, resizeStrategy, resolvePiece,
  type ProductFamily,
} from '$lib/workstation/workstationParams';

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
function catalogue(parts: CatalogPart[], pieces: CatalogPiece[]) { applyCatalog({ materials: [], parts, pieces }); }
const MODEL = (hash: string) => ({ hash, filename: `${hash}.glb`, bytes: 2000 });

const standard = (sides: 'double' | 'single', seats: number, over: Partial<WorkstationConfig> = {}): WorkstationConfig =>
  ({ sides, seats, pedestal: true, privacy: 'glass', wireTray: true, flipbox: true, namePlate: true, ...over });
const of = (parts: FreePart[], kind: PartKind) => parts.filter(p => p.kind === kind);
const strip = (parts: FreePart[]) => parts.map(({ partVersion: _v, ...p }) => p);

describe('a standard build is unchanged', () => {
  for (const [sides, seats] of [['double', 4], ['double', 8], ['single', 3], ['single', 1]] as const) {
    it(`${sides} ${seats}: no dims, standard dims and the cost sheet's components lay out and price the same`, () => {
      const plain = standard(sides, seats);
      const explicit = standard(sides, seats, { dims: STANDARD_DIMS(sides), components: { top: 'tabletop' } });
      expect(isParametric(plain)).toBe(false);
      expect(isParametric(explicit)).toBe(false);
      expect(strip(assemblyToFree(explicit))).toEqual(strip(assemblyToFree(plain)));
      expect(clusterCosting(explicit)).toEqual(clusterCosting(plain));
      expect(workstationSize(plain)).toEqual({ width: (sides === 'double' ? seats / 2 : seats) * 120 + 5, depth: sides === 'double' ? 120 : 60, height: sides === 'double' ? 110 : 105 });
    });
  }
  it('a laid-out (Parts mode) build ignores dims: its parts are what they are', () => {
    const parts = assemblyToFree(standard('double', 2));
    const c = { ...standard('double', 2), parts, dims: { seatW: 160 } };
    expect(isParametric(c)).toBe(false);
    expect(workstationSize(c)).toEqual(freeSize(parts));
  });
});

describe('tabletop width', () => {
  const c = standard('double', 4, { dims: { seatW: 160 } });
  const parts = assemblyToFree(c);
  it('sizes the tops, and the screens, modesty panels and trays that run along them', () => {
    expect(of(parts, 'top').every(p => p.w === 160 && p.d === 60)).toBe(true);
    expect(of(parts, 'glass').every(p => p.w === 160 && p.h === 35)).toBe(true);
    expect(of(parts, 'modesty').every(p => p.w === 152)).toBe(true);
    expect(of(parts, 'wireTray').every(p => p.w === 152)).toBe(true);
  });
  it('moves the frame to the ends and joints of the longer run, legs and panels keeping their sizes', () => {
    const run = 2 * 160;
    const ends = of(parts, 'endPanel').map(p => p.x).sort((a, b) => a - b);
    expect(ends).toEqual([-(run / 2 + 1.25), run / 2 + 1.25]);
    expect(of(parts, 'b1Leg').map(p => p.x).sort((a, b) => a - b)).toEqual([-run / 2 + 7, run / 2 - 7]);
    expect(of(parts, 'midLeg').map(p => p.x)).toEqual([0]);
    expect(of(parts, 'endPanel').every(p => p.d === 120 && p.h === 75)).toBe(true);
  });
  it('keeps each screen centred on its top, and pedestals at the back corner of each seat', () => {
    for (const s of of(parts, 'glass')) expect(of(parts, 'top').some(t => Math.abs(t.x - s.x) < 0.01)).toBe(true);
    for (const p of of(parts, 'pedestal')) {
      const top = of(parts, 'top').find(t => { const b = partBox(t); return p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h; });
      expect(top).toBeTruthy();
    }
  });
  it('leaves an assembly the checks find nothing wrong with', () => {
    expect(checkAssembly(parts, false).filter(i => i.level === 'error')).toEqual([]);
  });
  it('makes the overall size follow', () => {
    expect(workstationSize(c)).toMatchObject({ width: 325, depth: 120 });
    expect(freeSize(parts).width).toBeCloseTo(325, 5);
  });
});

describe('tabletop depth', () => {
  it('sizes the frame across the depth: end panels, legs and mid legs', () => {
    for (const [sides, depth] of [['double', 150], ['single', 75]] as const) {
      const parts = assemblyToFree(standard(sides, 2, { dims: { seatD: 75 } }));
      expect(of(parts, 'top').every(p => p.d === 75)).toBe(true);
      expect(of(parts, 'endPanel').every(p => p.d === depth)).toBe(true);
      expect(of(parts, 'b1Leg').every(p => p.d === depth - 12)).toBe(true);
      expect(of(parts, 'midLeg').every(p => p.d === depth - 10)).toBe(true);
      expect(workstationSize(standard(sides, 2, { dims: { seatD: 75 } })).depth).toBe(depth);
      expect(checkAssembly(parts, false).filter(i => i.level === 'error')).toEqual([]);
    }
  });
  it('keeps a single-sided screen at the back edge', () => {
    const parts = assemblyToFree(standard('single', 2, { dims: { seatD: 75 } }));
    for (const g of of(parts, 'glass')) expect(partBox(g).y).toBeCloseTo(-37.5, 5);
  });
});

describe('heights', () => {
  const c = standard('double', 2, { dims: { height: 72, screenH: 45 } });
  const parts = assemblyToFree(c);
  it('the frame reaches the work surface, and parts on and under the top follow it', () => {
    expect(surfaceHeight(parts)).toBe(72);
    expect(of(parts, 'b1Leg').every(p => p.h === 69.5)).toBe(true);
    const top = of(parts, 'top')[0], glass = of(parts, 'glass')[0];
    expect(partLevel(top, parts)).toEqual({ z: 69.5, h: 2.5 });
    expect(partLevel(glass, parts)).toEqual({ z: 72, h: 45 });
    expect(workstationSize(c).height).toBe(117);
    expect(freeSize(parts).height).toBeCloseTo(117, 5);
  });
  it('a standard layout still reads 75 cm', () => {
    expect(surfaceHeight(assemblyToFree(standard('double', 2)))).toBe(75);
  });
  it('a pedestal taller than the room under a lower top is an error', () => {
    const low = assemblyToFree(standard('double', 2, { dims: { height: 65 } }));
    catalogue([part('pedestal', { kind: 'uncosted', priceDouble: null, priceSingle: null })], [{ part: 'pedestal', kind: 'pedestal', w: 45, d: 45, h: 65 }]);
    expect(checkAssembly(low, false).some(i => i.code === 'too-tall')).toBe(true);
    expect(checkConfiguration(standard('double', 2, { dims: { height: 65 } }), undefined).some(i => i.code === 'pedestal-clearance' && i.level === 'error')).toBe(true);
  });
});

describe('pedestal side', () => {
  it('puts each pedestal at the other back corner of its seat, front and back rows mirrored', () => {
    catalogue([part('pedestal', { kind: 'uncosted', priceDouble: null, priceSingle: null })], [{ part: 'pedestal', kind: 'pedestal', w: 45, d: 45, h: 65 }]);
    const right = of(assemblyToFree(standard('double', 2)), 'pedestal');
    const left = of(assemblyToFree(standard('double', 2, { dims: { pedestal: 'left' } })), 'pedestal');
    expect(left.map(p => p.x)).toEqual(right.map(p => -p.x));
    expect(left.map(p => p.y)).toEqual(right.map(p => p.y));
    expect(left.map(p => p.rot)).toEqual(right.map(p => p.rot));
  });
});

describe('resizing strategies', () => {
  it('a component without a model is parametric; a fixed model takes variants; a scalable one scales', () => {
    catalogue([
      part('topA'), part('topFixed', { info: { model: MODEL('a'), modelVersion: 1, modelFit: 'fixed' } }),
      part('topScale', { info: { model: MODEL('b'), modelVersion: 1, modelFit: 'stretch', scaleRange: [0.8, 1.25] } }),
      part('topSaid', { info: { model: MODEL('c'), modelVersion: 1, modelFit: 'fixed', resize: 'parametric' } }),
    ], []);
    expect(resizeStrategy('topA')).toBe('parametric');
    expect(resizeStrategy('topFixed')).toBe('variants');
    expect(resizeStrategy('topScale')).toBe('scale');
    expect(resizeStrategy('topSaid')).toBe('parametric');
  });
  it('parametric: generated at the size, within the kind\'s limits and along its stretching axes', () => {
    expect(resolvePiece('top', { w: 160, d: 75, h: 2.5 }, 'tabletop')).toMatchObject({ how: 'resized', part: 'tabletop' });
    // A tabletop does not get thicker; a pedestal does not stretch at all.
    expect(resolvePiece('top', { w: 120, d: 60, h: 4 }, 'tabletop').how).toBe('unresolved');
  });
  it('controlled scaling: within its range only', () => {
    catalogue([part('topScale', { info: { model: MODEL('b'), modelVersion: 1, modelFit: 'stretch', scaleRange: [0.8, 1.25] } })],
      [{ part: 'topScale', kind: 'top', w: 120, d: 60, h: 2.5 }]);
    expect(resolvePiece('top', { w: 140, d: 60, h: 2.5 }, 'topScale').how).toBe('resized');      // 1.17
    expect(resolvePiece('top', { w: 160, d: 60, h: 2.5 }, 'topScale').how).toBe('unresolved');   // 1.33
  });
  it('predefined variants: the variant of that size, the component\'s own first, then one of its connection; never an archived one', () => {
    catalogue([
      part('frameA', { info: { model: MODEL('a'), modelVersion: 1, modelFit: 'fixed', connection: 'bolt' } }),
      part('frameA160', { info: { model: MODEL('d'), modelVersion: 1, modelFit: 'fixed', connection: 'bolt' } }),
      part('frameOther160', { info: { model: MODEL('e'), modelVersion: 1, modelFit: 'fixed', connection: 'clamp' } }),
      part('frameOld150', { status: 'archived', info: { model: MODEL('f'), modelVersion: 1, modelFit: 'fixed', connection: 'bolt' } }),
    ], [
      { part: 'frameA', kind: 'endPanel', w: 2.5, d: 120, h: 75 },
      { part: 'frameOther160', kind: 'endPanel', w: 2.5, d: 150, h: 75 },
      { part: 'frameA160', kind: 'endPanel', w: 2.5, d: 150, h: 75 },
      { part: 'frameOld150', kind: 'endPanel', w: 2.5, d: 140, h: 75 },
    ]);
    expect(resolvePiece('endPanel', { w: 2.5, d: 150, h: 75 }, 'frameA')).toMatchObject({ how: 'variant', part: 'frameA160' });
    const none = resolvePiece('endPanel', { w: 2.5, d: 140, h: 75 }, 'frameA');
    expect(none.how).toBe('unresolved');
    expect(none.part).toBe('frameA');                     // kept, not silently swapped
    expect(none.nearest!.every(q => q.part !== 'frameOld150')).toBe(true);
  });
  it('a build lists the variants it swapped in and the sizes nothing meets, part kind by part kind', () => {
    catalogue([
      part('panelFixed', { info: { model: MODEL('a'), modelVersion: 1, modelFit: 'fixed' } }),
      part('panelFixed150', { info: { model: MODEL('b'), modelVersion: 1, modelFit: 'fixed' } }),
    ], [
      { part: 'panelFixed', kind: 'endPanel', w: 2.5, d: 120, h: 75 },
      { part: 'panelFixed150', kind: 'endPanel', w: 2.5, d: 150, h: 75 },
    ]);
    const c = standard('double', 4, { dims: { seatD: 75 }, components: { endPanel: 'panelFixed' } });
    const parts = assemblyToFree(c);
    expect(of(parts, 'endPanel').every(p => p.partId === 'panelFixed150' && p.d === 150)).toBe(true);
    expect(configChanges(c)).toEqual([expect.objectContaining({ kind: 'endPanel', from: 'panelFixed', to: 'panelFixed150', how: 'variant', count: 2 })]);
    const odd = standard('double', 4, { dims: { seatD: 70 }, components: { endPanel: 'panelFixed' } });
    const changes = configChanges(odd);
    expect(changes).toEqual([expect.objectContaining({ kind: 'endPanel', how: 'unresolved', count: 2 })]);
    expect(checkConfiguration(odd, undefined, changes).find(i => i.code === 'no-variant')?.level).toBe('error');
    // Its parts keep the component chosen, at the size asked: what is wrong is shown, not hidden.
    expect(of(assemblyToFree(odd), 'endPanel').every(p => p.partId === 'panelFixed' && p.d === 140)).toBe(true);
  });
});

describe('pricing', () => {
  it('a wider build costs more, priced part by part at its parts\' sizes', () => {
    const base = clusterCosting(standard('double', 4)), wide = clusterCosting(standard('double', 4, { dims: { seatW: 160 } }));
    expect(wide.price).toBeGreaterThan(base.price);
    const lines = clusterPartLines(standard('double', 4, { dims: { seatW: 160 } }));
    expect(lines.find(l => l.key.startsWith('tabletop@'))?.qty).toBe(4);
  });
  it('the same parameters price the same every time', () => {
    const c = standard('single', 3, { dims: { seatW: 140, seatD: 70 } });
    expect(clusterCosting(c)).toEqual(clusterCosting(JSON.parse(JSON.stringify(c))));
  });
});

describe('families, presets and checks', () => {
  const family: ProductFamily = {
    id: 'fam-test', name: 'Test family', status: 'active', version: 3,
    rules: {
      sides: ['double'], seats: { double: [2, 4, 6] },
      width: { min: 1200, max: 1800, step: 100 }, depth: { min: 600, max: 800 }, height: { min: 720, max: 780 },
      presets: [{ id: 'p1', name: '1200 × 600', width: 1200, depth: 600 }, { id: 'p2', name: '1600 × 750', width: 1600, depth: 750 }],
    },
  };
  it('a preset sets the tabletop size; dimensions that are a preset name it, others are custom', () => {
    const d = applyPreset(dimsOf(standard('double', 4)), family.rules.presets![1]);
    expect(d).toMatchObject({ seatW: 160, seatD: 75, height: 75 });
    expect(presetOf(d, family)?.id).toBe('p2');
    expect(presetOf({ ...d, seatW: 150 }, family)).toBeNull();
    const custom = checkConfiguration(standard('double', 4, { dims: { seatW: 150, seatD: 75 } }), family);
    expect(custom.find(i => i.code === 'custom')?.level).toBe('info');
  });
  it('outside the family\'s range is an error, off its steps a warning; sides and seats it does not offer are errors', () => {
    const issues = checkConfiguration(standard('single', 3, { dims: { seatW: 190 } }), family);
    expect(issues.find(i => i.code === 'out-of-range' && i.data.dim === 'width')?.level).toBe('error');
    expect(issues.find(i => i.code === 'sides-not-offered')?.level).toBe('error');
    expect(checkConfiguration(standard('double', 8), family).find(i => i.code === 'seats-not-offered')?.level).toBe('error');
    const step = checkConfiguration(standard('double', 4, { dims: { seatW: 125 } }), family);
    expect(step.find(i => i.code === 'off-step')?.level).toBe('warn');
  });
  it('beyond what any workstation is, family or not, is an error', () => {
    const issues = checkConfiguration(standard('double', 4, { dims: { seatW: 300 } }), undefined);
    expect(issues).toContainEqual(expect.objectContaining({ code: 'out-of-range', level: 'error', data: expect.objectContaining({ max: HARD_LIMITS.width.max }) }));
  });
  it('too little knee space beside the pedestal is a warning', () => {
    expect(checkConfiguration(standard('double', 4, { dims: { seatW: 100 } }), undefined).find(i => i.code === 'knee-space')?.level).toBe('warn');
  });
  it('a family changed since the configuration was saved, or archived, is said; the configuration is not changed', () => {
    const c = standard('double', 4, { config: { id: 'cfg-1', family: 'fam-test', familyVersion: 2 } });
    const copy = JSON.parse(JSON.stringify(c));
    expect(checkConfiguration(c, family).find(i => i.code === 'family-changed')).toBeTruthy();
    expect(checkConfiguration(c, { ...family, status: 'archived' }).find(i => i.code === 'family-archived')?.level).toBe('warn');
    expect(c).toEqual(copy);
  });
});

describe('saved configurations', () => {
  const record = { id: 'cfg-1', use: 'customer' as const, customer: 'Acme' };
  it('a saved design is drawn as saved while its parameters are unchanged, though the library changes after', () => {
    catalogue([part('topB', { info: { model: MODEL('a'), modelVersion: 1, modelFit: 'fixed' } })], [{ part: 'topB', kind: 'top', w: 160, d: 75, h: 2.5 }]);
    const c = standard('double', 4, { dims: { seatW: 160, seatD: 75 }, components: { top: 'topB' } });
    const saved = withSnapshot(c, record);
    expect(saved.config).toMatchObject(record);
    expect(saved.config!.snapshot!.parts.filter(p => p.kind === 'top').every(p => p.partId === 'topB' && p.partVersion === 1)).toBe(true);
    const price = clusterCosting(saved).price;
    // The component's model is replaced: the design keeps the version it was saved with, and its price.
    PARTS.topB.info = { ...PARTS.topB.info, modelVersion: 2 };
    const reopened = JSON.parse(JSON.stringify(saved));
    expect(assemblyToFree(reopened)).toEqual(saved.config!.snapshot!.parts);
    expect(clusterCosting(reopened).price).toBe(price);
    expect(snapshotStale(reopened)).toBe(true);           // said, not hidden
    // Its 1600 × 750 size taken out of the library: still drawn with the parts it was saved with (priced as the
    // catalogue prices them now, which the configurator shows against the price it was saved at).
    PIECES.top = PIECES.top.filter(q => q.part !== 'topB');
    expect(assemblyToFree(reopened)).toEqual(saved.config!.snapshot!.parts);
    // Changing a parameter lays it out afresh, from the library as it is now.
    const changed = { ...reopened, dims: { ...reopened.dims, seatW: 140 } };
    expect(of(assemblyToFree(changed), 'top').every(p => p.w === 140)).toBe(true);
    expect(snapshotStale(changed)).toBe(false);
  });
  it('a variation keeps the original unchanged', () => {
    const original = withSnapshot(standard('double', 4, { dims: { seatW: 140 } }), { id: 'cfg-a' });
    const copy = JSON.parse(JSON.stringify(original));
    const variation = withSnapshot({ ...original, dims: { seatW: 160 } }, { ...original.config!, id: 'cfg-b', basedOn: 'cfg-a' });
    expect(original).toEqual(copy);
    expect(variation.config).toMatchObject({ id: 'cfg-b', basedOn: 'cfg-a' });
    expect(of(assemblyToFree(variation), 'top').every(p => p.w === 160)).toBe(true);
    expect(of(assemblyToFree(original), 'top').every(p => p.w === 140)).toBe(true);
  });
  it('a plan with a parametric workstation opens; bad parameters are refused', () => {
    const project = (ws: object) => {
      currentProject.set(createDefaultProject());
      addWorkstation({ ...DEFAULT_WORKSTATION, ...ws } as never, { x: 400, y: 400 });
      const saved = JSON.parse(JSON.stringify(get(currentProject)));
      currentProject.set(null);
      return saved;
    };
    const good = withSnapshot(standard('double', 4, { dims: { seatW: 160, seatD: 75, height: 72, pedestal: 'left' }, components: { top: 'tabletop' } }), record);
    const read = readProject(project(good));
    const item = read.floors[0].furniture.find(f => f.workstation)!;
    expect(item.workstation).toMatchObject({ dims: good.dims, config: { id: 'cfg-1', use: 'customer' } });
    expect(item.width).toBeCloseTo(325, 5);
    expect(() => readProject(project({ ...good, dims: { seatW: 1600 } }))).toThrow(/seatW/);
    expect(() => readProject(project({ ...good, config: { family: 'x' } }))).toThrow(/config\.id/);
  });
  it('the spec names a tabletop size other than the sheet\'s', () => {
    expect(workstationSpec(standard('double', 4))).toBe('4 seat double-sided, glass');
    expect(workstationSpec(standard('double', 4, { dims: { seatW: 160, seatD: 75 } }))).toBe('4 seat double-sided, glass, 1600 × 750');
  });
});

describe('finishes on component models', () => {
  const mesh = (name: string, color = '#ffffff') => { const m = new THREE.MeshStandardMaterial({ color }); m.name = name; return new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m); };
  it('recolours only the materials named finishable, with a finish of their group, on copies', () => {
    catalogue([part('topF', { info: { model: MODEL('a'), modelVersion: 1, finishSlots: [{ material: 'Top', group: 'wood' }, { material: 'Rail', group: 'metal' }] } })], []);
    const root = new THREE.Group(), top = mesh('Top'), rail = mesh('Rail'), logo = mesh('Logo');
    root.add(top, rail, logo);
    const originals = [top.material, rail.material, logo.material];
    expect(applyFinish(root, { kind: 'top', partId: 'topF' }, { top: '#7a5236' })).toBe(1);        // walnut: a wood finish
    expect((top.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('7a5236');
    expect(top.material).not.toBe(originals[0]);
    expect((originals[0] as THREE.MeshStandardMaterial).color.getHexString()).toBe('ffffff');   // the template untouched
    expect(rail.material).toBe(originals[1]);                                                  // a metal slot takes no wood
    expect(logo.material).toBe(originals[2]);
    expect((top.material as THREE.Material).userData.finishClone).toBe(true);
  });
  it('a part with no chosen finish, or a component without finishable materials, keeps the model\'s own', () => {
    catalogue([part('topF', { info: { model: MODEL('a'), modelVersion: 1, finishSlots: [{ material: 'Top', group: 'wood' }] } }), part('topG', { info: { model: MODEL('b'), modelVersion: 1 } })], []);
    const root = new THREE.Group(), top = mesh('Top'); root.add(top);
    expect(applyFinish(root, { kind: 'top', partId: 'topF' }, {})).toBe(0);
    expect(applyFinish(root, { kind: 'top', partId: 'topG' }, { top: '#7a5236' })).toBe(0);
  });
  it('only finishes the person chose are passed to the models', () => {
    expect(chosenFinishes(standard('double', 4), {})).toEqual({});
    expect(chosenFinishes(standard('double', 4), { top: '#7a5236', frame: '#2b2b2b' })).toEqual({ top: '#7a5236', frame: '#2b2b2b' });
    // A screen colour that is not offered for the privacy chosen is not a finish chosen.
    expect(chosenFinishes(standard('double', 4, { privacy: 'glass' }), { screen: '#123456' })).toEqual({});
  });
});

describe('Parts mode: a resized top takes its attached parts along', () => {
  it('screens, modesty panels and trays take its new length; legs and end panels its new depth; all stay attached', () => {
    const prev = assemblyToFree(standard('single', 1));
    const top = of(prev, 'top')[0];
    const next = prev.map(p => p.id === top.id ? { ...p, w: 160, d: 75 } : p);
    const out = followTops(prev, next);
    const grown = out.find(p => p.id === top.id)!;
    expect(of(out, 'glass')[0].w).toBe(160);
    expect(of(out, 'modesty')[0].w).toBe(152);
    expect(of(out, 'wireTray')[0].w).toBe(152);
    expect(of(out, 'endPanel').every(p => p.d === 75)).toBe(true);
    // Each where the top's attachment point now is: the screen at the new back edge.
    expect(partBox(of(out, 'glass')[0]).y).toBeCloseTo(partBox(grown).y, 5);
    expect(of(out, 'endPanel').map(p => Math.abs(p.x)).every(x => Math.abs(x - (80 + 1.25)) < 0.01)).toBe(true);
    expect(checkAssembly(out, false).filter(i => i.level === 'error')).toEqual([]);
  });
  it('a move, or a part on its own, changes nothing else', () => {
    const prev = assemblyToFree(standard('double', 2));
    const moved = prev.map((p, i) => i === 0 ? { ...p, x: p.x + 10 } : p);
    expect(followTops(prev, moved)).toBe(moved);
  });
});

describe('configuration checks together', () => {
  it('a size no component meets is an error with the components that do meet it; a saved design is checked as saved', () => {
    catalogue([
      part('topFixed', { info: { model: MODEL('a'), modelVersion: 1, modelFit: 'fixed' } }),
      part('topScale', { info: { model: MODEL('b'), modelVersion: 1, modelFit: 'stretch' } }),
    ], [{ part: 'topFixed', kind: 'top', w: 120, d: 60, h: 2.5 }, { part: 'topScale', kind: 'top', w: 120, d: 60, h: 2.5 }]);
    const c = standard('double', 4, { dims: { seatW: 160 }, components: { top: 'topFixed' } });
    const issues = buildIssues(c, undefined);
    expect(hasErrors(issues)).toBe(true);
    expect(componentsFor('top', { w: 160, d: 60, h: 2.5 }, 'topFixed')).toEqual(expect.arrayContaining(['tabletop', 'topScale']));
    // Saved as a 1600 tabletop of topScale; then topScale's model is replaced and it may no longer be scaled:
    // still as saved, no error, the change said.
    const saved = withSnapshot({ ...c, components: { top: 'topScale' } }, { id: 'cfg-x' });
    expect(hasErrors(buildIssues(saved, undefined))).toBe(false);
    PARTS.topScale.info = { ...PARTS.topScale.info, modelVersion: 2, modelFit: 'fixed' };
    const after = buildIssues(JSON.parse(JSON.stringify(saved)), undefined);
    expect(hasErrors(after)).toBe(false);
    expect(after.some(i => i.code === 'stale')).toBe(true);
  });
  it('an older standard design has nothing to fix', () => {
    expect(buildIssues(standard('double', 4), undefined).filter(i => i.level !== 'info')).toEqual([]);
    expect(buildIssues(standard('single', 3), undefined).filter(i => i.level !== 'info')).toEqual([]);
  });
});

describe('work-surface height with the cost sheet\'s own parts', () => {
  it('end panels and legs are made to the height; other parts keep theirs; nothing to fix', () => {
    for (const height of [72, 74, 76]) {
      const c = standard('double', 4, { dims: { height, seatW: 140, seatD: 70 } });
      const parts = assemblyToFree(c);
      expect(of(parts, 'endPanel').every(p => p.h === height)).toBe(true);
      expect(of(parts, 'b1Leg').every(p => p.h === height - 2.5)).toBe(true);
      expect(configChanges(c)).toEqual([]);
      expect(buildIssues(c, undefined).filter(i => i.level === 'error')).toEqual([]);
    }
  });
});

describe('one message for one problem', () => {
  it('a pedestal too tall for a low top is reported once', () => {
    catalogue([part('pedestal', { kind: 'uncosted', priceDouble: null, priceSingle: null })], [{ part: 'pedestal', kind: 'pedestal', w: 45, d: 45, h: 65 }]);
    const issues = buildIssues(standard('double', 2, { dims: { height: 65 } }), undefined);
    expect(issues.filter(i => i.code === 'pedestal-clearance' || (i.code === 'assembly' && i.data.code === 'too-tall')).length).toBe(1);
  });
});
