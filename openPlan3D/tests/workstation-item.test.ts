import { afterEach, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
  activeFloor, addWorkstation, addWorkstationChairSpots, convertToWorkstations, createDefaultProject, currentProject,
  setWorkstationBuild, undo,
} from '$lib/stores/project';
import { readProject } from '$lib/utils/projectValidation';
import { getFurnitureSize, isProduct } from '$lib/utils/furnitureCatalog';
import type { FurnitureItem } from '$lib/models/types';
import {
  DEFAULT_WORKSTATION, chairPlaces, configForArea, deskClusters, projectRequirements, requirementsCsv, workstationOrders,
  workstationSize, type WorkstationConfig,
} from '$lib/workstation/workstationItem';
import { clusterCosting } from '$lib/workstation/workstationBom';

afterEach(() => currentProject.set(null));

const build = (changes: Partial<WorkstationConfig> = {}): WorkstationConfig => ({ ...DEFAULT_WORKSTATION, ...changes });
const desk = (id: string, x: number, y: number, rotation = 0, width = 120, depth = 60): FurnitureItem =>
  ({ id, catalogId: 'table_spot', position: { x, y }, rotation, scale: { x: 1, y: 1, z: 1 }, width, depth });
function freshPlan(furniture: FurnitureItem[] = []) {
  const project = createDefaultProject();
  project.floors[0].furniture = furniture;
  currentProject.set(project);
}
const furniture = () => get(activeFloor)!.furniture;

it('sizes a cluster from its build: 1200 × 600 seats, end panels, screen above the top', () => {
  expect(workstationSize(build({ sides: 'double', seats: 8 }))).toEqual({ width: 485, depth: 120, height: 110 });
  expect(workstationSize(build({ sides: 'single', seats: 3 }))).toEqual({ width: 365, depth: 60, height: 105 });
  expect(isProduct('workstation_b1')).toBe(true);
});

it('puts a chair at every seat facing the top, in the plan\'s frame', () => {
  const places = chairPlaces({ position: { x: 1000, y: 500 }, rotation: 0 }, build({ sides: 'double', seats: 4 }));
  expect(places).toEqual([
    { position: { x: 940, y: 595 }, rotation: 180 }, { position: { x: 940, y: 405 }, rotation: 0 },
    { position: { x: 1060, y: 595 }, rotation: 180 }, { position: { x: 1060, y: 405 }, rotation: 0 },
  ]);
  // Turned a quarter: the front row is to the left (-x) of the cluster.
  const turned = chairPlaces({ position: { x: 0, y: 0 }, rotation: 90 }, build({ sides: 'single', seats: 1 }));
  expect(turned).toEqual([{ position: { x: -65, y: 0 }, rotation: 270 }]);
});

it('fits a build to a drawn desk area', () => {
  expect(configForArea(480, 120)).toMatchObject({ sides: 'double', seats: 8 });
  expect(configForArea(350, 60)).toMatchObject({ sides: 'single', seats: 3 });
  expect(configForArea(2000, 60)).toMatchObject({ sides: 'single', seats: 8 });       // capped at the largest
  expect(configForArea(100, 140, { privacy: 'fabric' })).toMatchObject({ sides: 'double', seats: 2, privacy: 'fabric' });
});

it('groups touching desks into rows, and cuts a long row into clusters', () => {
  const size = (fi: FurnitureItem) => getFurnitureSize(fi);
  // Two back-to-back rows of three desks, and a desk on its own 3 m away.
  const desks = [0, 120, 240].flatMap(x => [desk(`a${x}`, x, 0), desk(`b${x}`, x, 60)]).concat(desk('alone', 0, 400));
  const rows = deskClusters(desks, size).map(group => group.map(d => d.id).sort());
  expect(rows).toEqual([['a0', 'a120', 'a240', 'b0', 'b120', 'b240'], ['alone']]);
  // Twelve desks in a line: 8 + 4.
  const line = Array.from({ length: 12 }, (_, i) => desk(`d${i}`, i * 120, 0));
  expect(deskClusters(line, size).map(g => g.length)).toEqual([8, 4]);
});

