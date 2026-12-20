/**
 * Parametric workstations (Phase 6): a standard build's dimensions as parameters, the rules by which each
 * part's size follows from them, how a component meets a size it was not made at, and product families with
 * their permitted ranges and presets. Pure: no DOM, no three.js.
 *
 * - WorkstationDims: tabletop width and depth per seat, work-surface height, divider (screen) height above the
 *   top, and which side of the seat a pedestal stands (cm, as the designer works).
 * - SIZE_RULES: what size each kind of part takes from the dimensions (a frame spans the depth, a screen the
 *   tabletop width, a leg reaches the underside of the top, ...). Positions follow in workstationGeometry.
 * - resizeStrategy / resolvePiece: how a component meets a size: generated at that size (parametric), scaled
 *   within its permitted range (controlled scaling), or swapped for a variant of that size from the Parts
 *   Library (predefined variants). A size nothing can meet keeps the component and is reported, never hidden.
 * - ProductFamily: permitted sides, seats, dimension ranges and presets (mm, as manufacturers state them).
 * - checkConfiguration: the configuration against its family and the rules, errors apart from warnings.
 */
import { PARTS, PIECES, STRETCH, STRETCH_LIMITS, componentIdentity, isParametric, partInfo, type FreePart, type PartKind, type Piece, type Sides, type WorkstationConfig } from './workstationBom';

export interface WorkstationDims {
  /** Tabletop width (along the run) and depth, per seat. */
  seatW: number; seatD: number;
  /** Work-surface height (floor to top of the tabletop). */
  height: number;
  /** Divider (privacy screen) height above the work surface. */
  screenH: number;
  /** The side of the seat a pedestal stands, seen from the seat. */
  pedestal: 'right' | 'left';
}
export const TOP_THICKNESS = 2.5;
export const STANDARD_DIMS = (sides: Sides): WorkstationDims =>
  ({ seatW: 120, seatD: 60, height: 75, screenH: sides === 'double' ? 35 : 30, pedestal: 'right' });
/** A build's dimensions: its own, the standard where it has none. */
export const dimsOf = (c: Pick<WorkstationConfig, 'sides' | 'dims'>): WorkstationDims => ({ ...STANDARD_DIMS(c.sides), ...(c.dims ?? {}) });
const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
export const sameDims = (a: WorkstationDims, b: WorkstationDims) =>
  same(a.seatW, b.seatW) && same(a.seatD, b.seatD) && same(a.height, b.height) && same(a.screenH, b.screenH) && a.pedestal === b.pedestal;
export { isParametric };

// ---- Size rules: what each part takes from the dimensions ----

type Size = { w: number; d: number; h: number };
/** The size a kind of part takes in a frame of these dimensions (cm). `piece`: the kind's standard piece for
 *  the sides (its size where a rule leaves one alone). */
export const SIZE_RULES: Record<PartKind, (d: WorkstationDims, sides: Sides, piece: Piece) => Size> = {
  // The tabletop is the parameter itself.
  top: (d, _s, p) => ({ w: d.seatW, d: d.seatD, h: p.h }),
  // End panels and legs span the depth of the frame and reach the work surface (legs: its underside).
  endPanel: (d, s, p) => ({ w: p.w, d: depthOf(d, s), h: d.height }),
  b1Leg: (d, s, p) => ({ w: p.w, d: depthOf(d, s) - 12, h: d.height - TOP_THICKNESS }),
  midLeg: (d, s, p) => ({ w: p.w, d: depthOf(d, s) - 10, h: d.height - TOP_THICKNESS }),
  // Screens run the tabletop's width at the divider height; modesty panels and trays fit between the legs.
  glass: (d, _s, p) => ({ w: d.seatW, d: p.d, h: d.screenH }),
  fabric: (d, _s, p) => ({ w: d.seatW, d: p.d, h: d.screenH }),
  modesty: (d, _s, p) => ({ w: d.seatW - 8, d: p.d, h: p.h }),
  wireTray: (d, _s, p) => ({ w: d.seatW - 8, d: p.d, h: p.h }),
  // Products of their own size.
  pedestal: (_d, _s, p) => ({ w: p.w, d: p.d, h: p.h }),
  flipbox: (_d, _s, p) => ({ w: p.w, d: p.d, h: p.h }),
  namePlate: (_d, _s, p) => ({ w: p.w, d: p.d, h: p.h }),
};
export const depthOf = (d: WorkstationDims, sides: Sides) => sides === 'double' ? 2 * d.seatD : d.seatD;

