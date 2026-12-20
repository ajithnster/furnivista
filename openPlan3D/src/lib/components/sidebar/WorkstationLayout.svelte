<script lang="ts">
  /** The designer's layout: a placeholder outline on a plain backdrop with a grid, and the parts laid out
   *  in it. Drag a part to move it (it snaps to the placeholder and to other parts' edges and centres;
   *  hold Alt to place it freely), drag a handle on the chosen part to stretch it, drag the placeholder's
   *  corners to resize it, and drop parts from the palette onto it. Sizes are shown in mm. */
  import { t } from '$lib/i18n';
  import type { FreePart, PartKind } from '$lib/workstation/workstationBom';
  import type { WorkstationColors } from '$lib/workstation/workstationItem';
  import { partBox, partsBounds, type Rect } from '$lib/workstation/workstationGeometry';
  import { DRAW_ORDER, drawPart, drawSeats, inDrawOrder } from '$lib/workstation/workstationPlan';
  import {
    DRAG_TYPE, frameRect, partAt, snapMove, snapTargets, stretchEdges, stretchTo, type Edge, type Frame, type Guides,
  } from '$lib/workstation/workstationLayout';

  let { parts, frame, selected, colors, privacy, flags = {}, onbegin, onedit, onselect, onframe, ondrop }: {
    parts: FreePart[]; frame: Frame; selected: string | null; colors: WorkstationColors; privacy: 'glass' | 'fabric';
    /** Parts the assembly checks found a problem with (Phase 5): outlined red (error) or amber (warning). */
    flags?: Record<string, 'error' | 'warn'>;
    /** Before a change (for undo). */ onbegin: () => void;
    onedit: (parts: FreePart[]) => void; onselect: (id: string | null) => void;
    onframe: (frame: Frame) => void; ondrop: (kind: PartKind, piece: number, x: number, y: number) => void;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let box = $state({ w: 0, h: 0 });
  let guides = $state<Guides>({});
  let hover = $state<string | null>(null);
  let cursor = $state('default');
  let dropAt = $state<{ x: number; y: number } | null>(null);

  // The view: what to show (placeholder, parts and the seats round them), fitted; held still while dragging.
  type View = { k: number; ox: number; oy: number };
  let held = $state<View | null>(null);
  let fitted = $derived.by((): View => {
    const f = frameRect(frame), b = parts.length ? partsBounds(parts) : f;
    const x0 = Math.min(f.x, b.x) - 70, x1 = Math.max(f.x + f.w, b.x + b.w) + 70;
    const y0 = Math.min(f.y, b.y) - 90, y1 = Math.max(f.y + f.h, b.y + b.h) + 90;
    const k = Math.max(0.4, Math.min(5, Math.min((box.w - 40) / (x1 - x0), (box.h - 110) / (y1 - y0))));
    return { k, ox: box.w / 2 - (x0 + x1) / 2 * k, oy: box.h / 2 + 10 - (y0 + y1) / 2 * k };
  });
  let view = $derived(held ?? fitted);

  const toCm = (e: { clientX: number; clientY: number }) => {
    const r = canvas!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.ox) / view.k, y: (e.clientY - r.top - view.oy) / view.k };
  };
  const px = (r: Rect) => [view.ox + r.x * view.k, view.oy + r.y * view.k, r.w * view.k, r.h * view.k] as const;
  const mm = (cm: number) => Math.round(cm * 10);

  /** Handles of the chosen part: the middle of each edge it stretches by. */
  function partHandles(p: FreePart): { edge: Edge; x: number; y: number }[] {
    const b = partBox(p);
    return stretchEdges(p).map(edge => ({
      edge,
      x: edge === 'l' ? b.x : edge === 'r' ? b.x + b.w : b.x + b.w / 2,
      y: edge === 't' ? b.y : edge === 'b' ? b.y + b.h : b.y + b.h / 2,
    }));
  }
  /** The placeholder's corner handles. */
  const frameHandles = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => ({ sx, sy, x: sx * frame.w / 2, y: sy * frame.d / 2 }));

  // ---- Drawing ----
  $effect(() => {
    const c = canvas, { w, h } = box, v = view;
    // Read what the picture depends on.
    const list = parts, sel = selected, hov = hover, g = guides, f = frame, cols = colors, drop = dropAt, flagged = flags;
    if (!c || !w || !h) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    const ratio = devicePixelRatio || 1;
    c.width = w * ratio; c.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Grid: 10 cm, stronger every 50 cm.
    for (const [step, color] of [[10, 'rgba(110, 106, 96, 0.07)'], [50, 'rgba(110, 106, 96, 0.14)']] as const) {
      if (step * v.k < 6) continue;
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = Math.ceil(-v.ox / v.k / step) * step; v.ox + x * v.k < w; x += step) { const sx = Math.round(v.ox + x * v.k) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, h); }
      for (let y = Math.ceil(-v.oy / v.k / step) * step; v.oy + y * v.k < h; y += step) { const sy = Math.round(v.oy + y * v.k) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(w, sy); }
      ctx.stroke();
    }

    // The placeholder.
    const fr = px(frameRect(f));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)'; ctx.fillRect(...fr);
    ctx.setLineDash([7, 5]); ctx.strokeStyle = '#8a8478'; ctx.lineWidth = 1.25; ctx.strokeRect(...fr); ctx.setLineDash([]);
    ctx.fillStyle = '#6e6a60'; ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
    ctx.fillText(`${$t('workstation.placeholder')} · ${mm(f.w)} × ${mm(f.d)} mm`, fr[0], fr[1] - 6);
    for (const hdl of frameHandles()) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#8a8478'; ctx.lineWidth = 1;
      ctx.fillRect(v.ox + hdl.x * v.k - 4, v.oy + hdl.y * v.k - 4, 8, 8); ctx.strokeRect(v.ox + hdl.x * v.k - 4, v.oy + hdl.y * v.k - 4, 8, 8);
    }

    // The parts and where people sit.
    ctx.save(); ctx.translate(v.ox, v.oy); ctx.lineWidth = 1.2;
    const ordered = inDrawOrder(list);
    for (const p of ordered) drawPart(ctx, p, v.k, { privacy }, cols, '#7c6a55');
    drawSeats(ctx, ordered, v.k);
    ctx.restore();

    // Parts with a problem: a dashed outline and a mark.
    for (const p of list) {
      const level = flagged[p.id];
      if (!level) continue;
      const r = grow(px(partBox(p)), 3), color = level === 'error' ? '#c62828' : '#d99a12';
      ctx.setLineDash([5, 3]); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.strokeRect(...r); ctx.setLineDash([]);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(r[0] + r[2], r[1], 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('!', r[0] + r[2], r[1] + 0.5);
    }

    // Hover and selection.
    const hp = list.find(p => p.id === hov && p.id !== sel);
    if (hp) { ctx.setLineDash([4, 3]); ctx.strokeStyle = '#657c3e'; ctx.lineWidth = 1; ctx.strokeRect(...grow(px(partBox(hp)), 2)); ctx.setLineDash([]); }
    const sp = list.find(p => p.id === sel);
    if (sp) {
      const r = grow(px(partBox(sp)), 2);
      ctx.strokeStyle = '#657c3e'; ctx.lineWidth = 1.75; ctx.strokeRect(...r);
      for (const hd of partHandles(sp)) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#657c3e'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(v.ox + hd.x * v.k, v.oy + hd.y * v.k, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      // Its size, in mm, above it.
      const label = `${mm(sp.w)} × ${mm(sp.d)}${sp.h ? ` × ${mm(sp.h)}` : ''} mm`;
      ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      const tw = ctx.measureText(label).width + 10, tx = r[0] + r[2] / 2, ty = r[1] - 8;
      ctx.fillStyle = '#252925'; ctx.beginPath(); ctx.roundRect(tx - tw / 2, ty - 18, tw, 18, 5); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(label, tx, ty - 3);
    }

    // Snap guides.
    ctx.strokeStyle = 'rgba(194, 65, 12, 0.7)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    if (g.x !== undefined) { const sx = v.ox + g.x * v.k; ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke(); }
    if (g.y !== undefined) { const sy = v.oy + g.y * v.k; ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke(); }
    ctx.setLineDash([]);

    // Where a part dragged from the palette will land.
    if (drop) {
      ctx.fillStyle = 'rgba(101, 124, 62, 0.8)';
      ctx.beginPath(); ctx.arc(v.ox + drop.x * v.k, v.oy + drop.y * v.k, 5, 0, Math.PI * 2); ctx.fill();
    }
  });
  const grow = (r: readonly [number, number, number, number], n: number) => [r[0] - n, r[1] - n, r[2] + 2 * n, r[3] + 2 * n] as const;

  // ---- Pointer ----
  type Drag =
    | { type: 'move'; id: string; dx: number; dy: number; started: boolean; sx: number; sy: number }
    | { type: 'stretch'; id: string; edge: Edge; started: boolean }
    | { type: 'frame'; sx: number; sy: number; started: boolean };
  let drag: Drag | null = null;
  const HANDLE = 8;            // px

  function underPointer(e: PointerEvent) {
    const at = toCm(e), tol = HANDLE / view.k;
    const sp = parts.find(p => p.id === selected);
    if (sp) for (const hd of partHandles(sp)) if (Math.hypot(hd.x - at.x, hd.y - at.y) <= tol) return { at, handle: hd.edge, part: sp };
    for (const fh of frameHandles()) if (Math.hypot(fh.x - at.x, fh.y - at.y) <= tol) return { at, frame: fh };
    const part = partAt(parts, at.x, at.y, 6 / view.k, p => DRAW_ORDER[p.kind]);
    return { at, part };
  }

  function pointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    canvas!.focus();
    const hit = underPointer(e);
    held = view;
    if ('handle' in hit && hit.handle && hit.part) drag = { type: 'stretch', id: hit.part.id, edge: hit.handle, started: false };
    else if ('frame' in hit && hit.frame) drag = { type: 'frame', sx: hit.frame.sx, sy: hit.frame.sy, started: false };
    else if (hit.part) {
      onselect(hit.part.id);
      drag = { type: 'move', id: hit.part.id, dx: hit.at.x - hit.part.x, dy: hit.at.y - hit.part.y, started: false, sx: e.clientX, sy: e.clientY };
    } else { onselect(null); held = null; return; }
    canvas!.setPointerCapture(e.pointerId);
  }

  function pointerMove(e: PointerEvent) {
    if (!drag) {
      const hit = underPointer(e);
      hover = hit.part?.id ?? null;
      cursor = 'handle' in hit && hit.handle ? (hit.handle === 'l' || hit.handle === 'r' ? 'ew-resize' : 'ns-resize')
        : 'frame' in hit && hit.frame ? (hit.frame.sx === hit.frame.sy ? 'nwse-resize' : 'nesw-resize')
        : hit.part ? 'move' : 'default';
      return;
    }
    const at = toCm(e), tol = 8 / view.k;
    if (drag.type === 'move' && !drag.started && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
    if (!drag.started) { onbegin(); drag.started = true; }
    if (drag.type === 'frame') {
      const w = Math.max(30, Math.round(Math.abs(at.x) * 2 / 5) * 5), d = Math.max(30, Math.round(Math.abs(at.y) * 2 / 5) * 5);
      onframe({ w, d });
      return;
    }
    const id = drag.id, p = parts.find(q => q.id === id);
    if (!p) return;
    const targets = e.altKey ? null : snapTargets(parts, new Set([id]), frame);
    const res = drag.type === 'move' ? snapMove(p, at.x - drag.dx, at.y - drag.dy, targets, tol) : stretchTo(p, drag.edge, at, targets, tol);
    guides = res.guides;
    onedit(parts.map(q => q.id === id ? res.part : q));
  }

  function pointerUp() {
    drag = null; guides = {}; held = null;
  }

  // ---- Drop from the palette ----
  function dragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    dropAt = toCm(e);
  }
  function drop(e: DragEvent) {
    const data = e.dataTransfer?.getData(DRAG_TYPE); dropAt = null;
    if (!data) return;
    e.preventDefault();
    const [kind, piece] = data.split(':'), at = toCm(e);
    ondrop(kind as PartKind, Number(piece) || 0, Math.round(at.x), Math.round(at.y));
    canvas?.focus();
  }
</script>

<div class="wl" bind:clientWidth={box.w} bind:clientHeight={box.h}>
  <canvas bind:this={canvas} tabindex="0" aria-label={$t('workstation.layoutCanvas')}
    style:width="{box.w}px" style:height="{box.h}px" style:cursor={cursor}
    onpointerdown={pointerDown} onpointermove={pointerMove} onpointerup={pointerUp} onpointercancel={pointerUp}
    onpointerleave={() => { if (!drag) hover = null; }}
    ondragover={dragOver} ondragleave={() => dropAt = null} ondrop={drop}></canvas>
</div>

<style>
  .wl { position: absolute; inset: 0; }
  canvas { display: block; outline: none; touch-action: none; }
</style>