it('places, rebuilds and undoes a workstation; its size follows the build', () => {
  freshPlan();
  const id = addWorkstation(build({ sides: 'double', seats: 4 }), { x: 300, y: 200 }, 90);
  let item = furniture().find(f => f.id === id)!;
  expect(item).toMatchObject({ catalogId: 'workstation_b1', rotation: 90, width: 245, depth: 120, workstation: { seats: 4 } });
  setWorkstationBuild([id], build({ sides: 'single', seats: 6, pedestal: false }));
  item = furniture().find(f => f.id === id)!;
  expect(item).toMatchObject({ width: 725, depth: 60, height: 105, workstation: { sides: 'single', seats: 6, pedestal: false } });
  undo();
  expect(furniture().find(f => f.id === id)!.workstation).toMatchObject({ sides: 'double', seats: 4 });
  // A saved plan keeps the build, and a broken one is refused.
  const saved = readProject(JSON.parse(JSON.stringify(get(currentProject))));
  expect(saved.floors[0].furniture[0].workstation).toEqual(build({ sides: 'double', seats: 4 }));
  const broken = JSON.parse(JSON.stringify(get(currentProject)));
  broken.floors[0].furniture[0].workstation.seats = 5;
  expect(() => readProject(broken)).toThrow(/seats/);
});

it('turns rows of desks into workstations in one step', () => {
  freshPlan([...[0, 120, 240, 360].flatMap(x => [desk(`a${x}`, x, 0), desk(`b${x}`, x, 60)]), desk('row2', 0, 400), desk('row2b', 120, 400),
    { id: 'chair', catalogId: 'office_chair', position: { x: 0, y: -60 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } }]);
  const ids = convertToWorkstations(furniture().filter(f => f.catalogId === 'table_spot').map(f => f.id));
  expect(ids).toHaveLength(2);
  const made = furniture().filter(f => f.catalogId === 'workstation_b1');
  expect(made.map(f => [f.workstation!.sides, f.workstation!.seats, f.position])).toEqual([
    ['double', 8, { x: 180, y: 30 }], ['single', 2, { x: 60, y: 400 }],
  ]);
  expect(furniture().filter(f => f.catalogId === 'table_spot')).toHaveLength(0);
  expect(furniture().some(f => f.id === 'chair')).toBe(true);
  undo();
  expect(furniture().filter(f => f.catalogId === 'table_spot')).toHaveLength(10);
});

it('adds chair spots at seats that have no chair yet', () => {
  freshPlan([{ id: 'chair', catalogId: 'office_chair', position: { x: -60, y: 95 }, rotation: 180, scale: { x: 1, y: 1, z: 1 } }]);
  const id = addWorkstation(build({ sides: 'double', seats: 4 }), { x: 0, y: 0 });
  expect(addWorkstationChairSpots(id)).toBe(3);
  expect(addWorkstationChairSpots(id)).toBe(0);
  expect(furniture().filter(f => f.catalogId === 'chair_spot').map(f => f.rotation).sort()).toEqual([0, 0, 180]);
});

it('lists what the plan\'s workstations need, priced as the BOM prices them', () => {
  freshPlan();
  const four = build({ sides: 'double', seats: 4 });
  addWorkstation(four, { x: 0, y: 0 }); addWorkstation(four, { x: 0, y: 300 });
  addWorkstation(build({ sides: 'single', seats: 2, pedestal: false }), { x: 0, y: 600 });
  const project = get(currentProject);
  expect(workstationOrders(project).map(o => [o.config.seats, o.qty])).toEqual([[4, 2], [2, 1]]);
  const req = projectRequirements(project);
  expect(req.pedestals).toBe(8);
  expect(req.products.find(p => p.name.includes('4 seat'))).toMatchObject({ qty: 2, unitPrice: clusterCosting(four).price });
  expect(req.parts.find(p => p.part.id === 'tabletop')!.qty).toBe(10);
  const csv = requirementsCsv(req, 'Test plan');
  expect(csv).toContain('Requirements: Test plan');
  expect(csv).toContain('Finished products (quoted)');
  expect(csv).toContain('"Tabletop, 25 mm OSL",1200 × 600,made,10,');
  expect(csv).toContain('Materials (for the parts made in-house, and pedestals)');
});

