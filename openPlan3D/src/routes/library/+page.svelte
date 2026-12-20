<script lang="ts">
  /** Furniture Library: the furniture catalogue (products of any manufacturer kept on the server, with SKU,
   *  category, sizes, variants, picture and 3D model) together with what the editor offers already: its
   *  built-in furniture, the saved workstation products and the AI workstations. One search (name, SKU or
   *  product code), filters, sorting and a grid or list. Products are placed from a project; managing the
   *  catalogue (adding, editing, archiving) is on its own page, /library/manage. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { t, locale, type TranslationKey } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import LibraryItemDialog, { type LibraryItem } from '$lib/components/shell/LibraryItemDialog.svelte';
  import ProductDetailsDialog from '$lib/components/catalog/ProductDetailsDialog.svelte';
  import CatalogueThumb from '$lib/components/catalog/CatalogueThumb.svelte';
  import FurnitureThumbnail from '$lib/components/sidebar/FurnitureThumbnail.svelte';
  import { furnitureCatalog, offeredInCatalog } from '$lib/utils/furnitureCatalog';
  import { getModelFile } from '$lib/utils/furnitureModelFiles';
  import { catalogCategoryLabels } from '$lib/i18n/catalogCategories';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { isOffered, workstationProducts, workstationProductThumbnail, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import { loadCatalog } from '$lib/workstation/workstationCatalog';
  import { workstationSize } from '$lib/workstation/workstationItem';
  import { aiWorkstations, loadAiWorkstations, aiWorkstationThumbnail, workstationAiUrl, type AiWorkstation } from '$lib/workstation/aiWorkstations';
  import { catalogueAvailable, catalogueCategories, catalogueProducts, catalogueState, loadCatalogue, replacedBuiltinIds } from '$lib/catalog/furnitureCatalogue';
  import { loadShopProducts } from '$lib/services/shopQuote';
  import { distinct, fold, formatMoney, priceOf, productMatches, sizeCm, sortProducts, type CatalogueProduct, type SortKey } from '$lib/catalog/catalogueQuery';
  import type { FurnitureDef } from '$lib/utils/furnitureCatalog';

  type Source = 'catalogue' | 'builtin' | 'workstation' | 'ai';
  interface Entry {
    key: string; source: Source; name: string; sku?: string; brand?: string; type?: string;
    /** 'c:<catalogue category id>' or 'b:<built-in category>'. */
    category: string; subcategory?: string | null; categoryName: string;
    size: string; hasModel: boolean; createdAt?: number; price?: string;
    product?: CatalogueProduct; def?: FurnitureDef; ws?: WorkstationProduct; ai?: AiWorkstation;
  }

  const VIEW_KEY = 'officein-library-view';
  let view = $state<'grid' | 'list'>('grid');
  let query = $state(''), source = $state<'' | Source>(''), category = $state(''), subcategory = $state(''), type = $state(''), brand = $state('');
  let model = $state<'any' | 'with' | 'without'>('any'), sort = $state<SortKey>('name');
  let opened = $state<LibraryItem | null>(null), openedProduct = $state.raw<CatalogueProduct | null>(null);
  let aiError = $state(false), catalogueError = $state('');

  onMount(() => {
    try { if (localStorage.getItem(VIEW_KEY) === 'list') view = 'list'; } catch { /* storage blocked: grid */ }
    void loadCatalog().catch(() => {});
    void loadAiWorkstations().catch(() => { aiError = true; });
    loadShopProducts();
    void loadCatalogue().catch(e => { catalogueError = e instanceof Error ? e.message : String(e); });
  });
  function setView(v: 'grid' | 'list') { view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* this visit only */ } }

  const cats = $derived(new Map($catalogueCategories.map(c => [c.id, c])));
  const topCats = $derived($catalogueCategories.filter(c => !c.parent));
  const subCats = $derived(category.startsWith('c:') ? $catalogueCategories.filter(c => c.parent === category.slice(2)) : []);
  const builtinLabel = (c: string) => catalogCategoryLabels[c] ? $t(catalogCategoryLabels[c]) : c;
  const num = (v: number) => Math.round(v * 10) / 10;
  const cmText = (w: number, d: number, h: number) => `${num(w)} × ${num(d)} × ${num(h)} cm`;

  const priceLabel = (p: CatalogueProduct): string | undefined => {
    const pr = priceOf(p);
    if (!pr) return undefined;
    const m = (n: number) => formatMoney(n, p.currency ?? 'INR', $locale);
    return pr.to > pr.from ? `${m(pr.from)} – ${m(pr.to)}` : m(pr.from);
  };
  const entries = $derived.by((): Entry[] => {
    const out: Entry[] = [];
    for (const p of $catalogueProducts) {
      if (p.status !== 'active') continue;
      const s = sizeCm(p);
      out.push({ key: p.id, source: 'catalogue', name: p.name, sku: p.sku, brand: p.brand ?? undefined, type: p.type ?? undefined,
        category: `c:${p.category}`, subcategory: p.subcategory, categoryName: cats.get(p.category)?.name ?? '', size: cmText(s.width, s.depth, s.height),
        hasModel: !!(p.model || p.variants.some(v => v.model)), createdAt: p.createdAt, product: p, price: priceLabel(p) });
    }
    // A built-in product a catalogue product now stands for (same SKU) is listed once, as the catalogue product.
    for (const f of furnitureCatalog.filter(f => offeredInCatalog(f) && !$replacedBuiltinIds.has(f.id))) {
      out.push({ key: `b:${f.id}`, source: 'builtin', name: furnitureName(f.id, $locale), category: `b:${f.category}`, categoryName: builtinLabel(f.category),
        size: cmText(f.width, f.depth, f.height), hasModel: !!getModelFile(f.id), def: f });
    }
    // A customer's design (Phase 6) is that customer's, not the general catalogue's: it is not listed here. An archived
    // configuration (Phase 7) is no longer offered.
    for (const p of $workstationProducts.filter(p => p.build.config?.use !== 'customer' && isOffered(p))) {
      const s = workstationSize(p.build);
      out.push({ key: `w:${p.id}`, source: 'workstation', name: p.build.name, category: 'b:workstations', categoryName: $t('shell.lib.workstations'),
        size: cmText(s.width, s.depth, s.height), hasModel: true, ws: p });
    }
    for (const p of $aiWorkstations) {
      const added = Date.parse(p.added_at);
      out.push({ key: `a:${p.id}`, source: 'ai', name: p.name, category: 'b:workstations', categoryName: $t('shell.lib.workstations'),
        size: `${num(p.width_mm / 10)} × ${num(p.depth_mm / 10)} cm`, hasModel: true, createdAt: Number.isNaN(added) ? undefined : added / 1000, ai: p });
    }
    return out;
  });

  const builtinCats = $derived(distinct(furnitureCatalog.filter(offeredInCatalog).map(f => f.category)));
  const brands = $derived(distinct($catalogueProducts.filter(p => p.status === 'active').map(p => p.brand)));
  const types = $derived(distinct($catalogueProducts.filter(p => p.status === 'active').map(p => p.type)));

  const shown = $derived.by(() => {
    const q = query.trim(), fq = fold(q);
    const list = entries.filter(e =>
      (!source || e.source === source) &&
      (!category || e.category === category) &&
      (!subcategory || e.subcategory === subcategory) &&
      (!type || fold(e.type) === fold(type)) &&
      (!brand || fold(e.brand) === fold(brand)) &&
      (model === 'any' || e.hasModel === (model === 'with')) &&
      (!q || (e.product ? productMatches(e.product, q) : fold(e.name).includes(fq) || fold(e.categoryName).includes(fq))));
    return sortProducts(list, sort);
  });

  // Active filters, each with how to clear it.
  const SOURCES: { key: Source; label: TranslationKey }[] = [
    { key: 'catalogue', label: 'cat.src.catalogue' }, { key: 'builtin', label: 'cat.src.builtin' },
    { key: 'workstation', label: 'cat.src.workstation' }, { key: 'ai', label: 'cat.src.ai' },
  ];
  const categoryLabel = (v: string) => v.startsWith('c:') ? cats.get(v.slice(2))?.name ?? '' : v === 'b:workstations' ? $t('shell.lib.workstations') : builtinLabel(v.slice(2));
  const chips = $derived.by(() => {
    const out: { label: string; clear: () => void }[] = [];
    if (query.trim()) out.push({ label: `“${query.trim()}”`, clear: () => query = '' });
    if (source) out.push({ label: $t(SOURCES.find(s => s.key === source)!.label), clear: () => source = '' });
    if (category) out.push({ label: categoryLabel(category), clear: () => { category = ''; subcategory = ''; } });
    if (subcategory) out.push({ label: cats.get(subcategory)?.name ?? '', clear: () => subcategory = '' });
    if (type) out.push({ label: type, clear: () => type = '' });
    if (brand) out.push({ label: brand, clear: () => brand = '' });
    if (model !== 'any') out.push({ label: $t(model === 'with' ? 'cat.withModel' : 'cat.withoutModel'), clear: () => model = 'any' });
    return out;
  });
  function clearAll() { query = ''; source = ''; category = ''; subcategory = ''; type = ''; brand = ''; model = 'any'; }

  const loading = $derived($catalogueState === 'loading' || $catalogueState === 'idle');
  const noCatalogueYet = $derived($catalogueState === 'ready' && !$catalogueProducts.some(p => p.status === 'active'));

  function open(e: Entry) {
    if (e.product) openedProduct = e.product;
    else if (e.def) opened = { kind: 'catalog', def: e.def };
    else if (e.ws) opened = { kind: 'workstation', product: e.ws };
    else if (e.ai) opened = { kind: 'ai', product: e.ai };
  }
  const sourceLabel = (s: Source) => $t(SOURCES.find(x => x.key === s)!.label);

  // Workstation and AI card pictures (drawn one after another; they share one renderer).
  const wsThumbs = $state<Record<string, string | null>>({});
  let wsQueue = Promise.resolve();
  $effect(() => {
    for (const p of $workstationProducts) {
      const key = p.id + JSON.stringify(p.build).length;
      if (key in wsThumbs) continue;
      wsThumbs[key] = null;
      wsQueue = wsQueue.then(() => workstationProductThumbnail(p)).then(src => { wsThumbs[key] = src; }).catch(() => {});
    }
  });
  const wsKey = (p: WorkstationProduct) => p.id + JSON.stringify(p.build).length;
  const aiThumbs = $state<Record<string, string | null>>({});
  $effect(() => {
    for (const p of $aiWorkstations) if (!(p.id in aiThumbs)) {
      aiThumbs[p.id] = null;
      void aiWorkstationThumbnail(p).then(src => aiThumbs[p.id] = src).catch(() => {});
    }
  });
