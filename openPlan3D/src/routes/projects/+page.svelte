<script lang="ts">
  /** My Projects: every saved plan, with search (also from the top bar: ?q=), sorting, a status filter and
   *  the library's own backup, restore and package import. */
  import { page } from '$app/state';
  import { t } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import ProjectList from '$lib/components/shell/ProjectList.svelte';
  import LibraryRestoreDialog from '$lib/components/LibraryRestoreDialog.svelte';
  import ProjectPackageDialog from '$lib/components/ProjectPackageDialog.svelte';
  import { downloadLibraryBackup, projectsEndpoint, storageErrorMessage } from '$lib/services/datastore';
  import { refreshProjects } from '$lib/shell/projects';

  let query = $state(page.url.searchParams.get('q') ?? '');
  $effect(() => { query = page.url.searchParams.get('q') ?? ''; });
  let restoreOpen = $state(false);
  let packageOpen = $state(false);
  let error = $state<string | null>(null);

  async function backup() {
    try { await downloadLibraryBackup(); error = null; } catch (e) { error = storageErrorMessage(e); }
  }
</script>

<svelte:head><title>{$t('shell.nav.projects')} · OfficeIn</title></svelte:head>

<AppShell active="projects" title={$t('shell.nav.projects')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.projects') }]}>
  <div class="head">
    <p class="sh-page-intro">{$t(projectsEndpoint() ? 'library.server' : 'library.local')}</p>
    <div class="tools">
      {#if !projectsEndpoint()}<button type="button" class="sh-btn sh-btn-sm" onclick={backup}><Icon name="database" size={15} />{$t('library.backup')}</button>{/if}
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => restoreOpen = true}><Icon name="upload" size={15} />{$t('library.restore')}</button>
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => packageOpen = true}><Icon name="cube" size={15} />{$t('library.package')}</button>
    </div>
  </div>
  {#if error}<p role="alert" class="sh-alert err">{error}</p>{/if}
  <ProjectList bind:query />
</AppShell>

{#if restoreOpen}<LibraryRestoreDialog file={null} onclose={() => restoreOpen = false} onrestored={() => refreshProjects()} />{/if}
{#if packageOpen}<ProjectPackageDialog onclose={() => packageOpen = false} onimported={() => refreshProjects()} />{/if}

<style>
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
  .tools { display: flex; gap: 8px; flex-wrap: wrap; }
  .err { margin-bottom: 14px; }
</style>
