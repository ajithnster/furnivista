<script lang="ts">
  /** The OfficeIn dashboard: welcome, quick actions into the existing workflows, recent projects (real
   *  saved plans) and the templates this site has. */
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n';
  import AppShell from './AppShell.svelte';
  import Icon, { type IconName } from './Icon.svelte';
  import ProjectList from './ProjectList.svelte';
  import TemplateCard from '$lib/components/TemplateCard.svelte';
  import { houseTemplates } from '$lib/utils/houseTemplates';
  import { templateLabels } from '$lib/i18n/templateLabels';
  import { planImportEndpoint } from '$lib/services/planImageImport';
  import { PLAN_FILE_ACCEPT } from '$lib/services/planFileImport';
  import { shellProjects } from '$lib/shell/projects';
  import { openNewProject } from '$lib/shell/ui';
  import { meetingPageUrl } from '$lib/shell/siteLinks';
  import type { TranslationKey } from '$lib/i18n';

  let fileInput = $state<HTMLInputElement>();
  const canImport = planImportEndpoint() !== '';

  function onFile(e: Event) {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (file) openNewProject({ start: { kind: 'file', file } });
  }

  type Action = { icon: IconName; title: TranslationKey; text: TranslationKey; cta: TranslationKey; run: () => void; show: boolean };
  const actions: Action[] = [
    { icon: 'upload', title: 'shell.qa.import', text: 'shell.qa.importText', cta: 'shell.qa.importCta', run: () => fileInput?.click(), show: canImport },
    { icon: 'office', title: 'shell.qa.office', text: 'shell.qa.officeText', cta: 'shell.qa.officeCta', run: () => openNewProject({ type: 'open_plan' }), show: true },
    { icon: 'meeting', title: 'shell.qa.meeting', text: 'shell.qa.meetingText', cta: 'shell.qa.meetingCta',
      run: () => meetingPageUrl() ? goto(`${base}/meeting`) : openNewProject({ type: 'meeting_room' }), show: true },
    { icon: 'sparkles', title: 'shell.qa.ai', text: 'shell.qa.aiText', cta: 'shell.qa.aiCta', run: () => goto(`${base}/studio`), show: true },
  ];

  const counts = $derived({
    total: $shellProjects.items.length,
    active: $shellProjects.items.filter(p => p.meta.status === 'in_progress' || p.meta.status === 'in_review').length,
    completed: $shellProjects.items.filter(p => p.meta.status === 'completed').length,
  });

  const tplName = (i: number) => { const l = templateLabels[houseTemplates[i].name]; return l ? $t(l.name) : houseTemplates[i].name; };
  const tplText = (i: number) => { const l = templateLabels[houseTemplates[i].name]; return l ? $t(l.description) : houseTemplates[i].description; };
</script>

<svelte:head><title>{$t('shell.nav.dashboard')} · OfficeIn</title></svelte:head>

