<script lang="ts">
  /** Catalogue administration: the furniture catalogue's products, archived ones too, with what can be done
   *  to each (edit, duplicate, archive or restore, delete when no saved plan uses it) and the categories.
   *  Kept apart from the Furniture Library, which is for browsing. ?new=1 opens the form for a new product,
   *  ?edit=<id> the form for that product. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { t, locale } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import CatalogueThumb from '$lib/components/catalog/CatalogueThumb.svelte';
  import ProductEditor from '$lib/components/catalog/ProductEditor.svelte';
  import ProductDetailsDialog from '$lib/components/catalog/ProductDetailsDialog.svelte';
  import CategoryManager from '$lib/components/catalog/CategoryManager.svelte';
  import { catalogueAvailable, catalogueCategories, catalogueProducts, catalogueState, deleteProduct, loadCatalogue, setArchived } from '$lib/catalog/furnitureCatalogue';
  import { copySku, filterProducts, sizeCm, sortProducts, type CatalogueDraft, type CatalogueProduct, type SortKey } from '$lib/catalog/catalogueQuery';

  let query = $state(''), status = $state<'active' | 'archived' | 'all'>('active'), category = $state(''), sort = $state<SortKey>('recent');
  let editing = $state.raw<CatalogueProduct | null>(null), adding = $state(false), start = $state<CatalogueDraft | null>(null);
  let viewing = $state.raw<CatalogueProduct | null>(null), categoriesOpen = $state(false);
  let message = $state(''), error = $state(''), loadError = $state(''), busy = $state<string | null>(null);

  onMount(() => {
    void loadCatalogue(true).then(() => {
      const q = page.url.searchParams;
      if (q.get('new')) adding = true;
      const id = q.get('edit');
      if (id) { const p = $catalogueProducts.find(x => x.id === id); if (p) editing = p; }
      if (q.size) replaceState(`${base}/library/manage`, {});
    }).catch(e => { loadError = e instanceof Error ? e.message : String(e); });
  });

  const cats = $derived(new Map($catalogueCategories.map(c => [c.id, c.name])));
  const counts = $derived({ active: $catalogueProducts.filter(p => p.status === 'active').length, archived: $catalogueProducts.filter(p => p.status === 'archived').length });
  const shown = $derived(sortProducts(filterProducts($catalogueProducts, { query, status, category: category || undefined })
    .map(p => ({ ...p, categoryName: cats.get(p.category) ?? '' })), sort));
  const num = (v: number) => Math.round(v * 10) / 10;
  const date = (s: number) => new Date(s * 1000).toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' });

  function saved(p: CatalogueProduct) {
    message = $t(editing ? 'cat.savedOne' : 'cat.addedOne', { name: p.name });
    editing = null; adding = false; start = null; error = '';
  }
  function duplicate(p: CatalogueProduct) {
    const taken = new Set($catalogueProducts.flatMap(x => [x.sku, ...x.variants.map(v => v.sku)]).map(s => s.toLowerCase()));
    const sku = copySku(p.sku, taken);
    taken.add(sku.toLowerCase());
    start = { ...JSON.parse(JSON.stringify(p)), name: $t('cat.copyName', { name: p.name }), sku,
      variants: p.variants.map(v => { const vs = copySku(v.sku, taken); taken.add(vs.toLowerCase()); return { ...JSON.parse(JSON.stringify(v)), id: undefined, sku: vs }; }) };
    adding = true;
  }
  async function act(p: CatalogueProduct, what: 'archive' | 'restore' | 'delete') {
    if (busy) return;
    if (what === 'delete' && !confirm($t('cat.deleteConfirm', { name: p.name }))) return;
    if (what === 'archive' && !confirm($t('cat.archiveConfirm', { name: p.name }))) return;
    busy = p.id; error = ''; message = '';
    try {
      if (what === 'delete') { await deleteProduct(p); message = $t('cat.deletedOne', { name: p.name }); }
      else { await setArchived(p, what === 'archive'); message = $t(what === 'archive' ? 'cat.archivedOne' : 'cat.restoredOne', { name: p.name }); }
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = null; }
  }
</script>

<svelte:head><title>{$t('cat.manage')} · OfficeIn</title></svelte:head>

<AppShell active="library" title={$t('cat.manage')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.library'), href: '/library' }, { label: $t('cat.manage') }]}>
  <div class="head">
    <p class="sh-page-intro">{$t('cat.manageIntro')}</p>
    <div class="head-actions">
      <a class="sh-btn sh-btn-sm" href="{base}/library"><Icon name="chair" size={15} />{$t('cat.backToLibrary')}</a>
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => categoriesOpen = true} disabled={!catalogueAvailable() || $catalogueState !== 'ready'}><Icon name="list" size={15} />{$t('cat.categories')}</button>
      <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" onclick={() => { start = null; adding = true; }} disabled={!catalogueAvailable() || $catalogueState !== 'ready'}><Icon name="plus" size={15} />{$t('cat.addProduct')}</button>
    </div>
  </div>

  {#if !catalogueAvailable()}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="database" size={24} /></span><h3>{$t('cat.unavailable')}</h3><p>{$t('cat.unavailableHelp')}</p></div>
  {:else}
    <div class="tools sh-card">
      <div class="tabs" role="tablist" aria-label={$t('cat.status')}>
        {#each [['active', 'cat.active', counts.active], ['archived', 'cat.archivedPlural', counts.archived], ['all', 'cat.all', counts.active + counts.archived]] as const as [key, label, n] (key)}
          <button type="button" role="tab" aria-selected={status === key} class:on={status === key} onclick={() => status = key}>{$t(label)} <span class="n">{n}</span></button>
        {/each}
      </div>
      <div class="search">
        <Icon name="search" size={16} class="search-icon" />
        <input type="search" class="sh-input" bind:value={query} placeholder={$t('cat.searchPlaceholder')} aria-label={$t('cat.searchPlaceholder')} />
      </div>
      <select class="sh-select narrow" bind:value={category} aria-label={$t('cat.category')}>
        <option value="">{$t('cat.allCategories')}</option>
        {#each $catalogueCategories.filter(c => !c.parent) as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
      <select class="sh-select narrow" bind:value={sort} aria-label={$t('cat.sortBy')}>
        <option value="recent">{$t('cat.sortRecent')}</option><option value="name">{$t('cat.sortName')}</option><option value="category">{$t('cat.sortCategory')}</option>
      </select>
    </div>

    <p class="live" role="status">{message}</p>
    {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
    {#if loadError}<p class="sh-alert" role="alert">{$t('cat.loadFailed', { reason: loadError })} <button type="button" class="sh-link" onclick={() => { loadError = ''; void loadCatalogue(true).catch(e => loadError = String(e?.message ?? e)); }}>{$t('cat.retry')}</button></p>{/if}

    {#if $catalogueState === 'loading' || $catalogueState === 'idle'}
      <div class="sh-card loading" aria-busy="true"><span class="spin" aria-hidden="true"></span>{$t('cat.loading')}</div>
    {:else if !$catalogueProducts.length && $catalogueState === 'ready'}
      <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="chair" size={24} /></span><h3>{$t('cat.noProducts')}</h3><p>{$t('cat.noProductsHelp')}</p>
        <p><button type="button" class="sh-btn sh-btn-primary" onclick={() => adding = true}><Icon name="plus" size={15} />{$t('cat.addFirst')}</button></p></div>
    {:else if !shown.length}
      <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="search" size={24} /></span><h3>{$t('shell.list.noMatch')}</h3><p>{$t('cat.noMatchHelp')}</p></div>
    {:else}
      <div class="sh-card table-wrap">
        <table class="table">
          <thead><tr>
            <th scope="col"><span class="sr-only">{$t('cat.picture')}</span></th><th scope="col">{$t('cat.name')}</th><th scope="col">{$t('cat.sku')}</th>
            <th scope="col">{$t('cat.category')}</th><th scope="col">{$t('cat.size')}</th><th scope="col">{$t('cat.variants')}</th><th scope="col">3D</th>
            <th scope="col">{$t('cat.status')}</th><th scope="col">{$t('cat.updated')}</th><th scope="col"><span class="sr-only">{$t('cat.actions')}</span></th>
          </tr></thead>
          <tbody>
            {#each shown as p (p.id)}
              {@const s = sizeCm(p)}
              <tr class:archived={p.status === 'archived'}>
                <td class="t-img"><CatalogueThumb product={p} /></td>
                <td><button type="button" class="sh-link row-open" onclick={() => viewing = p}>{p.name}</button><small>{[p.brand, p.type].filter(Boolean).join(' · ')}</small></td>
                <td class="mono">{p.sku}</td>
                <td>{cats.get(p.category) ?? '—'}{#if p.subcategory}<small>{cats.get(p.subcategory)}</small>{/if}</td>
                <td class="nowrap">{num(s.width)} × {num(s.depth)} × {num(s.height)} cm</td>
                <td>{p.variants.length || '—'}</td>
                <td>{#if p.model || p.variants.some(v => v.model)}<span class="yes" title={$t('cat.withModel')}>✓</span>{:else}<span class="no" title={$t('cat.withoutModel')}>—</span>{/if}</td>
                <td>{#if p.status === 'archived'}<span class="sh-badge archived">{$t('cat.archived')}</span>{:else}<span class="sh-badge completed">{$t('cat.activeOne')}</span>{/if}</td>
                <td class="nowrap">{date(p.updatedAt)}</td>
                <td class="acts">
                  <button type="button" class="ic" onclick={() => editing = p} disabled={busy === p.id} aria-label={$t('cat.editNamed', { name: p.name })} title={$t('cat.edit')}><Icon name="settings" size={16} /></button>
                  <button type="button" class="ic" onclick={() => duplicate(p)} disabled={busy === p.id} aria-label={$t('cat.duplicateNamed', { name: p.name })} title={$t('cat.duplicate')}><Icon name="template" size={16} /></button>
                  {#if p.status === 'active'}
                    <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => act(p, 'archive')} disabled={busy === p.id} aria-label={$t('cat.archiveNamed', { name: p.name })}>{$t('cat.archive')}</button>
                  {:else}
                    <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => act(p, 'restore')} disabled={busy === p.id} aria-label={$t('cat.restoreNamed', { name: p.name })}>{$t('cat.restore')}</button>
                    <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost danger" onclick={() => act(p, 'delete')} disabled={busy === p.id} aria-label={$t('cat.deleteNamed', { name: p.name })} title={$t('cat.deleteHint')}>{$t('cat.delete')}</button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if status === 'active' && counts.archived}<p class="hint">{$t('cat.deleteWhere')}</p>{/if}
    {/if}
  {/if}

  {#if adding || editing}<ProductEditor product={editing} {start} onclose={() => { adding = false; editing = null; start = null; }} onsaved={saved} />{/if}
  {#if viewing}<ProductDetailsDialog product={viewing} onclose={() => viewing = null} onedit={() => { editing = viewing; viewing = null; }} />{/if}
  {#if categoriesOpen}<CategoryManager onclose={() => categoriesOpen = false} />{/if}
</AppShell>

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .head .sh-page-intro { flex: 1 1 420px; }
  .head-actions { display: flex; gap: 8px; flex-wrap: wrap; flex: 0 0 auto; }
  .tools { display: flex; gap: 10px; padding: 8px 12px; flex-wrap: wrap; align-items: center; }
  .tabs { display: flex; gap: 2px; }
  .tabs button { height: 34px; padding: 0 12px; border: 0; border-radius: 7px; background: none; font: 500 13.5px inherit; color: var(--sh-muted); cursor: pointer; }
  .tabs button.on { background: #efede7; color: var(--sh-ink); font-weight: 600; }
  .tabs button:focus-visible, .ic:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .n { font-size: 11.5px; color: var(--sh-muted); margin-left: 3px; }
  .search { position: relative; flex: 1 1 240px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .narrow { width: auto; min-width: 150px; }
  .live { min-height: 1.2em; margin: 10px 0 6px; font-size: 13px; color: #4a5f26; }
  .loading { display: flex; gap: 10px; align-items: center; padding: 24px; color: var(--sh-muted); }
  .spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 10px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 8px 12px; border-bottom: 1px solid var(--sh-line); vertical-align: middle; }
  .table tr:last-child td { border-bottom: 0; }
  .table tbody tr:hover { background: #faf9f6; }
  tr.archived td:not(.acts) { color: var(--sh-muted); }
  .t-img { width: 60px; height: 56px; }
  .t-img :global(.ct) { width: 48px; height: 48px; }
  .row-open { text-align: left; text-decoration: none; font-weight: 600; }
  .row-open:hover { text-decoration: underline; }
  td small { display: block; color: var(--sh-muted); font-size: 12px; }
  .mono { font: 500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .nowrap { white-space: nowrap; }
  .yes { color: #4a5f26; font-weight: 700; }
  .no { color: var(--sh-muted); }
  .acts { white-space: nowrap; text-align: right; }
  .ic { width: 32px; height: 32px; border: 0; border-radius: 7px; background: none; color: var(--sh-ink-2); cursor: pointer; display: inline-grid; place-items: center; vertical-align: middle; }
  .ic:hover:not(:disabled) { background: #efece5; }
  .danger { color: var(--sh-danger); }
  .hint { font-size: 12.5px; color: var(--sh-muted); margin-top: 10px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
