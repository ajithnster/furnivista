<script lang="ts">
  /** Walkthroughs: how the 3D walkthrough video and its realistic (AI) version are made, the AI video
   *  service's state today, and each project ready to open in 3D (where walkthroughs are recorded). */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { t, locale } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { shellProjects, refreshProjects } from '$lib/shell/projects';
  import { aiVideoEndpoint } from '$lib/shell/siteLinks';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';

  type VideoState = { enabled: boolean; pricePerSecond?: number; maxSeconds?: number; dailyLimit?: number; spentToday?: number };
  let video = $state<VideoState | null>(null);
  let videoError = $state(false);

  onMount(() => {
    void refreshProjects();
    const endpoint = aiVideoEndpoint();
    if (endpoint) fetch(`${endpoint}/`, { cache: 'no-store', credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(v => video = v).catch(() => videoError = true);
  });
  const usd = (n?: number) => typeof n === 'number' ? `$${n.toFixed(2)}` : '—';
  const open3d = (id: string) => `${base}/editor?id=${encodeURIComponent(id)}&view=3d`;
</script>

<svelte:head><title>{$t('shell.nav.walkthroughs')} · OfficeIn</title></svelte:head>

<AppShell active="walkthroughs" title={$t('shell.nav.walkthroughs')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.walkthroughs') }]}>
  <p class="sh-page-intro">{$t('shell.wt.intro')}</p>

  <div class="how">
    <article class="sh-card step">
      <span class="step-icon"><Icon name="play" size={22} /></span>
      <div><h2>{$t('shell.wt.native')}</h2><p>{$t('shell.wt.nativeText')}</p></div>
    </article>
    {#if aiVideoEndpoint()}
      <article class="sh-card step">
        <span class="step-icon"><Icon name="video" size={22} /></span>
        <div>
          <h2>{$t('shell.wt.ai')}</h2><p>{$t('shell.wt.aiText')}</p>
          {#if video}
            <p class="state">
              <span class="sh-badge {video.enabled ? 'completed' : 'draft'}">{video.enabled ? $t('shell.wt.available') : $t('shell.wt.off')}</span>
              {#if video.enabled && typeof video.dailyLimit === 'number'}
                <span class="sh-muted">{$t('shell.wt.spend', { spent: usd(video.spentToday), limit: usd(video.dailyLimit) })}</span>
              {/if}
            </p>
          {:else if videoError}<p class="state sh-muted">{$t('shell.wt.unknown')}</p>{/if}
        </div>
      </article>
    {/if}
  </div>

  <section class="sh-section">
    <div class="sh-section-head"><div><h2 class="sh-section-title">{$t('shell.wt.pick')}</h2><p class="sh-section-sub">{$t('shell.wt.pickSub')}</p></div></div>
    {#if $shellProjects.error}
      <p role="alert" class="sh-alert">{projectServiceMessage($shellProjects.error, $locale)}</p>
    {:else if !$shellProjects.loaded}
      <p role="status" class="sh-muted">{$t('library.loadingSaved')}</p>
    {:else if !$shellProjects.items.length}
      <div class="sh-card sh-empty"><span class="sh-empty-icon"><Icon name="folder" size={24} /></span><h3>{$t('library.empty')}</h3><p>{$t('shell.wt.noProjects')}</p></div>
    {:else}
      <ul class="plans">
        {#each $shellProjects.items as p (p.id)}
          <li class="sh-card plan">
            <span class="thumb">{#if p.thumbnail}<img src={p.thumbnail} alt="" loading="lazy" />{:else}<Icon name="template" size={28} />{/if}</span>
            <span class="plan-text"><span class="plan-name">{p.name || $t('library.untitled')}</span>{#if p.meta.customer}<span class="sh-muted">{p.meta.customer}</span>{/if}</span>
            <a class="sh-btn sh-btn-sm" href={open3d(p.id)}><Icon name="cube" size={15} />{$t('shell.wt.open3d')}</a>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</AppShell>

<style>
  .how { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
  .step { display: flex; gap: 16px; padding: 20px; }
  .step-icon { flex: none; width: 44px; height: 44px; border-radius: 10px; background: #2a302c; color: #dfe6d2; display: inline-flex; align-items: center; justify-content: center; }
  .step h2 { font-size: 16px; font-weight: 650; margin: 2px 0 6px; }
  .step p { font-size: 13.5px; color: var(--sh-ink-2); line-height: 1.55; margin: 0; }
  .state { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 12px !important; font-size: 13px; }
  .plans { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
  .plan { display: flex; align-items: center; gap: 12px; padding: 10px 12px; }
  .thumb { flex: none; width: 64px; height: 46px; border-radius: 6px; border: 1px solid var(--sh-line); background: #f1efe9; display: flex; align-items: center; justify-content: center; overflow: hidden; color: #c4beb0; }
  .thumb img { width: 100%; height: 100%; object-fit: contain; background: #fff; }
  .plan-text { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 13px; }
  .plan-name { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
