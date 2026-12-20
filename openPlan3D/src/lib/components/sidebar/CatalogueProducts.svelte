<script lang="ts">
  /** Workplace plan, furniture panel: the furniture catalogue's products (Furniture Library, shared by everyone).
   *  The panel's search finds them by name, SKU or product code; a category narrows them. A click brings the
   *  product into this plan once (the checked model import) and arms placing it, as imported furniture's cards
   *  do; a card can be dragged onto the plan; ⓘ shows the product (and its variants) before placing. */
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { base } from '$app/paths';
  import { t, locale } from '$lib/i18n';
  import { customModelError } from '$lib/i18n/customModelMessages';
  import { placingFurnitureId, selectedTool } from '$lib/stores/project';
  import { CUSTOM_PLACING } from '$lib/services/customModelPlacement';
  import { catalogueAvailable, catalogueCategories, catalogueProductInPlan, catalogueProducts, catalogueState, loadCatalogue } from '$lib/catalog/furnitureCatalogue';
  import { filterProducts, modelOf, sizeCm, sortProducts, type CatalogueProduct } from '$lib/catalog/catalogueQuery';
  import CatalogueThumb from '$lib/components/catalog/CatalogueThumb.svelte';
  import ProductDetailsDialog from '$lib/components/catalog/ProductDetailsDialog.svelte';

  let { search = '' }: { search?: string } = $props();
  let category = $state(''), busy = $state<string | null>(null), error = $state(''), details = $state.raw<CatalogueProduct | null>(null);
  /** Product (and variant) → this plan's model, once brought in. */
  let models = $state<Record<string, string>>({});

  onMount(() => { void loadCatalogue().catch(() => {}); });

  const tops = $derived($catalogueCategories.filter(c => !c.parent && $catalogueProducts.some(p => p.status === 'active' && p.category === c.id)));
  const shown = $derived(sortProducts(filterProducts($catalogueProducts, { query: search, category: category || undefined }), 'name'));
  const key = (p: CatalogueProduct, v?: string | null) => `${p.id}|${v ?? ''}`;
  const placing = (p: CatalogueProduct) => Object.entries(models).some(([k, id]) => k.startsWith(`${p.id}|`) && $placingFurnitureId === CUSTOM_PLACING + id);
  const num = (v: number) => Math.round(v * 10) / 10;

  async function pick(product: CatalogueProduct, variantId: string | null = null) {
    if (busy) return;
    if (variantId === null && placing(product)) { placingFurnitureId.set(null); selectedTool.set('select'); return; }
    busy = product.id; error = '';
    try {
      const id = await catalogueProductInPlan(product, variantId);
      models = { ...models, [key(product, variantId)]: id };
      selectedTool.set('furniture');
      placingFurnitureId.set(CUSTOM_PLACING + id);
    } catch (e) {
      error = customModelError(e instanceof Error ? e.message : get(t)('customModel.failed'), get(locale));
    } finally { busy = null; }
  }
</script>

{#if catalogueAvailable() && ($catalogueProducts.some(p => p.status === 'active') || $catalogueState === 'loading')}
  <section class="cp" aria-labelledby="cp-title">
    <div class="cp-head">
      <h3 id="cp-title" class="cp-title">{$t('cat.editorTitle')}</h3>
      <a class="cp-lib" href="{base}/library" target="_blank" rel="noopener" title={$t('cat.openLibraryHint')}>{$t('cat.openLibrary')} ↗</a>
    </div>
    {#if tops.length > 1}
      <select class="cp-select" bind:value={category} aria-label={$t('cat.category')}>
        <option value="">{$t('cat.allCategories')}</option>
        {#each tops as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
    {/if}
    {#if $catalogueState === 'loading' && !$catalogueProducts.length}
      <p class="cp-note" role="status">{$t('cat.loading')}</p>
    {:else if !shown.length}
      <p class="cp-note">{$t('cat.editorNoMatch')}</p>
    {:else}
      <div class="grid grid-cols-2 gap-3">
        {#each shown as product (product.id)}
          {@const s = sizeCm(product)}
          {@const hasModel = !!modelOf(product)}
          <div class="relative">
            <button type="button" class="cp-card" class:cp-on={placing(product)} aria-pressed={placing(product)} disabled={busy === product.id || !hasModel}
              title={hasModel ? $t('cat.placeHint') : $t('cat.noModelHint')} onclick={() => pick(product)} draggable={hasModel}
              ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'catalogue-product'); e.dataTransfer?.setData('application/o3d-id', product.id); }}>
              <span class="cp-image"><CatalogueThumb {product} /></span>
              <span class="cp-name">{product.name}</span>
              <span class="cp-sku">{product.sku}</span>
              <span class="cp-spec">{num(s.width)} × {num(s.depth)} cm{#if product.variants.length} · {$t('cat.variantsCount', { count: product.variants.length })}{/if}</span>
              {#if busy === product.id}<span class="cp-spec" role="status">{$t('cat.preparing')}</span>{:else if !hasModel}<span class="cp-spec">{$t('cat.noModelShort')}</span>{/if}
            </button>
            <button type="button" class="cp-info" onclick={() => details = product} aria-label={$t('cat.detailsNamed', { name: product.name })} title={$t('cat.details')}>i</button>
          </div>
        {/each}
      </div>
    {/if}
    {#if error}<p role="alert" class="cp-error">{error}</p>{/if}
  </section>
{/if}

{#if details}
  <ProductDetailsDialog product={details} onclose={() => details = null}
    onplace={(variantId) => { const p = details!; details = null; void pick(p, variantId); }} />
{/if}

<style>
  .cp { display: flex; flex-direction: column; gap: 0.625rem; }
  .cp-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .cp-title { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--rw-charcoal, #252925); }
  .cp-lib { font-size: 0.75rem; color: var(--rw-olive, #657c3e); text-decoration: none; white-space: nowrap; }
  .cp-lib:hover { text-decoration: underline; }
  .cp-select { height: 2rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 8px; padding: 0 0.5rem; font-size: 0.8125rem; background: #fff; }
  .cp-card { display: flex; flex-direction: column; width: 100%; padding: 0.5rem 0.625rem 0.625rem; gap: 0.0625rem; text-align: left;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 12px; background: var(--rw-surface, #fbf9f5); cursor: pointer; }
  .cp-card:hover:not(:disabled) { border-color: var(--rw-olive, #657c3e); }
  .cp-card:disabled { cursor: default; }
  .cp-card:disabled .cp-image { opacity: .55; }
  .cp-card:focus-visible, .cp-info:focus-visible { outline: 2px solid var(--rw-olive, #657c3e); outline-offset: 2px; }
  .cp-on { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 2px var(--rw-olive, #657c3e); }
  .cp-image { display: flex; align-items: center; justify-content: center; height: 5rem; margin-bottom: 0.25rem; }
  .cp-name { font-size: 0.8125rem; font-weight: 600; color: var(--rw-charcoal, #252925); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cp-sku { font: 500 0.6875rem ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--rw-muted, #6e6a60); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cp-spec { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .cp-info { position: absolute; top: 0.375rem; right: 0.375rem; width: 1.5rem; height: 1.5rem; border-radius: 999px; border: 1px solid var(--rw-line, #e2dccf);
    background: #fff; color: var(--rw-charcoal, #252925); font: 600 italic 0.75rem Georgia, serif; line-height: 1; cursor: pointer; }
  .cp-info:hover { border-color: var(--rw-olive, #657c3e); color: var(--rw-olive, #657c3e); }
  .cp-note { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .cp-error { font-size: 0.75rem; color: #b42318; }
</style>
