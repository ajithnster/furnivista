/**
 * Linear workstation, B1 leg: catalogue and bill of materials, taken as specified from
 * "Modular Furniture BOQ.xlsx" (sheets B1 WS, B1 Count, Pedestal). Three levels:
 *   materials (boards, metal, fabric, edge banding, small hardware; rates as in the sheet)
 *   → parts (tabletop, legs, panels, … : made from a recipe of materials + labour, or bought in)
 *   → finished products (a workstation cluster; a mobile pedestal), the only things quoted.
 * A cluster's part counts follow the sheet's B1 Count rules, including its irregular ones (mast
 * covers, scallop cuts, the 1-seat single's mid leg), and parts are costed at the prices the sheet
 * lists (where a listed price differs from its own breakdown, the listed price is used; the breakdown
 * still gives the materials). Seat size: 1200 × 600 only, as in the sheet; a part laid out freely and
 * stretched is priced from its standard piece in proportion to its size.
 *
 * Self-contained (no imports), so tools can run it with Node directly.
 */

export type Unit = 'sqft' | 'm' | 'kg' | 'pcs';
export interface Material { id: string; name: string; unit: Unit; rate: number }

/** Rates (₹ per unit) from the sheet's rate tables. */
export const MATERIALS: Record<string, Material> = Object.fromEntries(([
  ['board25osl', '25 mm OSL board (E2)', 'sqft', 55],
  ['board25bsl', '25 mm BSL board (E2)', 'sqft', 60],
  ['board25plain', '25 mm plain board (E2)', 'sqft', 43],
  ['board18osl', '18 mm OSL board (E2)', 'sqft', 45],
  ['board18bsl', '18 mm BSL board (E2)', 'sqft', 47],
  ['board18plain', '18 mm plain board (E2)', 'sqft', 31],
  ['board9osl', '9 mm OSL board (E2)', 'sqft', 32],
  ['board5osl', '5.5 mm OSL MDF', 'sqft', 32],
  ['edgeBand', 'Edge banding', 'm', 38],
  ['fabric', 'Fabric', 'm', 350],
  ['aluminium', 'Aluminium (B1 leg)', 'kg', 350],
  ['ms', 'MS, powder coated', 'kg', 150],
  ['clamp', 'Clamp', 'pcs', 90],
  ['leveller', 'Leveller', 'pcs', 15],
  ['legCap', 'Leg cap', 'pcs', 35],
  ['flat', 'Flat', 'pcs', 10],
  ['slide125', 'Drawer slide 125 mm (normal)', 'pcs', 306],
  ['handle', 'Handle', 'pcs', 40],
  ['lockPedestal', 'Lock (pedestal)', 'pcs', 165],
  ['castor', 'Castor', 'pcs', 125],
  ['cushionTop', 'Cushion top', 'pcs', 850],
] as const).map(([id, name, unit, rate]) => [id, { id, name, unit, rate }]));

/** One material in a part. `rate` overrides the material's rate where the sheet costs it differently
 *  (the accessory rail's MS at ₹120/kg; pedestal boards priced per m², here per sq ft). */
export interface RecipeLine { material: string; qty: number; rate?: number }
export interface Part {
  id: string; name: string; size?: string;
  /** made: from `recipe` + `labour` (+ `other` ₹); bought: bought in whole; uncosted: counted by the
   *  sheet but not priced in it (the cost sheet's per-seat "Hardware" line may cover it). */
  kind: 'made' | 'bought' | 'uncosted';
  recipe?: RecipeLine[]; labour?: number; other?: number;
  /** From the catalogue service: the Parts Library's description (Phase 4) and whether it is offered. */
  info?: PartInfo; status?: 'active' | 'archived';
}

/** What the workstation needs of a component's description: its SKU, its 3D model (versioned) and how it
 *  fits an assembly. The full description is componentQuery's ComponentInfo. */
export interface PartModel { hash: string; filename: string; bytes: number; width?: number; depth?: number; height?: number }
export interface PartInfo {
  sku?: string;
  /** Step 2B.1: Rockworth's official SKU (mapped onto the internal sku when known; both unique), the manufacturer's own
   *  code (not unique), and whether its physical dimensions are confirmed for manufacturing, with the reason. */
  officialSku?: string; manufacturerSku?: string; dimensionStatus?: 'verified' | 'pending'; dimensionNote?: string;
  model?: PartModel; modelVersion?: number; modelHistory?: (PartModel & { version: number; replacedAt: number })[];
  /** How its model may be sized in an assembly: fixed (its own size only), uniform (scaled, proportions kept),
   *  stretch (along the sizes its kind stretches); and a turn for a model drawn facing another way. */
  modelFit?: 'fixed' | 'uniform' | 'stretch'; modelTurn?: 90 | 180 | 270;
  connection?: Connection; mounting?: Mounting; fitsWith?: string[];
  /** Phase 6: how it meets another size in a parametric workstation (workstationParams resizeStrategy): generated
   *  at the size (parametric), scaled within scaleRange (a ratio of its own size per axis), or only as a variant
   *  of that size. Unset: from its model (none: parametric; fixed: variants; uniform or stretch: scale). */
  resize?: 'parametric' | 'scale' | 'variants'; scaleRange?: [number, number];
  /** Phase 6: the materials of its 3D model a finish may recolour (model material names, each with the finish
   *  group it takes: wood, solid, metal, glass, fabric). None: its model keeps its own finish. */
  finishSlots?: FinishSlot[];
  /** Phase 7 (Parts Library, Sizes): the sizes a component made to size or scaled may change (unset: its kind's), the
   *  least and most each may be (cm; unset: its kind's limits), and other components offered as its variants first. */
  scaleAxes?: ('w' | 'd' | 'h')[]; sizeLimits?: Partial<Record<'w' | 'd' | 'h', [number, number]>>; variants?: string[];
  /** Phase 7: what it is in a manufacturing bill of materials (a physical component, visual only or a process such as a
   *  machining operation) and the unit it is counted in. Unset: the cost sheet's (BOM_DEFAULTS), else component, pcs. */
  bomRole?: BomRole; uom?: Uom;
}
/** A material of a component's 3D model that takes a finish: the group of finishes it takes, the finishes (colours)
 *  the manufacturer offers on it (unset: any of the group) and the one it comes in (unset: the model's own). */
