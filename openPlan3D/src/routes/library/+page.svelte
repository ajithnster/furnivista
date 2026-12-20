<script lang="ts">
  /** Furniture Library: everything a plan can be furnished with on this site, from the editor's own
   *  catalogue: Rockworth products, layout furniture, saved workstation products and AI workstations.
   *  Pieces are placed from a project (Layout or Products stage); this page is for browsing. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { t, locale, type TranslationKey } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import LibraryItemDialog, { type LibraryItem } from '$lib/components/shell/LibraryItemDialog.svelte';
  import FurnitureThumbnail from '$lib/components/sidebar/FurnitureThumbnail.svelte';
  import { furnitureCatalog, offeredInCatalog } from '$lib/utils/furnitureCatalog';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { workstationProducts, workstationProductThumbnail } from '$lib/workstation/workstationLibrary';
  import { loadCatalog } from '$lib/workstation/workstationCatalog';
  import { clusterCosting, formatRupees } from '$lib/workstation/workstationItem';
  import { aiWorkstations, loadAiWorkstations, aiWorkstationThumbnail, workstationAiUrl, type AiWorkstation } from '$lib/workstation/aiWorkstations';

  type Tab = 'all' | 'products' | 'furniture' | 'workstations' | 'ai';
  let tab = $state<Tab>('all');
  let query = $state('');
  let aiError = $state(false);
  /** The card whose details are open. */
  let opened = $state<LibraryItem | null>(null);

  onMount(() => {
    void loadCatalog().catch(() => {});
    void loadAiWorkstations().catch(() => { aiError = true; });
  });

  const offered = furnitureCatalog.filter(offeredInCatalog);
  const q = $derived(query.trim().toLowerCase());
  const match = (...texts: string[]) => !q || texts.some(s => s.toLowerCase().includes(q));
  const products = $derived(offered.filter(f => f.product && match(furnitureName(f.id, $locale))));
  const furniture = $derived(offered.filter(f => !f.product && match(furnitureName(f.id, $locale))));
  const workstations = $derived($workstationProducts.filter(p => match(p.build.name)));
  const ai = $derived($aiWorkstations.filter(p => match(p.name, p.summary)));
  const show = (t2: Tab) => tab === 'all' || tab === t2;
  const none = $derived(!products.length && !furniture.length && !workstations.length && !ai.length);

  const thumbs = $state<Record<string, string | null>>({});
  $effect(() => {
    for (const p of $aiWorkstations) if (!(p.id in thumbs)) {
      thumbs[p.id] = null;
      void aiWorkstationThumbnail(p).then(src => thumbs[p.id] = src).catch(() => {});
    }
  });
  // Workstation products: drawn from their build, one after another (they share one renderer).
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
  const wsKey = (p: { id: string; build: object }) => p.id + JSON.stringify(p.build).length;
  const dims = (w: number, d: number, h: number) => `${w} × ${d} × ${h} cm`;
  const price = (build: Parameters<typeof clusterCosting>[0]) => { try { return formatRupees(clusterCosting(build).price); } catch { return ''; } };
  const aiDims = (p: AiWorkstation) => `${p.width_mm} × ${p.depth_mm} mm`;

  const TABS: { key: Tab; label: TranslationKey }[] = [
    { key: 'all', label: 'shell.lib.all' }, { key: 'products', label: 'shell.lib.products' }, { key: 'furniture', label: 'shell.lib.furniture' },
    { key: 'workstations', label: 'shell.lib.workstations' }, { key: 'ai', label: 'shell.lib.ai' },
  ];
  const count = (k: Tab) => k === 'products' ? products.length : k === 'furniture' ? furniture.length : k === 'workstations' ? workstations.length
    : k === 'ai' ? ai.length : products.length + furniture.length + workstations.length + ai.length;
</script>

<svelte:head><title>{$t('shell.nav.library')} · OfficeIn</title></svelte:head>

