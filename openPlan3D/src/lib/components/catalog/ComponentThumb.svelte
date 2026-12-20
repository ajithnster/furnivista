<script module lang="ts">
  /** Model pictures are drawn one after another (models share one renderer). */
  let queue: Promise<unknown> = Promise.resolve();
</script>

<script lang="ts">
  /** A component's picture: its uploaded picture, else its model drawn, else its plan symbol as the
   *  workstation designer draws it (the part's first laid-out size), else an icon. */
  import Icon from '$lib/components/shell/Icon.svelte';
  import { assetThumbnail } from '$lib/catalog/furnitureCatalogue';
  import type { Component } from '$lib/catalog/componentQuery';
  import type { CatalogPiece } from '$lib/workstation/workstationBom';
  import { drawPart } from '$lib/workstation/workstationPlan';
  import { workstationColors } from '$lib/workstation/workstationItem';

  let { component, piece, size = 96 }: { component: Component; piece?: CatalogPiece; size?: number } = $props();
  let src = $state<string | null>(null), done = $state(false), host = $state<HTMLElement>();

  $effect(() => {
    const c = component, el = host;
    if (!el) return;
    let gone = false;
    src = null; done = false;
    if (!c.info.image && !c.info.model) { done = true; return; }
    const load = () => { queue = queue.then(() => assetThumbnail(c.info.image, c.info.model, size * 2)).then(s => { if (!gone) { src = s; done = true; } }); };
    if (typeof IntersectionObserver === 'undefined') { load(); return () => { gone = true; }; }
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => { gone = true; io.disconnect(); };
  });

  function symbol(canvas: HTMLCanvasElement, p: CatalogPiece) {
    const paint = (q: CatalogPiece) => {
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      const ratio = devicePixelRatio || 1, px = size;
      canvas.width = px * ratio; canvas.height = px * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, px, px);
      const privacy = q.kind === 'fabric' ? 'fabric' as const : 'glass' as const;
      const part = { id: 'thumb', kind: q.kind, x: 0, y: 0, w: q.w, d: q.d, h: q.h, rot: 0 as const };
      const k = Math.min(px * 0.84 / part.w, px * 0.84 / Math.max(part.d, 8));
      ctx.translate(px / 2, px / 2); ctx.lineWidth = 1;
      drawPart(ctx, part, k, { privacy }, workstationColors({ privacy }), '#7c6a55');
    };
    paint(p);
    return { update: paint };
  }
</script>

<span class="cth" bind:this={host} aria-busy={!done}>
  {#if src}<img {src} alt="" loading="lazy" />
  {:else if done && piece}<canvas use:symbol={piece} aria-hidden="true" style:width="{size}px" style:height="{size}px"></canvas>
  {:else}<Icon name={done ? 'cube' : 'workstation'} size={Math.round(size / 2.6)} />{/if}
</span>

<style>
  .cth { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #b9b3a4; overflow: hidden; }
  .cth img { width: 100%; height: 100%; object-fit: contain; }
  .cth canvas { max-width: 100%; max-height: 100%; }
</style>