// ---- Resizing strategies ----

/** The sizes a component made to size (or scaled) may take in a parametric build: those its kind stretches in the
 *  designer (STRETCH), and the height of end panels and legs, which follow the work-surface height (a panel cut to
 *  height; legs with levellers). Pricing still scales by the sizes it always has (workstationBom PRICE_DIMS). */
export const PARAM_AXES: Record<PartKind, ('w' | 'd' | 'h')[]> = {
  ...STRETCH, endPanel: ['d', 'h'], b1Leg: ['d', 'h'], midLeg: ['d', 'h'],
};

export type ResizeStrategy = 'parametric' | 'scale' | 'variants';
/** How a component meets a size it was not made at: stated in the Parts Library (info.resize), else from its 3D
 *  model: a model of its own size only takes variants; one that may be scaled is scaled within its range;
 *  without a model it is drawn (and priced) at any size its kind stretches to. */
export function resizeStrategy(partId: string | undefined): ResizeStrategy {
  const info = partInfo(partId);
  if (info?.resize) return info.resize;
  if (info?.model) return info.modelFit === 'stretch' || info.modelFit === 'uniform' ? 'scale' : 'variants';
  return 'parametric';
}
/** The range a scaled component keeps to (each scaled axis, as a ratio of its own size). */
export const scaleRange = (partId: string | undefined): [number, number] => partInfo(partId)?.scaleRange ?? [0.5, 2];

/** How a part's component meets the size its slot asks for. */
export interface Resolution {
  part: string; size: Size;
  /** same: the component at a size it has; resized: generated or scaled to the size; variant: another component
   *  (or another size of it) that has the size; unresolved: nothing meets it (kept, reported). */
  how: 'same' | 'resized' | 'variant' | 'unresolved';
  strategy: ResizeStrategy;
  /** Unresolved: the sizes the kind does come in, nearest first. */
  nearest?: Piece[];
}
const fits = (q: Size, want: Size) => same(q.w, want.w) && same(q.d, want.d) && same(q.h, want.h);
const active = (id: string) => !!PARTS[id] && PARTS[id].status !== 'archived';
/** The component a slot gets for a size: the preferred one where it has the size or can be resized to it, else a
 *  variant of exactly that size from the Parts Library (the preferred component's own first, then one of the same
 *  connection), else the preferred one kept at the size and reported unresolved. */
export function resolvePiece(kind: PartKind, want: Size, preferred: string, from?: Piece): Resolution {
  const pieces = PIECES[kind], strategy = resizeStrategy(preferred);
  if (pieces.some(q => q.part === preferred && fits(q, want))) return { part: preferred, size: want, how: 'same', strategy };
  // The size it is resized or scaled from: the slot's piece (a component may come in several sizes).
  const own = from && from.part === preferred ? from : pieces.find(q => q.part === preferred) ?? pieces[0];
  const differs = (['w', 'd', 'h'] as const).filter(k => !same(own[k], want[k]));
  // Phase 7: the component's own permitted axes and size limits (Parts Library), within its kind's.
  const info = partInfo(preferred), limits = info?.sizeLimits ?? {};
  const inLimits = differs.every(k => want[k] >= STRETCH_LIMITS[k][0] && want[k] <= STRETCH_LIMITS[k][1]
    && (!limits[k] || (want[k] >= limits[k]![0] - 1e-6 && want[k] <= limits[k]![1] + 1e-6)));
  const axesOk = differs.every(k => PARAM_AXES[kind].includes(k) && (!info?.scaleAxes || info.scaleAxes.includes(k)));
  if (strategy === 'parametric' && axesOk && inLimits) return { part: preferred, size: want, how: 'resized', strategy };
  if (strategy === 'scale' && axesOk && inLimits) {
    const [lo, hi] = scaleRange(preferred);
    if (differs.every(k => want[k] / own[k] >= lo - 1e-6 && want[k] / own[k] <= hi + 1e-6)) return { part: preferred, size: want, how: 'resized', strategy };
  }
  const connection = partInfo(preferred)?.connection;
  // Its own sizes first, then the variants its Parts Library entry names (Phase 7), then one of the same connection.
  const named = partInfo(preferred)?.variants ?? [];
  const variants = pieces.filter(q => fits(q, want) && active(q.part))
    .sort((a, b) => rank(a.part) - rank(b.part));
  function rank(id: string) { return id === preferred ? 0 : named.includes(id) ? 1 : connection && partInfo(id)?.connection === connection ? 2 : 3; }
  if (variants.length) return { part: variants[0].part, size: want, how: variants[0].part === preferred ? 'same' : 'variant', strategy };
  const off = (q: Piece) => Math.abs(q.w - want.w) + Math.abs(q.d - want.d) + Math.abs(q.h - want.h);
  // The sizes it does come in, nearest first (each size once).
  const nearest = [...pieces].filter(q => active(q.part)).sort((a, b) => off(a) - off(b))
    .filter((q, i, l) => l.findIndex(o => fits(o, q)) === i).slice(0, 3);
  return { part: preferred, size: want, how: 'unresolved', strategy, nearest };
}

