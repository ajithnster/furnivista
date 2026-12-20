<script lang="ts">
  /** Delete a project, after asking (the library's own delete: on the server it moves to the bin). */
  import { t, locale } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { localStore, projectsEndpoint, storageErrorMessage } from '$lib/services/datastore';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  import { refreshProjects } from '$lib/shell/projects';

  let { id, name, onclose }: { id: string; name: string; onclose: () => void } = $props();
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function confirm() {
    busy = true; error = null;
    try {
      await localStore.delete(id);
      await refreshProjects();
      onclose();
    } catch (err) {
      error = projectServiceMessage(storageErrorMessage(err), $locale);
      busy = false;
    }
  }
</script>

<dialog use:modalDialog class="sh-dialog cd" aria-labelledby="cd-title" aria-describedby="cd-text"
  oncancel={(e) => { e.preventDefault(); if (!busy) onclose(); }}>
  <div class="cd-body">
    <h2 id="cd-title">{$t('library.deleteTitle')}</h2>
    <p id="cd-text">{projectsEndpoint() ? $t('shell.deleteServer', { name }) : $t('library.deleteHelp', { name })}</p>
    {#if error}<p role="alert" class="sh-alert">{error}</p>{/if}
  </div>
  <footer class="cd-foot">
    <button type="button" class="sh-btn" onclick={onclose} disabled={busy}>{$t('library.cancel')}</button>
    <button type="button" class="sh-btn sh-btn-danger" onclick={confirm} disabled={busy}>{busy ? $t('library.deleting') : $t('library.deleteTitle')}</button>
  </footer>
</dialog>

<style>
  .cd { width: min(440px, calc(100vw - 24px)); }
  .cd-body { padding: 20px 22px 8px; }
  .cd-body h2 { font-size: 18px; font-weight: 650; margin: 0 0 8px; }
  .cd-body p { font-size: 14px; color: var(--sh-ink-2); line-height: 1.5; margin: 0 0 10px; word-break: break-word; }
  .cd-foot { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 22px 20px; }
</style>
