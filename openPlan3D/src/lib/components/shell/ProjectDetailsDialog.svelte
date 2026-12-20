<script lang="ts">
  /** Edit a project's details: its name and description (kept in the plan, as Rename always did) and its
   *  customer, type and status (kept beside it). */
  import { onMount } from 'svelte';
  import { t, locale } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { storageErrorMessage } from '$lib/services/datastore';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  import { PROJECT_STATUSES, PROJECT_TYPES, type ProjectStatus, type ProjectType } from '$lib/shell/projectMeta';
  import { planDescription, refreshProjects, updateMeta, updatePlan, type ShellProject } from '$lib/shell/projects';
  import { statusKey, typeKey } from '$lib/shell/labels';
  import Icon from './Icon.svelte';

  let { project, onclose }: { project: ShellProject; onclose: () => void } = $props();

  // svelte-ignore state_referenced_locally
  const p = project;
  let name = $state(p.name);
  let customer = $state(p.meta.customer);
  let type = $state<ProjectType>(p.meta.type);
  let status = $state<ProjectStatus>(p.meta.status || 'draft');
  let description = $state('');
  let originalDescription = '';
  let loadingDescription = $state(true);
  let busy = $state(false);
  let error = $state<string | null>(null);

  onMount(() => {
    planDescription(p.id).then(d => { description = originalDescription = d; })
      .catch(() => { /* the plan's other details can still be edited */ })
      .finally(() => loadingDescription = false);
  });

  function close() { if (!busy) onclose(); }

  async function save(e: Event) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    busy = true; error = null;
    try {
      if (name.trim() !== p.name || description.trim() !== originalDescription) await updatePlan(p.id, name.trim(), description.trim());
      await updateMeta(p.id, { customer: customer.trim(), type, status });
      await refreshProjects();
      onclose();
    } catch (err) {
      error = projectServiceMessage(storageErrorMessage(err), $locale);
      busy = false;
    }
  }
</script>

<dialog use:modalDialog class="sh-dialog" aria-labelledby="pd-title" oncancel={(e) => { e.preventDefault(); close(); }}>
  <form onsubmit={save} class="pd">
    <header class="pd-head">
      <h2 id="pd-title">{$t('shell.details.title')}</h2>
      <button type="button" class="sh-btn sh-btn-ghost sh-btn-icon" onclick={close} disabled={busy} aria-label={$t('shell.close')}><Icon name="close" /></button>
    </header>
    <div class="pd-body">
      <div class="pd-wide">
        <label class="sh-label" for="pd-name">{$t('shell.np.name')}</label>
        <input id="pd-name" class="sh-input" bind:value={name} maxlength="200" required disabled={busy} />
      </div>
      <div>
        <label class="sh-label" for="pd-customer">{$t('shell.np.customer')}</label>
        <input id="pd-customer" class="sh-input" bind:value={customer} maxlength="120" placeholder={$t('shell.np.customerPlaceholder')} disabled={busy} />
      </div>
      <div>
        <label class="sh-label" for="pd-type">{$t('shell.np.type')}</label>
        <select id="pd-type" class="sh-select" bind:value={type} disabled={busy}>
          <option value="">{$t('shell.type.unset')}</option>
          {#each PROJECT_TYPES as ty (ty)}<option value={ty}>{$t(typeKey(ty))}</option>{/each}
        </select>
      </div>
      <div>
        <label class="sh-label" for="pd-status">{$t('shell.status')}</label>
        <select id="pd-status" class="sh-select" bind:value={status} disabled={busy}>
          {#each PROJECT_STATUSES as st (st)}<option value={st}>{$t(statusKey(st))}</option>{/each}
        </select>
      </div>
      <div class="pd-wide">
        <label class="sh-label" for="pd-desc">{$t('shell.np.description')}</label>
        <textarea id="pd-desc" class="sh-textarea" bind:value={description} maxlength="1000" rows="3" disabled={busy || loadingDescription}
          placeholder={loadingDescription ? $t('library.loading') : $t('shell.np.descriptionPlaceholder')}></textarea>
      </div>
      {#if error}<p role="alert" class="sh-alert pd-wide">{error}</p>{/if}
    </div>
    <footer class="pd-foot">
      <button type="button" class="sh-btn" onclick={close} disabled={busy}>{$t('library.cancel')}</button>
      <button type="submit" class="sh-btn sh-btn-primary" disabled={busy || !name.trim()}>{busy ? $t('shell.saving') : $t('shell.save')}</button>
    </footer>
  </form>
</dialog>

<style>
  .pd-head { display: flex; justify-content: space-between; align-items: center; padding: 18px 22px 4px; }
  .pd-head h2 { font-size: 18px; font-weight: 650; margin: 0; }
  .pd-body { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; padding: 14px 22px; }
  .pd-body > div:nth-child(2) { grid-column: 1 / -1; }
  .pd-wide { grid-column: 1 / -1; }
  .pd-foot { display: flex; justify-content: flex-end; gap: 10px; padding: 14px 22px 20px; border-top: 1px solid var(--sh-line); }
  @media (max-width: 520px) { .pd-body { grid-template-columns: 1fr; } }
</style>