/** A change the configuration made to a component choice (a variant swapped in), or could not make. */
export interface ConfigChange { kind: PartKind; from: string; to: string; how: 'variant' | 'unresolved'; size: Size; nearest?: Piece[]; count: number }

/** A part laid out at a slot's size, as the component that meets it (identity of that component as it is now). */
export function sizedPart(base: FreePart, kind: PartKind, want: Size, preferred: string, changes?: Map<string, ConfigChange>, from?: Piece): FreePart {
  const r = resolvePiece(kind, want, preferred, from);
  if (changes && (r.how === 'variant' || r.how === 'unresolved')) {
    const key = `${kind}|${r.how}|${r.part}|${want.w}|${want.d}|${want.h}`;
    const c = changes.get(key);
    if (c) c.count++;
    else changes.set(key, { kind, from: preferred, to: r.part, how: r.how, size: want, ...(r.nearest ? { nearest: r.nearest } : {}), count: 1 });
  }
  const { partId: _i, partVersion: _v, sku: _s, ...rest } = base;
  return { ...rest, w: r.size.w, d: r.size.d, h: r.size.h, ...(PARTS[r.part] ? componentIdentity(r.part) : {}) };
}

// ---- Product families ----

/** A permitted range (mm, as manufacturers state sizes); step: sizes come in these steps from min. */
export interface Range { min: number; max: number; step?: number }
/** A named size a family offers (mm). */
export interface Preset { id: string; name: string; width: number; depth: number; height?: number; screenHeight?: number }
export interface FamilyRules {
  sides?: Sides[]; seats?: Partial<Record<Sides, number[]>>;
  width?: Range; depth?: Range; height?: Range; screenHeight?: Range;
  presets?: Preset[];
  /** The component a family uses for a kind of part, where not the cost sheet's. */
  components?: Partial<Record<PartKind, string>>;
}
/** A product family: related workstation configurations (Single, Double, Four-person, ...) sharing permitted
 *  dimensions, presets and components. Its version goes up with every change, so a saved configuration can tell
 *  that the family changed after it was saved. */
export interface ProductFamily { id: string; name: string; description?: string; status: 'active' | 'archived'; version: number; rules: FamilyRules; updatedAt?: number }

const cm = (mm: number) => mm / 10, mmOf = (cm: number) => Math.round(cm * 10);
/** The dimensions a preset sets (the others kept). */
export function applyPreset(d: WorkstationDims, p: Preset): WorkstationDims {
  return { ...d, seatW: cm(p.width), seatD: cm(p.depth), ...(p.height ? { height: cm(p.height) } : {}), ...(p.screenHeight ? { screenH: cm(p.screenHeight) } : {}) };
}
/** The preset these dimensions are (null: a custom configuration). */
export function presetOf(d: WorkstationDims, family: ProductFamily | undefined): Preset | null {
  return family?.rules.presets?.find(p => mmOf(d.seatW) === p.width && mmOf(d.seatD) === p.depth
    && (!p.height || mmOf(d.height) === p.height) && (!p.screenHeight || mmOf(d.screenH) === p.screenHeight)) ?? null;
}

// ---- Configuration checks ----

export type ConfigCode = 'out-of-range' | 'off-step' | 'sides-not-offered' | 'seats-not-offered' | 'no-variant' | 'variant'
  | 'knee-space' | 'pedestal-clearance' | 'screen-too-low' | 'family-changed' | 'family-archived' | 'custom';