<AppShell active="library" title={$t('shell.nav.library')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.library') }]}>
  <div class="head">
    <p class="sh-page-intro">{$t('shell.lib.intro')}</p>
    <div class="head-actions">
      <a class="sh-btn sh-btn-sm" href="{base}/designer"><Icon name="workstation" size={15} />{$t('workstation.designer')}</a>
      {#if workstationAiUrl()}<a class="sh-btn sh-btn-sm" href="{base}/studio"><Icon name="sparkles" size={15} />{$t('workstation.aiGenerate')}</a>{/if}
    </div>
  </div>

  <div class="bar">
    <div class="tabs" role="tablist" aria-label={$t('shell.nav.library')}>
      {#each TABS as tb (tb.key)}
        <button type="button" role="tab" aria-selected={tab === tb.key} class:on={tab === tb.key} onclick={() => tab = tb.key}>
          {$t(tb.label)} <span class="n">{count(tb.key)}</span>
        </button>
      {/each}
    </div>
    <div class="search">
      <Icon name="search" size={16} class="search-icon" />
      <input type="search" class="sh-input" bind:value={query} placeholder={$t('shell.lib.search')} aria-label={$t('shell.lib.search')} />
    </div>
  </div>

  {#if none}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="search" size={24} /></span><h3>{$t('shell.list.noMatch')}</h3><p>{$t('shell.lib.noMatchHelp')}</p></div>
  {/if}

  {#if show('products') && products.length}
    <section class="sh-section first">
      <div class="sh-section-head"><div><h2 class="sh-section-title">{$t('shell.lib.products')}</h2><p class="sh-section-sub">{$t('shell.lib.productsSub')}</p></div></div>
      <ul class="cards">
        {#each products as f (f.id)}
          <li class="sh-card card"><span class="img"><FurnitureThumbnail catalogId={f.id} name={furnitureName(f.id, $locale)} color={f.color} /></span>
            <span class="name">{furnitureName(f.id, $locale)}</span><span class="sub">{dims(f.width, f.depth, f.height)}</span>
            <button type="button" class="card-hit" onclick={() => opened = { kind: 'catalog', def: f }} aria-label={$t('shell.item.open', { name: furnitureName(f.id, $locale) })}></button></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if show('workstations') && (workstations.length || tab === 'workstations')}
    <section class="sh-section">
      <div class="sh-section-head"><div><h2 class="sh-section-title">{$t('shell.lib.workstations')}</h2><p class="sh-section-sub">{$t('shell.lib.workstationsSub')}</p></div></div>
      {#if workstations.length}
        <ul class="cards">
          {#each workstations as p (p.id)}
            <li class="sh-card card"><span class="img" class:icon={!wsThumbs[wsKey(p)]}>{#if wsThumbs[wsKey(p)]}<img src={wsThumbs[wsKey(p)]} alt="" />{:else}<Icon name="workstation" size={40} />{/if}</span>
              <span class="name">{p.build.name}</span>
              <span class="sub">{p.build.seats === 1 ? $t('shell.lib.seat') : $t('shell.lib.seats', { count: p.build.seats })}{#if price(p.build)}{' · '}{price(p.build)}{/if}</span>
              <button type="button" class="card-hit" onclick={() => opened = { kind: 'workstation', product: p }} aria-label={$t('shell.item.open', { name: p.build.name })}></button></li>
          {/each}
        </ul>
      {:else}<p class="sh-note">{$t('shell.lib.noWorkstations')}</p>{/if}
    </section>
  {/if}

  {#if show('ai') && (ai.length || tab === 'ai')}
    <section class="sh-section">
      <div class="sh-section-head"><div><h2 class="sh-section-title">{$t('shell.lib.ai')}</h2><p class="sh-section-sub">{$t('shell.lib.aiSub')}</p></div></div>
      {#if ai.length}
        <ul class="cards">
          {#each ai as p (p.id)}
            <li class="sh-card card"><span class="img">{#if thumbs[p.id]}<img src={thumbs[p.id]} alt="" />{:else}<Icon name="sparkles" size={36} />{/if}</span>
              <span class="name">{p.name}</span><span class="sub" title={p.summary}>{aiDims(p)}</span>
              <button type="button" class="card-hit" onclick={() => opened = { kind: 'ai', product: p }} aria-label={$t('shell.item.open', { name: p.name })}></button></li>
          {/each}
        </ul>
      {:else}<p class="sh-note">{aiError ? $t('shell.lib.aiUnavailable') : $t('shell.lib.noAi')}</p>{/if}
    </section>
  {/if}

  {#if show('furniture') && furniture.length}
    <section class="sh-section">
      <div class="sh-section-head"><div><h2 class="sh-section-title">{$t('shell.lib.furniture')}</h2><p class="sh-section-sub">{$t('shell.lib.furnitureSub')}</p></div></div>
      <ul class="cards">
        {#each furniture as f (f.id)}
          <li class="sh-card card"><span class="img"><FurnitureThumbnail catalogId={f.id} name={furnitureName(f.id, $locale)} color={f.color} /></span>
            <span class="name">{furnitureName(f.id, $locale)}</span><span class="sub">{dims(f.width, f.depth, f.height)}</span>
            <button type="button" class="card-hit" onclick={() => opened = { kind: 'catalog', def: f }} aria-label={$t('shell.item.open', { name: furnitureName(f.id, $locale) })}></button></li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if opened}<LibraryItemDialog item={opened} onclose={() => opened = null} />{/if}
</AppShell>

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--sh-line); }
  .tabs { display: flex; gap: 2px; overflow-x: auto; }
  .tabs button { height: 42px; padding: 0 14px; border: 0; background: none; font: 500 14px inherit; color: var(--sh-muted); cursor: pointer;
    border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; }
  .tabs button:hover { color: var(--sh-ink); }
  .tabs button.on { color: var(--sh-ink); border-bottom-color: var(--sh-primary); font-weight: 600; }
  .n { font-size: 12px; color: var(--sh-muted); background: #ece9e1; border-radius: 999px; padding: 1px 7px; margin-left: 4px; }
  .search { position: relative; width: 280px; margin-bottom: 8px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .sh-empty { margin-top: 24px; }
  .first { margin-top: 24px; }
  .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); }
  .card { display: flex; flex-direction: column; gap: 3px; padding: 10px 10px 12px; position: relative; transition: box-shadow .15s, border-color .15s, transform .15s; }
  .card:hover { border-color: var(--sh-line-strong); box-shadow: var(--sh-shadow); transform: translateY(-1px); }
  .card-hit { position: absolute; inset: 0; border: 0; background: transparent; border-radius: inherit; cursor: pointer; }
  .card-hit:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .card, .card:hover { transition: none; transform: none; } }
  .img { aspect-ratio: 1; border-radius: 8px; background: #f4f2ed; display: flex; align-items: center; justify-content: center; overflow: hidden; margin-bottom: 8px; color: #b9b3a4; }
  .img :global(img) { width: 100%; height: 100%; object-fit: contain; }
  .name { font-size: 13.5px; font-weight: 600; line-height: 1.3; }
  .sub { font-size: 12.5px; color: var(--sh-muted); }
  @media (max-width: 600px) { .search { width: 100%; } }
</style>