export interface FinishSlot { material: string; group: FinishSlotGroup; options?: string[]; default?: string }
export type BomRole = 'component' | 'visual' | 'process';
export type Uom = 'pcs' | 'set' | 'pair' | 'm' | 'sqm' | 'kg';
/** How the cost sheet's own lines go into a bill of materials, where not a physical component counted in pieces
 *  (scallop cutting is an operation on the tabletop; hardware is a kit per seat). A component's info overrides it. */
export const BOM_DEFAULTS: Record<string, { role?: BomRole; uom?: Uom }> = { scallopCut: { role: 'process' }, hardware: { uom: 'set' } };
export const bomRole = (id: string): BomRole => PARTS[id]?.info?.bomRole ?? BOM_DEFAULTS[id]?.role ?? 'component';
export const bomUom = (id: string): Uom => PARTS[id]?.info?.uom ?? BOM_DEFAULTS[id]?.uom ?? 'pcs';
export type FinishSlotGroup = 'wood' | 'solid' | 'metal' | 'glass' | 'fabric';
export type Connection = 'bolt' | 'clamp' | 'bracket' | 'cutout' | 'clip' | 'freestanding';
export type Mounting = 'floor' | 'on-frame' | 'top-edge' | 'under-top' | 'in-top' | 'on-screen';
export const partInfo = (id: string | undefined): PartInfo | undefined => id ? PARTS[id]?.info : undefined;

/** A placed part's identity, as of now: the component, its current 3D model version (when it has a model)
 *  and its SKU. Placing, replacing and standard builds take it; a saved design keeps what it was saved with. */
export function componentIdentity(partId: string): Pick<FreePart, 'partId' | 'partVersion' | 'sku'> {
  const info = partInfo(partId);
  return { partId, ...(info?.model && info.modelVersion ? { partVersion: info.modelVersion } : {}), ...(info?.sku ? { sku: info.sku } : {}) };
}

const SQM = 10.7639;                                   // sq ft per m²
const perSqm = (sqm: number, ratePerSqm: number) => ({ qty: sqm * SQM, rate: ratePerSqm / SQM });

export const PARTS: Record<string, Part> = Object.fromEntries(([
  // Made (B1 WS breakdowns). Board quantities: a 48 sq ft sheet ÷ pieces per sheet.
  { id: 'tabletop', name: 'Tabletop, 25 mm OSL', size: '1200 × 600', kind: 'made',
    recipe: [{ material: 'board25osl', qty: 48 / 6 }, { material: 'edgeBand', qty: 3.6 }], labour: 150 },
  { id: 'b1LegDouble', name: 'B1 leg double (2 aluminium legs with levellers)', kind: 'made',
    recipe: [{ material: 'aluminium', qty: 2 * 0.715 * 1.4 }, { material: 'leveller', qty: 2 }] },
  { id: 'endPanel1200', name: 'End hanging panel, 18 mm, fabric', size: '1200 × 750', kind: 'made',
    recipe: [{ material: 'board18plain', qty: 48 / 4 }, { material: 'fabric', qty: 1.6 }, { material: 'clamp', qty: 2 }], labour: 120 },
  { id: 'endPanel600', name: 'End hanging panel, 18 mm, fabric', size: '600 × 750', kind: 'made',
    recipe: [{ material: 'board18plain', qty: 48 / 8 }, { material: 'fabric', qty: 0.8 }, { material: 'clamp', qty: 2 }], labour: 140 },
  { id: 'midLegDouble', name: '25 × 50 MS mid leg with fabric cover (double)', kind: 'made',
    recipe: [{ material: 'ms', qty: (600 * 2 / 1000) * 0.2 * 2 * 7.85 + (675 * 2 / 1000) * 0.15 * 1.6 * 7.85 },
      { material: 'legCap', qty: 2 }, { material: 'flat', qty: 8 }, { material: 'leveller', qty: 2 }] },
  { id: 'midLegSingle', name: '25 × 50 MS mid leg with fabric cover (single)', kind: 'made',
    recipe: [{ material: 'ms', qty: (600 / 1000) * 0.2 * 2 * 7.85 + (675 * 2 / 1000) * 0.15 * 1.6 * 7.85 },
      { material: 'legCap', qty: 2 }, { material: 'flat', qty: 8 }, { material: 'leveller', qty: 2 }] },
  { id: 'woodSupport', name: 'MS wood support, 18 mm OSL', size: '1200 × 200', kind: 'made',
    recipe: [{ material: 'board18osl', qty: 48 / 18 }, { material: 'edgeBand', qty: 2.8 }], labour: 60 },
  { id: 'accRail', name: 'Accessory rail', kind: 'made',
    recipe: [{ material: 'ms', qty: 0.02 * 1.2 * 2 * 7.85, rate: 120 }], other: 100 },
  // Bought in
  { id: 'glass350', name: '8 mm lacquered glass privacy panel', size: '1050 × 350', kind: 'bought' },
  { id: 'glass300', name: '8 mm lacquered glass privacy panel', size: '1050 × 300', kind: 'bought' },
  { id: 'wireTrayDouble', name: 'MS wire tray, double', size: '1200', kind: 'bought' },
  { id: 'wireTraySingle', name: 'MS wire tray, single', size: '1200', kind: 'bought' },
  { id: 'modestyDouble', name: 'MS mid modesty, double', size: '1050 × 350', kind: 'bought' },
  { id: 'modestySingle', name: 'MS mid modesty, single', size: '1050 × 450', kind: 'bought' },
  { id: 'endClamp', name: 'End clamp for wire tray hanging', kind: 'bought' },
  { id: 'flipbox', name: 'Flipbox', kind: 'bought' },
  { id: 'grommetCap', name: 'Grommet cap', kind: 'bought' },
  { id: 'namePlate', name: 'Name plate', kind: 'bought' },
  { id: 'hardware', name: 'Hardware (per seat)', kind: 'bought' },
  // Counted in B1 Count, not priced in B1 WS
  { id: 'mastCover', name: 'MS mast cover', kind: 'uncosted' },
  { id: 'endModesty', name: 'MS end modesty', kind: 'uncosted' },
  { id: 'tieBar', name: 'MS tie bar', kind: 'uncosted' },
  { id: 'scallopCut', name: 'Scallop cutting', kind: 'uncosted' },
  { id: 'glassHolder', name: 'Glass holder', kind: 'uncosted' },
  { id: 'grommetVertebrae', name: 'Grommet / vertebrae', kind: 'uncosted' },
  { id: 'fabricPrivacy', name: 'Fabric privacy panel', kind: 'uncosted' },
] satisfies Part[]).map(part => [part.id, part]));

