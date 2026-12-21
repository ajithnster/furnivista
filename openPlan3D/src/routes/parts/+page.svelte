<script lang="ts">
  /** The Parts Library: the components workstations are built from (the designer's parts), searchable by
   *  name, SKU or code and filtered by category, with each one's details, sizes, 3D model and versions in a
   *  panel beside the list. Components are not products: products (Furniture Library) are finished items
   *  placed in plans; components are what the workstation designer assembles. ?id=<part> opens one. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { t, locale } from '$lib/i18n';
  import { COST_FILTERS, costSummaries, costText, loadCostSummaries, matchesCostFilter, type CostFilter } from '$lib/catalog/componentCost';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import ComponentThumb from '$lib/components/catalog/ComponentThumb.svelte';
  import ComponentPanel from '$lib/components/catalog/ComponentPanel.svelte';
  import CategoryManager from '$lib/components/catalog/CategoryManager.svelte';
  import NewComponentDialog from '$lib/components/catalog/NewComponentDialog.svelte';
  import FamilyManager from '$lib/components/catalog/FamilyManager.svelte';
  import { componentCategories, componentCategoryApi, componentPieces, componentProducts, components, componentsAvailable, loadComponents } from '$lib/catalog/componentLibrary';
  import { categoryTree, filterComponents, piecesOf, sizeMm, sizeText, type Component, type ComponentStatus } from '$lib/catalog/componentQuery';
  import { catalogVersion } from '$lib/workstation/workstationCatalog';
  import { pieceOf, type FreePart } from '$lib/workstation/workstationBom';
  import { usageCount } from '$lib/catalog/componentQuery';

  let query = $state(''), status = $state<ComponentStatus | 'all'>('active'), category = $state(''), subcategory = $state(''), withModel = $state(false);
  let view = $state<'list' | 'grid'>('list');
  let selectedId = $state<string | null>(null), categoriesOpen = $state(false), newOpen = $state(false), familiesOpen = $state(false);
  let loadState = $state<'loading' | 'ready' | 'error'>('loading'), loadError = $state(''), message = $state('');
  let costFilter = $state<CostFilter>(''), costError = $state('');

  function load(force = false) {
    loadState = 'loading'; loadError = '';
    costError = '';
    void loadCostSummaries().catch(e => { costError = e instanceof Error ? e.message : String(e); });
    void loadComponents(force).then(() => {
      loadState = 'ready';
      if (page.url.searchParams.has('id')) replaceState(`${base}/parts`, {});   // the router is up by now
    }).catch(e => { loadState = 'error'; loadError = e instanceof Error ? e.message : String(e); });
  }
  onMount(() => {
    try { const v = localStorage.getItem('officein.parts.view'); if (v === 'grid' || v === 'list') view = v; } catch { /* fine */ }
    const id = page.url.searchParams.get('id');
    if (id) selectedId = id;
    if (componentsAvailable()) load(true); else loadState = 'ready';
  });
  function setView(v: 'list' | 'grid') { view = v; try { localStorage.setItem('officein.parts.view', v); } catch { /* fine */ } }

  const names = $derived(new Map($componentCategories.map(c => [c.id, c.name])));
  const tree = $derived(categoryTree($componentCategories));
  const subs = $derived(tree.find(n => n.top.id === category)?.subs ?? []);
  const inStatus = $derived($components.filter(c => status === 'all' || c.status === status));
  const countIn = (id: string) => inStatus.filter(c => c.info.category === id).length;
  const counts = $derived({ active: $components.filter(c => c.status === 'active').length, archived: $components.filter(c => c.status === 'archived').length });
  const shown = $derived(filterComponents($components, { query, status, category: category || undefined, subcategory: subcategory || undefined, withModel }, names, $componentPieces)
    .filter(c => matchesCostFilter($costSummaries.get(c.id), costFilter))
    .sort((a, b) => (names.get(a.info.category ?? '') ?? '~').localeCompare(names.get(b.info.category ?? '') ?? '~') || a.name.localeCompare(b.name)));
  const selected = $derived(selectedId ? $components.find(c => c.id === selectedId) ?? null : null);

  // Saved workstation products that lay each part out (matched as the bill of materials matches them).
  const usage = $derived.by(() => {
    void $catalogVersion;
    const builds = $componentProducts.map(p => p.build as { parts?: FreePart[] });
    const of = (p: FreePart) => { try { return pieceOf(p).piece.part; } catch { return ''; } };
    return (id: string) => usageCount(id, builds, of);
  });
  const usedByCategory = (id: string) => $components.filter(c => c.info.category === id || c.info.subcategory === id).length;

  function pickCategory(id: string) { category = category === id ? '' : id; subcategory = ''; }
  function changed(c: Component, text: string) { message = text; selectedId = c.id; }
  function clearFilters() { query = ''; category = ''; subcategory = ''; withModel = false; status = 'active'; costFilter = ''; }
  // Costing at a glance (Phase 8 Step 2A): components with no cost yet, and those only estimated.
  const costOf = (id: string) => $costSummaries.get(id);
  const costCounts = $derived({ missing: inStatus.filter(c => (costOf(c.id)?.costStatus ?? 'pending') === 'pending').length,
    estimated: inStatus.filter(c => costOf(c.id)?.costStatus === 'estimated').length });
  const costAmount = (id: string) => costText(costOf(id), (a, cur) => formatMoney(a, cur, $locale));
