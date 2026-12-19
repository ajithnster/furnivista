<script lang="ts">
  /** AI Design Studio: the site's AI tools in one place, each opening the existing workflow (no AI logic
   *  here): workstation generation (the aigen chat, with Add to products), the workstation designer, AI
   *  re-furnishing of a room photo, reading a floor plan, and the realistic walkthrough. */
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t, type TranslationKey } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon, { type IconName } from '$lib/components/shell/Icon.svelte';
  import WorkstationAiDialog from '$lib/components/sidebar/WorkstationAiDialog.svelte';
  import { workstationAiUrl } from '$lib/workstation/aiWorkstations';
  import { planImportEndpoint } from '$lib/services/planImageImport';
  import { PLAN_FILE_ACCEPT } from '$lib/services/planFileImport';
  import { meetingPageUrl, aiVideoEndpoint } from '$lib/shell/siteLinks';
  import { openNewProject } from '$lib/shell/ui';

  let aiOpen = $state(false);
  let fileInput = $state<HTMLInputElement>();
  function onFile(e: Event) {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (file) openNewProject({ start: { kind: 'file', file } });
  }

  type Tool = { icon: IconName; title: TranslationKey; text: TranslationKey; cta: TranslationKey; run: () => void; show: boolean; badge?: TranslationKey };
  const tools: Tool[] = [
    { icon: 'sparkles', title: 'shell.studio.ws', text: 'shell.studio.wsText', cta: 'shell.studio.wsCta', run: () => aiOpen = true, show: !!workstationAiUrl(), badge: 'shell.studio.ai' },
    { icon: 'image', title: 'shell.studio.refurnish', text: 'shell.studio.refurnishText', cta: 'shell.studio.refurnishCta', run: () => goto(`${base}/meeting?view=photo`), show: !!meetingPageUrl(), badge: 'shell.studio.ai' },
    { icon: 'upload', title: 'shell.studio.plan', text: 'shell.studio.planText', cta: 'shell.studio.planCta', run: () => fileInput?.click(), show: planImportEndpoint() !== '', badge: 'shell.studio.ai' },
    { icon: 'video', title: 'shell.studio.video', text: 'shell.studio.videoText', cta: 'shell.studio.videoCta', run: () => goto(`${base}/walkthroughs`), show: !!aiVideoEndpoint(), badge: 'shell.studio.ai' },
    { icon: 'workstation', title: 'shell.studio.designer', text: 'shell.studio.designerText', cta: 'shell.studio.designerCta', run: () => goto(`${base}/designer`), show: true },
  ];
</script>

<svelte:head><title>{$t('shell.nav.studio')} · OfficeIn</title></svelte:head>

<AppShell active="studio" title={$t('shell.nav.studio')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.studio') }]}>
  <p class="sh-page-intro">{$t('shell.studio.intro')}</p>
  <input bind:this={fileInput} type="file" accept={PLAN_FILE_ACCEPT} hidden onchange={onFile} />
  <div class="tools">
    {#each tools.filter(x => x.show) as tool (tool.title)}
      <article class="sh-card tool">
        <div class="tool-top">
          <span class="tool-icon"><Icon name={tool.icon} size={22} /></span>
          {#if tool.badge}<span class="tool-badge">{$t(tool.badge)}</span>{/if}
        </div>
        <h2>{$t(tool.title)}</h2>
        <p>{$t(tool.text)}</p>
        <button type="button" class="sh-btn tool-btn" onclick={tool.run}>{$t(tool.cta)}<Icon name="arrowRight" size={15} /></button>
      </article>
    {/each}
  </div>
  <p class="sh-note foot"><Icon name="info" size={15} /> {$t('shell.studio.costNote')}</p>
</AppShell>

{#if aiOpen}<WorkstationAiDialog onclose={() => aiOpen = false} />{/if}

<style>
  .tools { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
  .tool { display: flex; flex-direction: column; padding: 20px; }
  .tool-top { display: flex; justify-content: space-between; align-items: flex-start; }
  .tool-icon { width: 44px; height: 44px; border-radius: 10px; background: #2a302c; color: #dfe6d2; display: inline-flex; align-items: center; justify-content: center; }
  .tool-badge { font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: #4a5f26; background: var(--sh-accent-soft); padding: 3px 8px; border-radius: 999px; }
  .tool h2 { font-size: 16px; font-weight: 650; margin: 14px 0 6px; }
  .tool p { font-size: 13.5px; color: var(--sh-muted); line-height: 1.5; margin: 0 0 16px; flex: 1; }
  .tool-btn { align-self: flex-start; }
  .foot { display: flex; gap: 8px; align-items: flex-start; margin-top: 24px; }
</style>
