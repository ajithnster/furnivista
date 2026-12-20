<script lang="ts">
  /** The catalogue's categories and subcategories: add, rename, reorder and delete them (one in use by a
   *  product, or with subcategories, is kept and the reason shown). The Parts Library passes its component
   *  categories, their requests and its own count of what uses each. */
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from '$lib/components/shell/Icon.svelte';
  import '$lib/components/shell/shell.css';
  import type { Readable } from 'svelte/store';
  import { addCategory, catalogueCategories, catalogueProducts, deleteCategory, updateCategory } from '$lib/catalog/furnitureCatalogue';
  import type { CatalogueCategory } from '$lib/catalog/catalogueQuery';

  type Api = { add: typeof addCategory; update: typeof updateCategory; remove: typeof deleteCategory };
  let { onclose, categories = catalogueCategories, api = { add: addCategory, update: updateCategory, remove: deleteCategory }, usedBy, components = false }: {
    onclose: () => void;
    /** Component categories (the Parts Library) in place of product categories. */
    categories?: Readable<CatalogueCategory[]>; api?: Api; usedBy?: (id: string) => number; components?: boolean;
  } = $props();
  let name = $state(''), parent = $state(''), error = $state(''), busy = $state(false), status = $state('');
  let editing = $state<string | null>(null), editName = $state('');

  const tops = $derived($categories.filter(c => !c.parent));
  const subs = (id: string) => $categories.filter(c => c.parent === id);
  const used = (id: string) => usedBy ? usedBy(id) : $catalogueProducts.filter(p => p.category === id || p.subcategory === id).length;

  async function run(fn: () => Promise<void>, done: string) {
    if (busy) return;
    busy = true; error = ''; status = '';
    try { await fn(); status = done; } catch (e) { error = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  }
  function add(e: SubmitEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) { error = $t('cat.catNameNeeded'); return; }
    void run(async () => { await api.add(n, parent || null); name = ''; }, $t('cat.catAdded', { name: n }));
  }
  function rename(c: CatalogueCategory) {
    const n = editName.trim();
    if (!n || n === c.name) { editing = null; return; }
    void run(async () => { await api.update(c.id, { name: n }); editing = null; }, $t('cat.catRenamed', { name: n }));
  }
  function move(c: CatalogueCategory, by: -1 | 1) {
    const list = c.parent ? subs(c.parent) : tops, i = list.indexOf(c), other = list[i + by];
    if (!other) return;
    void run(async () => { await api.update(c.id, { sort: other.sort }); await api.update(other.id, { sort: c.sort === other.sort ? c.sort + by : c.sort }); }, $t('cat.catMoved', { name: c.name }));
  }
  function remove(c: CatalogueCategory) {
    if (!confirm($t('cat.catDeleteConfirm', { name: c.name }))) return;
    void run(() => api.remove(c.id), $t('cat.catDeleted', { name: c.name }));
  }
</script>

