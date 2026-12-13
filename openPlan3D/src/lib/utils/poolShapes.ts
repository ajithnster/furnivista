/**
 * Pool outlines shared by the 2D symbol and the 3D model, so both show the same shape at the same size.
 * Points are in the piece's own frame (cm, plan x / y, centred), filling exactly w × d.
 */
export interface XY { x: number; y: number }

/** A kidney: an oval drawn in on the middle of one long side (+y, the piece's front), fitted to w × d. */
export function kidneyOutline(w: number, d: number, n = 64): XY[] {
  const raw: XY[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    // Pinched where the oval meets +y (t = π/2), most at its middle.
    const off = Math.atan2(Math.sin(t - Math.PI / 2), Math.cos(t - Math.PI / 2));
    const k = 1 - 0.38 * Math.exp(-(off * off) / 0.22);
    raw.push({ x: Math.cos(t), y: Math.sin(t) * k });
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of raw) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return raw.map(p => ({ x: ((p.x - x0) / (x1 - x0) - 0.5) * w, y: ((p.y - y0) / (y1 - y0) - 0.5) * d }));
}

/** The outline a little inside another (towards its centre by `by` cm, as a share of each half size). */
export function insetOutline(outline: XY[], w: number, d: number, by: number): XY[] {
  const kx = Math.max(0, (w / 2 - by) / (w / 2)), ky = Math.max(0, (d / 2 - by) / (d / 2));
  return outline.map(p => ({ x: p.x * kx, y: p.y * ky }));
}
