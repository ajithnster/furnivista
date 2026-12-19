<script lang="ts">
  /** Saved projects with their thumbnail, customer, type, last change and status: search, sort, a status
   *  filter, cards or a table. The dashboard shows the most recent few; My Projects shows them all. */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t, translate, locale, type Locale } from '$lib/i18n';
  import { localStore, storageErrorMessage } from '$lib/services/datastore';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  import { shellProjects, refreshProjects, updateMeta, type ShellProject } from '$lib/shell/projects';
  import { PROJECT_STATUSES, type ProjectStatus } from '$lib/shell/projectMeta';
  import { statusKey, typeKey } from '$lib/shell/labels';
  import { openNewProject } from '$lib/shell/ui';
  import Icon from './Icon.svelte';
  import RowMenu, { type RowAction } from './RowMenu.svelte';
  import ProjectDetailsDialog from './ProjectDetailsDialog.svelte';
  import ConfirmDeleteDialog from './ConfirmDeleteDialog.svelte';

  let { limit = 0, query = $bindable(''), compact = false }: { limit?: number; query?: string; compact?: boolean } = $props();

  type Sort = 'recent' | 'oldest' | 'name' | 'customer' | 'status';
  let sort = $state<Sort>('recent');
  let statusFilter = $state<ProjectStatus | 'all'>('all');
  let view = $state<'grid' | 'table'>('grid');
  const VIEW_KEY = 'officein.projectView';
  onMount(() => {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === 'grid' || saved === 'table') view = saved;
    void refreshProjects();
  });
  function setView(v: 'grid' | 'table') { view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* fine */ } }

  const STATUS_ORDER: Record<string, number> = { draft: 0, in_progress: 1, in_review: 2, completed: 3 };
  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    let list = $shellProjects.items.filter(p => (!q || p.name.toLowerCase().includes(q) || p.meta.customer.toLowerCase().includes(q)
      || $t(typeKey(p.meta.type)).toLowerCase().includes(q))
      && (statusFilter === 'all' || (p.meta.status || 'draft') === statusFilter));
    const time = (p: ShellProject) => new Date(p.updatedAt).getTime();
    const by: Record<Sort, (a: ShellProject, b: ShellProject) => number> = {
      recent: (a, b) => time(b) - time(a),
      oldest: (a, b) => time(a) - time(b),
      name: (a, b) => (a.name || '').localeCompare(b.name || ''),
      customer: (a, b) => (a.meta.customer || '\uffff').localeCompare(b.meta.customer || '\uffff') || time(b) - time(a),
      status: (a, b) => STATUS_ORDER[a.meta.status || 'draft'] - STATUS_ORDER[b.meta.status || 'draft'] || time(b) - time(a),
    };
    list = [...list].sort(by[sort]);
    return limit ? list.slice(0, limit) : list;
  });

  let details = $state<ShellProject | null>(null);
  let deleting = $state<ShellProject | null>(null);
  let actionError = $state<string | null>(null);
  let duplicating = $state(false);

  const editorHref = (id: string) => `${base}/editor?id=${encodeURIComponent(id)}`;
  const label = (p: ShellProject) => p.name || $t('library.untitled');

  async function act(p: ShellProject, a: RowAction) {
    actionError = null;
    if (a === 'open') return goto(editorHref(p.id));
    if (a === 'details') { details = p; return; }
    if (a === 'delete') { deleting = p; return; }
    if (duplicating) return;
    duplicating = true;
    try {
      const copy = await localStore.duplicate(p.id);
      if (!copy) throw new Error($t('library.gone'));
      // The copy keeps the original's customer and type, as a fresh draft.
      await updateMeta(copy.id, { customer: p.meta.customer, type: p.meta.type, status: 'draft' }).catch(() => {});
      await refreshProjects();
    } catch (err) { actionError = projectServiceMessage(storageErrorMessage(err), $locale); }
    duplicating = false;
  }

  async function setStatus(p: ShellProject, status: ProjectStatus) {
    actionError = null;
    try { await updateMeta(p.id, { status }); }
    catch (err) { actionError = (err as Error).message; }
  }

  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  function when(d: string, language: Locale) {
    const date = new Date(d), mins = Math.floor((Date.now() - date.getTime()) / 60000);
    if (mins < 1) return lower(translate(language, 'library.justNow'));
    if (mins < 60) return translate(language, 'library.minutes', { count: mins });
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return translate(language, 'library.hours', { count: hrs });
    const days = Math.floor(hrs / 24);
    if (days < 7) return translate(language, 'library.days', { count: days });
    return date.toLocaleDateString(language === 'pt' ? 'pt-BR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
</script>

<div class="pl">
  <div class="pl-tools">
    <div class="pl-search">
      <Icon name="search" size={16} class="pl-search-icon" />
      <input type="search" class="sh-input" bind:value={query} placeholder={$t('shell.list.search')} aria-label={$t('shell.list.search')} />
    </div>
    {#if !compact}
      <select class="sh-select pl-filter" bind:value={statusFilter} aria-label={$t('shell.list.filterStatus')}>
        <option value="all">{$t('shell.list.allStatuses')}</option>
        {#each PROJECT_STATUSES as st (st)}<option value={st}>{$t(statusKey(st))}</option>{/each}
      </select>
    {/if}
    <select class="sh-select pl-sort" bind:value={sort} aria-label={$t('shell.list.sort')}>
      <option value="recent">{$t('shell.sort.recent')}</option>
      <option value="oldest">{$t('shell.sort.oldest')}</option>
      <option value="name">{$t('shell.sort.name')}</option>
      <option value="customer">{$t('shell.sort.customer')}</option>
      <option value="status">{$t('shell.sort.status')}</option>
    </select>
    <div class="pl-view" role="group" aria-label={$t('shell.list.view')}>
      <button type="button" class:on={view === 'grid'} aria-pressed={view === 'grid'} onclick={() => setView('grid')} title={$t('shell.list.cards')} aria-label={$t('shell.list.cards')}><Icon name="grid" size={17} /></button>
      <button type="button" class:on={view === 'table'} aria-pressed={view === 'table'} onclick={() => setView('table')} title={$t('shell.list.table')} aria-label={$t('shell.list.table')}><Icon name="list" size={17} /></button>
    </div>
  </div>

  {#if actionError}<p role="alert" class="sh-alert pl-msg">{actionError}</p>{/if}
  {#if duplicating}<p role="status" class="sh-muted pl-msg">{$t('library.duplicating')}</p>{/if}

  {#if $shellProjects.error}
    <div role="alert" class="sh-alert">
      {projectServiceMessage($shellProjects.error, $locale)}
      <button type="button" class="sh-link" onclick={() => refreshProjects()}>{$t('library.retry')}</button>
    </div>
  {:else if !$shellProjects.loaded}
    <p role="status" class="sh-muted pl-loading">{$t('library.loadingSaved')}</p>
  {:else if $shellProjects.items.length === 0}
    <div class="sh-card sh-empty">
      <span class="sh-empty-icon"><Icon name="folder" size={24} /></span>
      <h3>{$t('library.empty')}</h3>
      <p>{$t('shell.list.emptyHelp')}</p>
      <button type="button" class="sh-btn sh-btn-primary pl-empty-btn" onclick={() => openNewProject()}><Icon name="plus" size={16} />{$t('shell.newProject')}</button>
    </div>
  {:else if filtered.length === 0}
    <div class="sh-card sh-empty">
      <span class="sh-empty-icon"><Icon name="search" size={24} /></span>
      <h3>{$t('shell.list.noMatch')}</h3>
      <p>{$t('shell.list.noMatchHelp')}</p>
    </div>
  {:else if view === 'grid'}
    <ul class="pl-grid">
      {#each filtered as p (p.id)}
        <li class="sh-card pl-card">
          <a class="pl-thumb" href={editorHref(p.id)} aria-label={$t('library.openName', { name: label(p) })}>
            {#if p.thumbnail}<img src={p.thumbnail} alt="" loading="lazy" />{:else}<Icon name="template" size={40} />{/if}
          </a>
          <div class="pl-info">
            <div class="pl-row1">
              <a class="pl-name" href={editorHref(p.id)}>{label(p)}</a>
              <RowMenu name={label(p)} disabled={duplicating} onaction={(a) => act(p, a)} />
            </div>
            <p class="pl-customer">{p.meta.customer || $t('shell.list.noCustomer')}</p>
            <div class="pl-meta">
              <span class="sh-badge {p.meta.status || 'draft'}">{$t(statusKey(p.meta.status))}</span>
              <span class="pl-type">{$t(typeKey(p.meta.type))}</span>
            </div>
            <div class="pl-foot">
              <span class="sh-muted pl-when">{$t('shell.list.edited', { when: when(p.updatedAt, $locale) })}</span>
              <a class="sh-btn sh-btn-sm" href={editorHref(p.id)}>{$t('library.open')}<Icon name="arrowRight" size={15} /></a>
            </div>
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="sh-card pl-tablewrap">
      <table class="pl-table">
        <thead><tr>
          <th scope="col" class="c-thumb"><span class="sr-only">{$t('shell.list.preview')}</span></th>
          <th scope="col">{$t('shell.np.name')}</th>
          <th scope="col" class="c-customer">{$t('shell.np.customer')}</th>
          <th scope="col" class="c-type">{$t('shell.np.type')}</th>
          <th scope="col" class="c-when">{$t('shell.list.modified')}</th>
          <th scope="col">{$t('shell.status')}</th>
          <th scope="col" class="c-actions"><span class="sr-only">{$t('shell.list.actions')}</span></th>
        </tr></thead>
        <tbody>
          {#each filtered as p (p.id)}
            <tr>
              <td class="c-thumb"><a class="pl-mini" href={editorHref(p.id)} tabindex="-1" aria-hidden="true">
                {#if p.thumbnail}<img src={p.thumbnail} alt="" loading="lazy" />{:else}<Icon name="template" size={20} />{/if}</a></td>
              <td><a class="pl-name" href={editorHref(p.id)}>{label(p)}</a></td>
              <td class="c-customer">{p.meta.customer || '—'}</td>
              <td class="c-type">{$t(typeKey(p.meta.type))}</td>
              <td class="c-when">{when(p.updatedAt, $locale)}</td>
              <td>
                <select class="pl-status sh-badge {p.meta.status || 'draft'}" value={p.meta.status || 'draft'}
                  aria-label={$t('shell.list.statusOf', { name: label(p) })}
                  onchange={(e) => setStatus(p, (e.currentTarget as HTMLSelectElement).value as ProjectStatus)}>
                  {#each PROJECT_STATUSES as st (st)}<option value={st}>{$t(statusKey(st))}</option>{/each}
                </select>
              </td>
              <td class="c-actions"><div class="pl-actions">
                <a class="sh-btn sh-btn-sm" href={editorHref(p.id)}>{$t('library.open')}</a>
                <RowMenu name={label(p)} disabled={duplicating} onaction={(a) => act(p, a)} />
              </div></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

{#if details}<ProjectDetailsDialog project={details} onclose={() => details = null} />{/if}
{#if deleting}<ConfirmDeleteDialog id={deleting.id} name={label(deleting)} onclose={() => deleting = null} />{/if}

<style>
  .pl-tools { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
  .pl-search { position: relative; flex: 1 1 240px; max-width: 360px; }
  .pl-search :global(.pl-search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .pl-search .sh-input { padding-left: 36px; }
  .pl-filter, .pl-sort { width: auto; min-width: 150px; }
  .pl-view { display: inline-flex; border: 1px solid var(--sh-line-strong); border-radius: 8px; overflow: hidden; margin-left: auto; background: #fff; }
  .pl-view button { width: 38px; height: 36px; border: 0; background: none; color: var(--sh-muted); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
  .pl-view button + button { border-left: 1px solid var(--sh-line); }
  .pl-view button.on { background: #efede7; color: var(--sh-ink); }
  .pl-msg { margin: 0 0 12px; }
  .pl-loading { padding: 32px 0; text-align: center; }
  .pl-empty-btn { margin-top: 16px; }

  .pl-grid { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
  .pl-card { display: flex; flex-direction: column; overflow: visible; transition: box-shadow .15s, border-color .15s; }
  .pl-card:hover { border-color: var(--sh-line-strong); box-shadow: 0 6px 18px rgba(29,32,29,.08); }
  .pl-thumb { aspect-ratio: 16 / 10; background: #f1efe9; border-radius: var(--sh-radius) var(--sh-radius) 0 0; display: flex; align-items: center; justify-content: center;
    color: #c4beb0; overflow: hidden; border-bottom: 1px solid var(--sh-line); }
  .pl-thumb img { width: 100%; height: 100%; object-fit: contain; background: #fff; }
  .pl-info { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
  .pl-row1 { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; margin-right: -6px; }
  .pl-name { font-weight: 600; font-size: 14.5px; color: var(--sh-ink); text-decoration: none; line-height: 1.3; padding-top: 5px; word-break: break-word; }
  .pl-name:hover { text-decoration: underline; }
  .pl-customer { margin: -2px 0 0; font-size: 13px; color: var(--sh-ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pl-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .pl-type { font-size: 12.5px; color: var(--sh-muted); }
  .pl-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; padding-top: 8px; }
  .pl-when { font-size: 12.5px; }

  .pl-tablewrap { overflow-x: auto; }
  .pl-table { width: 100%; border-collapse: collapse; font-size: 14px; }
  .pl-table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); text-transform: uppercase; letter-spacing: .04em;
    padding: 11px 12px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; background: #faf9f6; }
  .pl-table td { padding: 10px 12px; border-bottom: 1px solid #efece5; vertical-align: middle; }
  .pl-table tr:last-child td { border-bottom: 0; }
  .pl-table tbody tr:hover { background: #fbfaf7; }
  .c-thumb { width: 64px; }
  .pl-mini { width: 52px; height: 38px; border-radius: 6px; border: 1px solid var(--sh-line); background: #f1efe9; display: flex; align-items: center; justify-content: center; overflow: hidden; color: #c4beb0; }
  .pl-mini img { width: 100%; height: 100%; object-fit: contain; background: #fff; }
  .c-when { white-space: nowrap; color: var(--sh-ink-2); }
  .c-actions { width: 1%; }
  .pl-actions { display: flex; gap: 4px; align-items: center; justify-content: flex-end; }
  .pl-status { border: 0; cursor: pointer; font-family: inherit; appearance: none; padding-right: 10px; }
  .pl-status::before { display: none; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  @media (max-width: 900px) { .c-type, .c-customer { display: none; } }
  @media (max-width: 600px) { .c-when { display: none; } .pl-view { margin-left: 0; } .pl-search { max-width: none; } }
</style>
