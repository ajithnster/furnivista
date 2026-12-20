/**
 * The B1 linear workstation as a piece on the plan: one furniture item (catalogue 'workstation_b1')
 * whose `workstation` field holds its build (sides, seats, options). Its size, plan symbol, 3D model,
 * price and bill of materials all follow from that build (workstationBom.ts), so the piece is not
 * resized freely: change its seats instead.
 *
 * Geometry (cm): each seat is a 1200 × 600 top. A double-sided cluster has seats on both sides of a
 * central screen; a single-sided one has its screen along the back. Seat side = front (+y at rotation 0).
 */
import type { FurnitureItem, Floor, Point, Project } from '$lib/models/types';
import { translate, type TranslationKey } from '$lib/i18n';
import { SEAT_D, SEAT_W, END_PANEL, freePartsOf, freeSize, seatsAlong, seatsOf } from './workstationGeometry';
import { dimsOf } from './workstationParams';
import {
  DEFAULT_OPTIONS, SEAT_CHOICES, clusterCosting, clusterName, clusterParts, requirements, PARTS, assemblyFlags, resizeAssembly,
  type AssemblyPart, type ClusterOrder, type FinishSlot, type Requirements, type Sides, type WorkstationConfig,
} from './workstationBom';

export const WORKSTATION_ID = 'workstation_b1';

/** The cost sheet is in rupees, whatever currency the site's product file uses. */
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const formatRupees = (n: number) => rupees.format(n);
export { SEAT_W, SEAT_D, TOP_H, END_PANEL, PEDESTAL, screenHeight, seatsAlong } from './workstationGeometry';

export const DEFAULT_WORKSTATION: WorkstationConfig = { sides: 'double', seats: 4, ...DEFAULT_OPTIONS };

export const isWorkstation = (item: Pick<FurnitureItem, 'catalogId'> & { workstation?: unknown }): boolean =>
  item.catalogId === WORKSTATION_ID && !!item.workstation;

export function workstationSize(c: WorkstationConfig) {
  if (c.parts) return freeSize(c.parts);
  // A standard build at its tabletop size, work-surface and divider heights (the cost sheet's without Phase 6 dims).
  const d = dimsOf(c);
  return {
    width: seatsAlong(c) * d.seatW + 2 * END_PANEL,
    depth: c.sides === 'double' ? 2 * d.seatD : d.seatD,
    height: d.height + d.screenH,
  };
}

/** The fields to store on the plan item for a build: the build and the size that follows from it. */
export function workstationFields(c: WorkstationConfig): Pick<FurnitureItem, 'workstation' | 'width' | 'depth' | 'height'> {
  return { workstation: { ...c }, ...workstationSize(c) };
}

/** Each seat in the cluster's own frame (cm from its centre), one at each top: where the person sits,
 *  whether it is the front row's way round, and its top's turn (0: the top lies towards -y). */
export function seatPlaces(c: WorkstationConfig): { x: number; y: number; front: boolean; rot: number }[] {
  return seatsOf(freePartsOf(c))
    .map(s => ({ x: Math.round(s.x * 10) / 10 + 0, y: Math.round(s.y * 10) / 10 + 0, front: s.rot === 0, rot: s.rot }))
    .sort((a, b) => a.x - b.x || b.y - a.y);
}

/** A change to a build from the builder: an assembled one keeps its parts in the new frame (sides,
 *  seats), and its options follow its parts. */
export function changeBuild(prev: WorkstationConfig, next: WorkstationConfig): WorkstationConfig {
  if (prev.parts) return { ...prev, name: next.name };
  if (!prev.assembly) return { ...next, assembly: undefined };
  const assembly = resizeAssembly(prev.assembly, prev, next);
  return { ...next, assembly, ...assemblyFlags(assembly) };
}
/** Set an assembly on a build, with the options it amounts to. */
export const withAssembly = (c: WorkstationConfig, assembly: AssemblyPart[] | undefined): WorkstationConfig =>
  assembly ? { ...c, assembly, ...assemblyFlags(assembly) } : { ...c, assembly: undefined };

