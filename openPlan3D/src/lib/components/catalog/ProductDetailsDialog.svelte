<script lang="ts">
  /** A catalogue product, larger: its picture or its 3D model (turn and zoom it), every attribute it has,
   *  and its variants (choose one to see its picture, model, code and size). From the Furniture Library and
   *  from the editor, where it can be placed in the plan; Manage catalogue can open it for editing. */
  import { t, locale } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from '$lib/components/shell/Icon.svelte';
  import '$lib/components/shell/shell.css';
  import type { PreparedCustomModel } from '$lib/services/customModelImport';
  import { catalogueCategories, previewModel, productThumbnail } from '$lib/catalog/furnitureCatalogue';
  import { formatMoney, modelOf, priceOf, sizeCm, variantOf, type CatalogueProduct } from '$lib/catalog/catalogueQuery';
  import type { Component } from 'svelte';

  let { product, onclose, onplace, onedit, variantId = null }: {
    product: CatalogueProduct; onclose: () => void;
    /** Place it (in the editor): the chosen variant, or null for the product itself. */
    onplace?: (variantId: string | null) => void;
    onedit?: () => void;
    variantId?: string | null;
  } = $props();

  let chosen = $state<string | null>(null);
  $effect.pre(() => { chosen = variantId; });
  const variant = $derived(variantOf(product, chosen));
  const model = $derived(modelOf(product, chosen));
  let view = $state<'picture' | 'model'>('picture');

  let picture = $state<string | null>(null), drawing = $state(true);
  $effect(() => {
    const p = product, v = chosen;
    let gone = false;
    drawing = true; picture = null;
    void productThumbnail(p, v, 640).then(src => { if (!gone) { picture = src; drawing = false; } });
    return () => { gone = true; };
  });
  // No picture but a model: open on the model.
  $effect(() => { if (!drawing && !picture && model) view = 'model'; });

  let Preview = $state<Component<{ model: PreparedCustomModel }> | null>(null);
  let prepared = $state.raw<PreparedCustomModel | null>(null), modelError = $state(''), modelBusy = $state(false);
  $effect(() => {
    if (view !== 'model' || !model) return;
    const m = model, controller = new AbortController();
    let mine: PreparedCustomModel | null = null;
    modelBusy = true; modelError = ''; prepared = null;
    void Promise.all([previewModel(m, controller.signal), import('$lib/components/sidebar/CustomModelPreview.svelte')])
      .then(([p, c]) => { if (controller.signal.aborted) { p.dispose(); return; } mine = p; Preview = c.default as typeof Preview; prepared = p; })
      .catch(e => { if (!controller.signal.aborted) modelError = e instanceof Error ? e.message : String(e); })
      .finally(() => { if (!controller.signal.aborted) modelBusy = false; });
    return () => { controller.abort(); prepared = null; mine?.dispose(); };
  });

  const cats = $derived(new Map($catalogueCategories.map(c => [c.id, c.name])));
  const num = (v: number) => (Math.round(v * 100) / 100).toLocaleString($locale === 'en' ? 'en-GB' : $locale);
  const date = (s: number) => new Date(s * 1000).toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const size = $derived.by(() => {
    const w = variant?.width ?? product.width, d = variant?.depth ?? product.depth, h = variant?.height ?? product.height;
    const cm = sizeCm(product, chosen);
    const own = `${num(w)} × ${num(d)} × ${num(h)} ${product.unit}`;
    return product.unit === 'cm' ? own : `${own} (${num(cm.width)} × ${num(cm.depth)} × ${num(cm.height)} cm)`;
  });
  const money = (n: number) => formatMoney(n, product.currency ?? 'INR', $locale);
  const priceText = $derived.by(() => {
    const p = priceOf(product, chosen);
    if (!p) return '';
    const shown = p.to > p.from ? `${money(p.from)} – ${money(p.to)}` : money(p.from);
    return p.list && p.list > p.from ? $t('cat.priceWithList', { price: shown, list: money(p.list) }) : shown;
  });
  const variantPrice = (v: CatalogueProduct['variants'][number]) => { const p = priceOf(product, v.id); return p ? money(p.from) : ''; };
  type Row = { label: string; value: string };
  const rows = $derived.by((): Row[] => {
    const out: Row[] = [{ label: $t('cat.sku'), value: variant?.sku ?? product.sku }];
    if (product.brand) out.push({ label: $t('cat.brand'), value: product.brand });
    out.push({ label: $t('cat.category'), value: [cats.get(product.category), product.subcategory ? cats.get(product.subcategory) : null].filter(Boolean).join(' › ') || '—' });
    if (product.type) out.push({ label: $t('cat.type'), value: product.type });
    out.push({ label: $t('cat.sizeWdh'), value: size });
    if (priceText) out.push({ label: $t('cat.price'), value: priceText });
    if (product.weight != null) out.push({ label: $t('cat.weight'), value: `${num(product.weight)} kg` });
    const material = variant?.material ?? product.material, finish = variant?.finish ?? product.finish, colour = variant?.colour ?? product.colour;
    if (material) out.push({ label: $t('cat.material'), value: material });
    if (finish) out.push({ label: $t('cat.finish'), value: finish });
    if (colour) out.push({ label: $t('cat.colour'), value: colour });
    if (variant?.upholstery) out.push({ label: $t('cat.upholstery'), value: variant.upholstery });
    out.push({ label: $t('cat.model'), value: model ? $t('cat.modelYes', { file: model.filename }) : $t('cat.modelNo') });
    out.push({ label: $t('cat.added'), value: date(product.createdAt) }, { label: $t('cat.updated'), value: date(product.updatedAt) });
    return out;
  });
  const variantLine = (v: CatalogueProduct['variants'][number]) => [v.colour, v.finish, v.material, v.upholstery].filter(Boolean).join(' · ');
