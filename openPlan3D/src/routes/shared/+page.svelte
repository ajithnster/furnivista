<script lang="ts">
  /** Shared with Me: what sharing means on this site today. Projects saved on the server are shared by
   *  everyone who signs in (one team login), and a plan can be sent as a view-only 3D page or a project
   *  package. Sharing with named people is not part of the site yet, so nothing is listed as such. */
  import { base } from '$app/paths';
  import { t } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { projectsEndpoint } from '$lib/services/datastore';
</script>

<svelte:head><title>{$t('shell.nav.shared')} · OfficeIn</title></svelte:head>

<AppShell active="shared" title={$t('shell.nav.shared')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.shared') }]}>
  <div class="sh-card sh-empty">
    <span class="sh-empty-icon"><Icon name="users" size={24} /></span>
    <h3>{$t('shell.shared.empty')}</h3>
    <p>{projectsEndpoint() ? $t('shell.shared.team') : $t('shell.shared.local')}</p>
    {#if projectsEndpoint()}<a class="sh-btn sh-btn-primary go" href="{base}/projects"><Icon name="folder" size={16} />{$t('shell.shared.teamProjects')}</a>{/if}
  </div>

  <section class="sh-section">
    <div class="sh-section-head"><h2 class="sh-section-title">{$t('shell.shared.how')}</h2></div>
    <div class="ways">
      <article class="sh-card way"><span class="way-icon"><Icon name="cube" size={20} /></span>
        <div><h3>{$t('shell.shared.view3d')}</h3><p>{$t('shell.shared.view3dText')}</p></div></article>
      <article class="sh-card way"><span class="way-icon"><Icon name="folder" size={20} /></span>
        <div><h3>{$t('shell.shared.package')}</h3><p>{$t('shell.shared.packageText')}</p></div></article>
      <article class="sh-card way"><span class="way-icon"><Icon name="external" size={20} /></span>
        <div><h3>{$t('shell.shared.quote')}</h3><p>{$t('shell.shared.quoteText')}</p></div></article>
    </div>
  </section>
</AppShell>

<style>
  .go { margin-top: 18px; }
  .ways { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
  .way { display: flex; gap: 14px; padding: 18px; }
  .way-icon { flex: none; width: 38px; height: 38px; border-radius: 9px; background: #f0eee8; color: var(--sh-ink-2); display: inline-flex; align-items: center; justify-content: center; }
  .way h3 { font-size: 15px; font-weight: 650; margin: 2px 0 4px; }
  .way p { font-size: 13.5px; color: var(--sh-ink-2); line-height: 1.5; margin: 0; }
</style>
