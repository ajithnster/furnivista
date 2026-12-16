/** AutoCAD office layout (DWG converted on the server, or DXF) → an editable plan.
 *
 * The drawing's building lines (walls, doors, windows; not furniture, dimensions or notes) are drawn
 * in the browser at a known scale and read by the hosting site's plan reader (the same one as for plan
 * images, told the exact scale), which returns walls, doors, windows and room names. Chairs and
 * desks / tables / workstations (blocks named or layered so) become chair and table spots at their
 * places, to fill with catalogue furniture; the whole drawing lies underneath as a locked background. */
import { isWorkplace } from '$lib/utils/siteMode';
import * as THREE from 'three';
import { parseDxf, ocs, arcPoints, polyPoints, UNIT_M, ANNOTATION } from './cadFurniture';
import { planImportEndpoint, nameImportedRooms, type PlanJson } from './planImageImport';
import type { BackgroundImage, FurnitureItem } from '$lib/models/types';
import { DRAWN_FURNITURE } from '$lib/utils/drawnFurniture';

type Any = any;                                    // dxf-parser's entity shapes
type XY = { x: number; y: number };
export type PieceKind = 'chair' | 'table';
/** A chair or table found on the drawing, in drawing units; rotation in degrees, counter-clockwise. */
export interface LayoutPiece { kind: PieceKind; name: string; x: number; y: number; w: number; d: number; rotation: number }
export interface CadLayout {
  /** Centimetres per drawing unit, and how that was found. */
  unit: { cm: number; name: string; guessed: boolean };
  /** The building's extent, drawing units (stray far-off bits left out). */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  building: XY[][];
  furniture: XY[][];
  texts: { text: string; x: number; y: number; h: number }[];
  pieces: LayoutPiece[];
  /** Straight lines on wall and partition layers (drawing units), to add the walls the plan reader misses. */
  wallLines: { a: XY; b: XY; glass: boolean }[];
  /** Columns: column blocks and closed outlines on column layers (centre, side in drawing units). */
  columns: { x: number; y: number; w: number; d: number; rotation: number; round: boolean }[];
  /** The other furniture drawn (sofas, lounge chairs, round tables, counters…): each piece's outer outlines
   *  (closed) and loose lines, in drawing units, with its box. Raised in 3D as simple solids. */
  drawn: DrawnShape[];
  /** Curved walls and partitions (arcs, ellipses, splines on wall layers), as short straight pieces. */
  curveWalls: { start: XY; end: XY; thickness: number; glass: boolean }[];
  /** Door swings: a quarter-circle arc with its leaf drawn from the hinge (hinge, the two arc ends). */
  doorArcs?: { hinge: XY; a: XY; b: XY }[];
  /** Straight flights found by their treads (centre, tread length = width, run = depth, tread direction). */
  stairs?: { x: number; y: number; width: number; depth: number; rotation: number; treads: number }[];
}
export interface DrawnShape { x: number; y: number; w: number; d: number; rings: XY[][]; lines: XY[][] }

/** Layers of walls and partitions (a drawing's own names: OST-WALL-N, GYPSUM PARTITION, 02-Glass, A_Wall…). */
const WALL_LAYER = /wall|prtn|partition|(^|[^a-z])part([^a-z]|$)|glaz|glass|curtain|gyp|drywall|brick|masonry/i;
const NOT_WALL_LAYER = /door|window|stair|furn|dim|hatch|text|anno|elev|ceil|light|grid/i;
const GLASS = /glaz|glass|curtain/i;
/** Other building layers kept as building even inside a block on a furniture layer. */
const BUILDING_PART = /door|window|(^|[^a-z])win([^a-z]|$)|stair|lift|column|(^|[^a-z])cols?([^a-z]|$)/i;
const COLUMN = /column|(^|[^a-z])cols?([^a-z]|$)|pillar/i;

// Whole words only ("editable" is not a table); "CH 01" is a chair, "1350 X 700 WS" a workstation.
const CHAIR = /chair|seat|stool|(^|[^a-z])ch[\s_-]*\d/i;
const TABLE = /desk|(^|[^a-z])table|workstation|wkstn|wrkstn|work.?station|(^|[^a-z])ws([^a-z]|$)|bench|cubicle/i;
/** Layers of furniture and equipment: under the plan as background, not read as walls. */
const FURN_LAYER = /furn|^f[-_]|[-_]f[-_]|^fur|ff&?e|equip|eqpm|plant|appliance|fixture/i;
const DIM_LAYER = /dim/i;
/** Blocks that are never a chair or desk, whatever their size: doors, columns, plants, sanitaryware, services, symbols. */
const NOT_FURNITURE = /door|(^|[^a-z])dr([^a-z]|$)|window|column|pillar|plant|pot([^a-z]|$)|tree|(^|[^a-z])wc|toilet|urinal|sink|basin|wash|cistern|shower|bath|fixture|sanit|dim|tag|text|anno|title|track|light|lamp|outlet|data|elec|socket|switch|ups|hvac|duct|sprinkler|cctv|stair|lift|symbol|arrow|level|grid|frame|bracket|lock|handle|hinge|hatch/i;
/** Layers that make a block no chair or desk. Only building and drawing layers: furniture is often left on a
 *  services layer ("DATA OUTLET" chairs), so those say nothing. */
const NOT_FURNITURE_LAYER = /door|(^|[^a-z])dr([^a-z]|$)|window|column|pillar|(^|[^a-z])wc|toilet|urinal|sink|basin|sanit|fixture|plant|dim|anno|text|title|stair|lift|symbol|grid|hatch/i;
/** Pattern and hatch layers ("S-Col-Patt", "I-Elev-Patt"): never the building, whatever else the name says
 *  (a "column pattern" layer may hold every piece of furniture of the plan). Read as a furniture layer. */
const PATTERN_LAYER = /patt|hatch|htch/i;
/** An entity's layer name as read here: its own name, or "furniture" for a pattern layer. */
const layerOf = (e: Any) => { const l = baseName(e.layer ?? '0'); return PATTERN_LAYER.test(l) ? 'furniture' : l; };
/** A bound external reference's blocks and layers are named "<drawing>$0$<name>": the name is the last part. */
export const baseName = (s: unknown) => String(s ?? '').split('$0$').pop()!;
/** How many times each block is placed (in model space and inside other blocks), and the blocks of which
 *  any copy is named or layered as a door, fixture… (the same door block also sits on a wall layer). */
function insertCounts(dxf: Any): { count: Map<string, number>; never: Set<string> } {
  const count = new Map<string, number>(), never = new Set<string>();
  const tally = (entities: Any[]) => { for (const e of entities ?? []) if (e.type === 'INSERT') {
    count.set(e.name, (count.get(e.name) ?? 0) + 1);
    if (NOT_FURNITURE.test(baseName(e.name)) || NOT_FURNITURE_LAYER.test(layerOf(e))) never.add(e.name);
  } };
  tally(dxf.entities);
  for (const blk of Object.values(dxf.blocks ?? {}) as Any[]) {
    tally(blk.entities);
    // A block drawn mostly on door, window, fixture… layers is one of those, whatever layer it is placed on.
    const own = (blk.entities ?? []).filter((e: Any) => e.type !== 'INSERT' && baseName(e.layer ?? '0') !== '0');
    if (own.length && own.filter((e: Any) => NOT_FURNITURE_LAYER.test(layerOf(e))).length * 2 > own.length) never.add(blk.name);
  }
  return { count, never };
}

/** What a footprint of w × d cm is: a chair (40–90 cm, near square) or a desk (100–240 × 50–100 cm). */
export function shapeKind(w: number, d: number): PieceKind | null {
  const long = Math.max(w, d), short = Math.min(w, d);
  if (short >= 40 && long <= 90 && long / short <= 1.4) return 'chair';
  if (short >= 50 && short <= 100 && long >= 100 && long <= 240 && long / short >= 1.35) return 'table';
  return null;
}

