<script lang="ts">
  /** Workplace plan: the finished workstation products (saved from the designer), placed like the chairs:
   *  one at a time, or as a group of rows × workstations. `search` narrows them (by name and specification),
   *  as it does the catalogue below. `inLayout` (Layout stage): only the workstations on this plan, one card
   *  per kind, to place more of; the whole library is in the Products stage. */
  import { t } from '$lib/i18n';
  import { normalizeCatalogSearch } from '$lib/i18n/catalogCategories';
  import { currentProject, placingFurnitureId, selectedTool, workstationBlock, workstationToPlace } from '$lib/stores/project';
  import { SINGLE_PLACEMENT, WORKSTATION_ID, clusterCosting, finishShort, formatRupees, workstationColors, workstationLabel, workstationSize, workstationSpec } from '$lib/workstation/workstationItem';
  import { drawWorkstationPlan } from '$lib/workstation/workstationPlan';
  import { isOffered, removeWorkstationProduct, workstationProducts, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import WorkstationDesigner from './WorkstationDesigner.svelte';

  /** A product open in the designer to edit it. */
  let editing = $state<WorkstationProduct | null>(null);

  let { search = '', inLayout = false }: { search?: string; inLayout?: boolean } = $props();
  let chosen = $state<string | null>(null);
  const key = (build: unknown, colors: unknown) => JSON.stringify([build, colors ?? {}]);
  /** The workstations on this plan (every floor), one per build and colours: the library's product where
   *  it is one (to edit it too), else the build as placed. */
  let placed = $derived.by(() => {
    const seen = new Map<string, WorkstationProduct>();
    for (const floor of $currentProject?.floors ?? []) for (const fi of floor.furniture) {
      if (fi.catalogId !== WORKSTATION_ID || !fi.workstation) continue;
      const k = key(fi.workstation, fi.partColors);
      if (seen.has(k)) continue;
      const own = $workstationProducts.find(p => key(p.build, p.partColors) === k) ?? $workstationProducts.find(p => JSON.stringify(p.build) === JSON.stringify(fi.workstation));
      seen.set(k, { id: own?.id ?? `placed-${seen.size}`, build: { ...fi.workstation, name: fi.workstation.name || workstationLabel(fi.workstation) }, partColors: { ...(fi.partColors ?? own?.partColors ?? {}) } });
    }
    return [...seen.values()];
  });
  let listed = $derived(inLayout ? placed : $workstationProducts.filter(isOffered));
  let shown = $derived.by(() => {
    const q = normalizeCatalogSearch(search);
    return q ? listed.filter(p => [p.build.name, workstationSpec(p.build)].some(v => normalizeCatalogSearch(v).includes(q))) : listed;
  });
  const inLibrary = (p: WorkstationProduct) => $workstationProducts.some(q => q.id === p.id);
  let placing = $derived($placingFurnitureId === WORKSTATION_ID && chosen !== null);
  let group = $derived($workstationBlock.rows * $workstationBlock.cols > 1);

  function pick(product: WorkstationProduct) {
    if (placing && chosen === product.id) { stop(); return; }
    chosen = product.id;
    workstationToPlace.set({ build: product.build, partColors: product.partColors });
    selectedTool.set('furniture');
    placingFurnitureId.set(WORKSTATION_ID);
  }
  function stop() { placingFurnitureId.set(null); selectedTool.set('select'); chosen = null; }
  const setBlock = (changes: Partial<typeof SINGLE_PLACEMENT>) => workstationBlock.update(b => ({ ...b, ...changes }));
  const whole = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || min)));

  /** The product's plan symbol, fitted to the card. */
  function thumbnail(canvas: HTMLCanvasElement, product: WorkstationProduct) {
    const draw = (p: WorkstationProduct) => {
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      const ratio = globalThis.devicePixelRatio || 1, cw = canvas.clientWidth || 140, ch = canvas.clientHeight || 80;
      canvas.width = cw * ratio; canvas.height = ch * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, cw, ch);
      const size = workstationSize(p.build), k = Math.min((cw - 12) / size.width, (ch - 24) / (size.depth + 140));
      ctx.translate(cw / 2, ch / 2); ctx.lineWidth = 1;
      drawWorkstationPlan(ctx, p.build, size.width * k, size.depth * k, workstationColors(p.build, p.partColors), '#7c6a55');
    };
    draw(product);
    return { update: draw };
  }
</script>

