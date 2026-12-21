<script lang="ts" module>
  export type NavKey = 'dashboard' | 'projects' | 'library' | 'parts' | 'configurations' | 'costing' | 'studio' | 'walkthroughs' | 'shared' | 'settings';
</script>

<script lang="ts">
  /** The OfficeIn application shell: a sidebar (collapsible; a drawer on phones), a top bar with the page
   *  title, breadcrumb, search, notifications, the signed-in user and New Project, around every page but
   *  the 2D/3D editor (which keeps the full screen). */
  import './shell.css';
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n';
  import Icon, { type IconName } from './Icon.svelte';
  import NewProjectDialog from './NewProjectDialog.svelte';
  import { newProjectRequest, openNewProject } from '$lib/shell/ui';
  import { shellProjects, refreshProjects } from '$lib/shell/projects';
  import { signedInUser, logOut, siteRoot } from '$lib/shell/siteLinks';
  import type { TranslationKey } from '$lib/i18n';

  let { active, title, crumbs = [], flush = false, children }: {
    active: NavKey | null; title: string; crumbs?: { label: string; href?: string }[]; flush?: boolean; children: Snippet;
  } = $props();

  const NAV: { key: NavKey; href: string; icon: IconName; label: TranslationKey }[] = [
    { key: 'dashboard', href: '/', icon: 'dashboard', label: 'shell.nav.dashboard' },
    { key: 'projects', href: '/projects', icon: 'folder', label: 'shell.nav.projects' },
    { key: 'library', href: '/library', icon: 'chair', label: 'shell.nav.library' },
    { key: 'parts', href: '/parts', icon: 'cube', label: 'shell.nav.parts' },
    { key: 'configurations', href: '/configurations', icon: 'clipboard', label: 'shell.nav.configurations' },
    { key: 'costing', href: '/costing', icon: 'calculator', label: 'shell.nav.costing' },
    { key: 'studio', href: '/studio', icon: 'sparkles', label: 'shell.nav.studio' },
    { key: 'walkthroughs', href: '/walkthroughs', icon: 'play', label: 'shell.nav.walkthroughs' },
    { key: 'shared', href: '/shared', icon: 'users', label: 'shell.nav.shared' },
  ];
  const href = (path: string) => `${base}${path === '/' ? '/' : path}`;

  // Sidebar: expanded or collapsed (remembered), a drawer below 768 px.
  const SIDEBAR_KEY = 'officein.sidebar';
  let collapsed = $state(false);
  let drawer = $state(false);
  onMount(() => {
    const saved = localStorage.getItem(SIDEBAR_KEY);
    collapsed = saved ? saved === 'collapsed' : window.innerWidth < 1100;
  });
  function toggleCollapsed() {
    collapsed = !collapsed;
    try { localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded'); } catch { /* fine */ }
  }

  // Signed-in user (the site's login).
  let user = $state<string | null>(null);
  onMount(() => { void signedInUser().then(u => user = u); });

  // Popovers: search results, notifications, user menu. One open at a time; outside click closes.
  let open = $state<'search' | 'bell' | 'user' | null>(null);
  function onWindowClick(e: MouseEvent) {
    if (!(e.target as HTMLElement).closest?.('[data-pop]')) open = null;
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { open = null; drawer = false; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInput?.focus(); }
  }

  // Search: projects (name, customer) and pages; Enter shows every match in My Projects.
  let query = $state('');
  let searchInput = $state<HTMLInputElement>();
  const q = $derived(query.trim().toLowerCase());
  const projectHits = $derived(q ? $shellProjects.items.filter(p =>
    p.name.toLowerCase().includes(q) || p.meta.customer.toLowerCase().includes(q)).slice(0, 6) : []);
  const pageHits = $derived(q ? [...NAV, { key: 'settings' as NavKey, href: '/settings', icon: 'settings' as IconName, label: 'shell.nav.settings' as TranslationKey }]
    .filter(n => $t(n.label).toLowerCase().includes(q)) : []);
  function onSearchFocus() {
    open = 'search';
    if (!$shellProjects.loaded) void refreshProjects();
  }
  function submitSearch(e: Event) {
    e.preventDefault();
    open = null;
    goto(`${base}/projects${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`);
  }
  const editorHref = (id: string) => `${base}/editor?id=${encodeURIComponent(id)}`;
</script>

<svelte:window onclick={onWindowClick} onkeydown={onKey} />

<div class="sh-root shell" class:collapsed class:drawer>
  <aside class="side" aria-label={$t('shell.nav.label')}>
    <div class="brand">
      <a href={href('/')} class="brand-link" title="OfficeIn">
        <span class="logo" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="7" fill="#657c3e"/><path d="M8 8h5v12H8zM15 8h5v5h-5zM15 15h5v5h-5z" fill="#fff"/></svg>
        </span>
        <span class="brand-text"><span class="brand-name">OfficeIn</span><span class="brand-sub">{$t('shell.tagline')}</span></span>
      </a>
      <button class="drawer-close" type="button" onclick={() => drawer = false} aria-label={$t('shell.closeMenu')}><Icon name="close" /></button>
    </div>
    <nav class="nav">
      <ul>
        {#each NAV as item (item.key)}
          <li><a href={href(item.href)} class="nav-item" class:active={active === item.key} aria-current={active === item.key ? 'page' : undefined}
            title={collapsed ? $t(item.label) : undefined} onclick={() => drawer = false}>
            <Icon name={item.icon} size={19} /><span class="nav-label">{$t(item.label)}</span></a></li>
        {/each}
      </ul>
      <ul class="nav-bottom">
        <li><a href={href('/settings')} class="nav-item" class:active={active === 'settings'} aria-current={active === 'settings' ? 'page' : undefined}
          title={collapsed ? $t('shell.nav.settings') : undefined} onclick={() => drawer = false}>
          <Icon name="settings" size={19} /><span class="nav-label">{$t('shell.nav.settings')}</span></a></li>
        <li class="collapse-row"><button type="button" class="nav-item collapse-btn" onclick={toggleCollapsed}
          aria-label={$t(collapsed ? 'shell.expand' : 'shell.collapse')} title={$t(collapsed ? 'shell.expand' : 'shell.collapse')}>
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={19} /><span class="nav-label">{$t('shell.collapse')}</span></button></li>
      </ul>
    </nav>
  </aside>
  {#if drawer}<button class="scrim" type="button" aria-label={$t('shell.closeMenu')} onclick={() => drawer = false}></button>{/if}

  <div class="main">
    <header class="top">
      <button type="button" class="sh-btn sh-btn-ghost sh-btn-icon menu-btn" onclick={() => drawer = true} aria-label={$t('shell.openMenu')}><Icon name="menu" /></button>
      <div class="titles">
        {#if crumbs.length}
          <nav aria-label={$t('shell.breadcrumb')} class="crumbs"><ol>
            {#each crumbs as c, i (i)}
              <li>{#if c.href}<a href={href(c.href)}>{c.label}</a>{:else}<span>{c.label}</span>{/if}</li>
            {/each}
          </ol></nav>
        {/if}
        <h1 class="title">{title}</h1>
      </div>

      <form class="search" data-pop role="search" onsubmit={submitSearch}>
        <Icon name="search" size={16} class="search-icon" />
        <input bind:this={searchInput} bind:value={query} onfocus={onSearchFocus} type="search" class="search-input"
          placeholder={$t('shell.searchPlaceholder')} aria-label={$t('shell.search')} autocomplete="off" />
        {#if open === 'search' && q}
          <div class="pop search-pop" role="listbox" aria-label={$t('shell.searchResults')}>
            {#if projectHits.length}
              <p class="pop-head">{$t('shell.nav.projects')}</p>
              {#each projectHits as p (p.id)}
                <a class="pop-row" href={editorHref(p.id)} onclick={() => open = null}>
                  <Icon name="folder" size={16} /><span class="pop-main">{p.name || $t('library.untitled')}</span>
                  {#if p.meta.customer}<span class="pop-side">{p.meta.customer}</span>{/if}
                </a>
              {/each}
            {/if}
            {#if pageHits.length}
              <p class="pop-head">{$t('shell.pages')}</p>
              {#each pageHits as n (n.key)}
                <a class="pop-row" href={href(n.href)} onclick={() => open = null}><Icon name={n.icon} size={16} /><span class="pop-main">{$t(n.label)}</span></a>
              {/each}
            {/if}
            {#if !projectHits.length && !pageHits.length}
              <p class="pop-empty">{$shellProjects.loading ? $t('library.loading') : $t('shell.noResults', { query: query.trim() })}</p>
            {/if}
            <button type="submit" class="pop-row pop-all"><Icon name="search" size={16} /><span class="pop-main">{$t('shell.searchAll', { query: query.trim() })}</span></button>
          </div>
        {/if}
      </form>

      <div class="top-actions">
        <div class="pop-wrap" data-pop>
          <button type="button" class="sh-btn sh-btn-ghost sh-btn-icon" aria-label={$t('shell.notifications')} aria-expanded={open === 'bell'}
            onclick={() => open = open === 'bell' ? null : 'bell'}><Icon name="bell" /></button>
          {#if open === 'bell'}
            <div class="pop pop-right bell-pop" role="dialog" aria-label={$t('shell.notifications')}>
              <p class="pop-title">{$t('shell.notifications')}</p>
              <div class="bell-empty"><Icon name="bell" size={22} /><p>{$t('shell.noNotifications')}</p></div>
            </div>
          {/if}
        </div>

        <div class="pop-wrap" data-pop>
          <button type="button" class="user-btn" aria-label={$t('shell.account')} aria-expanded={open === 'user'}
            onclick={() => open = open === 'user' ? null : 'user'}>
            <span class="avatar" aria-hidden="true">{#if user}{user.slice(0, 1).toUpperCase()}{:else}<Icon name="user" size={16} />{/if}</span>
            <span class="user-name">{user ?? $t('shell.account')}</span>
            <Icon name="chevronDown" size={14} />
          </button>
          {#if open === 'user'}
            <div class="pop pop-right user-pop" role="menu">
              {#if user}<p class="pop-title">{$t('shell.signedInAs')}<br /><strong>{user}</strong></p>{/if}
              <a class="pop-row" role="menuitem" href={href('/settings')} onclick={() => open = null}><Icon name="settings" size={16} /><span class="pop-main">{$t('shell.nav.settings')}</span></a>
              {#if siteRoot()}
                <button type="button" class="pop-row" role="menuitem" onclick={logOut}><Icon name="logout" size={16} /><span class="pop-main">{$t('shell.logOut')}</span></button>
              {/if}
            </div>
          {/if}
        </div>

        <button type="button" class="sh-btn sh-btn-primary new-btn" onclick={() => openNewProject()}>
          <Icon name="plus" size={17} /><span class="new-label">{$t('shell.newProject')}</span>
        </button>
      </div>
    </header>

    <main class="content" class:flush>{@render children()}</main>
  </div>

  {#if $newProjectRequest}<NewProjectDialog prefill={$newProjectRequest} onclose={() => newProjectRequest.set(null)} />{/if}
</div>

<style>
  .shell { display: flex; min-height: 100vh; background: var(--sh-bg); }

  /* Sidebar */
  .side { position: sticky; top: 0; height: 100vh; width: 248px; flex: none; background: var(--sh-nav); color: var(--sh-nav-ink);
    display: flex; flex-direction: column; transition: width .18s ease; z-index: 40; }
  .collapsed .side { width: 68px; }
  .brand { display: flex; align-items: center; justify-content: space-between; height: 64px; padding: 0 16px; border-bottom: 1px solid rgba(255,255,255,.07); }
  .brand-link { display: flex; align-items: center; gap: 11px; color: var(--sh-nav-ink-strong); text-decoration: none; min-width: 0; }
  .logo { flex: none; display: flex; }
  .brand-text { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; }
  .brand-name { font-size: 17px; font-weight: 700; letter-spacing: -.01em; }
  .brand-sub { font-size: 11.5px; color: #98a093; white-space: nowrap; }
  .collapsed .brand-text { display: none; }
  .collapsed .brand { padding: 0 20px; }
  .drawer-close { display: none; background: none; border: 0; color: var(--sh-nav-ink); cursor: pointer; padding: 6px; }
  .nav { flex: 1; display: flex; flex-direction: column; justify-content: space-between; padding: 12px 10px; overflow-y: auto; }
  .nav ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  .nav-item { display: flex; align-items: center; gap: 12px; height: 40px; padding: 0 12px; border-radius: 8px; color: var(--sh-nav-ink);
    text-decoration: none; font-size: 14px; font-weight: 500; white-space: nowrap; width: 100%; background: none; border: 0; cursor: pointer; font-family: inherit; }
  .nav-item:hover { background: rgba(255,255,255,.06); color: var(--sh-nav-ink-strong); }
  .nav-item.active { background: rgba(255,255,255,.1); color: var(--sh-nav-ink-strong); box-shadow: inset 3px 0 0 #9cb36a; }
  .nav-item:focus-visible { outline: 2px solid #9cb36a; outline-offset: -2px; }
  .collapsed .nav-label { display: none; }
  .collapsed .nav-item { justify-content: center; padding: 0; }
  .nav-bottom { border-top: 1px solid rgba(255,255,255,.07); padding-top: 10px !important; }
  .collapse-btn { color: #8e958a; }

  /* Main column */
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .top { position: sticky; top: 0; z-index: 30; height: 64px; display: flex; align-items: center; gap: 16px; padding: 0 24px;
    background: rgba(255,255,255,.92); backdrop-filter: saturate(1.4) blur(8px); border-bottom: 1px solid var(--sh-line); }
  .menu-btn { display: none; }
  .titles { min-width: 0; flex: 0 1 auto; }
  .crumbs ol { list-style: none; display: flex; gap: 6px; margin: 0 0 1px; padding: 0; font-size: 12px; color: var(--sh-muted); }
  .crumbs li + li::before { content: '/'; margin-right: 6px; color: #b5b0a4; }
  .crumbs a { color: var(--sh-muted); text-decoration: none; }
  .crumbs a:hover { color: var(--sh-ink); text-decoration: underline; }
  .title { font-size: 18px; font-weight: 650; letter-spacing: -.01em; margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .search { position: relative; flex: 1; max-width: 420px; margin-left: auto; }
  .search :global(.search-icon) { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--sh-muted); pointer-events: none; }
  .search-input { width: 100%; height: 38px; border: 1px solid var(--sh-line); border-radius: 8px; background: #f8f7f3; padding: 0 12px 0 36px; font: 14px inherit; color: var(--sh-ink); }
  .search-input:focus { outline: 2px solid var(--sh-accent); outline-offset: 1px; background: #fff; }
  .top-actions { display: flex; align-items: center; gap: 6px; }

  .pop-wrap { position: relative; }
  .pop { position: absolute; top: calc(100% + 6px); left: 0; right: 0; background: #fff; border: 1px solid var(--sh-line); border-radius: 10px;
    box-shadow: var(--sh-shadow-lg); padding: 6px; z-index: 50; }
  .pop-right { left: auto; right: 0; width: 260px; }
  .search-pop { min-width: 320px; }
  .pop-head { font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--sh-muted); margin: 8px 8px 4px; }
  .pop-title { font-size: 13px; color: var(--sh-muted); margin: 6px 8px 8px; line-height: 1.4; }
  .pop-title strong { color: var(--sh-ink); }
  .pop-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px; border-radius: 7px; color: var(--sh-ink); text-decoration: none;
    font: 14px inherit; background: none; border: 0; cursor: pointer; text-align: left; }
  .pop-row:hover, .pop-row:focus-visible { background: #f3f1ec; outline: none; }
  .pop-main { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pop-side { font-size: 12px; color: var(--sh-muted); }
  .pop-all { border-top: 1px solid var(--sh-line); border-radius: 0 0 7px 7px; margin-top: 4px; color: var(--sh-ink-2); }
  .pop-empty { font-size: 13px; color: var(--sh-muted); margin: 10px 8px; }
  .bell-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 18px 10px 20px; color: var(--sh-muted); text-align: center; }
  .bell-empty p { margin: 0; font-size: 13px; line-height: 1.45; }

  .user-btn { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 8px 0 4px; border-radius: 8px; border: 1px solid transparent;
    background: none; cursor: pointer; color: var(--sh-ink); font: 500 14px inherit; }
  .user-btn:hover { background: rgba(29,32,29,.05); }
  .avatar { width: 30px; height: 30px; border-radius: 50%; background: #3b423d; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700; }
  .user-name { max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .new-btn { margin-left: 6px; }

  .content { flex: 1; padding: 28px 32px 48px; width: 100%; max-width: 1360px; margin: 0 auto; }
  .content.flush { padding: 0; max-width: none; display: flex; flex-direction: column; }

  .scrim { display: none; }

  /* Tablet: tighter top bar */
  @media (max-width: 1100px) {
    .user-name { display: none; }
    .content { padding: 24px 24px 40px; }
  }
  /* Phones: the sidebar becomes a drawer */
  @media (max-width: 767px) {
    .side { position: fixed; left: 0; top: 0; bottom: 0; width: 272px !important; transform: translateX(-100%); transition: transform .2s ease; }
    .drawer .side { transform: none; box-shadow: var(--sh-shadow-lg); }
    .collapsed .brand-text, .collapsed .nav-label { display: initial; }
    .collapsed .brand-text { display: flex; }
    .collapsed .nav-item { justify-content: flex-start; padding: 0 12px; }
    .drawer-close { display: inline-flex; }
    .collapse-row { display: none; }
    .scrim { display: block; position: fixed; inset: 0; background: rgba(20,22,20,.4); border: 0; z-index: 35; }
    .menu-btn { display: inline-flex; margin-left: -8px; }
    .top { padding: 0 14px; gap: 8px; }
    .crumbs { display: none; }
    .title { font-size: 16px; }
    .search { max-width: none; }
    .search-input::placeholder { color: transparent; }
    .search-pop { position: fixed; left: 12px; right: 12px; top: 58px; min-width: 0; }
    .new-label { display: none; }
    .new-btn { width: 38px; padding: 0; margin-left: 0; }
    .content { padding: 18px 14px 32px; }
  }
</style>