/** Read the drawing: building lines, furniture lines, texts and chair / table pieces. */
export function readLayout(text: string): CadLayout {
  const dxf = parseDxf(text);
  const layers: Record<string, Any> = dxf.tables?.layer?.layers ?? {};
  const blocks: Record<string, Any> = dxf.blocks ?? {};
  const building: XY[][] = [], furniture: XY[][] = [], texts: CadLayout['texts'] = [], pieces: LayoutPiece[] = [];
  // Kept aside in case no building lines are found: lines on furniture layers (not inside a desk or chair:
  // a whole plan inside a block on a "Furniture layout" layer) and lines on note / frame layers.
  const furnitureLayerLines: XY[][] = [], noteLines: XY[][] = [], layerCount = new Map<string, number>();
  // Closed furniture outlines (not inside a chair or desk): tables drawn as shapes, found by the chairs round them.
  const outlines: XY[][] = [], loose: XY[][] = [], wallOutlines: XY[][] = [], wallLoose: XY[][] = [];
  const wallCurves: { pts: XY[]; glass: boolean; alone: boolean }[] = [];
  const wallLines: CadLayout['wallLines'] = [], columnOutlines: XY[][] = [], columns: CadLayout['columns'] = [];
  // Straight building lines (for stair treads and door leaves) and arcs that may be door swings.
  const straight: { a: XY; b: XY; path: XY[] }[] = [], arcs: { c: XY; a: XY; b: XY; mid: XY }[] = [];
  // Straight lines on dimension and note layers: some drawings put walls there (a wall is a pair of them).
  const noteSegs: { a: XY; b: XY }[] = [];
  // Paths on wall layers (their walls are read from them already).
  const wallLayerPaths = new Set<XY[]>();
  // Tables known by their block's name or layer: kept even with no chair beside them.
  const namedTables = new Set<LayoutPiece>();

  // Centimetres per unit for telling chairs and desks by size: the stated unit, else from the drawing's
  // saved extent (an office floor is 5–200 m), else millimetres, which most office plans are drawn in.
  const statedUnit = checkedUnit(UNIT_M[dxf.header?.$INSUNITS as number], dxf);
  const saved = Math.max(Math.abs((dxf.header?.$EXTMAX?.x ?? 0) - (dxf.header?.$EXTMIN?.x ?? 0)), Math.abs((dxf.header?.$EXTMAX?.y ?? 0) - (dxf.header?.$EXTMIN?.y ?? 0)));
  const cmPerUnit = statedUnit ? statedUnit[0] * 100 : saved > 0 && saved < 1e9 ? guessUnit(saved).cm : 0.1;
  const { count: placedTimes, never } = insertCounts(dxf);
  /** A chair or table: by its block's name or layer (and a size that fits), else, for a block placed three
   *  times or more that is not a door, plant, fixture…, by its size alone (blocks are often named "A$C6E0C578C"). */
  const kindOf = (e: Any): PieceKind | null => {
    const name = baseName(e.name), layer = baseName(e.layer), words = `${name} ${layer}`;
    const named = CHAIR.test(words) && !/sofa|lounge|couch/i.test(words) ? 'chair' : TABLE.test(words) ? 'table' : null;
    if (!named && (never.has(e.name) || (placedTimes.get(e.name) ?? 0) < 3)) return null;
    const box = blockBox(e.name); if (box.isEmpty()) return null;
    const size = box.getSize(new THREE.Vector2());
    const w = size.x * Math.abs(e.xScale ?? 1) * cmPerUnit, d = size.y * Math.abs(e.yScale ?? 1) * cmPerUnit;
    const long = Math.max(w, d), short = Math.min(w, d);
    // A "chair" 5 m wide is a group of seats, a "table" 3 m deep a meeting set: not one piece.
    if (named === 'chair') return long <= 150 ? 'chair' : null;
    if (named === 'table') return short <= 250 && long <= 1000 ? 'table' : null;
    return shapeKind(w, d);
  };

  // Does block `name` hold chairs or tables of its own (a workstation cluster)? Then it is opened up.
  const holds = new Map<string, boolean>();
  const holdsPieces = (name: string, depth = 0): boolean => {
    if (holds.has(name)) return holds.get(name)!;
    holds.set(name, false);
    const found = depth < 4 && (blocks[name]?.entities ?? []).some((e: Any) => e.type === 'INSERT' && (kindOf(e) || holdsPieces(e.name, depth + 1)));
    holds.set(name, found);
    return found;
  };
  // Is block `name` a workstation: placed three times or more, no door or fixture, 1–3 m, with a desk drawn in lines?
  const stations = new Map<string, boolean>();
  const isStation = (name: string): boolean => {
    if (stations.has(name)) return stations.get(name)!;
    let found = false;
    if (!never.has(name) && (placedTimes.get(name) ?? 0) >= 3 && !holdsPieces(name)) {
      const box = blockBox(name), size = box.getSize(new THREE.Vector2());
      const long = Math.max(size.x, size.y) * cmPerUnit, short = Math.min(size.x, size.y) * cmPerUnit;
      found = !box.isEmpty() && long >= 100 && long <= 300 && short >= 60 && lineDesks(blocks[name]?.entities ?? [], new THREE.Matrix4(), cmPerUnit).length > 0;
    }
    stations.set(name, found);
    return found;
  };
  // A block's extent around its base point, in its own units (for a piece's size and centre).
  const boxes = new Map<string, THREE.Box2>();
  const blockBox = (name: string): THREE.Box2 => {
    if (boxes.has(name)) return boxes.get(name)!;
    const box = new THREE.Box2(); boxes.set(name, box);
    const blk = blocks[name], base = blk?.position ?? { x: 0, y: 0, z: 0 };
    walk(blk?.entities ?? [], new THREE.Matrix4().makeTranslation(-base.x, -base.y, 0), 'box', 0, box);
    return box;
  };

  /** In a block that holds chairs (a workstation, a meeting set), its desk or table is often a plain
   *  rectangle beside them: a closed four-corner outline 1–8 m long and 0.5–2.5 m deep becomes a table. */
  function tableOutlines(entities: Any[], m: THREE.Matrix4, name: string, known = false) {
    for (const t of lineDesks(entities, m, cmPerUnit)) { const piece: LayoutPiece = { kind: 'table', name, ...t }; pieces.push(piece); if (known) namedTables.add(piece); }
    for (const e of entities ?? []) {
      if (e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE') continue;
      const closed = e.type === 'LWPOLYLINE' ? !!e.shape : !!(e.flags & 1);
      let vs: Any[] = e.vertices ?? [];
      if (vs.length === 5 && Math.hypot(vs[4].x - vs[0].x, vs[4].y - vs[0].y) < 1e-6) vs = vs.slice(0, 4);
      if (!closed && (e.vertices ?? []).length !== 5) continue;
      if (vs.length !== 4 || vs.some(v => v.bulge)) continue;
      const [a, b, c, d] = vs.map(v => { const p = new THREE.Vector3(v.x, v.y, 0).applyMatrix4(m); return new THREE.Vector2(p.x, p.y); });
      const ab = b.clone().sub(a), bc = c.clone().sub(b);
      const w = ab.length(), dd = bc.length();
      if (!w || !dd || Math.abs(ab.dot(bc)) > 0.05 * w * dd || a.distanceTo(c) < 1e-9 || Math.abs(b.distanceTo(d) - a.distanceTo(c)) > 0.02 * a.distanceTo(c)) continue;
      const long = Math.max(w, dd) * cmPerUnit, short = Math.min(w, dd) * cmPerUnit;
      if (short < 50 || short > 250 || long < 100 || long > 800 || shapeKind(long, short) === 'chair') continue;
      const mid = a.clone().add(c).multiplyScalar(0.5);
      pieces.push({ kind: 'table', name, x: mid.x, y: mid.y, w, d: dd, rotation: Math.atan2(ab.y, ab.x) * 180 / Math.PI });
    }
  }

  function walk(entities: Any[], m: THREE.Matrix4, mode: 'plan' | 'furniture' | 'piece' | 'box', depth: number, box?: THREE.Box2) {
    const line = (pts: Any[], closed: boolean, e: Any, mm: THREE.Matrix4, curve = false) => {
      if (pts.length < 2) return;
      const out = pts.map(p => { const v = new THREE.Vector3(p.x, p.y, 0).applyMatrix4(mm); return { x: v.x, y: v.y }; });
      if (closed) out.push(out[0]);
      if (mode === 'box') { for (const p of out) box!.expandByPoint(new THREE.Vector2(p.x, p.y)); return; }
      layerCount.set(e.layer ?? '0', (layerCount.get(e.layer ?? '0') ?? 0) + 1);
      // The layer's own name: a bound XREF's "<drawing>$0$" prefix (often "…FURNITURE LAYOUT") says nothing.
      const ln = layerOf(e);
      const buildingLayer = (WALL_LAYER.test(ln) && !NOT_WALL_LAYER.test(ln)) || BUILDING_PART.test(ln);
      if (mode === 'piece') furniture.push(out);
      // Inside a block on a furniture layer, a line on a wall, door or stair layer is still the building.
      else if ((mode === 'furniture' && !buildingLayer) || FURN_LAYER.test(ln)) { furniture.push(out); furnitureLayerLines.push(out); if (closed && out.length >= 4) outlines.push(out); else if (!closed) loose.push(out); }
      else if (!ANNOTATION.test(ln)) {
        building.push(out); (closed ? wallOutlines : wallLoose).push(out);
        if (!curve) for (let i = 0; i + 1 < out.length; i++) straight.push({ a: out[i], b: out[i + 1], path: out });
        if (WALL_LAYER.test(ln) && !NOT_WALL_LAYER.test(ln)) {
          wallLayerPaths.add(out);
          if (curve) wallCurves.push({ pts: out, glass: GLASS.test(ln), alone: true });
          else for (let i = 0; i + 1 < out.length; i++) wallLines.push({ a: out[i], b: out[i + 1], glass: GLASS.test(ln) });
        }
        // A curve on another building layer (a curved glass enclosure drawn on layer 0): only as a pair.
        else if (curve && !BUILDING_PART.test(ln)) wallCurves.push({ pts: out, glass: true, alone: false });
        if (closed && COLUMN.test(ln)) columnOutlines.push(out);
      }
      else {
        if (!DIM_LAYER.test(ln)) noteLines.push(out);
        if (!curve) for (let i = 0; i + 1 < out.length; i++) noteSegs.push({ a: out[i], b: out[i + 1] });
      }
    };
    for (const e of entities ?? []) {
      if (e.inPaperSpace) continue;
      const layer = layers[e.layer];
      if (layer && (layer.frozen || layer.visible === false)) continue;
      const ext = e.extrusionDirection ?? e.extrusion ?? (e.extrusionDirectionZ !== undefined
        ? { x: e.extrusionDirectionX ?? 0, y: e.extrusionDirectionY ?? 0, z: e.extrusionDirectionZ } : undefined);
      const em = m.clone().multiply(ocs(ext));
      switch (e.type) {
        case 'INSERT': {
          const blk = blocks[e.name]; if (!blk || depth > 12) break;
          const base = blk.position ?? { x: 0, y: 0, z: 0 };
          const kind = mode === 'box' ? null : kindOf(e);
          const cluster = kind && holdsPieces(e.name);
          // A desk-and-chair block placed again and again (an open-plan workstation) whose desk is drawn as lines.
          const station = !kind && mode !== 'box' && mode !== 'piece' && isStation(e.name);
          const inner = mode === 'box' ? 'box' : mode === 'piece' || (kind && !cluster) ? 'piece'
            : station || mode === 'furniture' || FURN_LAYER.test(layerOf(e)) ? 'furniture' : 'plan';
          const cols = Math.max(1, e.columnCount ?? 1), rows = Math.max(1, e.rowCount ?? 1);
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const p = e.position ?? { x: 0, y: 0, z: 0 };
            const placed = em.clone()
              .multiply(new THREE.Matrix4().makeTranslation(p.x, p.y, 0))
              .multiply(new THREE.Matrix4().makeRotationZ((e.rotation ?? 0) * Math.PI / 180))
              .multiply(new THREE.Matrix4().makeTranslation(c * (e.columnSpacing ?? 0), r * (e.rowSpacing ?? 0), 0))
              .multiply(new THREE.Matrix4().makeScale(e.xScale ?? 1, e.yScale ?? 1, 1));
            const im = placed.clone().multiply(new THREE.Matrix4().makeTranslation(-base.x, -base.y, 0));
            walk(blk.entities, im, inner, depth + 1, box);
            if (mode !== 'box' && mode !== 'piece' && !(kind && !cluster) && holdsPieces(e.name)) tableOutlines(blk.entities, im, e.name);
            else if (station) tableOutlines(blk.entities, im, e.name, true);
            if (!kind && mode !== 'box' && mode !== 'piece' && COLUMN.test(`${baseName(e.name)} ${layerOf(e)}`)) {
              const b = blockBox(e.name);
              if (!b.isEmpty()) {
                const mid = b.getCenter(new THREE.Vector2()), size = b.getSize(new THREE.Vector2()), el = placed.elements;
                const at = new THREE.Vector3(mid.x, mid.y, 0).applyMatrix4(placed), ax = new THREE.Vector3(1, 0, 0).transformDirection(placed);
                columns.push({ x: at.x, y: at.y, w: size.x * Math.hypot(el[0], el[1]), d: size.y * Math.hypot(el[4], el[5]), rotation: Math.atan2(ax.y, ax.x) * 180 / Math.PI, round: false });
              }
            }
            if (kind && !cluster) {
              const b = blockBox(e.name); if (b.isEmpty()) continue;
              const mid = b.getCenter(new THREE.Vector2()), size = b.getSize(new THREE.Vector2());
              const at = new THREE.Vector3(mid.x, mid.y, 0).applyMatrix4(placed);
              const ax = new THREE.Vector3(1, 0, 0).transformDirection(placed), el = placed.elements;
              const sx = Math.hypot(el[0], el[1]), sy = Math.hypot(el[4], el[5]);
              const piece: LayoutPiece = { kind, name: e.name, x: at.x, y: at.y, w: size.x * sx, d: size.y * sy, rotation: Math.atan2(ax.y, ax.x) * 180 / Math.PI };
              pieces.push(piece);
              if (kind === 'table' && TABLE.test(`${baseName(e.name)} ${baseName(e.layer)}`)) namedTables.add(piece);
            }
          }
          break;
        }
        case 'LINE': { const [a, b] = e.vertices ?? []; if (a && b) line([a, b], false, e, m); break; }
        case 'MLINE': {                         // each line of the multiline: vertex + miter × its offset
          const vs = e.vertices ?? [], lines = Math.max(1, ...vs.map((v: Any) => v.offsets.length));
          for (let j = 0; j < lines; j++)
            line(vs.map((v: Any) => { const o = Number.isFinite(v.offsets[j]) ? v.offsets[j] : 0; return { x: v.x + v.miter.x * o, y: v.y + v.miter.y * o }; }), !!(e.flags & 2), e, em);
          break;
        }
        case 'LWPOLYLINE': line(polyPoints(e.vertices ?? [], !!e.shape), !!e.shape, e, em, (e.vertices ?? []).some((v: Any) => v.bulge)); break;
        case 'POLYLINE':
          if (!(e.flags & (16 | 64))) line(polyPoints(e.vertices ?? [], !!(e.flags & 1)), !!(e.flags & 1), e, e.flags & 8 ? m : em, (e.vertices ?? []).some((v: Any) => v.bulge));
          break;
        case 'ARC': {
          const pts = arcPoints(e.center, e.radius, e.startAngle ?? 0, e.endAngle ?? 2 * Math.PI);
          line(pts, false, e, em, true);
          if ((mode === 'plan' || mode === 'furniture') && pts.length >= 3 && e.center && !FURN_LAYER.test(layerOf(e))) {
            const at = (p: Any) => { const v = new THREE.Vector3(p.x, p.y, 0).applyMatrix4(em); return { x: v.x, y: v.y }; };
            arcs.push({ c: at(e.center), a: at(pts[0]), b: at(pts[pts.length - 1]), mid: at(pts[Math.floor(pts.length / 2)]) });
          }
          break;
        }
        case 'CIRCLE': { const pts = arcPoints(e.center, e.radius, 0, 2 * Math.PI); pts.pop(); line(pts, true, e, em, true); break; }
        case 'SOLID': case 'TRACE': {
          const v = e.points ?? e.vertices ?? []; if (v.length < 3) break;
          line(v.length > 3 ? [v[0], v[1], v[3], v[2]] : v.slice(0, 3), true, e, em); break;
        }
        case 'ELLIPSE': case 'SPLINE': {
          const pts = e.type === 'SPLINE' ? (e.fitPoints?.length ? e.fitPoints : e.controlPoints) ?? [] : (() => {
            const c = e.center, mj = e.majorAxisEndPoint, k = e.axisRatio ?? 1, a0 = e.startAngle ?? 0;
            let a1 = e.endAngle ?? 2 * Math.PI; while (a1 <= a0) a1 += 2 * Math.PI;
            return Array.from({ length: 33 }, (_, i) => { const t = a0 + (a1 - a0) * i / 32; return { x: c.x + mj.x * Math.cos(t) - mj.y * k * Math.sin(t), y: c.y + mj.y * Math.cos(t) + mj.x * k * Math.sin(t) }; });
          })();
          line(pts, false, e, m, true); break;
        }
        case 'TEXT': case 'MTEXT': {
          if (mode !== 'plan') break;                    // (a room's name may sit on a dimension layer)
          const at = e.startPoint ?? e.position, t = String(e.text ?? '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;|[{}]/g, ' ').replace(/\s+/g, ' ').trim();
          if (!at || !t || t.length > 80 || /^[\d\s.,:'"×x+/-]+$/.test(t)) break;      // room names, not numbers
          const v = new THREE.Vector3(at.x, at.y, 0).applyMatrix4(m);
          texts.push({ text: t, x: v.x, y: v.y, h: e.textHeight ?? e.height ?? 0 });
          break;
        }
        // DIMENSION, HATCH, LEADER, viewports…: not part of the building.
      }
    }
  }
  walk(dxf.entities, new THREE.Matrix4(), 'plan', 0);
  if (!building.length) {
    // The walls in an external reference (XREF) are not in the file at all.
    const xref = Object.values(blocks).some((b: Any) => (b.type & 4) || b.xrefPath);
    if (xref && !furnitureLayerLines.length && !noteLines.length)
      throw new Error('The walls of this drawing are in an external reference (XREF), which is not inside the file. In AutoCAD, bind it (XREF → Bind), save, and import again.');
    // A loop, not push(...lines): a big drawing has more lines than a call can take as arguments.
    for (const line of furnitureLayerLines.length ? furnitureLayerLines : noteLines) building.push(line);
  }
  if (!building.length) {
    const layers = [...layerCount].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, n]) => `${name} (${n})`).join(', ');
    throw new Error(layers ? `No walls found in this drawing: its lines are all inside desk and chair blocks or on dimension layers (${layers}).`
      : 'No lines found in this drawing\'s model space. If the plan is in a layout (paper space) or an external reference, copy or bind it into the model, save, and import again.');
  }

  // Walls drawn on a dimension or note layer: two long parallel lines a wall's thickness apart.
  for (const pair of wallPairs(noteSegs, cmPerUnit)) {
    building.push(pair); wallLoose.push(pair);
    wallLines.push({ a: pair[0], b: pair[1], glass: false });
  }
  const { minX, minY, maxX, maxY } = mainExtent(building);
  const insideBox = (p: XY) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
  const keep = (paths: XY[][]) => paths.filter(path => path.some(insideBox));

  // Stair treads come out of the building lines (drawn into the picture they read as a solid wall): kept
  // under the plan as drawing, and each flight becomes a stair.
  const flights = findStairs(straight.filter(l => insideBox(l.a) && insideBox(l.b)), cmPerUnit);
  const treadPaths = new Set(flights.flatMap(f => f.paths));
  if (treadPaths.size) {
    const kept = building.filter(path => !treadPaths.has(path));
    building.length = 0; for (const path of kept) building.push(path);
    for (const path of treadPaths) furniture.push(path);
  }
  const doorArcs = doorSwings(arcs.filter(a => insideBox(a.c)), straight, cmPerUnit);
  // Walls on any other building layer (a stairs, column or "0" layer): two long parallel lines a wall's
  // thickness apart, the stair treads left out.
  for (const pair of wallPairs(straight.filter(l => !wallLayerPaths.has(l.path) && !treadPaths.has(l.path) && insideBox(l.a) && insideBox(l.b)), cmPerUnit))
    wallLines.push({ a: pair[0], b: pair[1], glass: false });

  const extent = Math.max(maxX - minX, maxY - minY);
  const unit = statedUnit ? { cm: statedUnit[0] * 100, name: statedUnit[1], guessed: statedUnit !== UNIT_M[dxf.header?.$INSUNITS as number] } : guessUnit(extent);
  const shapes = [...outlines, ...joinedShapes(loose, 0.5 / cmPerUnit)];
  // A table drawn on a wall layer: from those shapes, only one with three chairs or more round it.
  const wallShapes = [...wallOutlines.filter(p => p.length >= 4), ...joinedShapes(wallLoose, 0.5 / cmPerUnit)];
  // Chairs drawn as loose lines, on a furniture layer or among the building's lines: found by repetition,
  // kept only beside a table (a row of washbasins or WCs repeats too, but no table stands by it).
  const looseChairs = repeatedChairs([...furnitureLayerLines, ...building].filter(path => path.some(insideBox)), cmPerUnit)
    .filter(c => !pieces.some(p => p.kind === 'chair' && Math.hypot(p.x - c.x, p.y - c.y) * cmPerUnit < 40));
  const found = tablesByChairs([...pieces.filter(insideBox), ...looseChairs], namedTables, shapes.filter(path => path.some(insideBox)), cmPerUnit,
    wallShapes.filter(path => path.some(insideBox)), new Set(looseChairs));
  return { unit, bounds: { minX, minY, maxX, maxY }, building: keep(building), furniture: keep(furniture),
    texts: texts.filter(insideBox), pieces: found,
    curveWalls: curveWalls(wallCurves.filter(c => c.pts.some(insideBox)), cmPerUnit),
    drawn: drawnPieces([...outlines, ...loose].filter(path => path.some(insideBox)), found, cmPerUnit, { minX, minY, maxX, maxY }),
    wallLines: wallLines.filter(l => insideBox(l.a) || insideBox(l.b)),
    columns: layoutColumns(columns, columnOutlines, cmPerUnit).filter(insideBox),
    doorArcs, stairs: flights.map(({ paths: _, ...f }) => f) };
}