/** What a made part's recipe costs (materials + labour + other). */
export function recipeCost(part: Part): number {
  return (part.recipe ?? []).reduce((sum, line) => sum + line.qty * (line.rate ?? MATERIALS[line.material].rate), 0)
    + (part.labour ?? 0) + (part.other ?? 0);
}

// ---------------------------------------------------------------------------------------------
// Workstation cluster
// ---------------------------------------------------------------------------------------------

export type Sides = 'double' | 'single';
export interface WorkstationOptions {
  pedestal: boolean; privacy: 'glass' | 'fabric'; wireTray: boolean; flipbox: boolean; namePlate: boolean;
}
export interface WorkstationConfig extends WorkstationOptions {
  sides: Sides; seats: number; /** finished product's name */ name?: string;
  /** Assembled part by part (the designer's Parts mode): these parts and no others, in the frame that
   *  sides × seats sets out. Without it the cluster is the sheet's standard build with its options. */
  assembly?: AssemblyPart[];
  /** Laid out freely in the designer: these parts where they were put, at their own sizes. `sides` then
   *  says whether tops face both ways and `seats` counts the tops. Takes over from `assembly`. */
  parts?: FreePart[];
  /** Phase 6, a standard build's parameters (cm; workstationParams WorkstationDims): tabletop width and depth per
   *  seat, work-surface height, divider height above it, the pedestal's side. Unset: the cost sheet's sizes. */
  dims?: { seatW?: number; seatD?: number; height?: number; screenH?: number; pedestal?: 'right' | 'left' };
  /** Phase 6: the component a standard build uses for a kind of part, where not the cost sheet's. */
  components?: Partial<Record<PartKind, string>>;
  /** Phase 6: this configuration's identity: its id (kept by saving, new for a variation), the product family and
   *  that family's version it was configured against, the preset it was made from, the configuration it was
   *  cloned from, and whether it is an approved catalogue product or a customer's design. */
  config?: WorkstationConfigRecord;
}
export interface WorkstationConfigRecord {
  id: string; family?: string; familyVersion?: number; preset?: string; basedOn?: string;
  /** standard: offered in the catalogue as it is; customer: one customer's design (never offered to others). */
  use?: 'standard' | 'customer'; customer?: string;
  /** Phase 7: the customer's project or order reference (customer designs). */
  project?: string;
  /** The parts as saved (sizes, components and their model versions), and the parameters they were laid out from
   *  (snapshotKey): while the build's parameters are these, it is drawn as saved, so a later change in the Parts
   *  Library or its family does not alter a saved design. Changing a parameter lays it out afresh. */
  snapshot?: { of: string; parts: FreePart[] };
  /** Its price when saved (the catalogue's prices then), shown beside today's where they differ. */
  priced?: { price: number; at: number };
}
/** What a standard build's layout follows from (sides, seats, options, assembly, parameters, components). */
export const snapshotKey = (c: WorkstationConfig) =>
  JSON.stringify([c.sides, c.seats, c.pedestal, c.privacy, c.wireTray, c.flipbox, c.namePlate, c.assembly ?? null, c.dims ?? null, c.components ?? null]);

/** A part put down freely: centre (x, y) in cm from the piece's centre (+y: the front row's side), its
 *  size in its own frame (w along it, d across it, h tall) and a quarter turn (its front faces +y at 0). */
export interface FreePart {
  id: string; kind: PartKind; x: number; y: number; w: number; d: number; h: number; rot: 0 | 90 | 180 | 270;
  /** The component (catalogue part) it is, that component's 3D model version and SKU when it was placed or
   *  last replaced (Phase 4/5). Kept through moves, turns and copies; older designs have none. Costing takes
   *  the size (pieceOf), and the component where two components share a size. */
  partId?: string; partVersion?: number; sku?: string;
  /** Step 2B.1: its component was chosen explicitly (placed or replaced from the Parts Library, or confirmed in a
   *  configuration's component identity review), not inferred from its size. Saving never re-links such a part. */
  confirmed?: boolean;
  /** The standard frame's slot it was put down in (top:f:0, end:L, spine:1, seat:b:0, …): a standard build's
   *  parts have one; parts laid out freely have none. */
  slot?: string;
}

// ---------------------------------------------------------------------------------------------
// Assembly: parts placed in the frame's slots
// ---------------------------------------------------------------------------------------------

/** A part as the designer offers it; the part id depends on the sides (a 1200 or 600 end panel, …). */
export type PartKind = 'top' | 'endPanel' | 'b1Leg' | 'midLeg' | 'glass' | 'fabric' | 'modesty' | 'wireTray' | 'pedestal' | 'flipbox' | 'namePlate';
/** Where it goes. Rows: f (front, the seats' side) and, double-sided, b (back). Bays 0…along−1 along the run.
 *  top:<row>:<bay> · end:L / end:R · mid:<boundary 1…along−1> · spine:<bay> · seat:<row>:<bay> */
export interface AssemblyPart { kind: PartKind; slot: string }
export type SlotType = 'top' | 'end' | 'mid' | 'spine' | 'seat';
export const PART_KINDS: PartKind[] = ['top', 'endPanel', 'b1Leg', 'midLeg', 'glass', 'fabric', 'modesty', 'wireTray', 'pedestal', 'flipbox', 'namePlate'];
export const KIND_SLOT: Record<PartKind, SlotType> = {
  top: 'top', endPanel: 'end', b1Leg: 'end', midLeg: 'mid', glass: 'spine', fabric: 'spine', modesty: 'spine', wireTray: 'spine',
  pedestal: 'seat', flipbox: 'seat', namePlate: 'seat',
};
/** Kinds that cannot share a slot (one privacy screen per bay). */
export const KIND_GROUP: Partial<Record<PartKind, string>> = { glass: 'screen', fabric: 'screen' };
/** The part id a kind stands for; the pedestal is its own product. */
export function kindPart(kind: PartKind, sides: Sides): string {
  const d = sides === 'double';
  return ({ top: 'tabletop', endPanel: d ? 'endPanel1200' : 'endPanel600', b1Leg: 'b1LegDouble', midLeg: d ? 'midLegDouble' : 'midLegSingle',
    glass: d ? 'glass350' : 'glass300', fabric: 'fabricPrivacy', modesty: d ? 'modestyDouble' : 'modestySingle',
    wireTray: d ? 'wireTrayDouble' : 'wireTraySingle', pedestal: 'pedestal', flipbox: 'flipbox', namePlate: 'namePlate' } as const)[kind];
}
/** A kind's price per piece in this frame (undefined: not priced in the sheet). */
export function kindPrice(kind: PartKind, sides: Sides): number | undefined {
  if (kind === 'pedestal') return pedestalCosting({ cushionTop: false }).price;
  return PRICES[sides][kindPart(kind, sides)];
}

