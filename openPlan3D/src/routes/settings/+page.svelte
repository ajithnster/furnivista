<script lang="ts">
  /** Settings: the account (the site's login), language, the editor's theme, the default AI model for
   *  workstation generation, and the project library's backup, restore and package import. */
  import { onMount } from 'svelte';
  import { t, locale, type Locale } from '$lib/i18n';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import Icon from '$lib/components/shell/Icon.svelte';
  import LibraryRestoreDialog from '$lib/components/LibraryRestoreDialog.svelte';
  import ProjectPackageDialog from '$lib/components/ProjectPackageDialog.svelte';
  import { themePreference, type ThemePreference } from '$lib/stores/theme';
  import { downloadLibraryBackup, projectsEndpoint, storageErrorMessage } from '$lib/services/datastore';
  import { workstationAiUrl } from '$lib/workstation/aiWorkstations';
  import { signedInUser, logOut, siteRoot } from '$lib/shell/siteLinks';
  import { refreshProjects } from '$lib/shell/projects';

  let user = $state<string | null>(null);
  // The workstation AI chat (same site) starts new designs on the model saved under this key.
  const AI_MODEL_KEY = 'ws-model';
  let aiModel = $state('claude-opus-5-5');
  let saved = $state<string | null>(null);
  let restoreOpen = $state(false);
  let packageOpen = $state(false);
  let error = $state<string | null>(null);

  onMount(() => {
    void signedInUser().then(u => user = u);
    aiModel = localStorage.getItem(AI_MODEL_KEY) ?? 'claude-opus-5-5';
  });

  function flash(what: string) { saved = what; setTimeout(() => { if (saved === what) saved = null; }, 2000); }
  function setLanguage(v: string) { locale.set(v as Locale); flash('language'); }
  function setTheme(v: string) { themePreference.set(v as ThemePreference); flash('theme'); }
  function setAiModel(v: string) {
    aiModel = v;
    try { localStorage.setItem(AI_MODEL_KEY, v); flash('ai'); } catch { /* storage off: nothing to keep */ }
  }
  async function backup() { try { await downloadLibraryBackup(); error = null; } catch (e) { error = storageErrorMessage(e); } }
</script>

<svelte:head><title>{$t('shell.nav.settings')} · OfficeIn</title></svelte:head>

<AppShell active="settings" title={$t('shell.nav.settings')} crumbs={[{ label: $t('shell.nav.dashboard'), href: '/' }, { label: $t('shell.nav.settings') }]}>
  <div class="cols">
    <section class="sh-card block">
      <h2><Icon name="user" size={18} />{$t('shell.set.account')}</h2>
      {#if user}
        <p class="row"><span class="k">{$t('shell.signedInAs')}</span><strong>{user}</strong></p>
        <p class="sh-muted help">{$t('shell.set.accountHelp')}</p>
        <button type="button" class="sh-btn sh-btn-sm" onclick={logOut}><Icon name="logout" size={15} />{$t('shell.logOut')}</button>
      {:else}
        <p class="sh-muted help">{siteRoot() ? $t('shell.set.noUser') : $t('shell.set.noLogin')}</p>
      {/if}
    </section>

    <section class="sh-card block">
      <h2><Icon name="globe" size={18} />{$t('shell.set.preferences')}</h2>
      <label class="sh-label" for="set-lang">{$t('shell.set.language')}</label>
      <select id="set-lang" class="sh-select" value={$locale} onchange={(e) => setLanguage(e.currentTarget.value)}>
        <option value="en">English</option>
        <option value="pt">Português</option>
      </select>
      {#if saved === 'language'}<p class="ok" role="status">{$t('shell.set.saved')}</p>{/if}

      <label class="sh-label gap" for="set-theme">{$t('shell.set.theme')}</label>
      <select id="set-theme" class="sh-select" value={$themePreference} onchange={(e) => setTheme(e.currentTarget.value)}>
        <option value="system">{$t('shell.set.themeSystem')}</option>
        <option value="light">{$t('shell.set.themeLight')}</option>
        <option value="dark">{$t('shell.set.themeDark')}</option>
      </select>
      <p class="sh-muted help">{$t('shell.set.themeHelp')}</p>
      {#if saved === 'theme'}<p class="ok" role="status">{$t('shell.set.saved')}</p>{/if}
    </section>

    {#if workstationAiUrl()}
      <section class="sh-card block">
        <h2><Icon name="sparkles" size={18} />{$t('shell.set.ai')}</h2>
        <label class="sh-label" for="set-ai">{$t('shell.set.aiModel')}</label>
        <select id="set-ai" class="sh-select" value={aiModel} onchange={(e) => setAiModel(e.currentTarget.value)}>
          <option value="claude-opus-5-5">{$t('shell.set.aiBest')}</option>
          <option value="claude-sonnet-5-5">{$t('shell.set.aiBalanced')}</option>
          <option value="claude-haiku-5-5">{$t('shell.set.aiEconomy')}</option>
        </select>
        <p class="sh-muted help">{$t('shell.set.aiHelp')}</p>
        {#if saved === 'ai'}<p class="ok" role="status">{$t('shell.set.saved')}</p>{/if}
      </section>
    {/if}

    <section class="sh-card block">
      <h2><Icon name="database" size={18} />{$t('shell.set.library')}</h2>
      <p class="sh-muted help">{$t(projectsEndpoint() ? 'library.server' : 'library.local')}</p>
      <div class="btns">
        {#if !projectsEndpoint()}<button type="button" class="sh-btn sh-btn-sm" onclick={backup}>{$t('library.backup')}</button>{/if}
        <button type="button" class="sh-btn sh-btn-sm" onclick={() => restoreOpen = true}>{$t('library.restore')}</button>
        <button type="button" class="sh-btn sh-btn-sm" onclick={() => packageOpen = true}>{$t('library.package')}</button>
      </div>
      {#if error}<p role="alert" class="sh-alert gap">{error}</p>{/if}
    </section>
  </div>
</AppShell>

{#if restoreOpen}<LibraryRestoreDialog file={null} onclose={() => restoreOpen = false} onrestored={() => refreshProjects()} />{/if}
{#if packageOpen}<ProjectPackageDialog onclose={() => packageOpen = false} onimported={() => refreshProjects()} />{/if}

<style>
  .cols { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); align-items: start; max-width: 1100px; }
  .block { padding: 20px 22px; }
  .block h2 { display: flex; align-items: center; gap: 10px; font-size: 16px; font-weight: 650; margin: 0 0 16px; }
  .row { display: flex; gap: 10px; align-items: baseline; margin: 0 0 6px; font-size: 14px; }
  .k { color: var(--sh-muted); font-size: 13px; }
  .help { font-size: 13px; line-height: 1.5; margin: 8px 0 14px; }
  .gap { margin-top: 16px; }
  .btns { display: flex; gap: 8px; flex-wrap: wrap; }
  .ok { font-size: 12.5px; color: #4a5f26; margin: 6px 0 0; }
  .sh-select { max-width: 320px; }
</style>