<AppShell active="dashboard" title={$t('shell.nav.dashboard')}>
  <section class="welcome sh-card">
    <div class="welcome-text">
      <h2>{$t('shell.welcome')}</h2>
      <p>{$t('shell.welcomeSub')}</p>
      <div class="welcome-actions">
        <button type="button" class="sh-btn sh-btn-primary" onclick={() => openNewProject()}><Icon name="plus" size={17} />{$t('shell.newProject')}</button>
        <a class="sh-btn" href="{base}/projects"><Icon name="folder" size={17} />{$t('shell.viewProjects')}</a>
      </div>
    </div>
    {#if $shellProjects.loaded && counts.total}
      <dl class="stats">
        <div><dt>{$t('shell.stats.total')}</dt><dd>{counts.total}</dd></div>
        <div><dt>{$t('shell.stats.active')}</dt><dd>{counts.active}</dd></div>
        <div><dt>{$t('shell.stats.completed')}</dt><dd>{counts.completed}</dd></div>
      </dl>
    {/if}
  </section>

  <section class="sh-section" aria-labelledby="qa-title">
    <div class="sh-section-head"><h2 id="qa-title" class="sh-section-title">{$t('shell.quickActions')}</h2></div>
    <input bind:this={fileInput} type="file" accept={PLAN_FILE_ACCEPT} hidden onchange={onFile} />
    <div class="qa-grid">
      {#each actions.filter(a => a.show) as a (a.title)}
        <button type="button" class="sh-card qa" onclick={a.run}>
          <span class="qa-icon"><Icon name={a.icon} size={22} /></span>
          <span class="qa-title">{$t(a.title)}</span>
          <span class="qa-text">{$t(a.text)}</span>
          <span class="qa-cta">{$t(a.cta)}<Icon name="arrowRight" size={15} /></span>
        </button>
      {/each}
    </div>
  </section>

  <section class="sh-section" aria-labelledby="recent-title">
    <div class="sh-section-head">
      <div>
        <h2 id="recent-title" class="sh-section-title">{$t('shell.recentProjects')}</h2>
        <p class="sh-section-sub">{$t('shell.recentSub')}</p>
      </div>
      <a class="sh-btn sh-btn-sm" href="{base}/projects">{$t('shell.viewAll')}<Icon name="arrowRight" size={15} /></a>
    </div>
    <ProjectList limit={6} compact />
  </section>

  {#if houseTemplates.length}
    <section class="sh-section" aria-labelledby="tpl-title">
      <div class="sh-section-head">
        <div>
          <h2 id="tpl-title" class="sh-section-title">{$t('shell.templates')}</h2>
          <p class="sh-section-sub">{$t('shell.templatesSub')}</p>
        </div>
      </div>
      <div class="tpl-grid">
        {#each houseTemplates as tpl, i (tpl.name)}
          <TemplateCard stacked name={tplName(i)} description={tplText(i)} area={tpl.area} create={tpl.create}
            onclick={() => openNewProject({ start: { kind: 'template', index: i } })} />
        {/each}
      </div>
    </section>
  {/if}
</AppShell>

<style>
  .welcome { display: flex; justify-content: space-between; align-items: center; gap: 24px; padding: 28px 30px; flex-wrap: wrap;
    border-left: 4px solid var(--sh-accent); }
  .welcome h2 { font-size: 26px; font-weight: 700; letter-spacing: -.02em; margin: 0; }
  .welcome p { font-size: 15px; color: var(--sh-ink-2); margin: 6px 0 0; }
  .welcome-actions { display: flex; gap: 10px; margin-top: 18px; flex-wrap: wrap; }
  .stats { display: flex; gap: 10px; margin: 0; }
  .stats div { min-width: 104px; padding: 12px 16px; border: 1px solid var(--sh-line); border-radius: 10px; background: #faf9f6; }
  .stats dt { font-size: 12px; color: var(--sh-muted); font-weight: 600; }
  .stats dd { margin: 2px 0 0; font-size: 24px; font-weight: 700; letter-spacing: -.02em; }

  .qa-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); }
  .qa { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 18px; text-align: left; cursor: pointer;
    font: inherit; color: inherit; transition: border-color .15s, box-shadow .15s, transform .15s; }
  .qa:hover { border-color: var(--sh-line-strong); box-shadow: 0 8px 22px rgba(29,32,29,.09); }
  .qa:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .qa-icon { width: 42px; height: 42px; border-radius: 10px; background: var(--sh-accent-soft); color: #4a5f26; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 6px; }
  .qa-title { font-size: 15px; font-weight: 650; }
  .qa-text { font-size: 13.5px; color: var(--sh-muted); line-height: 1.45; flex: 1; }
  .qa-cta { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 600; margin-top: 8px; color: var(--sh-ink); }

  .tpl-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
  @media (max-width: 600px) {
    .welcome { padding: 20px; }
    .welcome h2 { font-size: 22px; }
    .stats { width: 100%; }
    .stats div { flex: 1; min-width: 0; padding: 10px 12px; }
  }
</style>