export const rowsOf = (sides: Sides) => sides === 'double' ? ['f', 'b'] : ['f'];
const alongOf = (c: Pick<WorkstationConfig, 'sides' | 'seats'>) => c.sides === 'double' ? c.seats / 2 : c.seats;

/** Every slot of a slot type in a frame. */
export function slotsOf(type: SlotType, c: Pick<WorkstationConfig, 'sides' | 'seats'>): string[] {
  const along = alongOf(c), bays = [...Array(along).keys()];
  switch (type) {
    case 'top': case 'seat': return rowsOf(c.sides).flatMap(r => bays.map(i => `${type}:${r}:${i}`));
    case 'end': return ['end:L', 'end:R'];
    case 'mid': return bays.slice(1).map(j => `mid:${j}`);
    case 'spine': return bays.map(i => `spine:${i}`);
  }
}
const validSlot = (part: AssemblyPart, c: Pick<WorkstationConfig, 'sides' | 'seats'>) => slotsOf(KIND_SLOT[part.kind], c).includes(part.slot);

/** The standard build (options) as parts in slots: what the plan and 3D draw for it. */
export function standardAssembly(c: WorkstationConfig): AssemblyPart[] {
  const parts: AssemblyPart[] = [];
  const add = (kind: PartKind) => { for (const slot of slotsOf(KIND_SLOT[kind], c)) parts.push({ kind, slot }); };
  add('top'); add('endPanel'); add('b1Leg'); add('midLeg'); add(c.privacy === 'glass' ? 'glass' : 'fabric'); add('modesty');
  if (c.wireTray) add('wireTray');
  if (c.pedestal) add('pedestal');
  if (c.flipbox) add('flipbox');
  if (c.namePlate) add('namePlate');
  return parts;
}
/** The parts a cluster is drawn with: its assembly, or the standard build's. */
export const assemblyOf = (c: WorkstationConfig) => c.assembly ?? standardAssembly(c);

/** Add or take away a part at a slot: a part already there is removed; otherwise it is added, replacing
 *  any part of its group there (glass ↔ fabric). Slots the frame does not have are refused. */
export function togglePart(parts: AssemblyPart[], part: AssemblyPart, c: Pick<WorkstationConfig, 'sides' | 'seats'>): AssemblyPart[] {
  if (!validSlot(part, c)) return parts;
  if (parts.some(p => p.kind === part.kind && p.slot === part.slot)) return parts.filter(p => !(p.kind === part.kind && p.slot === part.slot));
  const group = KIND_GROUP[part.kind];
  return [...parts.filter(p => !(p.slot === part.slot && group && KIND_GROUP[p.kind] === group)), part];
}
/** Put a kind in every slot it fits (replacing its group there), or take it out of all of them. */
export function fillKind(parts: AssemblyPart[], kind: PartKind, c: Pick<WorkstationConfig, 'sides' | 'seats'>, on: boolean): AssemblyPart[] {
  const rest = parts.filter(p => p.kind !== kind);
  if (!on) return rest;
  const group = KIND_GROUP[kind];
  return [...rest.filter(p => !(group && KIND_GROUP[p.kind] === group)), ...slotsOf(KIND_SLOT[kind], c).map(slot => ({ kind, slot }))];
}

/** An assembly in a new frame: parts in slots the frame keeps stay; added bays copy the last bay's
 *  parts, an added back row copies the front row, and added mid boundaries get a mid leg if it had any. */
export function resizeAssembly(parts: AssemblyPart[], from: Pick<WorkstationConfig, 'sides' | 'seats'>, to: Pick<WorkstationConfig, 'sides' | 'seats'>): AssemblyPart[] {
  let out = [...parts];
  if (from.sides === 'single' && to.sides === 'double')
    out.push(...parts.filter(p => /^(top|seat):f:/.test(p.slot)).map(p => ({ ...p, slot: p.slot.replace(':f:', ':b:') })));
  const oldAlong = alongOf(from), newAlong = alongOf(to);
  if (newAlong > oldAlong && oldAlong > 0) {
    const last = oldAlong - 1;
    const inLast = out.filter(p => new RegExp(`^(top:[fb]|seat:[fb]|spine):${last}$`).test(p.slot));
    for (let i = oldAlong; i < newAlong; i++) out.push(...inLast.map(p => ({ ...p, slot: p.slot.replace(new RegExp(`:${last}$`), `:${i}`) })));
    if (parts.some(p => p.kind === 'midLeg') || oldAlong === 1)
      for (let j = oldAlong; j < newAlong; j++) out.push({ kind: 'midLeg', slot: `mid:${j}` });
  }
  const seen = new Set<string>();
  return out.filter(p => validSlot(p, to) && !seen.has(`${p.kind}@${p.slot}`) && seen.add(`${p.kind}@${p.slot}`));
}

/** The options an assembly amounts to (for the name, colours and the builder's summary). */
export function assemblyFlags(parts: AssemblyPart[]): WorkstationOptions {
  const has = (k: PartKind) => parts.some(p => p.kind === k);
  return { pedestal: has('pedestal'), privacy: has('fabric') && !has('glass') ? 'fabric' : 'glass', wireTray: has('wireTray'), flipbox: has('flipbox'), namePlate: has('namePlate') };
}

/** Parts of an assembly, by part id: the placed parts, and what they need with them (fixings counted per
 *  top, glass holders per glass panel, end clamps for wire trays, the accessory rails of a double run). */
function assemblyParts(c: WorkstationConfig): Record<string, number> {
  const parts: Record<string, number> = {};
  const add = (id: string, n: number) => { if (n) parts[id] = (parts[id] ?? 0) + n; };
  const count = (k: PartKind) => c.assembly!.filter(p => p.kind === k).length;
  for (const p of c.assembly!) if (p.kind !== 'pedestal') add(kindPart(p.kind, c.sides), 1);
  const tops = count('top');
  for (const id of ['tieBar', 'grommetVertebrae', 'grommetCap', 'hardware']) add(id, tops);
  add('woodSupport', 2 * tops);
  add('glassHolder', 2 * count('glass'));
  if (count('wireTray')) add('endClamp', 2);
  if (c.sides === 'double' && tops) add('accRail', 2);
  add('endModesty', count('endPanel'));
  if (tops) { add('mastCover', MAST_COVERS[c.sides][c.seats] ?? 0); add('scallopCut', SCALLOP_CUTS[c.sides][c.seats] ?? 0); }
  return parts;
}
/** Seats an assembly has (its tops); the standard build has all its seats. */
export const seatCount = (c: WorkstationConfig) =>
  c.parts ? c.parts.filter(p => p.kind === 'top').length : c.assembly ? c.assembly.filter(p => p.kind === 'top').length : c.seats;
