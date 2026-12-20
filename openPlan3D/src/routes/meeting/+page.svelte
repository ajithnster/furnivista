<script lang="ts">
  /** Meeting Room Planner and Room Composer: the site's own meeting room page (chairs filled onto a plan
   *  image; a room photo re-furnished, with AI furniture removal) shown inside the shell, unchanged. */
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { meetingPageUrl } from '$lib/shell/siteLinks';

  const view = $derived(page.url.searchParams.get('view') === 'photo' ? 'photo' : 'plan');
  const src = $derived(meetingPageUrl(view));
  const title = $derived(view === 'photo' ? $t('shell.meeting.composer') : $t('shell.meeting.planner'));
  function show(v: 'plan' | 'photo') { goto(`${base}/meeting${v === 'photo' ? '?view=photo' : ''}`, { replaceState: true }); }
</script>

<svelte:head><title>{title} · OfficeIn</title></svelte:head>

<AppShell active={null} {title} flush crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: title }]}>
  <div class="bar">
    <div class="seg" role="tablist" aria-label={$t('shell.meeting.views')}>
      <button type="button" role="tab" aria-selected={view === 'plan'} class:on={view === 'plan'} onclick={() => show('plan')}><Icon name="meeting" size={16} />{$t('shell.meeting.planner')}</button>
      <button type="button" role="tab" aria-selected={view === 'photo'} class:on={view === 'photo'} onclick={() => show('photo')}><Icon name="image" size={16} />{$t('shell.meeting.composer')}</button>
    </div>
    <p class="sh-muted hint">{view === 'photo' ? $t('shell.meeting.composerHelp') : $t('shell.meeting.plannerHelp')}</p>
  </div>
  {#if src}
    {#key src}<iframe {src} title={title} allow="fullscreen; clipboard-write"></iframe>{/key}
  {:else}
    <div class="sh-card sh-empty missing"><span class="sh-empty-icon"><Icon name="info" size={24} /></span><h3>{$t('shell.meeting.unavailable')}</h3><p>{$t('shell.meeting.unavailableHelp')}</p></div>
  {/if}
</AppShell>

<style>
  .bar { display: flex; align-items: center; gap: 16px; padding: 12px 24px; border-bottom: 1px solid var(--sh-line); background: #fff; flex-wrap: wrap; }
  .seg { display: inline-flex; border: 1px solid var(--sh-line-strong); border-radius: 8px; overflow: hidden; }
  .seg button { display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 14px; border: 0; background: #fff; font: 500 13.5px inherit; color: var(--sh-muted); cursor: pointer; }
  .seg button + button { border-left: 1px solid var(--sh-line); }
  .seg button.on { background: var(--sh-primary); color: #fff; }
  .hint { font-size: 13px; margin: 0; }
  iframe { flex: 1; width: 100%; min-height: calc(100vh - 64px - 59px); border: 0; display: block; background: #f5f1e9; }
  .missing { margin: 32px; }
</style>