it('places a group of workstations in rows, kept as one group, in one undo step', async () => {
  const { addWorkstations, setWorkstationPartColor } = await import('$lib/stores/project');
  const { arrayPositions } = await import('$lib/workstation/workstationItem');
  freshPlan();
  const four = build({ sides: 'double', seats: 4, name: 'B1 four' });
  const at = arrayPositions(four, { rows: 2, cols: 3, gapAlong: 100, gapAcross: 150 }, { x: 0, y: 0 }, 0);
  expect(at).toEqual([
    { x: -345, y: -135 }, { x: 0, y: -135 }, { x: 345, y: -135 },
    { x: -345, y: 135 }, { x: 0, y: 135 }, { x: 345, y: 135 },
  ]);
  // Turned a quarter, rows run down the plan.
  expect(arrayPositions(four, { rows: 1, cols: 2, gapAlong: 100, gapAcross: 150 }, { x: 0, y: 0 }, 90)).toEqual([{ x: 0, y: -172.5 }, { x: 0, y: 172.5 }]);
  const ids = addWorkstations(four, at, 0, { top: '#7a5236' });
  expect(furniture()).toHaveLength(6);
  expect(get(activeFloor)!.groups).toEqual([{ id: expect.any(String), elementIds: ids }]);
  expect(furniture()[0]).toMatchObject({ partColors: { top: '#7a5236' }, workstation: { name: 'B1 four' } });
  // A part colour for some of them; the others and their other parts keep theirs.
  setWorkstationPartColor(ids.slice(0, 2), 'screen', '#9aa5ab');
  expect(furniture().map(f => f.partColors)).toEqual([
    { top: '#7a5236', screen: '#9aa5ab' }, { top: '#7a5236', screen: '#9aa5ab' }, ...Array(4).fill({ top: '#7a5236' }),
  ]);
  undo();
  expect(furniture()[0].partColors).toEqual({ top: '#7a5236' });
  undo();
  expect(furniture()).toHaveLength(0);
});

it('works out each part\'s colour, the screen following glass or fabric', async () => {
  const { workstationColors } = await import('$lib/workstation/workstationItem');
  expect(workstationColors(build({ privacy: 'glass' }))).toEqual({ top: '#c9a77c', panel: '#e6e1d8', frame: '#b8bcc2', pedestal: '#e6e1d8', screen: '#cfe6f2' });
  expect(workstationColors(build({ privacy: 'fabric' }), { screen: '#a8423a', frame: '#2f3236' }, '#ecebe6'))
    .toMatchObject({ top: '#ecebe6', screen: '#a8423a', frame: '#2f3236' });
  // A glass tint on a fabric screen falls back to the fabric default.
  expect(workstationColors(build({ privacy: 'fabric' }), { screen: '#9aa5ab' }).screen).toBe('#5f7f8f');
});

it('keeps finished workstation products by name', async () => {
  const { saveWorkstationProduct, removeWorkstationProduct, workstationProducts } = await import('$lib/workstation/workstationLibrary');
  workstationProducts.set([]);
  const a = saveWorkstationProduct(build({ seats: 8 }), '  Team pod ', { top: '#7a5236' });
  expect(a.build).toMatchObject({ name: 'Team pod', seats: 8 });
  // Same name: replaced, same id.
  const b = saveWorkstationProduct(build({ seats: 6 }), 'team pod');
  expect(get(workstationProducts)).toEqual([{ id: a.id, build: expect.objectContaining({ name: 'team pod', seats: 6 }), partColors: {} }]);
  saveWorkstationProduct(build(), 'Other');
  removeWorkstationProduct(b.id);
  expect(get(workstationProducts).map(p => p.build.name)).toEqual(['Other']);
  workstationProducts.set([]);
});

it('edits a finished product in place: renamed under its id, never onto another product', async () => {
  const { saveWorkstationProduct, removeWorkstationProduct, workstationProducts, editingProduct, NameTakenError } = await import('$lib/workstation/workstationLibrary');
  workstationProducts.set([]);
  const a = saveWorkstationProduct(build({ seats: 4 }), 'Pod A');
  const other = saveWorkstationProduct(build(), 'Pod B');
  // Edited and renamed: the same product, not a second one.
  const edited = saveWorkstationProduct(build({ seats: 6 }), 'Pod A wide', { top: '#7a5236' }, a.id);
  expect(edited.id).toBe(a.id);
  expect(get(workstationProducts).map(p => [p.id, p.build.name, p.build.seats])).toEqual([[a.id, 'Pod A wide', 6], [other.id, 'Pod B', 4]]);
  // A name another product has is refused, and nothing changes.
  expect(() => saveWorkstationProduct(build({ seats: 8 }), 'pod b', {}, a.id)).toThrow(NameTakenError);
  expect(get(workstationProducts)).toHaveLength(2);
  // Without an id (save as new) a new name makes a new product.
  expect(saveWorkstationProduct(build(), 'Pod C').id).not.toBe(a.id);
  // Removing the product being edited stops the edit.
  editingProduct.set({ id: a.id, name: 'Pod A wide' });
  removeWorkstationProduct(a.id);
  expect(get(editingProduct)).toBeNull();
  workstationProducts.set([]);
});