/** Pedestals that go with a cluster (their own product). */
export const pedestalCount = (c: WorkstationConfig) =>
  c.parts ? c.parts.filter(p => p.kind === 'pedestal').length : c.assembly ? c.assembly.filter(p => p.kind === 'pedestal').length : c.pedestal ? c.seats : 0;

// ---------------------------------------------------------------------------------------------
// Parts laid out freely: standard pieces, stretching, and what they cost
// ---------------------------------------------------------------------------------------------

/** A standard piece of a kind: its part and size (cm). A stretched part is priced from the nearest. */
export interface Piece { part: string; w: number; d: number; h: number }
export const PIECES: Record<PartKind, Piece[]> = {
  top: [{ part: 'tabletop', w: 120, d: 60, h: 2.5 }],
  endPanel: [{ part: 'endPanel1200', w: 2.5, d: 120, h: 75 }, { part: 'endPanel600', w: 2.5, d: 60, h: 75 }],
  b1Leg: [{ part: 'b1LegDouble', w: 6, d: 108, h: 72.5 }, { part: 'b1LegDouble', w: 6, d: 48, h: 72.5 }],
  midLeg: [{ part: 'midLegDouble', w: 6, d: 110, h: 72.5 }, { part: 'midLegSingle', w: 6, d: 50, h: 72.5 }],
  glass: [{ part: 'glass350', w: 120, d: 0.8, h: 35 }, { part: 'glass300', w: 120, d: 0.8, h: 30 }],
  fabric: [{ part: 'fabricPrivacy', w: 120, d: 2.5, h: 35 }, { part: 'fabricPrivacy', w: 120, d: 2.5, h: 30 }],
  modesty: [{ part: 'modestyDouble', w: 112, d: 1.8, h: 35 }, { part: 'modestySingle', w: 112, d: 1.8, h: 45 }],
  wireTray: [{ part: 'wireTrayDouble', w: 112, d: 24, h: 6 }, { part: 'wireTraySingle', w: 112, d: 12, h: 6 }],
  pedestal: [{ part: 'pedestal', w: 45, d: 45, h: 65 }],
  flipbox: [{ part: 'flipbox', w: 25, d: 10, h: 1.2 }],
  namePlate: [{ part: 'namePlate', w: 20, d: 1.5, h: 6 }],
};
/** Which sizes of a kind can be stretched; a stretched part's price scales with these. */
export const STRETCH: Record<PartKind, ('w' | 'd' | 'h')[]> = {
  top: ['w', 'd'], endPanel: ['d'], b1Leg: ['d'], midLeg: ['d'], glass: ['w', 'h'], fabric: ['w', 'h'], modesty: ['w', 'h'],
  wireTray: ['w', 'd'], pedestal: [], flipbox: ['w', 'd'], namePlate: [],
};
/** Sizes a stretched part keeps to (cm). */
export const STRETCH_LIMITS: Record<'w' | 'd' | 'h', [number, number]> = { w: [10, 360], d: [10, 240], h: [10, 120] };
// The sizes that price scales with (a wire tray's depth picks the single or double tray; its length scales it;
// a flip box is priced by its length from the sheet's 250 mm box, an estimate until suppliers price other sizes).
const PRICE_DIMS: Record<PartKind, ('w' | 'd' | 'h')[]> = { ...STRETCH, wireTray: ['w'], modesty: ['w'], flipbox: ['w'] };

/** The standard piece a part is nearest to, and how many of it the part amounts to (1 at its size). */
export function pieceOf(p: Pick<FreePart, 'kind' | 'w' | 'd' | 'h' | 'partId'>): { piece: Piece; ratio: number } {
  const all = PIECES[p.kind];
  const off = (q: Piece) => Math.abs(p.w - q.w) / q.w + Math.abs(p.d - q.d) / q.d + Math.abs(p.h - q.h) / q.h;
  // A size some piece has exactly: that piece, the part's own component's where two share the size. Otherwise
  // the nearest of its own component's sizes (a stretched part), else the nearest of all (older designs).
  const exact = all.filter(q => off(q) < 1e-6), own = p.partId ? all.filter(q => q.part === p.partId) : [];
  const pieces = exact.length ? exact : own.length ? own : all;
  const piece = (exact.length && p.partId && exact.find(q => q.part === p.partId))
    || pieces.reduce((best, q) => off(q) < off(best) ? q : best, pieces[0]);
  const ratio = PRICE_DIMS[p.kind].reduce((r, dim) => r * p[dim] / piece[dim], 1);
  return { piece, ratio: Math.abs(ratio - 1) < 0.005 ? 1 : ratio };
}
const mm = (cm: number) => Math.round(cm * 10);
/** A stretched part's size as the sheet writes sizes (mm). */
function stretchedSize(p: Pick<FreePart, 'kind' | 'w' | 'd' | 'h'>): string {
  switch (p.kind) {
    case 'top': case 'flipbox': return `${mm(p.w)} × ${mm(p.d)}`;
    case 'wireTray': return `${mm(p.w)}`;
    case 'endPanel': return `${mm(p.d)} × ${mm(p.h)}`;
    case 'b1Leg': case 'midLeg': return `${mm(p.d)} deep`;
    default: return `${mm(p.w)} × ${mm(p.h)}`;
  }
}

/** The cost line a laid-out part counts in (as freeLines keys it): its piece's part, or that part at its own size. */
export function lineKeyOf(p: FreePart): string {
  const { piece, ratio } = pieceOf(p);
  return ratio === 1 ? piece.part : `${piece.part}@${stretchedSize(p)}`;
}

/** Faces both ways: some tops face opposite to others. */
export const freeSides = (parts: FreePart[]): Sides => {
  const turns = new Set(parts.filter(p => p.kind === 'top').map(p => p.rot));
  return [...turns].some(r => turns.has(((r + 180) % 360) as FreePart['rot'])) ? 'double' : 'single';
};
/** The options free parts amount to (for the name, colours and summary). */
export const freeFlags = (parts: FreePart[]): WorkstationOptions => assemblyFlags(parts.map(p => ({ kind: p.kind, slot: '' })));