/** Chairs drawn as loose lines (exploded blocks, copied and pasted): the same short curves and lines
 *  repeat once per chair. Paths up to 1 m that occur three times or more (same length, corners and span,
 *  to 2 cm) are gathered where they touch; each gathering of chair size is a chair. Drawing units. */
export function repeatedChairs(paths: XY[][], cm: number): LayoutPiece[] {
  const info = paths.map(path => {
    let len = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < path.length; i++) {
      const p = path[i]; if (i) len += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y);
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    const a = path[0], b = path[path.length - 1];
    return { path, len: len * cm, span: Math.hypot(maxX - minX, maxY - minY) * cm,
      sig: `${Math.round(len * cm / 2)}|${path.length}|${Math.round(Math.hypot(b.x - a.x, b.y - a.y) * cm / 2)}` };
  }).filter(x => x.len >= 5 && x.span <= 100);
  const count = new Map<string, number>();
  for (const x of info) count.set(x.sig, (count.get(x.sig) ?? 0) + 1);
  const repeated = info.filter(x => (count.get(x.sig) ?? 0) >= 3 && (count.get(x.sig) ?? 0) <= 2000).map(x => x.path);
  const out: LayoutPiece[] = [];
  for (const g of touchingGroups(repeated, 3 / cm)) {
    const w = (g.maxX - g.minX) * cm, d = (g.maxY - g.minY) * cm;
    if (g.paths.length < 3 || shapeKind(w, d) !== 'chair') continue;
    out.push({ kind: 'chair', name: 'shape', x: (g.minX + g.maxX) / 2, y: (g.minY + g.maxY) / 2, w: w / cm, d: d / cm, rotation: 0 });
  }
  return out;
}

/** Paths that touch, in groups: two paths are joined when a corner of one lies within `tol` of the other
 *  (an end on a line, a T, a crossing near a corner). Each group's paths and its box. */
export function touchingGroups(paths: XY[][], tol: number): { paths: XY[][]; minX: number; minY: number; maxX: number; maxY: number }[] {
  const parent = paths.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const join = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[x] = y; };
  const cell = Math.max(tol * 20, 1e-9), grid = new Map<string, { i: number; a: XY; b: XY }[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  paths.forEach((path, i) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k], b = path[k + 1], seg = { i, a, b };
      const x0 = Math.floor((Math.min(a.x, b.x) - tol) / cell), x1 = Math.floor((Math.max(a.x, b.x) + tol) / cell);
      const y0 = Math.floor((Math.min(a.y, b.y) - tol) / cell), y1 = Math.floor((Math.max(a.y, b.y) + tol) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;                // a very long line: joined from the other side
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const c = `${x},${y}`; const list = grid.get(c); if (list) list.push(seg); else grid.set(c, [seg]); }
    }
  });
  const near = (p: XY, a: XY, b: XY) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= tol;
  };
  paths.forEach((path, i) => { for (const p of path) for (const s of grid.get(key(p.x, p.y)) ?? []) if (s.i !== i && find(s.i) !== find(i) && near(p, s.a, s.b)) join(i, s.i); });
  const groups = new Map<number, { paths: XY[][]; minX: number; minY: number; maxX: number; maxY: number }>();
  paths.forEach((path, i) => {
    const r = find(i), g = groups.get(r) ?? { paths: [], minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    g.paths.push(path);
    for (const p of path) { g.minX = Math.min(g.minX, p.x); g.minY = Math.min(g.minY, p.y); g.maxX = Math.max(g.maxX, p.x); g.maxY = Math.max(g.maxY, p.y); }
    groups.set(r, g);
  });
  return [...groups.values()];
}

/** Lines that are a wall's two faces: 1.5 m or longer, parallel, 8–40 cm apart, side by side for 70 % of the
 *  shorter. Each such line, as a two-point path (drawing units). */
export function wallPairs(lines: { a: XY; b: XY }[], cm: number): XY[][] {
  type L = { a: XY; b: XY; len: number; dir: XY; ang: number };
  const long: L[] = [];
  for (const l of lines) {
    const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, len = Math.hypot(dx, dy);
    if (len * cm < 150) continue;
    let ang = Math.atan2(dy, dx) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180;
    long.push({ ...l, len, dir: { x: dx / len, y: dy / len }, ang });
  }
  const out = new Set<L>();
  for (const p of long) for (const q of long) {
    if (p === q || (out.has(p) && out.has(q))) continue;
    if (Math.abs(((q.ang - p.ang + 90) % 180 + 180) % 180 - 90) > 1) continue;
    const n = { x: -p.dir.y, y: p.dir.x }, across = (v: XY) => (v.x - p.a.x) * n.x + (v.y - p.a.y) * n.y;
    const g1 = across(q.a) * cm, g2 = across(q.b) * cm, gap = Math.abs((g1 + g2) / 2);
    if (gap < 8 || gap > 40 || Math.abs(g1 - g2) > 3) continue;
    const along = (v: XY) => (v.x - p.a.x) * p.dir.x + (v.y - p.a.y) * p.dir.y;
    const lo = Math.max(0, Math.min(along(q.a), along(q.b))), hi = Math.min(p.len, Math.max(along(q.a), along(q.b)));
    if (hi - lo < 0.7 * Math.min(p.len, q.len)) continue;
    out.add(p); out.add(q);
  }
  return [...out].map(l => [l.a, l.b]);
}