/** Where chairs go for a placed cluster, on the plan: position and rotation facing the top
 *  (a chair at rotation 0 faces +y; rotation turns it clockwise). */
export function chairPlaces(item: Pick<FurnitureItem, 'position' | 'rotation'>, c: WorkstationConfig): { position: Point; rotation: number }[] {
  const a = item.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  return seatPlaces(c).map(s => ({
    position: { x: Math.round((item.position.x + s.x * cos - s.y * sin) * 10) / 10, y: Math.round((item.position.y + s.x * sin + s.y * cos) * 10) / 10 },
    rotation: ((item.rotation + s.rot + 180) % 360 + 360) % 360,
  }));
}

const nearest = (choices: number[], want: number) => choices.reduce((best, n) => Math.abs(n - want) < Math.abs(best - want) ? n : best, choices[0]);

/** The build closest to a drawn desk area (cm, along × across): double-sided when it is deep enough for
 *  two rows of seats, seats from the run's length at 1200 mm a seat. Options keep their defaults. */
export function configForArea(width: number, depth: number, options: Partial<WorkstationConfig> = {}): WorkstationConfig {
  const sides: Sides = depth >= 1.5 * SEAT_D ? 'double' : 'single';
  const along = Math.max(1, Math.round(width / SEAT_W));
  const seats = nearest(SEAT_CHOICES[sides], sides === 'double' ? along * 2 : along);
  return { ...DEFAULT_WORKSTATION, ...options, sides, seats };
}

/** Desks, tables found in a drawing and the editor's own workstations: pieces that can be turned
 *  into a B1 workstation. */
export const isDeskLike = (item: FurnitureItem) =>
  !item.customModelId && (item.catalogId === 'desk' || item.catalogId === 'table_spot' || /^workstation_(single|row_)/.test(item.catalogId));

/** One cluster covering the given desks: their outline in the first desk's direction (its long side
 *  along the run), the build that fits it, and its centre. */
export function clusterFromDesks(desks: FurnitureItem[], sizeOf: (fi: FurnitureItem) => { width: number; depth: number }, options?: Partial<WorkstationConfig>) {
  if (!desks.length) return null;
  const first = desks[0], firstSize = sizeOf(first);
  // Run along the first desk's long side.
  const rotation = (first.rotation + (firstSize.depth > firstSize.width ? 90 : 0)) % 360;
  const a = rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const fi of desks) {
    const { width, depth } = sizeOf(fi), b = fi.rotation * Math.PI / 180;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const lx = cx * width / 2, ly = cy * depth / 2;
      const px = fi.position.x + lx * Math.cos(b) - ly * Math.sin(b), py = fi.position.y + lx * Math.sin(b) + ly * Math.cos(b);
      // Into the run's frame.
      const u = px * cos + py * sin, v = -px * sin + py * cos;
      minX = Math.min(minX, u); maxX = Math.max(maxX, u); minY = Math.min(minY, v); maxY = Math.max(maxY, v);
    }
  }
  const u = (minX + maxX) / 2, v = (minY + maxY) / 2;
  const config = configForArea(maxX - minX, maxY - minY, options);
  const position = { x: Math.round((u * cos - v * sin) * 10) / 10, y: Math.round((u * sin + v * cos) * 10) / 10 };
  return { config, position, rotation: Math.round(rotation * 10) / 10 };
}

/** Desks that make one cluster each: touching desks (within 10 cm) lying the same way form a row,
 *  and a row longer than the largest cluster (8 seats along) is cut into clusters along its length. */