{#snippet row(c: CatalogueCategory, list: CatalogueCategory[], i: number)}
  <li class="cm-row" class:sub={!!c.parent}>
    {#if editing === c.id}
      <form class="cm-edit" onsubmit={(e) => { e.preventDefault(); rename(c); }}>
        <input class="sh-input" bind:value={editName} maxlength="60" aria-label={$t('cat.catRename', { name: c.name })} />
        <button type="submit" class="sh-btn sh-btn-sm sh-btn-primary" disabled={busy}>{$t('cat.save')}</button>
        <button type="button" class="sh-btn sh-btn-sm" onclick={() => editing = null}>{$t('cat.cancel')}</button>
      </form>
    {:else}
      <span class="cm-name">{c.name}</span>
      <span class="cm-n">{$t(components ? (used(c.id) === 1 ? 'parts.countOne' : 'parts.count') : (used(c.id) === 1 ? 'cat.productsOne' : 'cat.products'), { count: used(c.id) })}</span>
      <span class="cm-acts">
        <button type="button" class="ic" disabled={busy || i === 0} onclick={() => move(c, -1)} aria-label={$t('cat.catUp', { name: c.name })} title={$t('cat.catUp', { name: c.name })}>↑</button>
        <button type="button" class="ic" disabled={busy || i === list.length - 1} onclick={() => move(c, 1)} aria-label={$t('cat.catDown', { name: c.name })} title={$t('cat.catDown', { name: c.name })}>↓</button>
        <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" disabled={busy} onclick={() => { editing = c.id; editName = c.name; }}>{$t('cat.rename')}</button>
        <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost danger" disabled={busy} onclick={() => remove(c)}
          title={used(c.id) ? $t(components ? 'parts.catInUse' : 'cat.catInUse') : undefined}>{$t('cat.delete')}</button>
      </span>
    {/if}
  </li>
{/snippet}

<dialog use:modalDialog class="sh-dialog sh-root cm" aria-labelledby="cm-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <header class="cm-head">
    <div><p class="cm-kicker">{$t('cat.admin')}</p><h2 id="cm-title">{$t(components ? 'parts.categories' : 'cat.categories')}</h2></div>
    <button type="button" class="cm-x" onclick={onclose} aria-label={$t('shell.item.close')} title={$t('shell.item.close')}><Icon name="close" size={18} /></button>
  </header>
  <div class="cm-body">
    <p class="cm-help">{$t(components ? 'parts.categoriesHelp' : 'cat.categoriesHelp')}</p>
    <ul class="cm-list">
      {#each tops as c, i (c.id)}
        {@render row(c, tops, i)}
        {#each subs(c.id) as s, j (s.id)}{@render row(s, subs(c.id), j)}{/each}
      {/each}
    </ul>
    <form class="cm-add" onsubmit={add}>
      <label><span class="sh-label">{$t('cat.newCategory')}</span><input class="sh-input" bind:value={name} maxlength="60" /></label>
      <label><span class="sh-label">{$t('cat.inside')}</span>
        <select class="sh-select" bind:value={parent}>
          <option value="">{$t('cat.topLevel')}</option>
          {#each tops as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
        </select></label>
      <button type="submit" class="sh-btn sh-btn-primary" disabled={busy}><Icon name="plus" size={15} />{$t('cat.add')}</button>
    </form>
    {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
    <p class="cm-status" role="status">{status}</p>
  </div>
</dialog>

<style>
  .cm { width: min(620px, calc(100vw - 24px)); }
  .cm-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 22px 12px; border-bottom: 1px solid var(--sh-line); }
  .cm-kicker { margin: 0 0 2px; font-size: 11.5px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: var(--sh-accent); }
  .cm-head h2 { margin: 0; font-size: 19px; font-weight: 650; }
  .cm-x { width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent; color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; }
  .cm-x:hover { background: #efece5; }
  .cm-body { padding: 12px 22px 18px; max-height: calc(100vh - 140px); overflow-y: auto; }
  .cm-help { font-size: 13px; color: var(--sh-ink-2); margin: 0 0 10px; line-height: 1.5; }
  .cm-list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--sh-line); border-radius: 10px; }
  .cm-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 12px; border-bottom: 1px solid var(--sh-line); min-height: 44px; }
  .cm-row:last-child { border-bottom: 0; }
  .cm-row.sub { padding-left: 34px; background: #fbfaf7; }
  .cm-row.sub .cm-name::before { content: '↳ '; color: var(--sh-muted); }
  .cm-name { font-size: 14px; font-weight: 550; flex: 1; min-width: 0; }
  .cm-n { font-size: 12px; color: var(--sh-muted); white-space: nowrap; }
  .cm-acts { display: flex; gap: 2px; align-items: center; }
  .ic { width: 28px; height: 28px; border: 0; border-radius: 6px; background: none; cursor: pointer; color: var(--sh-ink-2); }
  .ic:hover:not(:disabled) { background: #efece5; }
  .ic:disabled { opacity: .3; cursor: default; }
  .ic:focus-visible, .cm-x:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .danger { color: var(--sh-danger); }
  .cm-edit { display: flex; gap: 6px; flex: 1; }
  .cm-add { display: grid; grid-template-columns: 1fr 180px auto; gap: 10px; align-items: end; margin: 14px 0 10px; }
  .cm-status { font-size: 12.5px; color: var(--sh-muted); margin: 6px 0 0; min-height: 1em; }
  @media (max-width: 560px) { .cm-add { grid-template-columns: 1fr; } .cm-n { display: none; } }
</style>