export interface ConfigIssue { level: 'error' | 'warn' | 'info'; code: ConfigCode; data: Record<string, string | number> }
type DimKey = 'width' | 'depth' | 'height' | 'screenHeight';
const DIM_OF: Record<DimKey, keyof WorkstationDims> = { width: 'seatW', depth: 'seatD', height: 'height', screenHeight: 'screenH' };
/** Sizes no workstation goes beyond, family or not (mm). */
export const HARD_LIMITS: Record<DimKey, Range> = { width: { min: 600, max: 2400 }, depth: { min: 450, max: 1200 }, height: { min: 600, max: 1250 }, screenHeight: { min: 0, max: 1000 } };
/** Least knee space beside a pedestal (cm). */
export const KNEE_SPACE = 60;

/** What is wrong with a configuration (errors: it cannot be built as it is; warnings: it can, but check), and
 *  what is worth knowing (a component swapped for a variant, a custom size). Nothing here changes it. */
export function checkConfiguration(c: WorkstationConfig, family: ProductFamily | undefined, changes: ConfigChange[] = []): ConfigIssue[] {
  const out: ConfigIssue[] = [], d = dimsOf(c), rules = family?.rules ?? {};
  for (const key of Object.keys(DIM_OF) as DimKey[]) {
    const value = mmOf(d[DIM_OF[key]] as number), hard = HARD_LIMITS[key], range = rules[key];
    // The family's range where it has one (always within what any workstation is), else the absolute limits.
    if (range && (value < range.min || value > range.max))
      out.push({ level: 'error', code: 'out-of-range', data: { dim: key, value, min: range.min, max: range.max, by: family!.name } });
    else if (value < hard.min || value > hard.max) out.push({ level: 'error', code: 'out-of-range', data: { dim: key, value, min: hard.min, max: hard.max, by: '' } });
    else if (range?.step && (value - range.min) % range.step !== 0)
      out.push({ level: 'warn', code: 'off-step', data: { dim: key, value, step: range.step, by: family!.name } });
  }
  if (rules.sides?.length && !rules.sides.includes(c.sides)) out.push({ level: 'error', code: 'sides-not-offered', data: { by: family!.name } });
  const seats = rules.seats?.[c.sides];
  if (seats?.length && !seats.includes(c.seats)) out.push({ level: 'error', code: 'seats-not-offered', data: { seats: c.seats, offered: seats.join(', '), by: family!.name } });
  for (const ch of changes) {
    if (ch.how === 'unresolved')
      out.push({ level: 'error', code: 'no-variant', data: { kind: ch.kind, part: ch.from, size: sizeText(ch.size), nearest: (ch.nearest ?? []).map(sizeText).join('; '), count: ch.count, w: ch.size.w, d: ch.size.d, h: ch.size.h } });
    else out.push({ level: 'info', code: 'variant', data: { kind: ch.kind, from: ch.from, to: ch.to, size: sizeText(ch.size), count: ch.count } });
  }
  if (c.pedestal && !c.parts) {
    const ped = PIECES.pedestal[0];
    if (ped && d.seatW - ped.w < KNEE_SPACE) out.push({ level: 'warn', code: 'knee-space', data: { space: mmOf(d.seatW - ped.w), need: mmOf(KNEE_SPACE) } });
    if (ped && ped.h > d.height - TOP_THICKNESS - 1) out.push({ level: 'error', code: 'pedestal-clearance', data: { height: mmOf(ped.h), room: mmOf(d.height - TOP_THICKNESS - 1) } });
  }
  if (d.screenH > 0 && d.screenH < 20) out.push({ level: 'warn', code: 'screen-too-low', data: { value: mmOf(d.screenH) } });
  if (family && family.status === 'archived') out.push({ level: 'warn', code: 'family-archived', data: { by: family.name } });
  if (family && c.config?.familyVersion !== undefined && c.config.familyVersion < family.version)
    out.push({ level: 'info', code: 'family-changed', data: { by: family.name } });
  if (family?.rules.presets?.length && !presetOf(d, family)) out.push({ level: 'info', code: 'custom', data: { by: family.name } });
  return out;
}
export const sizeText = (s: Size) => `${mmOf(s.w)} × ${mmOf(s.d)} × ${mmOf(s.h)} mm`;

/** A new configuration id. */
export const newConfigId = () => `cfg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
