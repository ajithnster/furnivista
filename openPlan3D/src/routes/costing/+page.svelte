<script lang="ts">
  /** Product Costing (Phase 8 Step 2B): every workstation configuration with its bill of materials and its latest
   *  manufacturing cost calculation, filtered by type, costing status or whether it needs recalculating; a family's
   *  configurations side by side; and one product's full breakdown (?product=<id>). The cost is worked out by the
   *  catalogue service from the BOM and the component costs; this page only shows it. Internal, not for customers. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { t, locale } from '$lib/i18n';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import { COSTING_FILTERS, COST_GROUPS, loadCostingList, matchesCostingFilter, totalParts, type CostingFilter, type CostingList } from '$lib/catalog/productCosting';
  import { catalogEndpoint } from '$lib/workstation/workstationCatalog';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import ProductCostingPanel from '$lib/components/catalog/ProductCostingPanel.svelte';

  let list = $state<CostingList | null>(null), loadError = $state(''), filter = $state<CostingFilter>(''), family = $state(''), query = $state('');
  let selected = $state<string | null>(null);

  async function load() {
    loadError = '';
    try { list = await loadCostingList(); } catch (e) { loadError = e instanceof Error ? e.message : String(e); }
  }
  onMount(() => {
    selected = page.url.searchParams.get('product');
    if (catalogEndpoint()) void load();
  });
  function open(id: string | null) {
    selected = id;
    try { replaceState(id ? `${base}/costing?product=${encodeURIComponent(id)}` : `${base}/costing`, {}); } catch { /* the router is not up yet */ }
  }

  const families = $derived([...new Map((list?.products ?? []).filter(r => r.family).map(r => [r.family!, r.familyName ?? r.family!])).entries()]);
  const shown = $derived((list?.products ?? []).filter(r => matchesCostingFilter(r, filter, family)
    && (!query.trim() || `${r.name} ${r.configId} ${r.product}`.toLowerCase().includes(query.trim().toLowerCase()))));
  const counts = $derived({ recalc: (list?.products ?? []).filter(r => r.needsRecalc).length,
    never: (list?.products ?? []).filter(r => r.costingStatus === 'not_calculated').length,
    noBom: (list?.products ?? []).filter(r => r.costingStatus === 'no_bom').length });
  const money = (a: number, cur: string) => formatMoney(a, cur, $locale);
  const when = (s: number) => new Date(s * 1000).toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const filterLabel = (f: CostingFilter) => f === '' ? `${$t('costing.filter')}: ${$t('costing.filter.all')}` : $t(`costing.filter.${f}` as 'costing.filter.recalc');
</script>

<svelte:head><title>{$t('costing.title')} · OfficeIn</title></svelte:head>