it('saves an assembled workstation and refuses a part in a made-up slot', () => {
  freshPlan();
  addWorkstation(build({ assembly: [{ kind: 'top', slot: 'top:f:0' }, { kind: 'glass', slot: 'spine:1' }] }), { x: 0, y: 0 });
  const saved = readProject(JSON.parse(JSON.stringify(get(currentProject))));
  expect(saved.floors[0].furniture[0].workstation!.assembly).toEqual([{ kind: 'top', slot: 'top:f:0' }, { kind: 'glass', slot: 'spine:1' }]);
  const broken = JSON.parse(JSON.stringify(get(currentProject)));
  broken.floors[0].furniture[0].workstation.assembly[0].slot = 'roof:9';
  expect(() => readProject(broken)).toThrow(/slot/);
  // Seats (and chair spots) only where tops are fitted.
  expect(chairPlaces({ position: { x: 0, y: 0 }, rotation: 0 }, saved.floors[0].furniture[0].workstation!)).toHaveLength(1);
});

it('fills every table of a kind with a workstation product, seats towards the chairs', async () => {
  const { swapTablesForWorkstation } = await import('$lib/stores/project');
  const chair = (id: string, x: number, y: number): FurnitureItem => ({ id, catalogId: 'chair_spot', position: { x, y }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, width: 50, depth: 50 });
  // Two table spots with their chair in front (below), one with its chair behind (above), and a desk.
  freshPlan([desk('t1', 0, 0), chair('c1', 0, 70), desk('t2', 300, 0), chair('c2', 300, 70), desk('t3', 600, 0), chair('c3', 600, -70),
    { id: 'd', catalogId: 'desk', position: { x: 0, y: 400 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } }]);
  const one = build({ sides: 'single', seats: 1, name: 'B11', assembly: [{ kind: 'top', slot: 'top:f:0' }, { kind: 'glass', slot: 'spine:0' }] });
  expect(swapTablesForWorkstation('t1', one, { top: '#7a5236' }, true)).toBe(3);
  const ws = furniture().filter(f => f.catalogId === 'workstation_b1');
  expect(ws.map(f => [f.id, f.rotation, f.position])).toEqual([['t1', 0, { x: 0, y: 0 }], ['t2', 0, { x: 300, y: 0 }], ['t3', 180, { x: 600, y: 0 }]]);
  expect(ws[0]).toMatchObject({ width: 125, depth: 60, partColors: { top: '#7a5236' }, workstation: { name: 'B11' } });
  expect(furniture().find(f => f.id === 'd')!.catalogId).toBe('desk');           // another kind: untouched
  // Those workstations, swapped again for another product: all of that build.
  expect(swapTablesForWorkstation('t2', build({ sides: 'double', seats: 2 }), {}, true)).toBe(3);
  undo(); undo();
  expect(furniture().filter(f => f.catalogId === 'table_spot')).toHaveLength(3);
  expect(swapTablesForWorkstation('t2', one, {}, false)).toBe(1);
});

it('sends only designs saved in this browser before the database, never its old copy of a database product', async () => {
  const { onlyInThisBrowser } = await import('$lib/workstation/workstationLibrary');
  const build = (name: string) => ({ name, sides: 'single', seats: 4, pedestal: true, privacy: 'none', wireTray: false, flipbox: false, namePlate: false }) as never;
  const product = (id: string, name: string) => ({ id, build: build(name), partColors: {} });
  const remote = [product('wsp-2d0290a60e0e', 'B1 6-seat double'), product('wsp-4cc7b0c1cc73', 'B1 4-seat single')];
  const local = [
    product('wsp-2d0290a60e0e', 'B1 6-seat double, glass'),    // renamed in the database since: its version stands
    product('wsp-dd1135f2ced5', 'B1 0-seat single, glass'),     // gone from the database's list: not sent back
    product('wsp-mxq1abc-x1y2', 'B1 4-seat single'),            // same name as a database product: already there
    product('wsp-mxq1abd-z9z9', 'Made here offline'),           // only here: added to the database
  ];
  expect(onlyInThisBrowser(local, remote).map(p => p.id)).toEqual(['wsp-mxq1abd-z9z9']);
});