</script>

<dialog use:modalDialog class="sh-dialog sh-root pd" aria-labelledby="pd-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <button type="button" class="pd-close" onclick={onclose} aria-label={$t('shell.item.close')} title={$t('shell.item.close')}><Icon name="close" size={18} /></button>
  <div class="pd-body">
    <div class="pd-media">
      {#if model}
        <div class="pd-views" role="tablist" aria-label={$t('cat.preview')}>
          <button type="button" role="tab" aria-selected={view === 'picture'} class:on={view === 'picture'} onclick={() => view = 'picture'}><Icon name="image" size={15} />{$t('cat.picture')}</button>
          <button type="button" role="tab" aria-selected={view === 'model'} class:on={view === 'model'} onclick={() => view = 'model'}><Icon name="cube" size={15} />{$t('cat.model3d')}</button>
        </div>
      {/if}
      {#if view === 'model' && model}
        <div class="pd-model" aria-busy={modelBusy}>
          {#if prepared && Preview}<Preview model={prepared} />
          {:else if modelError}<p class="sh-alert" role="alert">{$t('cat.modelFailed', { reason: modelError })}</p>
          {:else}<span class="pd-wait"><Icon name="cube" size={40} />{$t('cat.modelLoading')}</span>{/if}
        </div>
      {:else}
        <div class="pd-pic" aria-busy={drawing}>
          {#if picture}<img src={picture} alt={product.name} />
          {:else if drawing}<span class="pd-wait"><Icon name="chair" size={44} />{$t('shell.item.loading')}</span>
          {:else}<span class="pd-wait"><Icon name="image" size={40} />{$t('shell.item.noPicture')}</span>{/if}
        </div>
      {/if}
    </div>
    <div class="pd-info">
      <p class="pd-kind">{product.brand || $t('cat.product')}{#if product.status === 'archived'} <span class="sh-badge archived">{$t('cat.archived')}</span>{/if}</p>
      <h2 id="pd-title">{product.name}</h2>
      <p class="pd-sku">{variant?.sku ?? product.sku}{#if variant} · {variant.name}{/if}</p>
      {#if product.description}<p class="pd-desc">{product.description}</p>{/if}

      {#if product.variants.length}
        <h3 class="pd-head">{$t('cat.variants')}</h3>
        <div class="pd-variants" role="radiogroup" aria-label={$t('cat.variants')}>
          <button type="button" role="radio" aria-checked={chosen === null} class:on={chosen === null} onclick={() => chosen = null}>
            <b>{#if product.swatch}<span class="pd-dot" style:background={product.swatch} aria-hidden="true"></span>{/if}{product.colour || $t('cat.standard')}</b>
            <small>{product.sku}{#if product.price != null}{' · '}{money(product.price)}{/if}</small>
          </button>
          {#each product.variants as v (v.id)}
            <button type="button" role="radio" aria-checked={chosen === v.id} class:on={chosen === v.id} onclick={() => chosen = v.id ?? null}>
              <b>{#if v.swatch}<span class="pd-dot" style:background={v.swatch} aria-hidden="true"></span>{/if}{v.name}</b>
              <small>{v.sku}{#if variantLine(v) && variantLine(v) !== v.name}{' · '}{variantLine(v)}{/if}{#if variantPrice(v)}{' · '}{variantPrice(v)}{/if}</small>
            </button>
          {/each}
        </div>
      {/if}

      <h3 class="pd-head">{$t('shell.item.details')}</h3>
      <dl class="pd-specs">
        {#each rows as r (r.label)}<div><dt>{r.label}</dt><dd>{r.value}</dd></div>{/each}
      </dl>
      <div class="pd-actions">
        {#if onplace}
          <button type="button" class="sh-btn sh-btn-primary sh-btn-sm" disabled={!model || product.status === 'archived'} onclick={() => onplace?.(chosen)}
            title={model ? $t('cat.placeHint') : $t('cat.noModelHint')}><Icon name="plus" size={15} />{$t('cat.place')}</button>
        {/if}
        {#if onedit}<button type="button" class="sh-btn sh-btn-sm" onclick={onedit}><Icon name="settings" size={15} />{$t('cat.edit')}</button>{/if}
        {#if product.url && /^https?:\/\//.test(product.url)}<a class="sh-btn sh-btn-sm" href={product.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={15} />{$t('shell.item.shop')}</a>{/if}
      </div>
      {#if onplace && !model}<p class="pd-note"><Icon name="info" size={15} />{$t('cat.noModelHint')}</p>{/if}
    </div>
  </div>
</dialog>

<style>
  .pd { width: min(940px, calc(100vw - 24px)); position: relative; }
  .pd-close { position: absolute; top: 10px; right: 10px; width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent;
    color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; z-index: 1; }
  .pd-close:hover { background: #efece5; }
  .pd-close:focus-visible, .pd-views button:focus-visible, .pd-variants button:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .pd-body { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 24px; padding: 22px; }
  .pd-media { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .pd-views { display: inline-flex; align-self: flex-start; gap: 2px; padding: 3px; border-radius: 9px; background: #efede7; }
  .pd-views button { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border: 0; border-radius: 7px; background: none;
    font: 500 13px inherit; color: var(--sh-ink-2); cursor: pointer; }
  .pd-views button.on { background: #fff; color: var(--sh-ink); box-shadow: var(--sh-shadow); }
  .pd-pic { aspect-ratio: 1; border-radius: 12px; background: #f4f2ed; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .pd-pic img { width: 100%; height: 100%; object-fit: contain; padding: 18px; }
  .pd-model { min-height: 320px; display: flex; flex-direction: column; gap: 8px; }
  .pd-model :global(> div:first-child) { height: 340px; border-radius: 12px; }
  .pd-model :global(button) { min-height: 32px; border-radius: 7px; border-color: var(--sh-line-strong); color: var(--sh-ink-2); font-size: 12.5px; }
  .pd-model :global(button:hover) { background: #f7f5f0; }
  .pd-wait { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #a39d8e; font-size: 13px; min-height: 300px; }
  .pd-info { min-width: 0; padding-top: 6px; padding-right: 26px; }
  .pd-kind { margin: 0 0 4px; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--sh-accent); display: flex; gap: 8px; align-items: center; }
  .pd-info h2 { margin: 0; font-size: 21px; font-weight: 650; line-height: 1.25; }
  .pd-sku { margin: 4px 0 10px; font: 500 13px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--sh-ink-2); }
  .pd-desc { margin: 0 0 8px; font-size: 14px; line-height: 1.5; color: var(--sh-ink-2); white-space: pre-line; }
  .pd-head { margin: 16px 0 6px; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--sh-muted); }
  .pd-variants { display: flex; flex-wrap: wrap; gap: 6px; }
  .pd-variants button { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 6px 10px; border: 1px solid var(--sh-line-strong);
    border-radius: 8px; background: #fff; cursor: pointer; text-align: left; max-width: 100%; }
  .pd-variants button b { font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
  .pd-dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(0, 0, 0, .15); flex: none; }
  .pd-variants button small { font-size: 11.5px; color: var(--sh-muted); }
  .pd-variants button.on { border-color: var(--sh-accent); box-shadow: 0 0 0 1px var(--sh-accent); background: var(--sh-accent-soft); }
  .pd-specs { margin: 0; display: grid; }
  .pd-specs div { display: grid; grid-template-columns: minmax(110px, 38%) 1fr; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--sh-line); font-size: 13.5px; }
  .pd-specs dt { color: var(--sh-muted); }
  .pd-specs dd { margin: 0; font-weight: 550; word-break: break-word; }
  .pd-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  .pd-actions:empty { display: none; }
  .pd-note { display: flex; gap: 8px; align-items: flex-start; margin: 12px 0 0; font-size: 13px; line-height: 1.45; color: var(--sh-ink-2); }
  .pd-note :global(svg) { flex: none; margin-top: 2px; }
  :global(.sh-badge.archived) { background: #f1ece3; color: #7a5b25; text-transform: none; letter-spacing: 0; }
  @media (max-width: 760px) {
    .pd-body { grid-template-columns: 1fr; gap: 14px; padding: 16px; }
    .pd-pic { aspect-ratio: auto; height: min(46vh, calc(100vw - 56px)); }
    .pd-info { padding-right: 0; }
  }
</style>