export function deskClusters(desks: FurnitureItem[], sizeOf: (fi: FurnitureItem) => { width: number; depth: number }): FurnitureItem[][] {
  const GAP = 10;
  const box = (fi: FurnitureItem) => {
    const { width, depth } = sizeOf(fi), a = fi.rotation * Math.PI / 180;
    const hx = Math.abs(width / 2 * Math.cos(a)) + Math.abs(depth / 2 * Math.sin(a));
    const hy = Math.abs(width / 2 * Math.sin(a)) + Math.abs(depth / 2 * Math.cos(a));
    return { minX: fi.position.x - hx, maxX: fi.position.x + hx, minY: fi.position.y - hy, maxY: fi.position.y + hy };
  };
  // The direction of a desk's long side, 0–180°.
  const runAngle = (fi: FurnitureItem) => { const { width, depth } = sizeOf(fi); return ((fi.rotation + (depth > width ? 90 : 0)) % 180 + 180) % 180; };
  const boxes = desks.map(box), angles = desks.map(runAngle);
  const parent = desks.map((_, i) => i);
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let i = 0; i < desks.length; i++) for (let j = i + 1; j < desks.length; j++) {
    const a = boxes[i], b = boxes[j], turn = Math.abs(angles[i] - angles[j]);
    if (Math.min(turn, 180 - turn) > 5) continue;
    if (a.minX - GAP <= b.maxX && b.minX - GAP <= a.maxX && a.minY - GAP <= b.maxY && b.minY - GAP <= a.maxY) parent[find(i)] = find(j);
  }
  const rows = new Map<number, FurnitureItem[]>();
  desks.forEach((fi, i) => { const r = find(i); rows.set(r, [...(rows.get(r) ?? []), fi]); });
  const maxRun = Math.max(...SEAT_CHOICES.single) * SEAT_W + 10;
  const out: FurnitureItem[][] = [];
  for (const row of rows.values()) {
    const a = angles[desks.indexOf(row[0])] * Math.PI / 180, along = (fi: FurnitureItem) => fi.position.x * Math.cos(a) + fi.position.y * Math.sin(a);
    const halfRun = (fi: FurnitureItem) => Math.max(sizeOf(fi).width, sizeOf(fi).depth) / 2;
    let chunk: FurnitureItem[] = [], start = 0;
    for (const fi of [...row].sort((p, q) => along(p) - along(q))) {
      const lo = along(fi) - halfRun(fi), hi = along(fi) + halfRun(fi);
      if (chunk.length && hi - start > maxRun) { out.push(chunk); chunk = []; }
      if (!chunk.length) start = lo;
      chunk.push(fi);
    }
    if (chunk.length) out.push(chunk);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Part colours and names
// ---------------------------------------------------------------------------------------------

/** Parts that take their own colour (kept in the item's partColors under these keys). */
export type WorkstationPart = 'top' | 'screen' | 'panel' | 'frame' | 'pedestal';
export const WORKSTATION_PARTS: WorkstationPart[] = ['top', 'screen', 'panel', 'frame', 'pedestal'];
export type WorkstationColors = Record<WorkstationPart, string>;
const DEFAULT_COLORS: Omit<WorkstationColors, 'screen'> = { top: '#c9a77c', panel: '#e6e1d8', frame: '#b8bcc2', pedestal: '#e6e1d8' };
export const GLASS_COLOR = '#cfe6f2', FABRIC_COLOR = '#5f7f8f';

/** How a finish looks and is made: wood-grain laminate, a plain laminate or paint, powder-coated metal,
 *  chrome, glass or fabric. */
export type FinishGroup = 'wood' | 'solid' | 'metal' | 'chrome' | 'glass' | 'fabric';
/** Finishes offered for each part: [colour, translation key of its name, kind]. The colour is what a
 *  product stores (partColors), so each finish of a part has its own. */
export const PART_PALETTES: Record<WorkstationPart | 'fabric', [string, TranslationKey, FinishGroup][]> = {
  top: [['#c9a77c', 'workstation.oak', 'wood'], ['#d9c39a', 'workstation.maple', 'wood'], ['#a0703f', 'workstation.teak', 'wood'], ['#7a5236', 'workstation.walnut', 'wood'],
    ['#4b3527', 'workstation.wenge', 'wood'], ['#a39a8e', 'workstation.ashGrey', 'wood'],
    ['#ecebe6', 'workstation.white', 'solid'], ['#8d8f8f', 'workstation.grey', 'solid'], ['#3a3a3a', 'workstation.black', 'solid']],
  screen: [['#cfe6f2', 'workstation.clear', 'glass'], ['#e9eef0', 'workstation.frosted', 'glass'], ['#9aa5ab', 'workstation.tinted', 'glass'], ['#b9d4b0', 'workstation.greenTint', 'glass']],
  fabric: [['#5f7f8f', 'workstation.blueGrey', 'fabric'], ['#3d4247', 'workstation.charcoal', 'fabric'], ['#7fa43c', 'workstation.green', 'fabric'], ['#a8423a', 'workstation.red', 'fabric'], ['#c8b79a', 'workstation.beige', 'fabric'], ['#2f4f7f', 'workstation.blue', 'fabric']],
  panel: [['#c9a77c', 'workstation.oak', 'wood'], ['#d9c39a', 'workstation.maple', 'wood'], ['#a0703f', 'workstation.teak', 'wood'], ['#7a5236', 'workstation.walnut', 'wood'], ['#4b3527', 'workstation.wenge', 'wood'],
    ['#e6e1d8', 'workstation.white', 'solid'], ['#8d8f8f', 'workstation.grey', 'solid'], ['#2f3236', 'workstation.black', 'solid']],
  frame: [['#b8bcc2', 'workstation.silver', 'metal'], ['#55595e', 'workstation.graphite', 'metal'], ['#2f3236', 'workstation.black', 'metal'], ['#f0f0ee', 'workstation.white', 'metal'], ['#d6dade', 'workstation.chrome', 'chrome']],
  pedestal: [['#c9a77c', 'workstation.oak', 'wood'], ['#a0703f', 'workstation.teak', 'wood'], ['#7a5236', 'workstation.walnut', 'wood'], ['#4b3527', 'workstation.wenge', 'wood'],
    ['#e6e1d8', 'workstation.white', 'solid'], ['#8d8f8f', 'workstation.grey', 'solid'], ['#2f3236', 'workstation.black', 'solid'],
    ['#b8bcc2', 'workstation.silver', 'metal'], ['#55595e', 'workstation.graphite', 'metal']],
};
/** What a part's colour is as a finish: wood, metal… (a colour not in the palette: the part's usual kind). */
export function finishGroup(part: WorkstationPart, color: string): FinishGroup {
  const hit = [...PART_PALETTES[part], ...(part === 'screen' ? PART_PALETTES.fabric : [])].find(([v]) => v.toLowerCase() === color.toLowerCase());
  return hit?.[2] ?? (part === 'frame' ? 'metal' : 'solid');
}
/** The finish one finishable material takes: the chosen one where it is of the material's group and offered on it,
 *  else the material's default (if any). */
export function slotFinish(slot: FinishSlot, which: WorkstationPart | null, chosen: string | undefined): string | undefined {
  if (which && chosen) {
    const group = finishGroup(which, chosen);
    const takes = slot.group === group || (slot.group === 'metal' && group === 'chrome');
    if (takes && (!slot.options?.length || slot.options.includes(chosen.toLowerCase()))) return chosen;
  }
  return slot.default;
}
/** The finish's name key, if the colour is one offered for the part. */
export const finishName = (part: WorkstationPart, color: string): TranslationKey | undefined =>
  [...PART_PALETTES[part], ...(part === 'screen' ? PART_PALETTES.fabric : [])].find(([v]) => v.toLowerCase() === color.toLowerCase())?.[1];
/** A workstation's top and frame finishes in short: "Walnut top, chrome frame". */
export function finishShort(c: Pick<WorkstationConfig, 'privacy'>, partColors: Record<string, string> | undefined, say: (key: TranslationKey) => string, color?: string): string {
  const colors = workstationColors(c, partColors, color);
  const top = finishName('top', colors.top), frame = finishName('frame', colors.frame);
  return [top && `${say(top)} ${say('workstation.partTop').toLowerCase()}`, frame && `${say(frame).toLowerCase()} ${say('workstation.frame')}`].filter(Boolean).join(', ');
}
/** The finishes a workstation is in, part by part, in words: "Top: Walnut · Legs and rails: Chrome · …". */
export function finishSummary(c: Pick<WorkstationConfig, 'privacy' | 'pedestal'>, partColors: Record<string, string> | undefined,
  say: (key: TranslationKey) => string, color?: string): string {
  const colors = workstationColors(c, partColors, color);
  const label: Record<WorkstationPart, TranslationKey> = { top: 'workstation.partTop', screen: 'workstation.partScreen', panel: 'workstation.partPanel', frame: 'workstation.partFrame', pedestal: 'workstation.partPedestal' };
  return WORKSTATION_PARTS.filter(p => p !== 'pedestal' || c.pedestal).map(p => {
    const name = finishName(p, colors[p]);
    return `${say(label[p])}: ${name ? say(name) : colors[p]}`;
  }).join(' · ');
}
export const partPalette = (part: WorkstationPart, c: Pick<WorkstationConfig, 'privacy'>) =>
  part === 'screen' && c.privacy === 'fabric' ? PART_PALETTES.fabric : PART_PALETTES[part];

/** A workstation's colours: its part colours, the top falling back to the piece's colour; a screen
 *  colour that does not suit the screen (glass vs fabric) falls back to that screen's default. */
export function workstationColors(c: Pick<WorkstationConfig, 'privacy'>, partColors?: Record<string, string>, color?: string): WorkstationColors {
  const screenDefault = c.privacy === 'glass' ? GLASS_COLOR : FABRIC_COLOR;
  const screen = partColors?.screen;
  return {
    ...DEFAULT_COLORS,
    top: partColors?.top ?? color ?? DEFAULT_COLORS.top,
    ...(partColors?.panel ? { panel: partColors.panel } : {}),
    ...(partColors?.frame ? { frame: partColors.frame } : {}),
    ...(partColors?.pedestal ? { pedestal: partColors.pedestal } : {}),
    screen: screen && partPalette('screen', c).some(([v]) => v === screen) ? screen : screenDefault,
  };
}
/** The finishes a person chose (not the defaults), part by part: only these recolour a component's own 3D model
 *  (Phase 6: the materials its Parts Library entry names as finishable); the others keep the model's own finish. */
export function chosenFinishes(c: Pick<WorkstationConfig, 'privacy'>, partColors?: Record<string, string>): Partial<WorkstationColors> {
  const colors = workstationColors(c, partColors);
  return Object.fromEntries(WORKSTATION_PARTS.filter(p => partColors?.[p] && colors[p] === partColors[p]).map(p => [p, colors[p]]));
}

/** The spec in words: "8 seat double-sided, glass". */
export const workstationSpec = (c: WorkstationConfig) =>
  `${c.seats} seat ${c.sides === 'double' ? 'double-sided' : 'single-sided'}, ${c.parts ? 'custom layout' : c.assembly ? 'assembled from parts' : c.privacy}${topSize(c)}`;
/** A tabletop size other than the cost sheet's 1200 × 600 (Phase 6), as ", 1600 × 750". */
function topSize(c: WorkstationConfig): string {
  if (c.parts || (c.dims?.seatW === undefined && c.dims?.seatD === undefined)) return '';
  const d = dimsOf(c);
  return `, ${Math.round(d.seatW * 10)} × ${Math.round(d.seatD * 10)}`;
}
/** What the plan, layers and quote call it: the product's name, or the generic B1 name. */
export const workstationLabel = (c: WorkstationConfig) => c.name || clusterName(c);
export const defaultProductName = (c: WorkstationConfig) =>
  `B1 ${c.seats}-seat ${c.sides === 'double' ? 'double' : 'single'}, ${c.privacy}`;

// ---------------------------------------------------------------------------------------------
// Placing several at once
// ---------------------------------------------------------------------------------------------

/** A block of workstations placed together: rows × clusters along each row, with aisles between them. */
export interface WorkstationArray { rows: number; cols: number; gapAlong: number; gapAcross: number }
export const SINGLE_PLACEMENT: WorkstationArray = { rows: 1, cols: 1, gapAlong: 120, gapAcross: 150 };

/** Plan positions of a block centred on `at`, turned by `rotation` (degrees). */
export function arrayPositions(c: WorkstationConfig, block: WorkstationArray, at: Point, rotation: number): Point[] {
  const { width, depth } = workstationSize(c), a = rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const out: Point[] = [];
  for (let r = 0; r < block.rows; r++) for (let k = 0; k < block.cols; k++) {
    const x = (k - (block.cols - 1) / 2) * (width + block.gapAlong), y = (r - (block.rows - 1) / 2) * (depth + block.gapAcross);
    // (+ 0 turns a rounded -0 into 0.)
    out.push({ x: Math.round((at.x + x * cos - y * sin) * 10) / 10 + 0, y: Math.round((at.y + x * sin + y * cos) * 10) / 10 + 0 });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The project's workstations: products, parts and materials needed
// ---------------------------------------------------------------------------------------------

export function workstationOrders(project: Project | null, floors?: Floor[]): ClusterOrder[] {
  const counts = new Map<string, ClusterOrder>();
  for (const floor of floors ?? project?.floors ?? []) for (const item of floor.furniture ?? []) {
    if (!isWorkstation(item)) continue;
    const config = item.workstation!, key = JSON.stringify(config);
    const order = counts.get(key) ?? { config, qty: 0 };
    order.qty++; counts.set(key, order);
  }
  return [...counts.values()];
}

/** Save the plan's requirements as a CSV file (browser). */
export function downloadRequirements(project: Project) {
  const csv = requirementsCsv(projectRequirements(project), project.name || 'plan') + finishesCsv(project);
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${(project.name || 'plan').replace(/[^\w\- ]+/g, '').trim() || 'plan'} - requirements.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const projectRequirements = (project: Project | null): Requirements => requirements(workstationOrders(project));

const csvCell = (v: unknown) => {
  const s = v === undefined || v === null ? '' : typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRows = (rows: unknown[][]) => rows.map(r => r.map(csvCell).join(',')).join('\n');

/** The plan's workstations by finish: which product, in which finishes, how many (for ordering laminates and coatings). */
export function finishOrders(project: Project | null): { name: string; finishes: string; qty: number }[] {
  const out = new Map<string, { name: string; finishes: string; qty: number }>();
  const say = (key: TranslationKey) => translate('en', key);
  for (const floor of project?.floors ?? []) for (const item of floor.furniture ?? []) {
    if (!isWorkstation(item)) continue;
    const name = workstationLabel(item.workstation!), finishes = finishSummary(item.workstation!, item.partColors, say, item.color), k = `${name}\n${finishes}`;
    const row = out.get(k) ?? { name, finishes, qty: 0 };
    row.qty++; out.set(k, row);
  }
  return [...out.values()];
}
export function finishesCsv(project: Project | null): string {
  const rows = finishOrders(project);
  return rows.length ? '\n' + csvRows([['Finishes'], ['Workstation', 'Finishes', 'Qty'], ...rows.map(r => [r.name, r.finishes, r.qty])]) + '\n' : '';
}

/** One CSV with the three lists (finished products, parts, materials), for ordering and planning. */
export function requirementsCsv(req: Requirements, title: string): string {
  const rounded = (n: number) => Math.round(n * 1000) / 1000;
  return [
    csvRows([[`Requirements: ${title}`], [], ['Finished products (quoted)'], ['Product', 'Qty', 'Unit cost', 'Unit price', 'Amount', 'Not yet costed']]),
    csvRows(req.products.map(p => [p.name, p.qty, p.unitCost, p.unitPrice, p.unitPrice * p.qty, p.uncosted.map(id => PARTS[id]?.name ?? id).join('; ')])),
    '',
    csvRows([['Parts (to order or make)'], ['Part', 'Size', 'Kind', 'Qty', 'Unit price', 'Amount']]),
    csvRows(req.parts.map(l => [l.part.name, l.part.size ?? '', l.part.kind, l.qty, l.unitPrice, l.total])),
    '',
    csvRows([['Materials (for the parts made in-house, and pedestals)'], ['Material', 'Unit', 'Qty', 'Cost']]),
    csvRows(req.materials.map(m => [m.material.name, m.material.unit, rounded(m.qty), m.cost])),
    csvRows([['Labour and other', '', '', req.labour]]),
    '',
  ].join('\n');
}

export { clusterCosting, clusterName, clusterParts, SEAT_CHOICES, type WorkstationConfig, type Sides };