</script>

<svelte:head><title>{$t('parts.title')} · OfficeIn</title></svelte:head>

<AppShell active="parts" title={$t('parts.title')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('parts.title') }]}>
  <div class="head">
    <p class="sh-page-intro">{$t('parts.intro')}</p>
    <div class="head-actions">
      <a class="sh-btn sh-btn-sm" href="{base}/designer" title={$t('parts.openDesignerHint')}><Icon name="workstation" size={15} />{$t('parts.openDesigner')}</a>
      <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" onclick={() => newOpen = true} disabled={!componentsAvailable() || loadState !== 'ready'}><Icon name="plus" size={15} />{$t('parts.new')}</button>
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => categoriesOpen = true} disabled={!componentsAvailable() || loadState !== 'ready'}><Icon name="list" size={15} />{$t('parts.categories')}</button>
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => familiesOpen = true} disabled={!componentsAvailable() || loadState !== 'ready'}><Icon name="workstation" size={15} />{$t('family.title')}</button>
    </div>
  </div>

  {#if !componentsAvailable()}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="database" size={24} /></span><h3>{$t('parts.unavailable')}</h3><p>{$t('parts.unavailableHelp')}</p></div>
  {:else}
    <div class="tools sh-card">
      <div class="tabs" role="tablist" aria-label={$t('cat.status')}>
        {#each [['active', 'cat.active', counts.active], ['archived', 'cat.archivedPlural', counts.archived], ['all', 'cat.all', counts.active + counts.archived]] as const as [key, label, n] (key)}
          <button type="button" role="tab" aria-selected={status === key} class:on={status === key} onclick={() => status = key}>{$t(label)} <span class="n">{n}</span></button>
        {/each}
      </div>
      <div class="search">
        <Icon name="search" size={16} class="search-icon" />
        <input type="search" class="sh-input" bind:value={query} placeholder={$t('parts.searchPlaceholder')} aria-label={$t('parts.searchPlaceholder')} />
      </div>
      {#if subs.length}
        <select class="sh-select narrow" bind:value={subcategory} aria-label={$t('cat.subcategory')}>
          <option value="">{$t('parts.allSubcategories')}</option>
          {#each subs as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
        </select>
      {/if}
      <select class="sh-select narrow" bind:value={costFilter} aria-label={$t('cost.filter')} data-testid="cost-filter">
        {#each COST_FILTERS as f (f)}<option value={f}>{f === '' ? `${$t('cost.filter')}: ${$t('cost.filter.all')}` : f.startsWith('status:') || f === 'incomplete' ? $t(`cost.filter.${f}` as 'cost.filter.incomplete') : $t(`cost.class.${f}` as 'cost.class.purchased')}</option>{/each}
      </select>
      <label class="check" title={$t('parts.withModelHint')}><input type="checkbox" bind:checked={withModel} />{$t('parts.withModel')}</label>
      <div class="views" role="group" aria-label={$t('parts.view')}>
        <button type="button" class:on={view === 'list'} aria-pressed={view === 'list'} onclick={() => setView('list')} title={$t('parts.viewList')} aria-label={$t('parts.viewList')}><Icon name="list" size={16} /></button>
        <button type="button" class:on={view === 'grid'} aria-pressed={view === 'grid'} onclick={() => setView('grid')} title={$t('parts.viewGrid')} aria-label={$t('parts.viewGrid')}><Icon name="grid" size={16} /></button>
      </div>
    </div>

    <div class="chips" role="group" aria-label={$t('cat.category')}>
      <button type="button" class="chip" class:on={!category} aria-pressed={!category} onclick={() => pickCategory('')}>{$t('parts.allCategories')} <span class="n">{inStatus.length}</span></button>
      {#each tree as n (n.top.id)}
        <button type="button" class="chip" class:on={category === n.top.id} aria-pressed={category === n.top.id} onclick={() => pickCategory(n.top.id)}>{n.top.name} <span class="n">{countIn(n.top.id)}</span></button>
      {/each}
    </div>

    {#if $costSummaries.size}
      <p class="cost-glance" data-testid="cost-glance">
        {#if costCounts.missing}<button type="button" class="sh-link" onclick={() => costFilter = 'status:pending'}><span class="cs-badge cs-pending">{$t('cost.status.pending')}</span> {$t('cost.missingCount', { count: costCounts.missing })}</button>{/if}
        {#if costCounts.estimated}<button type="button" class="sh-link" onclick={() => costFilter = 'status:estimated'}><span class="cs-badge cs-estimated">{$t('cost.status.estimated')}</span> {$t('cost.estimatedCount', { count: costCounts.estimated })}</button>{/if}
      </p>
    {/if}
    {#if costError}<p class="sh-alert" role="alert">{$t('cost.loadFailed', { reason: costError })}</p>{/if}
    <p class="live" role="status">{message}</p>
    {#if loadState === 'error'}<p class="sh-alert" role="alert">{$t('cat.loadFailed', { reason: loadError })} <button type="button" class="sh-link" onclick={() => load(true)}>{$t('cat.retry')}</button></p>{/if}

    <div class="split" class:open={!!selected}>
      <div class="main">
        {#if loadState === 'loading' && !$components.length}
          <div class="sh-card loading" aria-busy="true"><span class="spin" aria-hidden="true"></span>{$t('parts.loading')}</div>
        {:else if !shown.length}
          <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="search" size={24} /></span><h3>{$t('shell.list.noMatch')}</h3><p>{$t('parts.noMatchHelp')}</p>
            <p><button type="button" class="sh-btn sh-btn-sm" onclick={clearFilters}>{$t('parts.clearFilters')}</button></p></div>
        {:else if view === 'list'}
          <div class="sh-card table-wrap">
            <table class="table">
              <thead><tr>
                <th scope="col"><span class="sr-only">{$t('cat.picture')}</span></th><th scope="col">{$t('cat.name')}</th><th scope="col">{$t('cat.sku')}</th>
                <th scope="col">{$t('cat.category')}</th><th scope="col">{$t('cost.classification')}</th><th scope="col">{$t('cost.col')}</th><th scope="col">{$t('cost.status')}</th>
                <th scope="col">{$t('parts.sizeLwh')}</th><th scope="col">{$t('parts.materialFinish')}</th>
                <th scope="col">3D</th><th scope="col">{$t('cat.status')}</th>
              </tr></thead>
              <tbody>
                {#each shown as c (c.id)}
                  {@const cs = costOf(c.id)}
                  <tr class:archived={c.status === 'archived'} class:sel={c.id === selectedId}>
                    <td class="t-img"><ComponentThumb component={c} piece={piecesOf(c.id, $componentPieces)[0]} size={44} /></td>
                    <td><button type="button" class="sh-link row-open" onclick={() => selectedId = c.id} aria-current={c.id === selectedId ? 'true' : undefined}>{c.name}</button>
                      <small>{[c.info.manufacturer, c.id].filter(Boolean).join(' · ')}</small></td>
                    <td class="mono">{c.info.sku ?? '—'}</td>
                    <td>{names.get(c.info.category ?? '') ?? $t('parts.uncategorised')}{#if c.info.subcategory}<small>{names.get(c.info.subcategory)}</small>{/if}</td>
                    <td class:muted={!cs?.classification}>{$t(`cost.class.${cs?.classification ?? 'unclassified'}`)}</td>
                    <td class="nowrap" data-testid="cost-cell">{costAmount(c.id) || '—'}</td>
                    <td><span class="cs-badge cs-{cs?.costStatus ?? 'pending'}" data-cost-status={cs?.costStatus ?? 'pending'}>{$t(`cost.status.${cs?.costStatus ?? 'pending'}`)}</span></td>
                    <td class="nowrap">{sizeText(sizeMm(c, $componentPieces)) || '—'}</td>
                    <td>{[c.info.material, c.info.finish].filter(Boolean).join(' · ') || '—'}</td>
                    <td>{#if c.info.model}<span class="yes" title={$t('parts.modelVersionShort', { version: c.info.modelVersion ?? 1 })}>v{c.info.modelVersion ?? 1}</span>{:else}<span class="no" title={$t('parts.noModel')}>—</span>{/if}</td>
                    <td>{#if c.status === 'archived'}<span class="sh-badge archived">{$t('cat.archived')}</span>{:else}<span class="sh-badge completed">{$t('cat.activeOne')}</span>{/if}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else}
          <ul class="grid">
            {#each shown as c (c.id)}
              <li class="card sh-card" class:archived={c.status === 'archived'} class:sel={c.id === selectedId}>
                <button type="button" class="card-btn" onclick={() => selectedId = c.id} aria-label={$t('parts.openNamed', { name: c.name })}>
                  <span class="card-img"><ComponentThumb component={c} piece={piecesOf(c.id, $componentPieces)[0]} size={120} /></span>
                  <span class="card-tag">{$t('parts.component')}{#if c.info.model} · 3D v{c.info.modelVersion ?? 1}{/if}</span>
                  <span class="card-name">{c.name}</span>
                  <span class="card-meta mono">{c.info.sku ?? c.id}</span>
                  <span class="card-meta">{sizeText(sizeMm(c, $componentPieces))}</span>
                  <span><span class="cs-badge cs-{costOf(c.id)?.costStatus ?? 'pending'}">{$t('cost.col')}: {$t(`cost.status.${costOf(c.id)?.costStatus ?? 'pending'}`)}</span></span>
                  {#if c.status === 'archived'}<span class="sh-badge archived">{$t('cat.archived')}</span>{/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <p class="hint">{$t('parts.footHint')}</p>
      </div>
      {#if selected}
        <ComponentPanel component={selected} usage={usage(selected.id)} onclose={() => selectedId = null} onchanged={changed} />
      {/if}
    </div>
  {/if}

  {#if newOpen}<NewComponentDialog onclose={() => newOpen = false} oncreated={(id, text) => { newOpen = false; status = 'active'; message = text; selectedId = id; }} />{/if}
  {#if familiesOpen}<FamilyManager onclose={() => familiesOpen = false} />{/if}
  {#if categoriesOpen}<CategoryManager components categories={componentCategories} api={componentCategoryApi} usedBy={usedByCategory} onclose={() => categoriesOpen = false} />{/if}
</AppShell>

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .head .sh-page-intro { flex: 1 1 420px; }
  .head-actions { display: flex; gap: 8px; flex-wrap: wrap; flex: 0 0 auto; }
  .tools { display: flex; gap: 10px; padding: 8px 12px; flex-wrap: wrap; align-items: center; }
  .tabs, .views { display: flex; gap: 2px; }
  .tabs button, .views button { height: 34px; padding: 0 12px; border: 0; border-radius: 7px; background: none; font: 500 13.5px inherit; color: var(--sh-muted); cursor: pointer; }
  .views button { padding: 0 9px; display: grid; place-items: center; }
  .tabs button.on, .views button.on { background: #efede7; color: var(--sh-ink); font-weight: 600; }
  .tabs button:focus-visible, .views button:focus-visible, .chip:focus-visible, .card-btn:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .n { font-size: 11.5px; color: var(--sh-muted); margin-left: 3px; }
  .search { position: relative; flex: 1 1 240px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .narrow { width: auto; min-width: 150px; }
  .check { display: flex; gap: 6px; align-items: center; font-size: 13px; color: var(--sh-ink-2); cursor: pointer; white-space: nowrap; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
  .chip { height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--sh-line); background: #fff; font: 500 13px inherit; color: var(--sh-ink-2); cursor: pointer; }
  .chip:hover { border-color: #cfcabd; }
  .chip.on { background: var(--sh-ink); border-color: var(--sh-ink); color: #fff; }
  .chip.on .n { color: #d9d6cf; }
  .live { min-height: 1.2em; margin: 10px 0 6px; font-size: 13px; color: #4a5f26; }
  .split { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
  .split.open { grid-template-columns: minmax(0, 1fr) minmax(340px, 420px); }
  .main { min-width: 0; }
  .loading { display: flex; gap: 10px; align-items: center; padding: 24px; color: var(--sh-muted); }
  .spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 10px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 7px 12px; border-bottom: 1px solid var(--sh-line); vertical-align: middle; }
  .table tr:last-child td { border-bottom: 0; }
  .table tbody tr:hover { background: #faf9f6; }
  .table tbody tr.sel { background: #f3f0e8; }
  tr.archived td { color: var(--sh-muted); }
  .t-img { width: 56px; height: 52px; }
  .t-img :global(.cth) { width: 44px; height: 44px; border-radius: 8px; background: #f3f1ec; }
  .row-open { text-align: left; text-decoration: none; font-weight: 600; }
  .row-open:hover { text-decoration: underline; }
  td small { display: block; color: var(--sh-muted); font-size: 12px; }
  .mono { font: 500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .nowrap { white-space: nowrap; }
  .yes { color: #4a5f26; font-weight: 700; font-size: 12.5px; }
  .no { color: var(--sh-muted); }
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
  .card { padding: 0; overflow: hidden; }
  .card.sel { outline: 2px solid var(--sh-accent); }
  .card.archived { opacity: .7; }
  .card-btn { width: 100%; border: 0; background: none; padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 3px; text-align: left; cursor: pointer; font: inherit; color: inherit; }
  .card-img { height: 120px; border-radius: 8px; background: #f3f1ec; margin-bottom: 6px; }
  .card-tag { font-size: 10.5px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--sh-accent); }
  .card-name { font-size: 13.5px; font-weight: 600; line-height: 1.3; }
  .card-meta { font-size: 12px; color: var(--sh-muted); }
  .cost-glance { display: flex; gap: 16px; flex-wrap: wrap; margin: 10px 0 0; font-size: 13px; }
  .cost-glance button { display: inline-flex; gap: 6px; align-items: center; text-decoration: none; color: var(--sh-ink-2); }
  .cs-badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
  .cs-pending { background: #fdecea; color: #9f2a1c; }
  .cs-estimated { background: #fff4d6; color: #7a5300; }
  .cs-verified { background: #e6f0d9; color: #3d5a1c; }
  .cs-not_applicable { background: #eeece7; color: #5c5a55; }
  td.muted { color: var(--sh-muted); }
  .hint { font-size: 12.5px; color: var(--sh-muted); margin-top: 10px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 1100px) { .split.open { grid-template-columns: minmax(0, 1fr); } .split.open :global(.cp) { order: -1; } }
</style>