<section class="wsp" aria-labelledby="wsp-title">
  <h3 id="wsp-title" class="wsp-title">{$t(inLayout ? 'workstation.inLayout' : 'workstation.products')}</h3>
  {#if inLayout && !placed.length}
    <p class="wsp-note">{$t('workstation.noneInLayout')}</p>
  {:else if !inLayout && !$workstationProducts.length}
    <p class="wsp-note">{$t('workstation.noProducts')}</p>
  {:else if !shown.length}
    <p class="wsp-note">{$t('workstation.noProductsMatch', { query: search })}</p>
  {:else}
    <div class="grid grid-cols-2 gap-3">
      {#each shown as product (product.id)}
        <div class="relative">
          <button type="button" class="wsp-card" class:wsp-on={placing && chosen === product.id} onclick={() => pick(product)}
            aria-pressed={placing && chosen === product.id} title={$t('workstation.placeProduct')}>
            <canvas class="wsp-thumb" use:thumbnail={product} aria-hidden="true"></canvas>
            <span class="wsp-name">{product.build.name}</span>
            <span class="wsp-spec">{workstationSpec(product.build)}</span>
            {#if finishShort(product.build, product.partColors, $t)}<span class="wsp-spec">{finishShort(product.build, product.partColors, $t)}</span>{/if}
            <span class="wsp-price">{formatRupees(clusterCosting(product.build).price)}</span>
            {#if product.build.config?.use === 'customer'}<span class="wsp-customer">{$t('config.customerDesign')}{product.build.config.customer ? ` · ${product.build.config.customer}` : ''}</span>{/if}
          </button>
          {#if inLibrary(product)}
            <button type="button" class="wsp-edit" class:wsp-edit-alone={inLayout} title={$t('workstation.editProductNamed', { name: product.build.name })}
              aria-label={$t('workstation.editProductNamed', { name: product.build.name })}
              onclick={() => { if (chosen === product.id) stop(); editing = product; }}>✎</button>
          {/if}
          {#if !inLayout}<button type="button" class="wsp-remove" title={$t('workstation.removeProduct', { name: product.build.name })}
            aria-label={$t('workstation.removeProduct', { name: product.build.name })}
            onclick={() => { if (chosen === product.id) stop(); removeWorkstationProduct(product.id); }}>×</button>{/if}
        </div>
      {/each}
    </div>
  {/if}

  {#if placing}
    <div class="wsp-place">
      <div class="wsp-seg" role="radiogroup" aria-label={$t('workstation.placeAs')}>
        <button type="button" role="radio" aria-checked={!group} class:wsp-seg-on={!group}
          onclick={() => setBlock({ rows: 1, cols: 1 })}>{$t('workstation.single1')}</button>
        <button type="button" role="radio" aria-checked={group} class:wsp-seg-on={group}
          onclick={() => { if (!group) setBlock({ rows: 2, cols: 2 }); }}>{$t('workstation.group')}</button>
      </div>
      {#if group}
        <div class="wsp-grid">
          <label>{$t('workstation.rows')}<input type="number" min="1" max="20" value={$workstationBlock.rows} oninput={(e) => setBlock({ rows: whole((e.target as HTMLInputElement).value, 1, 20) })} /></label>
          <label>{$t('workstation.perRow')}<input type="number" min="1" max="20" value={$workstationBlock.cols} oninput={(e) => setBlock({ cols: whole((e.target as HTMLInputElement).value, 1, 20) })} /></label>
          <label>{$t('workstation.gapAlong')}<input type="number" min="0" max="1000" step="10" value={$workstationBlock.gapAlong} oninput={(e) => setBlock({ gapAlong: whole((e.target as HTMLInputElement).value, 0, 1000) })} /></label>
          <label>{$t('workstation.gapAcross')}<input type="number" min="0" max="1000" step="10" value={$workstationBlock.gapAcross} oninput={(e) => setBlock({ gapAcross: whole((e.target as HTMLInputElement).value, 0, 1000) })} /></label>
        </div>
        <p class="wsp-note">{$t('workstation.groupHelp', { count: $workstationBlock.rows * $workstationBlock.cols })}</p>
      {/if}
      <p class="wsp-note">{$t('workstation.placing')}</p>
    </div>
  {/if}
</section>

{#if editing}<WorkstationDesigner editProduct={editing} onclose={() => editing = null} />{/if}

<style>
  .wsp-customer { align-self: flex-start; font-size: 0.65rem; padding: 0.05rem 0.4rem; border-radius: 999px; background: #f6ecd9; color: #7a5410; }
  .wsp { display: flex; flex-direction: column; gap: 0.625rem; }
  .wsp-title { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--rw-charcoal, #252925); }
  .wsp-note { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wsp-card { display: flex; flex-direction: column; width: 100%; padding: 0.5rem 0.625rem 0.625rem; gap: 0.125rem; text-align: left;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 12px; background: var(--rw-surface, #fbf9f5); }
  .wsp-card:hover { border-color: var(--rw-olive, #657c3e); }
  .wsp-on { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 2px var(--rw-olive, #657c3e); }
  .wsp-thumb { width: 100%; height: 5rem; }
  .wsp-name { font-size: 0.8125rem; font-weight: 600; color: var(--rw-charcoal, #252925); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wsp-spec { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .wsp-price { font-size: 0.8125rem; font-weight: 500; }
  .wsp-remove { position: absolute; top: 0.25rem; right: 0.375rem; width: 1.5rem; height: 1.5rem; border-radius: 999px; color: var(--rw-muted, #6e6a60); font-size: 1rem; line-height: 1; }
  .wsp-remove:hover { background: #fee2e2; color: #b91c1c; }
  .wsp-edit { position: absolute; top: 0.25rem; right: 2rem; width: 1.5rem; height: 1.5rem; border-radius: 999px; color: var(--rw-muted, #6e6a60); font-size: 0.8125rem; line-height: 1; }
  .wsp-edit-alone { right: 0.375rem; }
  .wsp-edit:hover { background: var(--rw-olive-soft, #eef0e4); color: var(--rw-charcoal, #252925); }
  .wsp-place { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; border-radius: 12px; background: var(--rw-olive-soft, #eef0e4); }
  .wsp-seg { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 10px; background: #fff; }
  .wsp-seg button { height: 2rem; border-radius: 8px; font-size: 0.8125rem; font-weight: 500; color: var(--rw-muted, #6e6a60); }
  .wsp-seg .wsp-seg-on { background: var(--rw-charcoal, #252925); color: #fff; }
  .wsp-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
  .wsp-grid label { display: flex; flex-direction: column; gap: 0.125rem; font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .wsp-grid input { height: 2rem; padding: 0 0.5rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 8px; background: #fff; font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
</style>
