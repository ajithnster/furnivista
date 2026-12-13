/**
 * Plan symbol of a B1 workstation, drawn part by part from where its parts are (workstationGeometry):
 * tops, privacy screens, end panels and B1 legs, mid legs, modesty panels, wire trays and pedestals under
 * the tops (dashed), flip boxes and name plates, and a mark where each person sits. Drawn about the origin
 * in screen pixels; the context is already turned to the piece's rotation. The designer draws parts the
 * same way, one by one.
 */
import type { FreePart, WorkstationConfig } from './workstationBom';
import { FABRIC_COLOR, GLASS_COLOR, workstationSize, type WorkstationColors } from './workstationItem';
import { freePartsOf, seatsOf, SEAT_OFF } from './workstationGeometry';

export { spineY, slotRect, type Rect } from './workstationGeometry';

export function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.round(Math.min(255, v * f)).toString(16).padStart(2, '0');
  return `#${ch(n >> 16 & 255)}${ch(n >> 8 & 255)}${ch(n & 255)}`;
}

/** A screen's colour: the chosen one if it suits the screen (the build's privacy), else that screen's default. */
export const screenColor = (kind: 'glass' | 'fabric', c: Pick<WorkstationConfig, 'privacy'>, colors: WorkstationColors) =>
  kind === c.privacy ? colors.screen : kind === 'glass' ? GLASS_COLOR : FABRIC_COLOR;

/** Drawing order: what lies under the tops first. */
export const DRAW_ORDER: Record<FreePart['kind'], number> = {
  top: 0, pedestal: 1, wireTray: 2, modesty: 3, midLeg: 4, b1Leg: 5, flipbox: 6, glass: 7, fabric: 7, endPanel: 8, namePlate: 9,
};

/** One part, at k pixels a cm, about the origin of the context's frame. */
export function drawPart(ctx: CanvasRenderingContext2D, p: FreePart, k: number, c: Pick<WorkstationConfig, 'privacy'>, colors: WorkstationColors, stroke: string) {
  const line = Math.max(0.75, ctx.lineWidth), w = p.w * k, d = p.d * k;
  ctx.save();
  ctx.translate(p.x * k, p.y * k); ctx.rotate(p.rot * Math.PI / 180);
  switch (p.kind) {
    case 'top':
      ctx.fillStyle = colors.top; ctx.strokeStyle = stroke; ctx.lineWidth = line;
      ctx.fillRect(-w / 2, -d / 2, w, d); ctx.strokeRect(-w / 2, -d / 2, w, d);
      break;
    case 'pedestal':
      ctx.setLineDash([3, 2]); ctx.strokeStyle = shade(colors.pedestal, 0.55); ctx.lineWidth = 0.75;
      ctx.strokeRect(-w / 2, -d / 2, w, d);
      break;
    case 'wireTray':
      ctx.setLineDash([2, 3]); ctx.strokeStyle = '#475569'; ctx.lineWidth = 0.75;
      ctx.strokeRect(-w / 2, -d / 2, w, d);
      break;
    case 'modesty':
      ctx.setLineDash([4, 2]); ctx.strokeStyle = shade(colors.panel, 0.55); ctx.lineWidth = Math.max(1, d);
      ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke();
      break;
    case 'midLeg': case 'b1Leg': {
      // Posts (a mid leg's in the middle, or at the back of a short one; a B1 leg's at both ends) and
      // the foot under the tops between them, dashed.
      ctx.fillStyle = ctx.strokeStyle = shade(colors.frame, p.kind === 'b1Leg' ? 0.75 : 0.7);
      const post = 6 * k;
      const posts = p.kind === 'b1Leg' ? [-p.d / 2 + 3, p.d / 2 - 3] : [p.d >= 80 ? 0 : -p.d / 2 + 3];
      for (const y of posts) ctx.fillRect(-post / 2, y * k - post / 2, post, post);
      ctx.lineWidth = 1; ctx.setLineDash([3, 2]);
      ctx.beginPath(); ctx.moveTo(0, -d / 2); ctx.lineTo(0, d / 2); ctx.stroke();
      break;
    }
    case 'flipbox':
      ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
      ctx.fillRect(-w / 2, -d / 2, w, d);
      break;
    case 'glass': case 'fabric': {
      const color = screenColor(p.kind, c, colors);
      ctx.strokeStyle = p.kind === 'glass' ? shade(color, 0.78) : color;
      ctx.lineWidth = Math.max(2, 3 * k);
      ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke();
      break;
    }
    case 'endPanel':
      ctx.fillStyle = shade(colors.panel, 0.6);
      ctx.fillRect(-Math.max(1.5, w) / 2, -d / 2, Math.max(1.5, w), d);
      break;
    case 'namePlate':
      ctx.fillStyle = shade(colors.frame, 0.6);
      ctx.fillRect(-w / 2, -d / 2, w, Math.max(1, d));
      break;
  }
  ctx.restore();
}

/** The seat marks: an arc where each person sits, open towards their top. */
export function drawSeats(ctx: CanvasRenderingContext2D, parts: FreePart[], k: number) {
  ctx.save(); ctx.strokeStyle = '#64748b'; ctx.lineWidth = 1; ctx.setLineDash([]);
  const back = SEAT_OFF - 15;                         // the arc's centre, towards the top from the seat
  for (const s of seatsOf(parts)) {
    const a = s.rot * Math.PI / 180, rad = Math.max(2, 12 * k);
    const cx = (s.x + Math.sin(a) * back) * k, cy = (s.y - Math.cos(a) * back) * k;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0.15 * Math.PI + a, 0.85 * Math.PI + a); ctx.stroke();
  }
  ctx.restore();
}

/** Parts in drawing order. */
export const inDrawOrder = (parts: FreePart[]) => [...parts].sort((p, q) => DRAW_ORDER[p.kind] - DRAW_ORDER[q.kind]);

export function drawWorkstationPlan(ctx: CanvasRenderingContext2D, c: WorkstationConfig, w: number, d: number, colors: WorkstationColors, stroke: string) {
  const size = workstationSize(c), k = Math.min(w / size.width, d / size.depth);
  const parts = inDrawOrder(freePartsOf(c));
  for (const p of parts) drawPart(ctx, p, k, c, colors, stroke);
  drawSeats(ctx, parts, k);
}
