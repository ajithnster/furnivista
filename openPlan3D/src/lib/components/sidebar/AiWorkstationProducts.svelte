<script lang="ts">
  /** Workplace plan, Products stage: the workstations made with AI and added to products (aiWorkstations.ts,
   *  shared by everyone). A click brings one into this plan once (the checked model import), then arms
   *  placing it, as the imported furniture's cards do. `search` narrows them by name and description. */
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { t, locale } from '$lib/i18n';
  import { normalizeCatalogSearch } from '$lib/i18n/catalogCategories';
  import { customModelError } from '$lib/i18n/customModelMessages';
  import { placingFurnitureId, selectedTool } from '$lib/stores/project';
  import { CUSTOM_PLACING } from '$lib/services/customModelPlacement';
  import { aiWorkstationInPlan, aiWorkstations, aiWorkstationThumbnail, loadAiWorkstations, removeAiWorkstation, workstationAiUrl,
    type AiWorkstation } from '$lib/workstation/aiWorkstations';

  let { search = '' }: { search?: string } = $props();
  let busy = $state<string | null>(null), error = $state('');
  /** Product → this plan's imported model, once brought in. */
  let models = $state<Record<string, string>>({});

  onMount(() => { void loadAiWorkstations(); });

  let shown = $derived.by(() => {
    const q = normalizeCatalogSearch(search);
    return q ? $aiWorkstations.filter(p => [p.name, p.summary].some(v => normalizeCatalogSearch(v).includes(q))) : $aiWorkstations;
  });
  const placingOf = (p: AiWorkstation) => !!models[p.id] && $placingFurnitureId === CUSTOM_PLACING + models[p.id];

  async function pick(product: AiWorkstation) {
    if (busy) return;
    if (placingOf(product)) { placingFurnitureId.set(null); selectedTool.set('select'); return; }
    busy = product.id; error = '';
    try {
      const id = await aiWorkstationInPlan(product);
      models = { ...models, [product.id]: id };
      selectedTool.set('furniture');
      placingFurnitureId.set(CUSTOM_PLACING + id);
    } catch (e) {
      error = customModelError(e instanceof Error ? e.message : get(t)('customModel.failed'), get(locale));
    } finally { busy = null; }
  }
  async function remove(product: AiWorkstation) {
    if (!confirm(get(t)('workstation.aiRemoveConfirm', { name: product.name }))) return;
    try { await removeAiWorkstation(product.id); } catch { error = get(t)('workstation.aiAddFailed'); }
  }

  /** The card picture, rendered from the model when the card first shows. */
  function picture(img: HTMLImageElement, product: AiWorkstation) {
    let current = product;
    const show = (p: AiWorkstation) => { current = p; void aiWorkstationThumbnail(p).then(src => { if (src && current === p) img.src = src; }); };
    show(product);
    return { update: show };
  }
</script>

{#if workstationAiUrl() && shown.length}
  <section class="aiw" aria-labelledby="aiw-title">
    <h3 id="aiw-title" class="aiw-title">✨ {$t('workstation.aiSection')}</h3>
    <div class="grid grid-cols-2 gap-3">
      {#each shown as product (product.id)}
        <div class="relative">
          <button type="button" class="aiw-card" class:aiw-on={placingOf(product)} aria-pressed={placingOf(product)}
            disabled={busy === product.id} title={$t('workstation.aiPlaceHint')} onclick={() => pick(product)}>
            <span class="aiw-image"><img alt={product.name} use:picture={product} /></span>
            <span class="aiw-name">{product.name}</span>
            <span class="aiw-spec">{product.summary}</span>
            {#if busy === product.id}<span class="aiw-spec" role="status">{$t('workstation.aiPreparing', { name: product.name })}</span>{/if}
          </button>
          <button type="button" class="aiw-remove" title={$t('workstation.aiRemove')} aria-label={$t('workstation.aiRemove')}
            onclick={() => remove(product)}>×</button>
        </div>
      {/each}
    </div>
    {#if error}<p role="alert" class="aiw-error">{error}</p>{/if}
  </section>
{/if}

<style>
  .aiw { display: flex; flex-direction: column; gap: 0.625rem; }
  .aiw-title { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--rw-charcoal, #252925); }
  .aiw-card { display: flex; flex-direction: column; width: 100%; padding: 0.5rem 0.625rem 0.625rem; gap: 0.125rem; text-align: left;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 12px; background: var(--rw-surface, #fbf9f5); }
  .aiw-card:hover { border-color: var(--rw-olive, #657c3e); }
  .aiw-card:disabled { opacity: 0.7; cursor: progress; }
  .aiw-on { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 2px var(--rw-olive, #657c3e); }
  .aiw-image { display: flex; align-items: center; justify-content: center; height: 5rem; }
  .aiw-image img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .aiw-name { font-size: 0.8125rem; font-weight: 600; color: var(--rw-charcoal, #252925); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .aiw-spec { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .aiw-remove { position: absolute; top: 0.25rem; right: 0.375rem; width: 1.5rem; height: 1.5rem; border-radius: 999px; color: var(--rw-muted, #6e6a60); font-size: 1rem; line-height: 1; }
  .aiw-remove:hover { background: #fee2e2; color: #b91c1c; }
  .aiw-error { font-size: 0.75rem; color: #b42318; }
</style>