/** One line of a cluster's parts: the part (a stretched one gets its own, sized), how many, and its price. */
export interface ClusterPart { key: string; part: Part; qty: number; price?: number }
const priceOf = (sides: Sides, id: string) => PRICES[sides][id] ?? PRICES[sides === 'double' ? 'single' : 'double'][id];

function freeLines(parts: FreePart[]): ClusterPart[] {
  const sides = freeSides(parts), lines = new Map<string, ClusterPart>();
  const add = (id: string, n: number, ratio = 1, size?: string) => {
    if (!n) return;
    const base = PARTS[id], key = ratio === 1 ? id : `${id}@${size}`;
    const line = lines.get(key) ?? {
      key, qty: 0,
      part: ratio === 1 ? base : { ...base, id: key, size, recipe: base.recipe?.map(r => ({ ...r, qty: r.qty * ratio })) },
      price: priceOf(sides, id) === undefined ? undefined : priceOf(sides, id) * ratio,
    };
    line.qty += n; lines.set(key, line);
  };
  const count = (k: PartKind) => parts.filter(p => p.kind === k).length;
  for (const p of parts) {
    if (p.kind === 'pedestal') continue;
    const { piece, ratio } = pieceOf(p);
    add(piece.part, 1, ratio, stretchedSize(p));
  }
  const tops = count('top');
  for (const id of ['tieBar', 'grommetVertebrae', 'grommetCap', 'hardware']) add(id, tops);
  add('woodSupport', 2 * tops);
  add('glassHolder', 2 * count('glass'));
  if (count('wireTray')) add('endClamp', 2);
  if (sides === 'double' && tops) add('accRail', 2);
  add('endModesty', count('endPanel'));
  if (tops) {
    add('mastCover', MAST_COVERS[sides][tops] ?? Math.ceil(tops / (sides === 'double' ? 4 : 2)));
    add('scallopCut', SCALLOP_CUTS[sides][tops] ?? Math.max(0, tops - (sides === 'double' ? 2 : 1)));
  }
  return [...lines.values()];
}

/** What a standard piece costs on its own (a double-sided cluster's price where the two differ; the
 *  pedestal as its own product), or undefined where the sheet has no price. */
export function piecePrice(kind: PartKind, piece: number): number | undefined {
  if (kind === 'pedestal') return pedestalCosting({ cushionTop: false }).price;
  return priceOf('double', PIECES[kind][piece].part);
}

/** Phase 6: a standard build that its parameters (dims) or component choices make other than the cost sheet's:
 *  laid out from its parameters (workstationGeometry assemblyToFree) and priced part by part. */
export function isParametric(c: WorkstationConfig): boolean {
  if (c.parts) return false;
  const d = c.dims ?? {}, screen = c.sides === 'double' ? 35 : 30;
  const off = (v: number | undefined, std: number) => v !== undefined && Math.abs(v - std) >= 0.05;
  if (off(d.seatW, 120) || off(d.seatD, 60) || off(d.height, 75) || off(d.screenH, screen) || (d.pedestal ?? 'right') !== 'right') return true;
  return Object.entries(c.components ?? {}).some(([kind, id]) => !!id && id !== kindPart(kind as PartKind, c.sides));
}
/** How a parametric build is laid out (workstationGeometry registers assemblyToFree: this module stays free of imports). */
let parametricLayout: ((c: WorkstationConfig) => FreePart[]) | null = null;
export const useParametricLayout = (layout: (c: WorkstationConfig) => FreePart[]) => { parametricLayout = layout; };
function parametricParts(c: WorkstationConfig): FreePart[] {
  if (!parametricLayout) throw new Error('A parametric workstation needs its layout (workstationGeometry) loaded.');
  return parametricLayout(c);
}

/** A cluster's parts, line by line, with the price each is costed at. */
export function clusterPartLines(config: WorkstationConfig): ClusterPart[] {
  if (config.parts) return freeLines(config.parts);
  // Phase 6: a build at its own dimensions or with other components is priced part by part, at the sizes its
  // parts take (a part at another size than its component's priced by size, as a stretched part is).
  if (isParametric(config)) return freeLines(parametricParts(config));
  return Object.entries(clusterParts(config)).map(([id, qty]) => ({ key: id, part: PARTS[id], qty, price: PRICES[config.sides][id] }));
}
export const DEFAULT_OPTIONS: WorkstationOptions = { pedestal: true, privacy: 'glass', wireTray: true, flipbox: true, namePlate: true };

/** Seats offered (B1 Count's cluster types): double 2–16 (even), single 1–8. */
export const SEAT_CHOICES: Record<Sides, number[]> = { double: [2, 4, 6, 8, 10, 12, 14, 16], single: [1, 2, 3, 4, 5, 6, 7, 8] };
// The sheet's per-cluster counts that follow no single formula.
const MAST_COVERS: Record<Sides, Record<number, number>> = {
  double: { 2: 1, 4: 1, 6: 2, 8: 2, 10: 2, 12: 3, 14: 3, 16: 4 },
  single: { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2, 6: 3, 7: 3, 8: 4 },
};
const SCALLOP_CUTS: Record<Sides, Record<number, number>> = {
  double: { 2: 0, 4: 2, 6: 4, 8: 6, 10: 8, 12: 10, 14: 12, 16: 12 },
  single: { 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7 },
};
/** Prices per piece as the cost sheet lists them, for double-sided (DS) and single-sided (SS) clusters. */
const PRICES: Record<Sides, Record<string, number>> = {
  double: { tabletop: 765, glass350: 1200, b1LegDouble: 730.7, endPanel1200: 1232, midLegDouble: 1126.71, woodSupport: 286,
    wireTrayDouble: 430, modestyDouble: 420, endClamp: 95, flipbox: 810, grommetCap: 25, namePlate: 100, accRail: 145.216, hardware: 200 },
  single: { tabletop: 726.8, glass300: 1200, b1LegDouble: 730.7, endPanel600: 786, midLegSingle: 752, woodSupport: 286.4,
    wireTraySingle: 380, modestySingle: 520, endClamp: 95, flipbox: 810, grommetCap: 25, namePlate: 100, hardware: 200 },
};
export const PACKING = 0.03;                        // of the parts' cost
export const OVERHEAD_PER_SEAT = 900;               // ₹45,00,000 a month ÷ (200 workstations a day × 25 days)
/** Selling price = cost × (1 + MARGIN). A placeholder until the margin is decided. */
export const MARGIN = 0.25;