<AppShell active="costing" title={$t('costing.title')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('costing.title') }]}>
  {#if !catalogEndpoint()}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="database" size={24} /></span><h3>{$t('parts.unavailable')}</h3><p>{$t('parts.unavailableHelp')}</p></div>
  {:else if selected}
    <ProductCostingPanel productId={selected} onclose={() => { open(null); void load(); }} onchanged={() => void load()} />
  {:else}
    <p class="sh-page-intro">{$t('costing.intro')}</p>
    <div class="tools sh-card">
      <div class="search">
        <Icon name="search" size={16} class="search-icon" />
        <input type="search" class="sh-input" bind:value={query} placeholder={$t('costing.search')} aria-label={$t('costing.search')} />
      </div>
      <select class="sh-select narrow" bind:value={filter} aria-label={$t('costing.filter')} data-testid="costing-filter">
        {#each COSTING_FILTERS as f (f)}<option value={f}>{filterLabel(f)}</option>{/each}
      </select>
      {#if families.length}
        <select class="sh-select narrow" bind:value={family} aria-label={$t('costing.family')} data-testid="costing-family">
          <option value="">{$t('costing.allFamilies')}</option>
          {#each families as [id, name] (id)}<option value={id}>{name}</option>{/each}
        </select>
      {/if}
    </div>
    {#if list}
      <p class="glance" data-testid="costing-glance">
        {#if counts.recalc}<button type="button" class="sh-link" onclick={() => filter = 'recalc'}>{$t('costing.glance.recalc', { count: counts.recalc })}</button>{/if}
        {#if counts.never}<button type="button" class="sh-link" onclick={() => filter = 'not_calculated'}>{$t('costing.glance.never', { count: counts.never })}</button>{/if}
        {#if counts.noBom}<button type="button" class="sh-link" onclick={() => filter = 'no_bom'}>{$t('costing.glance.noBom', { count: counts.noBom })}</button>{/if}
      </p>
    {/if}
    {#if loadError}<p class="sh-alert" role="alert">{$t('costing.loadFailed', { reason: loadError })} <button type="button" class="sh-link" onclick={load}>{$t('cat.retry')}</button></p>{/if}

    {#if !list && !loadError}
      <div class="sh-card loading" aria-busy="true">…</div>
    {:else if list && !shown.length}
      <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="search" size={24} /></span><h3>{$t('shell.list.noMatch')}</h3>
        <p><button type="button" class="sh-btn sh-btn-sm" onclick={() => { filter = ''; family = ''; query = ''; }}>{$t('parts.clearFilters')}</button></p></div>
    {:else if list}
      <div class="sh-card table-wrap">
        <table class="table" data-testid="costing-list">
          <thead><tr><th>{$t('costing.product')}</th><th>{$t('costing.configId')}</th><th>{$t('costing.revision')}</th><th>{$t('costing.type')}</th>
            <th>{$t('costing.bomStatus')}</th><th class="r">{$t('costing.manufacturingCost')}</th><th>{$t('cost.currency')}</th><th>{$t('costing.status')}</th><th>{$t('costing.lastCalculated')}</th></tr></thead>
          <tbody>
            {#each shown as r (r.product)}
              {@const parts = r.latest ? totalParts(r.latest) : []}
              <tr data-product={r.product}>
                <td><button type="button" class="sh-link row-open" onclick={() => open(r.product)}>{r.name}</button>{#if r.familyName}<small>{r.familyName}</small>{/if}</td>
                <td class="mono">{r.configId}</td>
                <td>{r.revision}<small>{$t(`config.status.${r.productStatus}` as 'config.status.draft')}</small></td>
                <td><span class="sh-badge">{$t(`costing.type.${r.type}`)}</span></td>
                <td>{#if r.bom}{$t('costing.bomRev', { revision: r.bom.revision })}<small>{$t(`bom.status.${r.bom.status}` as 'bom.status.draft')}{r.bom.productRevision !== r.revision ? ` · ${$t('costing.ofRevision', { revision: r.bom.productRevision })}` : ''}</small>{:else}<span class="muted">{$t('costing.noBomShort')}</span>{/if}</td>
                <td class="r nowrap" data-testid="costing-amount">{#if parts.length}{#each parts as p, i (p.currency)}{i ? ' + ' : ''}{money(p.amount, p.currency)}{/each}{#if r.latest?.total === null}<small>{$t('costing.notFinal')}</small>{/if}{:else}—{/if}</td>
                <td>{r.latest?.currency ?? (parts.length > 1 ? $t('costing.mixed') : parts[0]?.currency ?? '—')}</td>
                <td><span class="cg-badge cg-{r.costingStatus}" data-status={r.costingStatus}>{$t(`costing.status.${r.costingStatus}` as 'costing.status.complete')}</span>
                  {#if r.needsRecalc}<small class="warn" data-testid="needs-recalc">{$t('costing.needsRecalcShort')}</small>{/if}</td>
                <td class="nowrap">{r.latest ? when(r.latest.createdAt) : '—'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if family}
        {@const rows = shown.filter(r => r.latest)}
        <section class="sh-card cmp" data-testid="costing-compare">
          <h3>{$t('costing.compare', { family: families.find(([id]) => id === family)?.[1] ?? '' })}</h3>
          <p class="muted">{$t('costing.compareHelp')}</p>
          {#if rows.length}
            <div class="table-wrap"><table class="table">
              <thead><tr><th>{$t('costing.product')}</th><th>{$t('costing.layout')}</th><th>{$t('costing.status')}</th>
                {#each COST_GROUPS as g (g)}<th class="r">{$t(`costing.group.${g}`)}</th>{/each}<th class="r">{$t('costing.additionalTotal')}</th><th class="r">{$t('costing.total')}</th></tr></thead>
              <tbody>
                {#each rows as r (r.product)}
                  {#each Object.entries(r.latest!.totals) as [cur, tt] (cur)}
                    <tr><td>{r.name}</td><td>{$t('costing.seats', { seats: r.seats, sides: r.sides })}</td>
                      <td><span class="cg-badge cg-{r.latest!.status}">{$t(`costing.status.${r.latest!.status}`)}</span></td>
                      {#each COST_GROUPS as g (g)}<td class="r nowrap">{money(tt[g], cur)}</td>{/each}
                      <td class="r nowrap">{money(tt.additional, cur)}</td><td class="r nowrap"><b>{money(tt.total, cur)}</b>{#if r.latest!.total === null}<small>{$t('costing.notFinal')}</small>{/if}</td></tr>
                  {/each}
                {/each}
              </tbody>
            </table></div>
          {:else}<p class="muted">{$t('costing.compareNone')}</p>{/if}
        </section>
      {/if}
      <p class="hint">{$t('costing.footHint')}</p>
    {/if}
  {/if}
</AppShell>

<style>
  .tools { display: flex; gap: 10px; padding: 8px 12px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
  .search { position: relative; flex: 1 1 240px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .narrow { width: auto; min-width: 170px; }
  .glance { display: flex; gap: 16px; flex-wrap: wrap; margin: 10px 0; font-size: 13px; min-height: 1em; }
  .loading { padding: 24px; color: var(--sh-muted); }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 10px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 8px 12px; border-bottom: 1px solid var(--sh-line); vertical-align: top; }
  .table tbody tr:hover { background: #faf9f6; }
  .table td small { display: block; color: var(--sh-muted); font-size: 12px; }
  .row-open { text-align: left; text-decoration: none; font-weight: 600; }
  .row-open:hover { text-decoration: underline; }
  .mono { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .r { text-align: right !important; }
  .nowrap { white-space: nowrap; }
  .muted { color: var(--sh-muted); font-size: 12.5px; margin: 0; }
  .warn { color: #7a5300 !important; font-weight: 600; }
  .cg-badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
  .cg-complete { background: #e6f0d9; color: #3d5a1c; }
  .cg-indicative { background: #fff4d6; color: #7a5300; }
  .cg-incomplete { background: #fdecea; color: #9f2a1c; }
  .cg-mixed_currency { background: #e8e4f6; color: #45367a; }
  .cg-not_calculated, .cg-no_bom { background: #eeece7; color: #5c5a55; }
  .cmp { margin-top: 16px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
  .cmp h3 { margin: 0; font-size: 14px; }
  .hint { font-size: 12.5px; color: var(--sh-muted); margin-top: 10px; }
</style>
