<script lang="ts">
  /** Configurations (Phase 7): the workstation products saved from the designer, as configurations with a lifecycle
   *  (draft, submitted for review, approved, superseded, archived), a revision, and their manufacturing bills of
   *  materials. A view over the existing products, not a second catalogue: standard catalogue products and customer
   *  designs are the same records the designer saves and the Products stage places. ?id=<product> opens one. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { t, type TranslationKey } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import ConfigurationDetail from '$lib/components/configurations/ConfigurationDetail.svelte';
  import { catalogEndpoint, productFamilies, type ConfigStatus } from '$lib/workstation/workstationCatalog';
  import { loadComponents } from '$lib/catalog/componentLibrary';
  import { workstationProducts, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import { workstationSpec } from '$lib/workstation/workstationItem';
  import type { WorkstationConfig } from '$lib/workstation/workstationBom';

  type Filter = ConfigStatus | 'all';
  let status = $state<Filter>('all'), use = $state<'all' | 'standard' | 'customer'>('all'), query = $state('');
  let loadState = $state<'loading' | 'ready' | 'error'>('loading');
  let selectedId = $state<string | null>(null);
  let sortBy = $state<'name' | 'updated' | 'status'>('updated');

  onMount(() => {
    selectedId = page.url.searchParams.get('id');
    if (!catalogEndpoint()) { loadState = 'ready'; return; }
    loadComponents(true).then(() => loadState = 'ready').catch(() => loadState = 'error');
  });
  function open(id: string | null) {
    selectedId = id;
    const u = new URL(page.url);
    if (id) u.searchParams.set('id', id); else u.searchParams.delete('id');
    replaceState(u, {});
  }

  const statusOf = (p: WorkstationProduct): ConfigStatus => p.status ?? 'draft';
  const useOf = (p: WorkstationProduct) => p.build.config?.use ?? 'standard';
  const familyName = (p: WorkstationProduct) => $productFamilies.find(f => f.id === p.build.config?.family)?.name ?? '';
  const STATUSES: Filter[] = ['all', 'draft', 'submitted', 'approved', 'superseded', 'archived'];
  const counts = $derived(Object.fromEntries(STATUSES.map(s => [s, s === 'all' ? $workstationProducts.length : $workstationProducts.filter(p => statusOf(p) === s).length])));
  const ORDER: ConfigStatus[] = ['submitted', 'draft', 'approved', 'superseded', 'archived'];
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return $workstationProducts
      .filter(p => (status === 'all' || statusOf(p) === status) && (use === 'all' || useOf(p) === use))
      .filter(p => !q || [p.build.name, p.build.config?.id, p.build.config?.customer, p.build.config?.project, familyName(p), p.id].some(v => v?.toLowerCase().includes(q)))
      .sort((a, b) => sortBy === 'name' ? a.build.name.localeCompare(b.build.name)
        : sortBy === 'status' ? ORDER.indexOf(statusOf(a)) - ORDER.indexOf(statusOf(b)) || a.build.name.localeCompare(b.build.name)
        : (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  });
  const selected = $derived(selectedId ? $workstationProducts.find(p => p.id === selectedId) ?? null : null);
  const when = (s?: number) => s ? new Date(s * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
</script>

<svelte:head><title>{$t('configs.title')} · OfficeIn</title></svelte:head>

<AppShell active="configurations" title={selected ? selected.build.name : $t('configs.title')}
  crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('configs.title'), href: selected ? '/configurations' : undefined }, ...(selected ? [{ label: selected.build.name }] : [])]}>
  {#if !catalogEndpoint()}
    <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="database" size={24} /></span><h3>{$t('parts.unavailable')}</h3><p>{$t('configs.unavailableHelp')}</p></div>
  {:else if selected}
    <button type="button" class="back sh-link" onclick={() => open(null)}>← {$t('configs.all')}</button>
    <ConfigurationDetail product={selected} onopen={(id) => open(id)} />
  {:else}
    <div class="head">
      <p class="sh-page-intro">{$t('configs.intro')}</p>
      <div class="head-actions">
        <a class="sh-btn sh-btn-sm sh-btn-primary" href="{base}/designer"><Icon name="workstation" size={15} />{$t('configs.newInDesigner')}</a>
      </div>
    </div>

    <div class="tools sh-card">
      <div class="tabs" role="tablist" aria-label={$t('configs.status')}>
        {#each STATUSES as s (s)}
          <button type="button" role="tab" aria-selected={status === s} class:on={status === s} onclick={() => status = s}>
            {s === 'all' ? $t('cat.all') : $t(`config.status.${s}` as TranslationKey)} <span class="n">{counts[s]}</span></button>
        {/each}
      </div>
      <div class="search">
        <Icon name="search" size={16} class="search-icon" />
        <input type="search" class="sh-input" bind:value={query} placeholder={$t('configs.search')} aria-label={$t('configs.search')} />
      </div>
      <select class="sh-select narrow" bind:value={use} aria-label={$t('config.use')}>
        <option value="all">{$t('configs.allUses')}</option>
        <option value="standard">{$t('config.useStandard')}</option>
        <option value="customer">{$t('config.useCustomer')}</option>
      </select>
      <select class="sh-select narrow" bind:value={sortBy} aria-label={$t('configs.sort')}>
        <option value="updated">{$t('configs.sortUpdated')}</option>
        <option value="name">{$t('configs.sortName')}</option>
        <option value="status">{$t('configs.sortStatus')}</option>
      </select>
    </div>

    {#if loadState === 'loading' && !$workstationProducts.length}
      <div class="sh-card loading" aria-busy="true"><span class="spin" aria-hidden="true"></span>{$t('configs.loading')}</div>
    {:else if loadState === 'error'}
      <p class="sh-alert" role="alert">{$t('configs.loadFailed')}</p>
    {:else if !shown.length}
      <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="clipboard" size={24} /></span>
        <h3>{$workstationProducts.length ? $t('configs.noneMatch') : $t('configs.none')}</h3><p>{$t('configs.noneHelp')}</p></div>
    {:else}
      <div class="sh-card table-wrap">
        <table class="table" data-testid="configs-table">
          <thead><tr>
            <th>{$t('configs.col.name')}</th><th>{$t('configs.col.config')}</th><th>{$t('configs.col.family')}</th><th>{$t('configs.col.use')}</th>
            <th>{$t('configs.col.revision')}</th><th>{$t('configs.col.status')}</th><th>{$t('configs.col.updated')}</th>
          </tr></thead>
          <tbody>
            {#each shown as p (p.id)}
              <tr class:archived={statusOf(p) === 'archived'}>
                <td><button type="button" class="row-open sh-link" onclick={() => open(p.id)}>{p.build.name}</button>
                  <small>{workstationSpec(p.build as WorkstationConfig)}</small></td>
                <td class="mono">{p.build.config?.id ?? '—'}</td>
                <td>{familyName(p) || '—'}</td>
                <td>{useOf(p) === 'customer' ? $t('config.customerDesign') : $t('config.useStandard')}
                  {#if p.build.config?.customer}<small>{p.build.config.customer}{p.build.config.project ? ` · ${p.build.config.project}` : ''}</small>{/if}</td>
                <td class="nowrap">{$t('configs.rev', { revision: p.revision ?? 1 })}</td>
                <td><span class="badge s-{statusOf(p)}">{$t(`config.status.${statusOf(p)}` as TranslationKey)}</span></td>
                <td class="nowrap">{when(p.updatedAt)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</AppShell>

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .head .sh-page-intro { flex: 1 1 420px; }
  .head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .back { margin: 0 0 10px; font-size: 13px; }
  .tools { display: flex; gap: 10px; padding: 8px 12px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
  .tabs { display: flex; gap: 2px; flex-wrap: wrap; }
  .tabs button { height: 34px; padding: 0 12px; border: 0; border-radius: 7px; background: none; font: 500 13.5px inherit; color: var(--sh-muted); cursor: pointer; }
  .tabs button.on { background: #efede7; color: var(--sh-ink); font-weight: 600; }
  .tabs button:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .n { font-size: 11.5px; color: var(--sh-muted); margin-left: 3px; }
  .search { position: relative; flex: 1 1 220px; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search .sh-input { padding-left: 36px; }
  .narrow { width: auto; min-width: 140px; }
  .loading { display: flex; gap: 10px; align-items: center; padding: 24px; color: var(--sh-muted); }
  .spin { width: 16px; height: 16px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 10px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 8px 12px; border-bottom: 1px solid var(--sh-line); vertical-align: middle; }
  .table tr:last-child td { border-bottom: 0; }
  .table tbody tr:hover { background: #faf9f6; }
  tr.archived td { color: var(--sh-muted); }
  .row-open { text-align: left; font-weight: 600; background: none; border: 0; padding: 0; cursor: pointer; font-size: 13.5px; }
  td small { display: block; color: var(--sh-muted); font-size: 12px; }
  .mono { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .nowrap { white-space: nowrap; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; background: #efede7; color: var(--sh-ink-2); }
  .badge.s-submitted { background: #fdf1d8; color: #8a5a00; }
  .badge.s-approved { background: #e5efd9; color: #3f5a1c; }
  .badge.s-superseded { background: #ecebe8; color: #6e6a60; text-decoration: line-through; text-decoration-thickness: 1px; }
  .badge.s-archived { background: #f3f1ec; color: #8c877c; }
</style>