</script>

<svelte:head><title>{$t('shell.nav.library')} · OfficeIn</title></svelte:head>

{#snippet thumb(e: Entry)}
  {#if e.product}<CatalogueThumb product={e.product} />
  {:else if e.def}<FurnitureThumbnail catalogId={e.def.id} name={e.name} color={e.def.color} />
  {:else if e.ws}{#if wsThumbs[wsKey(e.ws)]}<img src={wsThumbs[wsKey(e.ws)]} alt="" />{:else}<Icon name="workstation" size={36} />{/if}
  {:else if e.ai}{#if aiThumbs[e.ai.id]}<img src={aiThumbs[e.ai.id]} alt="" />{:else}<Icon name="sparkles" size={34} />{/if}{/if}
{/snippet}

<AppShell active="library" title={$t('shell.nav.library')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.library') }]}>
  <div class="head">
    <p class="sh-page-intro">{$t('cat.intro')}</p>
    <div class="head-actions">
      {#if catalogueAvailable()}<a class="sh-btn sh-btn-sm sh-btn-primary" href="{base}/library/manage"><Icon name="database" size={15} />{$t('cat.manage')}</a>{/if}
      <a class="sh-btn sh-btn-sm" href="{base}/designer"><Icon name="workstation" size={15} />{$t('workstation.designer')}</a>
      {#if workstationAiUrl()}<a class="sh-btn sh-btn-sm" href="{base}/studio"><Icon name="sparkles" size={15} />{$t('workstation.aiGenerate')}</a>{/if}
    </div>
  </div>

  <div class="tools sh-card">
    <div class="search">
      <Icon name="search" size={16} class="search-icon" />
      <input type="search" class="sh-input" bind:value={query} placeholder={$t('cat.searchPlaceholder')} aria-label={$t('cat.searchPlaceholder')} />
    </div>
    <div class="filters">
      <label><span class="sr-only">{$t('cat.filterSource')}</span>
        <select class="sh-select" bind:value={source} aria-label={$t('cat.filterSource')}>
          <option value="">{$t('cat.allSources')}</option>
          {#each SOURCES as s (s.key)}<option value={s.key}>{$t(s.label)}</option>{/each}
        </select></label>
      <label><span class="sr-only">{$t('cat.category')}</span>
        <select class="sh-select" bind:value={category} onchange={() => subcategory = ''} aria-label={$t('cat.category')}>
          <option value="">{$t('cat.allCategories')}</option>
          {#if topCats.length}<optgroup label={$t('cat.src.catalogue')}>{#each topCats as c (c.id)}<option value="c:{c.id}">{c.name}</option>{/each}</optgroup>{/if}
          <optgroup label={$t('cat.src.builtin')}>
            {#each builtinCats as c (c)}<option value="b:{c}">{builtinLabel(c)}</option>{/each}
            <option value="b:workstations">{$t('shell.lib.workstations')}</option>
          </optgroup>
        </select></label>
      {#if subCats.length}
        <label><span class="sr-only">{$t('cat.subcategory')}</span>
          <select class="sh-select" bind:value={subcategory} aria-label={$t('cat.subcategory')}>
            <option value="">{$t('cat.allSubcategories')}</option>
            {#each subCats as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
          </select></label>
      {/if}
      {#if types.length}
        <label><span class="sr-only">{$t('cat.type')}</span>
          <select class="sh-select" bind:value={type} aria-label={$t('cat.type')}>
            <option value="">{$t('cat.allTypes')}</option>
            {#each types as v (v)}<option value={v}>{v}</option>{/each}
          </select></label>
      {/if}
      {#if brands.length}
        <label><span class="sr-only">{$t('cat.brand')}</span>
          <select class="sh-select" bind:value={brand} aria-label={$t('cat.brand')}>
            <option value="">{$t('cat.allBrands')}</option>
            {#each brands as v (v)}<option value={v}>{v}</option>{/each}
          </select></label>
      {/if}
      <label><span class="sr-only">{$t('cat.model')}</span>
        <select class="sh-select" bind:value={model} aria-label={$t('cat.model')}>
          <option value="any">{$t('cat.anyModel')}</option>
          <option value="with">{$t('cat.withModel')}</option>
          <option value="without">{$t('cat.withoutModel')}</option>
        </select></label>
    </div>
  </div>

  <div class="bar">
    <p class="count" aria-live="polite">{$t(shown.length === 1 ? 'cat.countOne' : 'cat.count', { count: shown.length })}</p>
    {#if chips.length}
      <ul class="chips" aria-label={$t('cat.activeFilters')}>
        {#each chips as c (c.label)}
          <li><button type="button" class="chip" onclick={c.clear} aria-label={$t('cat.removeFilter', { name: c.label })} title={$t('cat.removeFilter', { name: c.label })}>{c.label}<Icon name="close" size={12} /></button></li>
        {/each}
        <li><button type="button" class="sh-link clear" onclick={clearAll}>{$t('cat.clearAll')}</button></li>
      </ul>
    {/if}
    <div class="bar-right">
      <label class="sort"><span>{$t('cat.sortBy')}</span>
        <select class="sh-select" bind:value={sort}>
          <option value="name">{$t('cat.sortName')}</option>
          <option value="category">{$t('cat.sortCategory')}</option>
          <option value="recent">{$t('cat.sortRecent')}</option>
        </select></label>
      <div class="seg" role="group" aria-label={$t('cat.viewAs')}>
        <button type="button" class:on={view === 'grid'} aria-pressed={view === 'grid'} onclick={() => setView('grid')} title={$t('cat.grid')} aria-label={$t('cat.grid')}><Icon name="grid" size={16} /></button>
        <button type="button" class:on={view === 'list'} aria-pressed={view === 'list'} onclick={() => setView('list')} title={$t('cat.list')} aria-label={$t('cat.list')}><Icon name="list" size={16} /></button>
      </div>
    </div>
  </div>

  {#if catalogueError}<p class="sh-alert" role="alert">{$t('cat.loadFailed', { reason: catalogueError })}</p>{/if}
  {#if aiError && source === 'ai'}<p class="sh-note">{$t('shell.lib.aiUnavailable')}</p>{/if}
  {#if noCatalogueYet && (!source || source === 'catalogue') && !chips.length}
    <div class="sh-note first-note"><Icon name="info" size={16} /><span>{$t('cat.emptyCatalogue')}</span>
      <a class="sh-btn sh-btn-sm" href="{base}/library/manage?new=1"><Icon name="plus" size={15} />{$t('cat.addFirst')}</a></div>
  {/if}

  {#if loading && source === 'catalogue'}
    <ul class="cards" aria-hidden="true">{#each Array(8) as _, i (i)}<li class="sh-card card skel"><span class="img"></span><span class="line"></span><span class="line short"></span></li>{/each}</ul>
  {:else if !shown.length}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="search" size={24} /></span><h3>{$t('shell.list.noMatch')}</h3>
      <p>{$t('cat.noMatchHelp')}</p>{#if chips.length}<p><button type="button" class="sh-btn sh-btn-sm" onclick={clearAll}>{$t('cat.clearAll')}</button></p>{/if}</div>
  {:else if view === 'grid'}
    <ul class="cards">
      {#each shown as e (e.key)}
        <li class="sh-card card">
          <span class="img">{@render thumb(e)}</span>
          <span class="meta"><span class="src src-{e.source}">{sourceLabel(e.source)}</span>{#if !e.hasModel}<span class="nomodel" title={$t('cat.withoutModel')}>{$t('cat.no3d')}</span>{/if}</span>
          <span class="name">{e.name}</span>
          {#if e.sku}<span class="sku">{e.sku}</span>{/if}
          <span class="sub">{[e.brand, e.categoryName].filter(Boolean).join(' · ')}</span>
          <span class="sub">{e.size}</span>
          {#if e.price}<span class="price">{e.price}</span>{/if}
          <button type="button" class="card-hit" onclick={() => open(e)} aria-label={$t('shell.item.open', { name: e.name })}></button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="sh-card table-wrap">
      <table class="table">
        <thead><tr><th scope="col"><span class="sr-only">{$t('cat.picture')}</span></th><th scope="col">{$t('cat.name')}</th><th scope="col">{$t('cat.sku')}</th>
          <th scope="col">{$t('cat.brand')}</th><th scope="col">{$t('cat.category')}</th><th scope="col">{$t('cat.size')}</th><th scope="col">{$t('cat.model')}</th><th scope="col">{$t('cat.source')}</th></tr></thead>
        <tbody>
          {#each shown as e (e.key)}
            <tr>
              <td class="t-img">{@render thumb(e)}</td>
              <td><button type="button" class="sh-link row-open" onclick={() => open(e)}>{e.name}</button>{#if e.type}<small>{e.type}</small>{/if}</td>
              <td class="mono">{e.sku ?? '—'}</td>
              <td>{e.brand ?? '—'}</td>
              <td>{e.categoryName}{#if e.subcategory} › {cats.get(e.subcategory)?.name}{/if}</td>
              <td class="nowrap">{e.size}</td>
              <td>{e.hasModel ? $t('shell.item.yes') : $t('shell.item.no')}</td>
              <td><span class="src src-{e.source}">{sourceLabel(e.source)}</span></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  {#if opened}<LibraryItemDialog item={opened} onclose={() => opened = null} />{/if}
  {#if openedProduct}<ProductDetailsDialog product={openedProduct} onclose={() => openedProduct = null}
    onedit={catalogueAvailable() ? () => goto(`${base}/library/manage?edit=${openedProduct!.id}`) : undefined} />{/if}
</AppShell>

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .head .sh-page-intro { flex: 1 1 420px; }
  .head-actions { display: flex; gap: 8px; flex-wrap: wrap; flex: 0 0 auto; }
  .tools { display: flex; gap: 10px; padding: 12px; flex-wrap: wrap; align-items: center; }
  .search { position: relative; flex: 1 1 280px; min-width: 220px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .filters { display: flex; gap: 8px; flex-wrap: wrap; }
  .filters .sh-select { width: auto; min-width: 150px; max-width: 240px; }
  .bar { display: flex; align-items: center; gap: 10px 14px; flex-wrap: wrap; margin: 16px 0 12px; }
  .count { margin: 0; font-size: 13.5px; font-weight: 600; color: var(--sh-ink-2); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; margin: 0; padding: 0; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--sh-line-strong);
    background: #fff; font: 500 12.5px inherit; color: var(--sh-ink); cursor: pointer; }
  .chip:hover { background: #f7f5f0; }
  .chip:focus-visible, .seg button:focus-visible, .card-hit:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .clear { font-size: 13px; }
  .bar-right { margin-left: auto; display: flex; gap: 10px; align-items: center; }
  .sort { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--sh-muted); }
  .sort .sh-select { width: auto; height: 34px; }
  .seg { display: inline-flex; border: 1px solid var(--sh-line-strong); border-radius: 8px; overflow: hidden; background: #fff; }
  .seg button { width: 36px; height: 32px; border: 0; background: none; color: var(--sh-muted); display: grid; place-items: center; cursor: pointer; }
  .seg button.on { background: var(--sh-primary); color: #fff; }
  .first-note { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; }
  .first-note span { flex: 1 1 300px; }
  .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(188px, 1fr)); }
  .card { display: flex; flex-direction: column; gap: 3px; padding: 10px 10px 12px; position: relative; transition: box-shadow .15s, border-color .15s, transform .15s; }
  .card:hover { border-color: var(--sh-line-strong); box-shadow: var(--sh-shadow-lg); transform: translateY(-1px); }
  .card-hit { position: absolute; inset: 0; border: 0; background: transparent; border-radius: inherit; cursor: pointer; }
  @media (prefers-reduced-motion: reduce) { .card, .card:hover { transition: none; transform: none; } }
  .img { aspect-ratio: 1; border-radius: 8px; background: #f4f2ed; display: flex; align-items: center; justify-content: center; overflow: hidden; margin-bottom: 6px; color: #b9b3a4; }
  .img :global(img) { width: 100%; height: 100%; object-fit: contain; }
  .meta { display: flex; gap: 6px; align-items: center; }
  .src { font-size: 10.5px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--sh-muted); }
  .src-catalogue { color: var(--sh-accent); }
  .nomodel { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px; background: #efede7; color: var(--sh-muted); }
  .name { font-size: 14px; font-weight: 650; line-height: 1.3; }
  .price { font-size: 13px; font-weight: 600; color: var(--sh-ink); margin-top: 2px; }
  .sku { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--sh-ink-2); }
  .sub { font-size: 12.5px; color: var(--sh-muted); }
  .skel .img { background: linear-gradient(90deg, #efede7, #f7f5f0, #efede7); background-size: 200% 100%; animation: shimmer 1.2s infinite; }
  .skel .line { height: 10px; border-radius: 5px; background: #efede7; margin-top: 6px; }
  .skel .short { width: 60%; }
  @keyframes shimmer { to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .skel .img { animation: none; } }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 10px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 8px 12px; border-bottom: 1px solid var(--sh-line); vertical-align: middle; }
  .table tr:last-child td { border-bottom: 0; }
  .table tbody tr:hover { background: #faf9f6; }
  .t-img { width: 64px; }
  .t-img :global(*) { max-width: 48px; max-height: 48px; }
  .t-img { height: 56px; }
  .row-open { text-align: left; text-decoration: none; font-weight: 600; }
  .row-open:hover { text-decoration: underline; }
  td small { display: block; color: var(--sh-muted); font-size: 12px; }
  .mono { font: 500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
  .nowrap { white-space: nowrap; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 700px) { .bar-right { margin-left: 0; } .filters .sh-select { min-width: 0; flex: 1 1 140px; } }
</style>