export const validSeats = (sides: Sides, seats: number) => SEAT_CHOICES[sides].includes(seats);

/** Parts of one cluster, by part id (B1 Count rules; options remove what they leave out). */
export function clusterParts(config: WorkstationConfig): Record<string, number> {
  const { sides, seats: n } = config;
  if (config.parts) return Object.fromEntries(freeLines(config.parts).map(l => [l.key, l.qty]));
  if (isParametric(config)) return Object.fromEntries(freeLines(parametricParts(config)).map(l => [l.key, l.qty]));
  if (!validSeats(sides, n)) throw new Error(`A ${sides}-sided B1 workstation has ${SEAT_CHOICES[sides].join(', ')} seats, not ${n}.`);
  if (config.assembly) return assemblyParts(config);
  const double = sides === 'double';
  const screens = double ? n / 2 : n;               // privacy panels, wire trays, mid modesties
  const parts: Record<string, number> = {
    tabletop: n,
    b1LegDouble: 2,
    [double ? 'endPanel1200' : 'endPanel600']: 2,
    [double ? 'midLegDouble' : 'midLegSingle']: double ? screens - 1 : Math.max(1, n - 1),
    mastCover: MAST_COVERS[sides][n],
    [double ? 'modestyDouble' : 'modestySingle']: screens,
    endModesty: 2,
    tieBar: n,
    woodSupport: 2 * n,
    scallopCut: SCALLOP_CUTS[sides][n],
    grommetVertebrae: n,
    grommetCap: n,
    hardware: n,
  };
  if (config.privacy === 'glass') { parts[double ? 'glass350' : 'glass300'] = screens; parts.glassHolder = 2 * screens; }
  else parts.fabricPrivacy = screens;
  if (config.wireTray) { parts[double ? 'wireTrayDouble' : 'wireTraySingle'] = screens; parts.endClamp = 2; }
  if (config.flipbox) parts.flipbox = n;
  if (config.namePlate) parts.namePlate = n;
  if (double) parts.accRail = 2;
  for (const [id, qty] of Object.entries(parts)) if (!qty) delete parts[id];
  return parts;
}

export interface Costing { parts: number; packing: number; overhead: number; cost: number; price: number; uncosted: string[] }

/** A cluster's cost and selling price: parts at the sheet's prices + packing + overhead per seat, then margin. */
export function clusterCosting(config: WorkstationConfig): Costing {
  let parts = 0; const uncosted: string[] = [];
  for (const { key, part, qty, price } of clusterPartLines(config)) {
    if (price !== undefined) parts += qty * price;
    else if (part.kind !== 'uncosted') throw new Error(`No price for ${key}`);
    else if (!uncosted.includes(key.split('@')[0])) uncosted.push(key.split('@')[0]);
  }
  const packing = parts * PACKING, overhead = OVERHEAD_PER_SEAT * seatCount(config), cost = parts + packing + overhead;
  return { parts, packing, overhead, cost, price: cost * (1 + MARGIN), uncosted };
}