/** Straight flights: six or more parallel lines of one length (60–400 cm), side by side at one spacing of
 *  20–40 cm (a stair's going), covering the same stretch. Drawing units in and out. */
export function findStairs(lines: { a: XY; b: XY; path: XY[] }[], cm: number) {
  type L = { a: XY; b: XY; path: XY[]; ang: number; len: number; dir: XY; mid: XY };
  const groups = new Map<string, L[]>();
  for (const l of lines) {
    const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, len = Math.hypot(dx, dy), lenCm = len * cm;
    if (lenCm < 60 || lenCm > 400 || l.path.length !== 2) continue;
    let ang = Math.atan2(dy, dx) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180;
    const key = `${Math.round(ang) % 180}:${Math.round(lenCm / 10)}`;
    const item = { ...l, ang, len, dir: { x: dx / len, y: dy / len }, mid: { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 } };
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const out: { x: number; y: number; width: number; depth: number; rotation: number; treads: number; paths: XY[][] }[] = [];
  const used = new Set<L>();
  for (const group of groups.values()) {
    if (group.length < 6) continue;
    const d = group[0].dir, n = { x: -d.y, y: d.x }, o = group[0].mid;
    const across = (p: XY) => (p.x - o.x) * n.x + (p.y - o.y) * n.y, along = (p: XY) => (p.x - o.x) * d.x + (p.y - o.y) * d.y;
    // Lines in a row: one after another across, each starting where the last did (the same stretch along).
    const sorted = group.filter(l => !used.has(l)).sort((p, q) => across(p.mid) - across(q.mid));
    let run: L[] = [];
    const close = () => {
      if (run.length >= 6) {
        const first = run[0], last = run[run.length - 1], depth = across(last.mid) - across(first.mid);
        const c = { x: (first.mid.x + last.mid.x) / 2, y: (first.mid.y + last.mid.y) / 2 };
        out.push({ x: c.x, y: c.y, width: first.len, depth, rotation: Math.atan2(d.y, d.x) * 180 / Math.PI, treads: run.length, paths: run.map(l => l.path) });
        run.forEach(l => used.add(l));
      }
      run = [];
    };
    for (const l of sorted) {
      const prev = run[run.length - 1];
      if (prev) {
        const gap = (across(l.mid) - across(prev.mid)) * cm, shift = Math.abs(along(l.mid) - along(prev.mid)) * cm;
        const going = run.length >= 2 ? (across(prev.mid) - across(run[run.length - 2].mid)) * cm : gap;
        if (gap < 0.5) continue;                                   // the same line twice
        if (gap < 20 || gap > 40 || shift > 10 || Math.abs(gap - going) > 4) close();
      }
      run.push(l);
    }
    close();
  }
  return out;
}

/** Door swings: an arc of 75–105° and 35–130 cm radius with a straight leaf from its centre (the hinge) to
 *  one of its ends, as a door block draws it. A chair's curved back has no such leaf. */
export function doorSwings(arcs: { c: XY; a: XY; b: XY; mid: XY }[], lines: { a: XY; b: XY }[], cm: number) {
  const cell = 150 / cm, grid = new Map<string, { a: XY; b: XY }[]>(), key = (p: XY) => `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
  for (const l of lines) for (const p of [l.a, l.b]) { const k = key(p); grid.set(k, [...(grid.get(k) ?? []), l]); }
  const near = (p: XY, q: XY, tol: number) => Math.hypot(p.x - q.x, p.y - q.y) <= tol;
  const out: { hinge: XY; a: XY; b: XY }[] = [];
  for (const arc of arcs) {
    const ra = Math.hypot(arc.a.x - arc.c.x, arc.a.y - arc.c.y), rb = Math.hypot(arc.b.x - arc.c.x, arc.b.y - arc.c.y), r = (ra + rb) / 2;
    if (r * cm < 35 || r * cm > 130 || Math.abs(ra - rb) > 0.05 * r) continue;
    const ua = { x: (arc.a.x - arc.c.x) / ra, y: (arc.a.y - arc.c.y) / ra }, ub = { x: (arc.b.x - arc.c.x) / rb, y: (arc.b.y - arc.c.y) / rb };
    const sweep = Math.acos(Math.max(-1, Math.min(1, ua.x * ub.x + ua.y * ub.y))) * 180 / Math.PI;
    // A quarter arc: its middle lies between its ends (not round the far side, as a 270° arc's would).
    const bis = { x: ua.x + ub.x, y: ua.y + ub.y }, mid = { x: arc.mid.x - arc.c.x, y: arc.mid.y - arc.c.y };
    if (sweep < 75 || sweep > 105 || bis.x * mid.x + bis.y * mid.y <= 0) continue;
    const tol = Math.max(8 / cm, 0.12 * r);
    const leaf = [arc.a, arc.b].some(end => (grid.get(key(arc.c)) ?? []).concat(grid.get(key(end)) ?? []).some(l =>
      (near(l.a, arc.c, tol) && near(l.b, end, tol)) || (near(l.b, arc.c, tol) && near(l.a, end, tol))));
    if (!leaf) continue;
    if (out.some(o => near(o.hinge, arc.c, 5 / cm))) continue;     // the same door drawn twice
    out.push({ hinge: arc.c, a: arc.a, b: arc.b });
  }
  return out;
}

/** Desks drawn as loose lines: two parallel lines of the same length, side by side, 1–8 m long and 0.5–2.5 m
 *  apart, are a desk's front and back edges. The biggest of those sharing a centre is kept. */
export function lineDesks(entities: Any[], m: THREE.Matrix4, cm: number): { x: number; y: number; w: number; d: number; rotation: number }[] {
  const segs: { a: THREE.Vector2; b: THREE.Vector2; len: number }[] = [];
  for (const e of entities ?? []) {
    if (e.type !== 'LINE' || (e.vertices ?? []).length < 2) continue;
    const [a, b] = e.vertices.slice(0, 2).map((v: Any) => { const p = new THREE.Vector3(v.x, v.y, 0).applyMatrix4(m); return new THREE.Vector2(p.x, p.y); });
    const len = a.distanceTo(b) * cm;
    if (len >= 100 && len <= 800) segs.push({ a, b, len });
  }
  const found: { x: number; y: number; w: number; d: number; rotation: number }[] = [], tol = 3 / cm;
  for (let i = 0; i < segs.length && i < 400; i++) for (let j = i + 1; j < segs.length && j < 400; j++) {
    const s = segs[i], t = segs[j];
    if (Math.abs(s.len - t.len) > 0.03 * Math.max(s.len, t.len)) continue;
    const u = s.b.clone().sub(s.a).normalize(), n = new THREE.Vector2(-u.y, u.x);
    const tu = t.b.clone().sub(t.a).normalize();
    if (Math.abs(u.x * tu.y - u.y * tu.x) > 0.02) continue;                 // not parallel
    const ta = t.a.clone().sub(s.a), tb = t.b.clone().sub(s.a);
    const along = [ta.dot(u), tb.dot(u)].sort((p, q) => p - q), sl = s.len / cm;
    if (Math.abs(along[0]) > tol * 3 || Math.abs(along[1] - sl) > tol * 3) continue;   // not side by side
    const gap = Math.abs(ta.dot(n)) * cm;
    if (gap < 50 || gap > 250) continue;
    const long = Math.max(s.len, gap), short = Math.min(s.len, gap);
    if (long < 100 || shapeKind(long, short) === 'chair') continue;
    // A third such line between them: stair treads or a slatted screen, not a desk's two edges.
    const off = ta.dot(n), between = segs.some((k, x) => x !== i && x !== j && Math.abs(k.len - s.len) <= 0.03 * s.len && (() => {
      const ka = k.a.clone().sub(s.a), kb = k.b.clone().sub(s.a), o = ka.dot(n), ku = k.b.clone().sub(k.a).normalize();
      return Math.abs(u.x * ku.y - u.y * ku.x) <= 0.02 && Math.abs(kb.dot(n) - o) < tol && Math.min(Math.abs(o), Math.abs(o - off)) * cm > 8 && o * Math.sign(off) > 0 && Math.abs(o) < Math.abs(off)
        && Math.min(ka.dot(u), kb.dot(u)) < sl * 0.5 && Math.max(ka.dot(u), kb.dot(u)) > sl * 0.5;
    })());
    if (between) continue;
    const mid = s.a.clone().add(s.b).add(t.a).add(t.b).multiplyScalar(0.25);
    found.push({ x: mid.x, y: mid.y, w: s.len / cm, d: gap / cm, rotation: Math.atan2(u.y, u.x) * 180 / Math.PI });
  }
  found.sort((p, q) => q.w * q.d - p.w * p.d);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some(k => Math.hypot(k.x - f.x, k.y - f.y) * cm < 40 || insideRect(f, k))) kept.push(f);
  return kept;
}
function insideRect(p: { x: number; y: number }, r: { x: number; y: number; w: number; d: number; rotation: number }) {
  const a = r.rotation * Math.PI / 180, dx = p.x - r.x, dy = p.y - r.y;
  return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= r.w / 2 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= r.d / 2;
}

/** Tables go with chairs. A table known only by its size or as a rectangle (no "desk" / "table" in its name)
 *  is kept when a chair stands beside it: a sofa, a cabinet or a stair landing of desk size has none. And a
 *  closed furniture outline of table size (a diamond, a boat-shaped boardroom table, a round café table) with
 *  two or more chairs beside it is a table, its size and direction those of the tightest rectangle round it. */
function tablesByChairs(pieces: LayoutPiece[], named: Set<LayoutPiece>, outlines: XY[][], cm: number, wallShapes: XY[][] = [], needTable = new Set<LayoutPiece>()): LayoutPiece[] {
  const chairs = pieces.filter(p => p.kind === 'chair'), reach = 80 / cm;      // a chair's centre within 80 cm of the edge
  const cell = 200 / cm, grid = new Map<string, LayoutPiece[]>(), at = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const c of chairs) { const k = at(c.x, c.y); grid.set(k, [...(grid.get(k) ?? []), c]); }
  const chairsBeside = (t: LayoutPiece) => {
    const a = t.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), r = Math.hypot(t.w, t.d) / 2 + reach;
    let n = 0, shaped = 0;
    for (let i = Math.floor((t.x - r) / cell); i <= Math.floor((t.x + r) / cell); i++)
      for (let j = Math.floor((t.y - r) / cell); j <= Math.floor((t.y + r) / cell); j++)
        for (const c of grid.get(`${i},${j}`) ?? []) {
          const dx = c.x - t.x, dy = c.y - t.y, u = Math.abs(dx * cos + dy * sin), v = Math.abs(-dx * sin + dy * cos);
          if (u <= t.w / 2 + reach && v <= t.d / 2 + reach && !(u < t.w / 2 - reach / 4 && v < t.d / 2 - reach / 4)) {   // round it, not on it
            if (needTable.has(c)) shaped++; else n++;
          }
        }
    // Chairs known only by their repeated lines vouch for a table three or more together (a WC or two by
    // a toilet's partition is no meeting).
    return shaped >= 3 ? n + shaped : n;
  };
  const kept = pieces.filter(p => p.kind === 'chair' || named.has(p) || chairsBeside(p) > 0);
  const tables = kept.filter(p => p.kind === 'table');
  const covered = (x: number, y: number, list: LayoutPiece[]) => list.some(t => {
    const a = t.rotation * Math.PI / 180, dx = x - t.x, dy = y - t.y;
    return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= t.w / 2 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= t.d / 2;
  });
  // Biggest first, so a table top drawn twice (an inner line) or a glass top on a frame counts once.
  const candidates = [...outlines.map(path => ({ path, need: 2 })), ...wallShapes.map(path => ({ path, need: 3 }))].map(c => ({ ...c, box: tightBox(c.path) })).filter(({ box }) => {
    const long = Math.max(box.w, box.d) * cm, short = Math.min(box.w, box.d) * cm;
    return short >= 55 && short <= 250 && long <= 1200 && long <= short * 6.5 && long * short >= 3000;
  }).sort((a, b) => b.box.w * b.box.d - a.box.w * a.box.d);
  for (const { box, need } of candidates) {
    if (covered(box.x, box.y, tables) || covered(box.x, box.y, chairs)) continue;
    // A desk already found within it or overlapping it (an L-shaped return round a desk read from its lines).
    if (tables.some(t => covered(t.x, t.y, [{ ...box, kind: 'table', name: '', w: box.w + 60 / cm, d: box.d + 60 / cm }]))) continue;
    const t: LayoutPiece = { kind: 'table', name: 'outline', ...box };
    // No chair stands in a table's middle: a curved booth or a lounge area round its chairs is no table.
    const inner = { ...t, w: t.w - 50 / cm, d: t.d - 50 / cm };
    if (inner.w > 0 && inner.d > 0 && chairs.some(c => covered(c.x, c.y, [inner]))) continue;
    if (chairsBeside(t) >= need) { tables.push(t); kept.push(t); }
  }
  // Chairs known only by their repeated lines stay where a table stands beside them.
  const byTable = (c: LayoutPiece) => tables.some(t => {
    const a = t.rotation * Math.PI / 180, dx = c.x - t.x, dy = c.y - t.y;
    return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= t.w / 2 + reach && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= t.d / 2 + reach;
  });
  return needTable.size ? kept.filter(p => !needTable.has(p) || byTable(p)) : kept;
}

type PlanFloor = PlanJson['floors'][number] & Record<string, unknown>;
type PlanWall = { id: string; start: XY; end: XY; thickness: number; height: number; color: string };
/** Completes what the plan reader (which reads a picture) found: the drawing's own partitions and walls it
 *  missed (thin and glass ones mostly), the columns, and no "doors" wider than a door (gaps it misread). */
export function addDrawingWalls(floor: PlanFloor, layout: CadLayout, toPlan: (p: XY) => XY, unitCm: number) {
  const walls = ((floor.walls ?? []) as unknown as PlanWall[]);
  const height = walls[0]?.height ?? 270, color = walls[0]?.color ?? '#444444';
  floor.doors = ((floor.doors ?? []) as { width: number }[]).filter(d => d.width <= 260) as never;
  // A new wall is left out where a wall already runs: most of it beside one, within half its thickness + 20 cm.
  const covered = (a: XY, b: XY, list: PlanWall[]) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y); if (!len) return true;
    let hits = 0;
    for (let i = 0; i <= 6; i++) {
      const p = { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 };
      if (list.some(w => {
        const wx = w.end.x - w.start.x, wy = w.end.y - w.start.y, wl = Math.hypot(wx, wy); if (!wl) return false;
        const cos = Math.abs((wx * (b.x - a.x) + wy * (b.y - a.y)) / (wl * len)); if (cos < 0.97) return false;
        // Only beside the wall, not past its end: else the pieces of a curve, end to end, each hide the next.
        const t = ((p.x - w.start.x) * wx + (p.y - w.start.y) * wy) / (wl * wl);
        if (t < -0.02 || t > 1.02) return false;
        return Math.hypot(p.x - (w.start.x + wx * t), p.y - (w.start.y + wy * t)) <= w.thickness / 2 + 20;
      })) hits++;
    }
    return hits >= 5;
  };
  let n = 0;
  for (const w of [...cadWalls(layout.wallLines, unitCm), ...(layout.curveWalls ?? [])].sort((p, q) => Math.hypot(q.end.x - q.start.x, q.end.y - q.start.y) - Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y))) {
    const start = toPlan(w.start), end = toPlan(w.end), thickness = Math.round(Math.max(5, Math.min(45, w.thickness * unitCm)) * 10) / 10;
    if (Math.hypot(end.x - start.x, end.y - start.y) < 30 || covered(start, end, walls)) continue;
    walls.push({ id: `cad-wall-${++n}`, start, end, thickness, height, color: w.glass ? '#b9d3dc' : color });
  }
  floor.walls = walls as never;
  const columns = (floor.columns ?? []) as unknown[];
  layout.columns.forEach((c, i) => columns.push({ id: `cad-column-${i + 1}`, position: toPlan(c), rotation: Math.round(-c.rotation * 10) / 10,
    shape: c.round ? 'round' : 'square', diameter: Math.round(Math.max(c.w, c.d) * unitCm), height, color: '#d9d9d9' }));
  floor.columns = columns as never;
}

/** A room's name from a drawing text: "KITCHEN 6000x5540" is Kitchen; door and window tags ("JD -1"), notes
 *  ("glass partition", "openable frame") and fittings are not rooms. Its type, for the floor finish. */
const ROOM_WORD = /room|cabin|office|meeting|conference|board|toilet|(^|[^a-z])wc([^a-z]|$)|wash ?room|restroom|bath|kitchen|pantry|store|storage|server|reception|waiting|lobby|canteen|cafeteria|dining|work ?station|area|lounge|training|lab|hall|corridor|passage|lift|electrical|(^|[^a-z])ups([^a-z]|$)|library|prayer|director|manager|accounts|admin|cafe|break|huddle|focus|locker|security|utility|janitor|housekeeping|archive|records?([^a-z]|$)|print|mail|balcony|terrace|lunch|bedroom|living/i;
const NOT_ROOM = /partition|frame|panel|jalli|spec|counter|machine|maker|plate|hand ?wash|sink|(^|[^a-z])tv([^a-z]|$)|(^|[^a-z])(dn|up)([^a-z]|$)|level|section|elevation|scale|north/i;
export function roomName(text: string): { name: string; area: number; type: string } | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const size = flat.match(/(\d{3,6})\s*[xX×*]\s*(\d{3,6})/);
  const name = flat.replace(/\(?\d{3,6}\s*[xX×*]\s*\d{3,6}.*$/, '').replace(/\bno\.?\s*of\b.*$/i, '').replace(/\s+\d{5,}.*$/, '').replace(/\bno\.?\s*\d+.*$/i, '')
    .replace(/\s*\/\s*/g, ' / ').replace(/[\s,:;-]+$/, '').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || name.length > 40 || !ROOM_WORD.test(name) || NOT_ROOM.test(name)) return null;
  const type = /toilet|(^|[^a-z])wc|wash ?room|restroom|bath/i.test(name) ? 'bathroom' : /kitchen/i.test(name) ? 'kitchen' : /canteen|cafeteria|cafe|dining|lunch/i.test(name) ? 'diningRoom'
    : /pantry/i.test(name) ? 'pantry' : /store|storage|locker|archive/i.test(name) ? 'closet' : /reception|lobby|waiting/i.test(name) ? 'entryway'
    : /corridor|passage/i.test(name) ? 'hallway' : /cabin|office|meeting|conference|board|work ?station|director|manager|accounts|admin/i.test(name) ? 'office' : 'other';
  return { name: name.charAt(0).toUpperCase() + name.slice(1).toLowerCase(), area: size ? Number(size[1]) * Number(size[2]) : 0, type };
}
/** Room labels from the drawing's texts, in plan centimetres, the room with the biggest stated size first
 *  (a room's own tag before the "Washing area" noted inside it). */
export function roomLabels(texts: CadLayout['texts'], toPlan: (p: XY) => XY, unitCm: number) {
  const out: { x: number; y: number; name: string; type: string; area: number }[] = [];
  for (const t of texts) {
    const room = roomName(t.text); if (!room) continue;
    // A text is placed by its left end: its middle is about half its width on (0.6 × height a letter).
    const at = toPlan({ x: t.x + Math.min(room.name.length, 18) * t.h * 0.3, y: t.y });
    out.push({ ...at, ...room });
    void unitCm;
  }
  return out.sort((a, b) => b.area - a.area).map(({ area: _, ...l }) => l);
}

/** Doors from the drawing's door swings, each in the wall its hinge sits in: as wide as the swing's radius,
 *  hinged and opening as drawn. Two swings meeting in one opening are a double door. The plan reader's own
 *  door in the same place gives way. */
export function addDrawingDoors(floor: PlanFloor, swings: NonNullable<CadLayout['doorArcs']>, toPlan: (p: XY) => XY) {
  type W = { id: string; start: XY; end: XY; thickness: number };
  type D = { id: string; wallId: string; position: number; width: number; height: number; type: string; swingDirection: 'left' | 'right'; flipSide: boolean };
  const walls = (floor.walls ?? []) as unknown as W[];
  const found: (D & { centre: number; hinge: number; len: number })[] = [];
  for (const sw of swings) {
    const h = toPlan(sw.hinge), pa = toPlan(sw.a), pb = toPlan(sw.b);
    const r = (Math.hypot(pa.x - h.x, pa.y - h.y) + Math.hypot(pb.x - h.x, pb.y - h.y)) / 2;
    let best: { w: W; along: XY; open: XY; dist: number } | null = null;
    for (const w of walls) {
      const wx = w.end.x - w.start.x, wy = w.end.y - w.start.y, len = Math.hypot(wx, wy); if (len < r) continue;
      const u = { x: wx / len, y: wy / len };
      const t = ((h.x - w.start.x) * u.x + (h.y - w.start.y) * u.y);
      if (t < -5 || t > len + 5) continue;
      const dist = Math.abs((h.x - w.start.x) * -u.y + (h.y - w.start.y) * u.x);
      if (dist > w.thickness / 2 + 15) continue;
      // One end of the swing lies along the wall (the door shut), the other across it (the leaf open).
      const da = { x: (pa.x - h.x) / r, y: (pa.y - h.y) / r }, db = { x: (pb.x - h.x) / r, y: (pb.y - h.y) / r };
      const ca = Math.abs(da.x * u.x + da.y * u.y), cb = Math.abs(db.x * u.x + db.y * u.y);
      if (Math.max(ca, cb) < 0.9) continue;
      const [along, open] = ca >= cb ? [da, db] : [db, da];
      if (!best || dist < best.dist) best = { w, along, open, dist };
    }
    if (!best) continue;
    const { w } = best, len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y), u = { x: (w.end.x - w.start.x) / len, y: (w.end.y - w.start.y) / len };
    const hingeT = (h.x - w.start.x) * u.x + (h.y - w.start.y) * u.y, sign = Math.sign(best.along.x * u.x + best.along.y * u.y);
    const centre = hingeT + sign * r / 2;
    if (centre - r / 2 < -5 || centre + r / 2 > len + 5) continue;
    const n = { x: -u.y, y: u.x };
    found.push({ id: '', wallId: w.id, position: centre / len, width: Math.round(r), height: 210, type: 'single',
      swingDirection: sign < 0 ? 'left' : 'right', flipSide: best.open.x * n.x + best.open.y * n.y < 0, centre, hinge: hingeT, len });
  }
  // Pairs in one opening: hinges at its two sides, leaves meeting in the middle.
  const doors: D[] = [], gone = new Set<number>();
  found.forEach((d, i) => {
    if (gone.has(i)) return;
    const j = found.findIndex((e, k) => k > i && !gone.has(k) && e.wallId === d.wallId && Math.abs(e.centre - d.centre) <= (d.width + e.width) / 2 * 1.15
      && Math.abs(Math.abs(e.hinge - d.hinge) - (d.width + e.width)) <= 0.15 * (d.width + e.width));
    const { centre: _c, hinge: _h, len, ...door } = d;
    if (j < 0) { doors.push(door); return; }
    gone.add(j);
    const e = found[j], mid = (d.hinge + e.hinge) / 2;
    doors.push({ ...door, type: 'double', width: Math.round(d.width + e.width), position: mid / len });
  });
  const existing = ((floor.doors ?? []) as unknown as D[]);
  const kept = existing.filter(x => !doors.some(d => {
    if (d.wallId !== x.wallId) return false;
    const w = walls.find(v => v.id === d.wallId)!, len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
    return Math.abs(d.position - x.position) * len < (d.width + x.width) / 2;
  }));
  doors.forEach((d, i) => { d.id = `cad-door-${i + 1}`; });
  floor.doors = [...kept, ...doors] as never;
}

/** Columns from column blocks and closed outlines on column layers: 20–150 cm across and near square (a
 *  round one is a circle's outline), one per place (a block and its own outline count once). */
function layoutColumns(blocks: CadLayout['columns'], outlines: XY[][], cm: number): CadLayout['columns'] {
  const all = [...blocks];
  for (const path of outlines) {
    const box = tightBox(path);
    const round = path.length > 12 && path.every(p => Math.abs(Math.hypot(p.x - box.x, p.y - box.y) - box.w / 2) < box.w * 0.08);
    all.push({ ...box, round });
  }
  const out: CadLayout['columns'] = [];
  for (const c of all) {
    const long = Math.max(c.w, c.d) * cm, short = Math.min(c.w, c.d) * cm;
    if (short < 20 || long > 150 || long > short * 1.6) continue;
    if (out.some(o => Math.hypot(o.x - c.x, o.y - c.y) < Math.max(o.w, o.d) / 2)) continue;
    out.push(c);
  }
  return out;
}

/** Walls from the drawing's wall and partition lines: two parallel lines 4–45 cm apart, side by side for 30 cm
 *  or more, are a wall that thick along the stretch they share; a glass partition drawn as one line (1.2 m
 *  or longer: a glass door's leaf is shorter) is a 10 cm glass wall. Drawing units in and out (thickness too). */
export function cadWalls(lines: CadLayout['wallLines'], cm: number): { start: XY; end: XY; thickness: number; glass: boolean }[] {
  type Seg = { a: XY; b: XY; glass: boolean; ang: number; len: number; dir: XY; used: boolean };
  const segs: Seg[] = [];
  for (const l of lines) {
    const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y, len = Math.hypot(dx, dy);
    if (len * cm < 30) continue;
    let ang = Math.atan2(dy, dx) * 180 / Math.PI; ang = ((ang % 180) + 180) % 180;
    const dir = { x: dx / len, y: dy / len };
    segs.push({ ...l, ang, len, dir, used: false });
  }
  // Group by direction (1° bins, a neighbour bin too), then pair each line with its nearest parallel partner.
  const bins = new Map<number, Seg[]>();
  for (const sgm of segs) { const k = Math.round(sgm.ang) % 180; bins.set(k, [...(bins.get(k) ?? []), sgm]); }
  const out: { start: XY; end: XY; thickness: number; glass: boolean }[] = [];
  const minGap = 4 / cm, maxGap = 45 / cm, minRun = 30 / cm;
  for (const sgm of [...segs].sort((p, q) => q.len - p.len)) {
    if (sgm.used) continue;
    const k = Math.round(sgm.ang) % 180, n = { x: -sgm.dir.y, y: sgm.dir.x };
    const along = (p: XY) => (p.x - sgm.a.x) * sgm.dir.x + (p.y - sgm.a.y) * sgm.dir.y;
    const across = (p: XY) => (p.x - sgm.a.x) * n.x + (p.y - sgm.a.y) * n.y;
    let best: { t: Seg; gap: number; lo: number; hi: number } | null = null;
    for (const kk of [k, (k + 1) % 180, (k + 179) % 180]) for (const t of bins.get(kk) ?? []) {
      if (t === sgm || t.used) continue;
      const diff = Math.abs(((t.ang - sgm.ang + 90) % 180 + 180) % 180 - 90); if (diff > 1.5) continue;
      const g1 = across(t.a), g2 = across(t.b), gap = Math.abs((g1 + g2) / 2);
      if (gap < minGap || gap > maxGap || Math.abs(g1 - g2) > minGap) continue;
      const lo = Math.max(0, Math.min(along(t.a), along(t.b))), hi = Math.min(sgm.len, Math.max(along(t.a), along(t.b)));
      if (hi - lo < minRun) continue;
      if (!best || gap < best.gap) best = { t, gap, lo, hi };
    }
    if (best) {
      const off = (across(best.t.a) + across(best.t.b)) / 4;   // half way between the two lines
      const at = (u: number) => ({ x: sgm.a.x + sgm.dir.x * u + n.x * off, y: sgm.a.y + sgm.dir.y * u + n.y * off });
      out.push({ start: at(best.lo), end: at(best.hi), thickness: best.gap, glass: sgm.glass || best.t.glass });
      // What is left of the longer line beyond the shared stretch can pair again (an L of walls drawn as one line).
      sgm.used = true; if (best.hi - best.lo > best.t.len * 0.8) best.t.used = true;
    } else if (sgm.glass && sgm.len * cm >= 120) {        // shorter: a glass door's leaf, drawn on the glass layer
      out.push({ start: sgm.a, end: sgm.b, thickness: 10 / cm, glass: true }); sgm.used = true;
    }
  }
  return out;
}

/** Loose lines and arcs that meet end to end (within `tol`) joined into one shape each: a table top drawn
 *  as four lines, or a boardroom table as lines and arcs (or one curve whose ends meet). As their points. */
function joinedShapes(paths: XY[][], tol: number): XY[][] {
  const parent = paths.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const ends = new Map<string, number>(), key = (p: XY) => `${Math.round(p.x / tol)},${Math.round(p.y / tol)}`;
  paths.forEach((path, i) => {
    for (const p of [path[0], path[path.length - 1]]) {
      const k = key(p), j = ends.get(k);
      if (j === undefined) ends.set(k, i); else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, XY[][]>();
  paths.forEach((path, i) => { const r = find(i); const g = groups.get(r); if (g) g.push(path); else groups.set(r, [path]); });
  const out: XY[][] = [];
  const shut = (path: XY[]) => path.length > 3 && Math.hypot(path[0].x - path[path.length - 1].x, path[0].y - path[path.length - 1].y) <= tol * 2;
  for (const g of groups.values()) if ((g.length >= 2 || shut(g[0])) && g.length <= 400) { const pts: XY[] = []; for (const path of g) for (const p of path) pts.push(p); out.push(pts); }
  return out;
}

/** Curved walls: two curves running side by side 4–45 cm apart (the faces of one curved wall) make a wall
 *  along the middle, in pieces about 50 cm long; on a wall layer a curve with no partner, 1.5 m or longer,
 *  a 10 cm one. Curves off the wall layers (`alone` false) count only as a pair 3 m or longer. */
export function curveWalls(curves: { pts: XY[]; glass: boolean; alone: boolean }[], cm: number): { start: XY; end: XY; thickness: number; glass: boolean }[] {
  const length = (pts: XY[]) => pts.reduce((n, p, i) => i ? n + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0, 0);
  const along = (pts: XY[], step: number): XY[] => {
    const out = [pts[0]]; let left = step;
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1]; const b = pts[i];
      let seg = Math.hypot(b.x - a.x, b.y - a.y);
      while (seg >= left) { const t = left / seg; a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; out.push(a); seg -= left; left = step; }
      left -= seg;
    }
    const last = pts[pts.length - 1];
    if (Math.hypot(last.x - out[out.length - 1].x, last.y - out[out.length - 1].y) * cm > 10) out.push(last);
    return out;
  };
  const nearest = (p: XY, pts: XY[]) => {
    let best = { d: Infinity, q: p };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)), q = { x: a.x + dx * t, y: a.y + dy * t };
      const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < best.d) best = { d, q };
    }
    return best;
  };
  const list = curves.map(c => ({ ...c, len: length(c.pts) * cm, used: false })).filter(c => c.len >= 30).sort((a, b) => b.len - a.len);
  const out: { start: XY; end: XY; thickness: number; glass: boolean }[] = [];
  for (const c of list) {
    if (c.used) continue;
    c.used = true;
    const samples = along(c.pts, 50 / cm);
    let partner: { other: typeof c; near: { d: number; q: XY }[]; gap: number } | null = null;
    for (const o of list) {
      if (o.used) continue;
      const near = samples.map(p => nearest(p, o.pts)), within = near.filter(n => n.d * cm >= 4 && n.d * cm <= 45);
      if (within.length < Math.max(2, samples.length * 0.5)) continue;
      const gaps = within.map(n => n.d).sort((a, b) => a - b), gap = gaps[Math.floor(gaps.length / 2)];
      if (!partner || within.length > partner.near.filter(n => n.d * cm >= 4 && n.d * cm <= 45).length) partner = { other: o, near, gap };
    }
    const pair = partner && (c.alone || partner.other.alone || c.len >= 300) ? partner : null;
    if (pair) {
      pair.other.used = true;
      // Where the other face is beside this one (the two faces need not be exactly parallel): the middle, as
      // thick as the gap there.
      const mids = samples.map((p, i) => { const n = pair.near[i]; return n.d * cm >= 4 && n.d * cm <= 45 ? { x: (p.x + n.q.x) / 2, y: (p.y + n.q.y) / 2, gap: n.d } : null; });
      for (let i = 1; i < mids.length; i++) { const a = mids[i - 1], b = mids[i]; if (a && b) out.push({ start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y }, thickness: (a.gap + b.gap) / 2, glass: c.glass || pair.other.glass }); }
    } else if (c.alone && c.len >= 150) {
      for (let i = 1; i < samples.length; i++) out.push({ start: samples[i - 1], end: samples[i], thickness: 10 / cm, glass: c.glass });
    }
  }
  return out;
}

/** The furniture drawn but not read as a chair or table (sofas, lounge chairs, round tables, poufs,
 *  counters), as footprints: the lines are drawn onto a 2.5 cm grid (thickened a little, so near-meeting
 *  lines close), each enclosed area of furniture size is filled (a rug or a room-sized outline stays an
 *  outline), and each solid that is more than a stroke (at least 20 cm through) becomes a piece, its
 *  outer edge traced and smoothed. Lines on a chair or table, and anything over 9 m, are left out. */
export function drawnPieces(paths: XY[][], pieces: LayoutPiece[], cm: number, bounds: { minX: number; minY: number; maxX: number; maxY: number }): DrawnShape[] {
  const step = 2.5 / cm, x0 = bounds.minX - 10 * step, y0 = bounds.minY - 10 * step;
  const nx = Math.ceil((bounds.maxX - x0) / step) + 10, ny = Math.ceil((bounds.maxY - y0) / step) + 10;
  if (nx * ny > 40e6) return [];                                         // a vast drawing: leave it out
  const onPiece = (x: number, y: number) => pieces.some(t => {
    const a = t.rotation * Math.PI / 180, dx = x - t.x, dy = y - t.y, g = 10 / cm;
    return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= t.w / 2 + g && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= t.d / 2 + g;
  });
  // 1 line, 2 outside, 3 filled.
  const grid = new Uint8Array(nx * ny);
  const mark = (i: number, j: number) => {
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) grid[jj * nx + ii] = 1;
    }
  };
  for (const path of paths) {
    let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
    for (const p of path) { px0 = Math.min(px0, p.x); py0 = Math.min(py0, p.y); px1 = Math.max(px1, p.x); py1 = Math.max(py1, p.y); }
    if (Math.max(px1 - px0, py1 - py0) * cm > 900 || onPiece((px0 + px1) / 2, (py0 + py1) / 2)) continue;
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k], b = path[k + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step * 2));
      for (let t = 0; t <= n; t++) mark(Math.floor((a.x + (b.x - a.x) * t / n - x0) / step), Math.floor((a.y + (b.y - a.y) * t / n - y0) / step));
    }
  }
  // The empty areas: the one touching the edge is outside; an enclosed one of furniture size is filled.
  const queue = new Int32Array(nx * ny), seen = new Uint8Array(nx * ny);
  const flood = (start: number, test: (k: number) => boolean, visit: (k: number) => void, eight = false) => {
    let head = 0, tail = 0; queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      const k = queue[head++], i = k % nx, j = (k - i) / nx; visit(k);
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if ((!a && !b) || (!eight && a && b)) continue;
        const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const q = jj * nx + ii; if (!seen[q] && test(q)) { seen[q] = 1; queue[tail++] = q; }
      }
    }
    return tail;
  };
  flood(0, k => grid[k] === 0, k => { grid[k] = 2; });
  const MAX_FILL_LONG = 300 / 2.5, MAX_FILL_SHORT = 170 / 2.5;
  for (let s = 0; s < grid.length; s++) {
    if (grid[s] !== 0 || seen[s]) continue;
    let i0 = Infinity, j0 = Infinity, i1 = -Infinity, j1 = -Infinity;
    const cells: number[] = [];
    flood(s, k => grid[k] === 0, k => { const i = k % nx, j = (k - i) / nx; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); cells.push(k); });
    const long = Math.max(i1 - i0, j1 - j0) + 1, short = Math.min(i1 - i0, j1 - j0) + 1;
    if (long <= MAX_FILL_LONG && short <= MAX_FILL_SHORT) for (const k of cells) grid[k] = 3;
  }
  // How far into the solid each cell is (cells; chamfer), to tell a piece from a stroke.
  const inner = new Float32Array(nx * ny);
  for (let k = 0; k < grid.length; k++) inner[k] = grid[k] === 1 || grid[k] === 3 ? 1e6 : 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (!inner[k]) continue;
    let v = inner[k];
    if (i > 0) v = Math.min(v, inner[k - 1] + 1); if (j > 0) v = Math.min(v, inner[k - nx] + 1);
    if (i > 0 && j > 0) v = Math.min(v, inner[k - nx - 1] + 1.41); if (j > 0 && i < nx - 1) v = Math.min(v, inner[k - nx + 1] + 1.41);
    inner[k] = v;
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; if (!inner[k]) continue;
    let v = inner[k];
    if (i < nx - 1) v = Math.min(v, inner[k + 1] + 1); if (j < ny - 1) v = Math.min(v, inner[k + nx] + 1);
    if (i < nx - 1 && j < ny - 1) v = Math.min(v, inner[k + nx + 1] + 1.41); if (j < ny - 1 && i > 0) v = Math.min(v, inner[k + nx - 1] + 1.41);
    inner[k] = v;
  }
  const out: DrawnShape[] = [];
  seen.fill(0);
  const solid = (k: number) => grid[k] === 1 || grid[k] === 3;
  for (let s = 0; s < grid.length; s++) {
    if (!solid(s) || seen[s]) continue;
    let i0 = Infinity, j0 = Infinity, i1 = -Infinity, j1 = -Infinity, deep = 0;
    const cells: number[] = [];
    flood(s, solid, k => { const i = k % nx, j = (k - i) / nx; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); deep = Math.max(deep, inner[k]); cells.push(k); }, true);
    const long = (Math.max(i1 - i0, j1 - j0) + 1) * 2.5, short = (Math.min(i1 - i0, j1 - j0) + 1) * 2.5;
    // At least 20 cm through (a stroke, a rug's edge or a partition line is thinner), 25 cm–9 m long.
    if (deep < 4 || long < 25 || long > 900 || short < 12) continue;
    // The grid's steps cut off, the outline straightened where within 3 cm of a line, then its corners
    // rounded (corner cutting, twice) so the sides come out smooth, and points dropped within half a cm.
    const cut = (ring: XY[]) => ring.flatMap((p, i) => { const q = ring[(i + 1) % ring.length]; return [{ x: 0.75 * p.x + 0.25 * q.x, y: 0.75 * p.y + 0.25 * q.y }, { x: 0.25 * p.x + 0.75 * q.x, y: 0.25 * p.y + 0.75 * q.y }]; });
    const smooth = simplifyRing(cut(cut(simplifyRing(cut(traceOutline(cells, nx).map(([i, j]) => ({ x: x0 + i * step, y: y0 + j * step }))), 3 / cm))), 0.5 / cm);
    if (smooth.length < 3) continue;
    const cx = x0 + (i0 + i1 + 1) / 2 * step, cy = y0 + (j0 + j1 + 1) / 2 * step;
    if (onPiece(cx, cy)) continue;
    out.push({ x: cx, y: cy, w: (i1 - i0 + 1) * step, d: (j1 - j0 + 1) * step, rings: [smooth], lines: [] });
  }
  return out;
}

/** The outer edge of a set of grid cells (row-major in a grid `nx` wide), as cell-corner points: every cell
 *  side with no cell beyond it, linked into loops; the longest loop. */
function traceOutline(cells: number[], nx: number): [number, number][] {
  const set = new Set(cells), W = nx + 1;
  const next = new Map<number, number[]>();
  const edge = (a: number, b: number) => { const list = next.get(a); if (list) list.push(b); else next.set(a, [b]); };
  for (const k of cells) {
    const i = k % nx, j = (k - i) / nx, v = (x: number, y: number) => y * W + x;
    // Counter-clockwise round each cell (x right, y up): bottom, right, top, left sides facing out.
    if (!set.has(k - nx)) edge(v(i, j), v(i + 1, j));
    if (!set.has(k + 1) || i === nx - 1) edge(v(i + 1, j), v(i + 1, j + 1));
    if (!set.has(k + nx)) edge(v(i + 1, j + 1), v(i, j + 1));
    if (!set.has(k - 1) || i === 0) edge(v(i, j + 1), v(i, j));
  }
  let best: number[] = [];
  const used = new Set<string>();
  for (const [start, ends] of next) for (const first of ends) {
    if (used.has(`${start}>${first}`)) continue;
    const loop = [start];
    let a = start, b = first;
    for (let guard = 0; guard < 4 * cells.length + 8; guard++) {
      used.add(`${a}>${b}`); loop.push(b);
      if (b === start) break;
      const options = (next.get(b) ?? []).filter(c => !used.has(`${b}>${c}`));
      if (!options.length) break;
      // At a corner two cells share, keep to this cell: the sharpest left turn.
      const dx = b % W - a % W, dy = Math.floor(b / W) - Math.floor(a / W);
      const turn = (c: number) => { const ex = c % W - b % W, ey = Math.floor(c / W) - Math.floor(b / W); return dx * ey - dy * ex; };
      const c = options.sort((p, q) => turn(q) - turn(p))[0];
      a = b; b = c;
    }
    if (loop.length > best.length) best = loop;
  }
  return best.slice(0, -1).map(v => [v % W, Math.floor(v / W)]);
}

/** A closed outline with points dropped while it stays within `tol` (Douglas–Peucker, split at its far point). */
function simplifyRing(ring: XY[], tol: number): XY[] {
  if (ring.length < 4) return ring;
  const dp = (pts: XY[]): XY[] => {
    if (pts.length < 3) return pts;
    const a = pts[0], b = pts[pts.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    let far = 0, at = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((b.x - a.x) * (a.y - pts[i].y) - (a.x - pts[i].x) * (b.y - a.y)) / L;
      if (d > far) { far = d; at = i; }
    }
    return far <= tol ? [a, b] : [...dp(pts.slice(0, at + 1)).slice(0, -1), ...dp(pts.slice(at))];
  };
  let far = 0, at = 0;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i].x - ring[0].x, ring[i].y - ring[0].y); if (d > far) { far = d; at = i; } }
  const loop = [...ring, ring[0]];
  return [...dp(loop.slice(0, at + 1)).slice(0, -1), ...dp(loop.slice(at)).slice(0, -1)];
}

/** The smallest rectangle round a closed outline (its centre, sides and direction), trying every 2° and the
 *  direction of each of its edges (exact for a drawn rectangle at any angle). */
function tightBox(path: XY[]): { x: number; y: number; w: number; d: number; rotation: number } {
  let best = { area: Infinity, x: 0, y: 0, w: 0, d: 0, rotation: 0 };
  const angles = new Set<number>();
  for (let deg = 0; deg < 90; deg += 2) angles.add(deg);
  for (let i = 0; i + 1 < path.length && angles.size < 300; i++) {
    const a = path[i], b = path[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0) angles.add(Math.round((((Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI) % 90) + 90) % 90 * 100) / 100);
  }
  for (const deg of angles) {
    const a = deg * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of path) { const u = p.x * cos + p.y * sin, v = -p.x * sin + p.y * cos; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) { const mu = (u0 + u1) / 2, mv = (v0 + v1) / 2; best = { area, x: mu * cos - mv * sin, y: mu * sin + mv * cos, w: u1 - u0, d: v1 - v0, rotation: deg }; }
  }
  return { x: best.x, y: best.y, w: best.w, d: best.d, rotation: best.rotation };
}

/** No unit stated: an office floor is ~5–200 m across, so its size says which unit it was drawn in. */
/** The drawing's stated unit, unless its own dimensions say otherwise: a plan's dimensions (rooms, doors,
 *  desks) are mostly 0.3–15 m, so a median dimension of 30 m in "inches" is a drawing in millimetres whose
 *  header was left at a template's inches. Then the unit putting that median nearest 2 m. */
export function checkedUnit(stated: [number, string] | undefined, dxf: Any): [number, string] | undefined {
  const sizes: number[] = [];
  const collect = (entities: Any[]) => { for (const e of entities ?? []) if (e.type === 'DIMENSION' && e.actualMeasurement > 0 && sizes.length < 5000) sizes.push(e.actualMeasurement); };
  collect(dxf.entities);
  for (const blk of Object.values(dxf.blocks ?? {}) as Any[]) collect(blk.entities);
  if (sizes.length < 5) return stated;
  const median = sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)];
  if (stated && median * stated[0] >= 0.15 && median * stated[0] <= 20) return stated;
  return [4, 5, 6, 1].map(n => UNIT_M[n]).sort((a, b) => Math.abs(Math.log(median * a[0] / 2)) - Math.abs(Math.log(median * b[0] / 2)))[0];
}

function guessUnit(extent: number) {
  return extent >= 4000 ? { cm: 0.1, name: 'millimetres', guessed: true }
    : extent >= 400 ? { cm: 1, name: 'centimetres', guessed: true } : { cm: 100, name: 'metres', guessed: true };
}

/** The building's extent: the lines that lie together (grouped on a coarse grid), heaviest group by line
 *  length; a stray line far away, or a second sheet beside the plan, is left out. Padded by 3 %. */
function mainExtent(paths: XY[][]) {
  const centres = paths.map(path => path.reduce((a, p) => ({ x: a.x + p.x / path.length, y: a.y + p.y / path.length }), { x: 0, y: 0 }));
  const q = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.round(f * (s.length - 1))]; };
  const xs = centres.map(c => c.x), ys = centres.map(c => c.y);
  const span = Math.hypot(q(xs, 0.9) - q(xs, 0.1), q(ys, 0.9) - q(ys, 0.1));
  const cell = Math.max(span * 0.08, 1e-6), key = (i: number, j: number) => `${i},${j}`;
  const weight = new Map<string, number>(), cellsOf: string[][] = [];
  paths.forEach(path => {
    const mine = new Set<string>();
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k], b = path[k + 1], len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.min(400, Math.ceil(len / cell) + 1);
      for (let t = 0; t <= n; t++) {
        const id = key(Math.floor((a.x + (b.x - a.x) * t / n) / cell), Math.floor((a.y + (b.y - a.y) * t / n) / cell));
        mine.add(id); weight.set(id, (weight.get(id) ?? 0) + len / (n + 1));
      }
    }
    if (path.length === 1) mine.add(key(Math.floor(path[0].x / cell), Math.floor(path[0].y / cell)));
    for (const id of mine) if (!weight.has(id)) weight.set(id, 0);
    cellsOf.push([...mine]);
  });
  // Groups of cells that touch (one empty cell between still joins), the heaviest wins.
  const group = new Map<string, number>(); let best = -1, bestWeight = -1, n = 0;
  for (const start of weight.keys()) {
    if (group.has(start)) continue;
    const id = n++, stack = [start]; let total = 0; group.set(start, id);
    while (stack.length) {
      const c = stack.pop()!, [i, j] = c.split(',').map(Number); total += weight.get(c) ?? 0;
      for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
        const k = key(i + di, j + dj);
        if (weight.has(k) && !group.has(k)) { group.set(k, id); stack.push(k); }
      }
    }
    if (total > bestWeight) { bestWeight = total; best = id; }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  paths.forEach((path, i) => {
    if (!cellsOf[i].some(c => group.get(c) === best)) return;
    for (const p of path) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  });
  const padX = (maxX - minX) * 0.03, padY = (maxY - minY) * 0.03;
  return { minX: minX - padX, minY: minY - padY, maxX: maxX + padX, maxY: maxY + padY };
}

/** Turn each chair spot to face the nearest table edge within 1.2 m (chair blocks face all ways in
 *  drawings; seats face their desk). A chair at rotation 0 faces +y (down the plan); r turns it clockwise. */
export function faceTables(spots: FurnitureItem[]) {
  const tables = spots.filter(f => f.catalogId === 'table_spot');
  for (const chair of spots) {
    if (chair.catalogId !== 'chair_spot') continue;
    let best: { d: number; vx: number; vy: number } | null = null;
    for (const t of tables) {
      // The chair in the table's own frame, then the nearest point of the table's rectangle.
      const a = t.rotation * Math.PI / 180, dx = chair.position.x - t.position.x, dy = chair.position.y - t.position.y;
      const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = -dx * Math.sin(a) + dy * Math.cos(a);
      const hw = t.width! / 2, hd = t.depth! / 2;
      const cx = Math.max(-hw, Math.min(hw, lx)), cy = Math.max(-hd, Math.min(hd, ly));
      let vx = cx - lx, vy = cy - ly, d = Math.hypot(vx, vy);
      if (d < 1e-6) { vx = -lx; vy = -ly; d = 0; }              // under the table: face its middle
      if (d > 120 || (best && d >= best.d)) continue;
      best = { d, vx: vx * Math.cos(a) - vy * Math.sin(a), vy: vx * Math.sin(a) + vy * Math.cos(a) };
    }
    if (best && Math.hypot(best.vx, best.vy) > 1e-6)
      chair.rotation = Math.round((((Math.atan2(-best.vx, best.vy) * 180 / Math.PI) % 360) + 360) % 360 * 10) / 10;
  }
}

/** Drawing frame: drawing units → image pixels at `pxPerCm`, with a margin; y flipped (images run down). */
export function layoutFrame(layout: CadLayout, unitCm: number, pxPerCm?: number) {
  const { minX, minY, maxX, maxY } = layout.bounds;
  const wCm = (maxX - minX) * unitCm, hCm = (maxY - minY) * unitCm;
  const s = pxPerCm ?? Math.min(2, 2000 / Math.max(wCm, hCm, 1)), margin = 40;
  return { s, margin, width: Math.ceil(wCm * s + 2 * margin), height: Math.ceil(hCm * s + 2 * margin),
    px: (p: XY) => ({ x: margin + (p.x - minX) * unitCm * s, y: margin + (maxY - p.y) * unitCm * s }) };
}

function draw(layout: CadLayout, frame: ReturnType<typeof layoutFrame>, unitCm: number, full: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = frame.width; canvas.height = frame.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const stroke = (paths: XY[][], colour: string) => {
    ctx.strokeStyle = colour; ctx.lineWidth = 1; ctx.beginPath();
    for (const path of paths) path.forEach((p, i) => { const q = frame.px(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.stroke();
  };
  if (full) stroke(layout.furniture, '#9aa3ad');
  stroke(layout.building, '#000');
  ctx.fillStyle = full ? '#55606b' : '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const t of layout.texts) {
    ctx.font = `${Math.round(Math.min(22, Math.max(10, t.h * unitCm * frame.s)))}px sans-serif`;
    const q = frame.px(t); ctx.fillText(t.text, q.x, q.y);
  }
  return canvas;
}
const blob = (canvas: HTMLCanvasElement) => new Promise<Blob>((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('The drawing could not be prepared.')), 'image/png'));

/** The layout as a new project: walls, doors, windows and rooms read from the drawing; chairs and tables
 *  as spots; the drawing as a locked background. `unitCm` overrides the drawing's unit. */
/** `furniture`: also bring the drawing's other furniture (sofas, counters…) as drawn. The Workplace plan
 *  leaves that out: its plan holds only what is placed on it. Both get the desk and chair spots: 2D
 *  placeholders, never quoted nor shown in 3D, so a workstation or chair dropped on one fills them all. */
export async function layoutToProject(layout: CadLayout, name: string, unitCm = layout.unit.cm, signal?: AbortSignal,
  furniture = !isWorkplace()): Promise<PlanJson> {
  const frame = layoutFrame(layout, unitCm);
  const image = await blob(draw(layout, frame, unitCm, false));
  let data: { project: PlanJson; labels?: Any[]; originPx?: [number, number] } | null = null, wallsMissing = false;
  const response = await fetch(`${planImportEndpoint()}?px_per_cm=${frame.s.toFixed(6)}`, {
    method: 'POST', body: image, headers: { 'Content-Type': 'image/png' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(150_000)]) : AbortSignal.timeout(150_000),
  });
  if (response.ok) data = await response.json();
  else if (response.status === 422) wallsMissing = true;        // no closed rooms: open the drawing to trace over
  else {
    let message = ''; try { message = (await response.json()).error ?? ''; } catch { /* not JSON */ }
    throw new Error(message || `The layout could not be read (${response.status}). Please try again.`);
  }
  const project: PlanJson = data?.project ?? ({ id: '', name: '', activeFloorId: 'ground',
    floors: [{ id: 'ground', name: 'Ground Floor', level: 0, elevation: 0, walls: [] }] } as unknown as PlanJson);
  const floor = project.floors[0] as PlanJson['floors'][number] & Record<string, unknown>;
  for (const key of ['doors', 'windows', 'furniture', 'rooms', 'stairs', 'columns', 'guides', 'measurements', 'annotations', 'textAnnotations', 'groups'])
    floor[key] ??= [];
  const [ox, oy] = data?.originPx ?? [frame.margin, frame.margin];
  const toPlan = (p: XY) => { const q = frame.px(p); return { x: Math.round((q.x - ox) / frame.s * 10) / 10, y: Math.round((q.y - oy) / frame.s * 10) / 10 }; };

  const spots = layout.pieces.map((piece, i): FurnitureItem => {
    let w = piece.w * unitCm, d = piece.d * unitCm, rotation = -piece.rotation;    // the plan's y runs down
    if (piece.kind === 'table' && w < d) { [w, d] = [d, w]; rotation += 90; }       // desks lie long side across
    return { id: `cad-${piece.kind}-${i + 1}`, catalogId: piece.kind === 'chair' ? 'chair_spot' : 'table_spot',
      position: toPlan(piece), rotation: Math.round((((rotation % 360) + 360) % 360) * 10) / 10,
      width: Math.round(w * 10) / 10, depth: Math.round(d * 10) / 10, scale: { x: 1, y: 1, z: 1 } };
  }).filter(f => f.width! > 5 && f.depth! > 5 && f.width! < 1000 && f.depth! < 1000);
  faceTables(spots);
  // The rest of the furniture drawn (sofas, lounge chairs, round tables, counters): its footprints, raised in
  // 3D to seat height (small pieces) or table height; never quoted.
  const drawn = layout.drawn.map((shape, i): FurnitureItem | null => {
    const at = toPlan(shape), ring = shape.rings[0].map(p => { const q = toPlan(p); return { x: Math.round((q.x - at.x) * 2) / 2, y: Math.round((q.y - at.y) * 2) / 2 }; });
    const w = Math.round(shape.w * unitCm), d = Math.round(shape.d * unitCm);
    if (ring.length < 3 || w < 5 || d < 5) return null;
    return { id: `cad-drawn-${i + 1}`, catalogId: DRAWN_FURNITURE, position: at, rotation: 0, width: w, depth: d,
      height: Math.max(w, d) <= 65 ? 45 : 72, scale: { x: 1, y: 1, z: 1 }, outline: ring };
  }).filter((f): f is FurnitureItem => !!f);
  floor.furniture = furniture ? [...spots, ...drawn] : spots;
  addDrawingWalls(floor, layout, toPlan, unitCm);
  addDrawingDoors(floor, layout.doorArcs ?? [], toPlan);
  (floor.stairs as unknown[]).push(...(layout.stairs ?? []).map((st, i) => {
    const a = toPlan(st), b = toPlan({ x: st.x + Math.cos(st.rotation * Math.PI / 180), y: st.y + Math.sin(st.rotation * Math.PI / 180) });
    return { id: `cad-stair-${i + 1}`, position: a, rotation: Math.round(Math.atan2(b.y - a.y, b.x - a.x) * 1800 / Math.PI) / 10,
      width: Math.round(st.width * unitCm), depth: Math.round(st.depth * unitCm), riserCount: st.treads + 1, direction: 'up', stairType: 'straight' };
  }));
  // Rooms named by the drawing's own room texts (exact) where it has them, else by what the plan reader saw.
  const named = roomLabels(layout.texts, toPlan, unitCm);
  if (data) nameImportedRooms(project, named.length >= 3 ? named : data.labels ?? [], true);

  const full = draw(layout, frame, unitCm, true);
  const centre = { x: (full.width / 2 - ox) / frame.s, y: (full.height / 2 - oy) / frame.s };
  const background: BackgroundImage = { dataUrl: full.toDataURL('image/png'), position: centre, scale: 1 / frame.s, opacity: 0.35, rotation: 0, locked: true };
  floor.backgroundImage = background;

  project.id = `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  project.name = name.replace(/\.[^.]+$/, '').trim() || 'Imported layout';
  const now = new Date().toISOString();
  project.createdAt = now; project.updatedAt = now;
  const chairs = spots.filter(f => f.catalogId === 'chair_spot').length, tables = spots.length - chairs;
  project.description = (wallsMissing
    ? 'Imported from an AutoCAD drawing. No closed rooms were found, so the drawing is underneath to trace the walls over.'
    : 'Imported from an AutoCAD drawing; the drawing is underneath. Check walls, doors and windows against it.')
    + (chairs + tables ? ` ${tables} desk and ${chairs} chair spots: drop a ${furniture ? 'table' : 'workstation'} or chair on a spot, then All to fill them all.`
      : !furniture ? ' Place your workstations and chairs over it.' : '');
  return project;
}

/** The building's size in metres in unit `unitCm` (the extent less its 3 % margin each side). */
export function layoutSize(layout: CadLayout, unitCm = layout.unit.cm) {
  const { minX, minY, maxX, maxY } = layout.bounds, k = unitCm / 100 / 1.06;
  return { w: (maxX - minX) * k, d: (maxY - minY) * k };
}

/** Is this drawing an office layout rather than one piece of furniture? Bigger than a room's furniture
 *  (over 6 × 2.5 m), or holding several desks / chairs. Its size in metres and the pieces found, or null. */
export function layoutLike(text: string): { w: number; d: number; pieces: number } | null {
  let layout: CadLayout;
  try { layout = readLayout(text); } catch { return null; }            // no building lines: furniture
  const { w, d } = layoutSize(layout);
  const big = Math.max(w, d) > 6 && Math.min(w, d) > 2.5;
  return big || layout.pieces.length >= 4 ? { w: Math.round(w * 10) / 10, d: Math.round(d * 10) / 10, pieces: layout.pieces.length } : null;
}
