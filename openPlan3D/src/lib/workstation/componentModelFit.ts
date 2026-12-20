/**
 * Which 3D model a placed component is drawn with, and whether that model may be sized to the part (Phase 5).
 * Pure: the three.js side is componentModels3d.ts.
 *
 * Version: a part names the model version it was placed (or replaced, or saved) with (partVersion). That
 * version is drawn, from the component's model history if it has since been replaced, so a newer model never
 * changes a saved design by itself. A part that names no version (placed before its component had a model)
 * keeps the generic drawing until it is updated. A version no longer kept is drawn generic, and said so.
 *
 * Size: a model is never stretched to whatever size a part has. Its component says how it may be sized:
 * - fixed (the default): only at its own size (within 1 cm or 3 %); another size is drawn generic;
 * - uniform: scaled evenly, its proportions kept, to a part of the same proportions;
 * - stretch: stretched along the sizes its kind stretches (a top's length and depth, a screen's length and
 *   height), its other sizes as modelled.
 * Predefined variants (a 1200 and a 1400 top) are separate components, each with its own model, at its size.
 */
import { PARTS, STRETCH, partInfo, type FreePart, type PartInfo } from './workstationBom';

export type ModelFit = NonNullable<PartInfo['modelFit']>;
export type Turn = 0 | 90 | 180 | 270;
export interface ModelSize { width: number; depth: number; height: number }
export interface ModelRef { partId: string; hash: string; filename: string; version: number; fit: ModelFit; turn: Turn | null }
/** Why a part is drawn generic. */
export type NoModel = 'no-component' | 'no-model' | 'not-pinned' | 'version-gone';
export type ModelChoice = { ref: ModelRef } | { ref: null; why: NoModel; latest?: number };

/** The model a part is drawn with: the version it names. */
export function modelFor(p: Pick<FreePart, 'partId' | 'partVersion'>): ModelChoice {
  if (!p.partId || !PARTS[p.partId]) return { ref: null, why: 'no-component' };
  const info = partInfo(p.partId) ?? {};
  if (!info.model && !info.modelHistory?.length) return { ref: null, why: 'no-model' };
  const latest = info.model ? info.modelVersion : undefined;
  if (!p.partVersion) return info.model ? { ref: null, why: 'not-pinned', latest } : { ref: null, why: 'no-model' };
  const model = info.modelVersion === p.partVersion && info.model ? info.model
    : info.modelHistory?.find(h => h.version === p.partVersion);
  if (!model) return { ref: null, why: 'version-gone', ...(latest ? { latest } : {}) };
  return { ref: { partId: p.partId, hash: model.hash, filename: model.filename, version: p.partVersion, fit: info.modelFit ?? 'fixed', turn: info.modelTurn ?? null } };
}

export type FitResult =
  | { ok: true; scale: [number, number, number]; turn: Turn }
  | { ok: false; model: ModelSize; part: ModelSize };
// How far a model may be from the part's nominal size and still be drawn as it: 6%, or 2.5 cm where that is
// more, but never more than half the size (a 25 mm top is not a 50 mm one). A product model is often a
// little bigger than its catalogue size (handles, castors, levellers, a grommet); a model of another size
// (a 1400 top for a 1200 part) is well outside it.
const tol = (v: number) => Math.max(v * 0.06, Math.min(2.5, v * 0.5));
const near = (a: number, b: number) => Math.abs(a - b) <= tol(Math.min(a, b));

/** How a model of this size (cm, as modelled: width along x, depth along z, height up) is drawn as this part
 *  (w along its length, d across, h tall): the turn about its vertical axis, and the scale along the part's
 *  length, height and depth. A model with no turn of its own is tried both ways round, as it may have been
 *  drawn along its depth. */
export function fitModel(model: ModelSize, p: Pick<FreePart, 'kind' | 'w' | 'd' | 'h'>, fit: ModelFit, turn: Turn | null): FitResult {
  const part = { width: p.w, depth: p.d, height: p.h };
  const tries: Turn[] = turn === null ? [0, 90] : [turn];
  for (const t of tries) {
    const quarter = t === 90 || t === 270;
    const m: ModelSize = quarter ? { width: model.depth, depth: model.width, height: model.height } : model;
    if (fit === 'fixed' && near(m.width, part.width) && near(m.depth, part.depth) && near(m.height, part.height))
      return { ok: true, scale: [1, 1, 1], turn: t };
    if (fit === 'uniform') {
      const s = part.width / m.width;
      if (s > 0.2 && s < 5 && near(m.width * s, part.width) && near(m.depth * s, part.depth) && near(m.height * s, part.height))
        return { ok: true, scale: [s, s, s], turn: t };
    }
    if (fit === 'stretch') {
      const free = STRETCH[p.kind];
      const axis = (k: 'w' | 'd' | 'h', mv: number, pv: number) => free.includes(k) ? (pv / mv > 0.2 && pv / mv < 5 ? pv / mv : NaN) : near(mv, pv) ? 1 : NaN;
      const sx = axis('w', m.width, part.width), sy = axis('h', m.height, part.height), sz = axis('d', m.depth, part.depth);
      if ([sx, sy, sz].every(Number.isFinite)) return { ok: true, scale: [sx, sy, sz], turn: t };
    }
  }
  return { ok: false, model, part };
}