export function clusterName(config: WorkstationConfig): string {
  return `Linear workstation B1 · ${config.seats} seat ${config.sides === 'double' ? 'double-sided' : 'single-sided'}${config.parts ? ', custom layout' : config.assembly ? ', assembled' : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Mobile pedestal (Pedestal sheet): a finished product of its own, one per seat when chosen
// ---------------------------------------------------------------------------------------------

export interface PedestalConfig { cushionTop: boolean }
const PEDESTAL_SQM = { facia: 0.45 * 0.65, back: 0.45 * 0.65, side: 0.45 * 0.65, drawerBottom: 0.45 * 0.45, topBottom: 0.45 * 0.45 };
export const PEDESTAL_OVERHEAD = 450;

/** Materials of one 2-drawer mobile pedestal, 450 × 450 × 650 (per m² rates as in the sheet). */
export function pedestalRecipe(config: PedestalConfig): RecipeLine[] {
  const lines: RecipeLine[] = [
    { material: 'board18bsl', ...perSqm(PEDESTAL_SQM.facia + 2 * PEDESTAL_SQM.side + 2 * PEDESTAL_SQM.topBottom, 502) },
    { material: 'board9osl', ...perSqm(PEDESTAL_SQM.back, 339) },
    { material: 'board5osl', ...perSqm(2 * PEDESTAL_SQM.drawerBottom, 334) },
    { material: 'slide125', qty: 2 }, { material: 'handle', qty: 2 }, { material: 'lockPedestal', qty: 1 },
    { material: 'edgeBand', qty: 12.4 }, { material: 'castor', qty: 5 },
  ];
  if (config.cushionTop) lines.push({ material: 'cushionTop', qty: 1 });
  return lines;
}

export function pedestalCosting(config: PedestalConfig): Costing {
  const materials = pedestalRecipe(config).reduce((sum, l) => sum + l.qty * (l.rate ?? MATERIALS[l.material].rate), 0);
  const parts = materials * 1.15;                     // + hardware, 15% of the rest
  const packing = parts * PACKING, overhead = PEDESTAL_OVERHEAD, cost = parts + packing + overhead;
  return { parts, packing, overhead, cost, price: cost * (1 + MARGIN), uncosted: [] };
}

export const pedestalName = (config: PedestalConfig) => `Mobile pedestal, 2 drawer, 450 × 450 × 650${config.cushionTop ? ', cushion top' : ''}`;

// ---------------------------------------------------------------------------------------------
// Requirements for a project: finished products → parts → materials
// ---------------------------------------------------------------------------------------------

export interface ClusterOrder { config: WorkstationConfig; qty: number }
export interface ProductLine { name: string; qty: number; unitCost: number; unitPrice: number; uncosted: string[] }
/** `unitPrice` is left out where double- and single-sided clusters price the part differently; `total` is exact. */
export interface PartLine { part: Part; qty: number; unitPrice?: number; total?: number }
export interface MaterialLine { material: Material; qty: number; cost: number }
export interface Requirements { products: ProductLine[]; parts: PartLine[]; materials: MaterialLine[]; labour: number; pedestals: number }

/** Everything a set of clusters needs. Pedestals are their own product (one per seat where chosen); their
 *  materials are included. Made parts are broken down into materials; bought parts are listed as parts. */
export function requirements(orders: ClusterOrder[], pedestal: PedestalConfig = { cushionTop: false }): Requirements {
  const products = new Map<string, ProductLine>(), parts = new Map<string, PartLine>(), materials = new Map<string, MaterialLine>();
  let labour = 0, pedestals = 0;
  const addMaterial = (line: RecipeLine, times: number) => {
    const material = MATERIALS[line.material];
    const entry = materials.get(material.id) ?? { material, qty: 0, cost: 0 };
    entry.qty += line.qty * times; entry.cost += line.qty * times * (line.rate ?? material.rate);
    materials.set(material.id, entry);
  };
  for (const { config, qty } of orders) {
    if (!qty) continue;
    const name = config.name ? `${config.name} (${clusterName(config)})` : clusterName(config), costing = clusterCosting(config);
    const product = products.get(name) ?? { name, qty: 0, unitCost: costing.cost, unitPrice: costing.price, uncosted: costing.uncosted };
    product.qty += qty; products.set(name, product);
    for (const { key: id, part, qty: count, price } of clusterPartLines(config)) {
      const key = `${id}@${config.sides}`;
      const line = parts.get(key) ?? { part, qty: 0, unitPrice: price, total: price === undefined ? undefined : 0 };
      line.qty += count * qty;
      if (price !== undefined) line.total = (line.total ?? 0) + price * count * qty;
      parts.set(key, line);
      if (part.kind === 'made') {
        for (const r of part.recipe ?? []) addMaterial(r, count * qty);
        labour += ((part.labour ?? 0) + (part.other ?? 0)) * count * qty;
      }
    }
    pedestals += pedestalCount(config) * qty;
  }
  if (pedestals) {
    const costing = pedestalCosting(pedestal);
    products.set(pedestalName(pedestal), { name: pedestalName(pedestal), qty: pedestals, unitCost: costing.cost, unitPrice: costing.price, uncosted: [] });
    for (const r of pedestalRecipe(pedestal)) addMaterial(r, pedestals);
  }
  // Same part in double and single clusters (tabletop, leg, …): one line, priced where it is the same.
  const merged = new Map<string, PartLine>();
  for (const line of parts.values()) {
    const entry = merged.get(line.part.id);
    if (!entry) merged.set(line.part.id, { ...line });
    else {
      entry.qty += line.qty;
      if (entry.unitPrice !== line.unitPrice) entry.unitPrice = undefined;
      if (line.total !== undefined) entry.total = (entry.total ?? 0) + line.total;
    }
  }
  const kindOrder = { made: 0, bought: 1, uncosted: 2 };
  const partLines = [...merged.values()].sort((a, b) => kindOrder[a.part.kind] - kindOrder[b.part.kind] || a.part.name.localeCompare(b.part.name));
  return { products: [...products.values()], parts: partLines, materials: [...materials.values()], labour, pedestals };
}

// ---------------------------------------------------------------------------------------------
// The catalogue database (server/officein_catalog.py): these tables seed it; what it holds is loaded
// back over them, so parts added there (a stretched size kept as a part) price and lay out like these.
// ---------------------------------------------------------------------------------------------

/** A part as the catalogue database holds it: the part, its prices in double- and single-sided clusters
 *  (null: not listed for that kind of cluster), and what it was made from (a stretched size: its base part). */
export interface CatalogPart extends Part { priceDouble: number | null; priceSingle: number | null; basedOn?: string | null }
/** A size a part is laid out at in the designer. */
export interface CatalogPiece { part: string; kind: PartKind; w: number; d: number; h: number }
export interface Catalog { materials: Material[]; parts: CatalogPart[]; pieces: CatalogPiece[] }

/** The built-in catalogue (the cost sheet), as the database is first filled with. */
export function catalogSeed(): Catalog {
  return {
    materials: Object.values(MATERIALS),
    parts: Object.values(PARTS).map(p => ({ ...p, priceDouble: PRICES.double[p.id] ?? null, priceSingle: PRICES.single[p.id] ?? null })),
    pieces: PART_KINDS.flatMap(kind => PIECES[kind].map(p => ({ kind, ...p }))),
  };
}

/** Load a catalogue over the built-in one: its materials, parts and prices replace or add to these, and
 *  its pieces are offered in the designer (each once). Returns how many parts it added. */
export function applyCatalog(c: Catalog): number {
  let added = 0;
  for (const m of c.materials) MATERIALS[m.id] = { id: m.id, name: m.name, unit: m.unit, rate: m.rate };
  for (const p of c.parts) {
    if (!PARTS[p.id]) added++;
    const { priceDouble, priceSingle, basedOn: _, ...part } = p;
    PARTS[p.id] = part;
    if (priceDouble === null) delete PRICES.double[p.id]; else PRICES.double[p.id] = priceDouble;
    if (priceSingle === null) delete PRICES.single[p.id]; else PRICES.single[p.id] = priceSingle;
  }
  for (const piece of c.pieces) {
    const list = PIECES[piece.kind];
    if (!list || !PARTS[piece.part]) continue;
    const same = (q: Piece) => q.part === piece.part && q.w === piece.w && q.d === piece.d && q.h === piece.h;
    if (!list.some(same)) list.push({ part: piece.part, w: piece.w, d: piece.d, h: piece.h });
  }
  return added;
}

/** A stretched size of a part, as it would be kept as a part of its own: an id and name from its base
 *  part and size, the base part's recipe scaled, and prices estimated in proportion (editable before
 *  it is added). */
export interface StretchedPart { part: CatalogPart; piece: CatalogPiece; ratio: number; /** the standard size it was stretched from */ baseSize: string }
export function stretchedParts(config: WorkstationConfig): StretchedPart[] {
  if (!config.parts) return [];
  const out = new Map<string, StretchedPart>();
  for (const p of config.parts) {
    if (p.kind === 'pedestal') continue;
    const { piece, ratio } = pieceOf(p);
    if (ratio === 1) continue;
    const base = PARTS[piece.part], size = stretchedSize(p);
    const id = `${piece.part}-${size.replace(/ × /g, 'x').replace(/[^A-Za-z0-9x]+/g, '-')}`.replace(/-+$/, '');
    if (out.has(id)) continue;
    const scale = (v: number | undefined) => v === undefined ? null : Math.round(v * ratio * 100) / 100;
    out.set(id, {
      ratio, baseSize: stretchedSize({ kind: p.kind, w: piece.w, d: piece.d, h: piece.h }),
      part: { ...base, id, size, recipe: base.recipe?.map(r => ({ ...r, qty: r.qty * ratio })),
        priceDouble: scale(PRICES.double[piece.part]), priceSingle: scale(PRICES.single[piece.part]), basedOn: piece.part },
      piece: { part: id, kind: p.kind, w: p.w, d: p.d, h: p.h },
    });
  }
  return [...out.values()];
}
