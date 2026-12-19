<script lang="ts">
  /** New Project: name, customer, type and description, then a blank plan, an imported floor plan (picture or
   *  DWG / DXF) or a template, made through the library's own creation and import, and opened in the editor. */
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t, locale } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { houseTemplates } from '$lib/utils/houseTemplates';
  import { templateLabels } from '$lib/i18n/templateLabels';
  import { planImportEndpoint } from '$lib/services/planImageImport';
  import { PLAN_FILE_ACCEPT } from '$lib/services/planFileImport';
  import { storageErrorMessage } from '$lib/services/datastore';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  import { createProject, type ProjectStart } from '$lib/shell/projects';
  import { PROJECT_TYPES, templateType, type ProjectType } from '$lib/shell/projectMeta';
  import { typeKey } from '$lib/shell/labels';
  import Icon from './Icon.svelte';

  let { prefill, onclose }: { prefill: { type?: ProjectType; start?: ProjectStart }; onclose: () => void } = $props();

  const canImport = planImportEndpoint() !== '';
  // svelte-ignore state_referenced_locally
  const initial = prefill;
  let name = $state('');
  let customer = $state('');
  let type = $state<ProjectType>(initial.type ?? '');
  let description = $state('');
  let startKind = $state<'blank' | 'file' | 'template'>(initial.start?.kind ?? 'blank');
  let templateIndex = $state(initial.start?.kind === 'template' ? initial.start.index : 0);
  let file = $state<File | null>(initial.start?.kind === 'file' ? initial.start.file : null);
  let busy = $state(false);
  let step = $state('');
  let error = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement>();
  const lifetime = new AbortController();
  onDestroy(() => lifetime.abort());

  const tplName = (i: number) => {
    const tpl = houseTemplates[i], l = templateLabels[tpl.name];
    return l ? $t(l.name) : tpl.name;
  };
  let typeTouched = $state(false);
  // A template sets the type, unless the user has chosen one.
  $effect(() => {
    if (startKind !== 'template' || !houseTemplates[templateIndex]) return;
    const suggested = templateType(houseTemplates[templateIndex].tags);
    if (suggested && !typeTouched) type = suggested;
  });

  const ready = $derived(!busy && (startKind !== 'file' || !!file) && (startKind !== 'template' || !!houseTemplates[templateIndex]));

  function close() { if (!busy) onclose(); }

  async function submit(e: Event) {
    e.preventDefault();
    if (!ready) return;
    busy = true; error = null; step = '';
    const start: ProjectStart = startKind === 'file' && file ? { kind: 'file', file }
      : startKind === 'template' ? { kind: 'template', index: templateIndex } : { kind: 'blank' };
    try {
      const project = await createProject(
        { name: name.trim(), customer: customer.trim(), type, description: description.trim(), start },
        lifetime.signal, $t, s => step = s);
      if (project) {
        onclose();
        await goto(`${base}/editor?id=${encodeURIComponent(project.id)}`);
        return;
      }
    } catch (err) {
      error = projectServiceMessage(storageErrorMessage(err), $locale);
    }
    busy = false;
  }

  function onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    file = input.files?.[0] ?? null;
    input.value = '';
    if (file) startKind = 'file';
  }
</script>

<dialog use:modalDialog class="sh-dialog" aria-labelledby="np-title" oncancel={(e) => { e.preventDefault(); close(); }}>
  <form onsubmit={submit} class="np">
    <header class="np-head">
      <div>
        <h2 id="np-title">{$t('shell.np.title')}</h2>
        <p>{$t('shell.np.subtitle')}</p>
      </div>
      <button type="button" class="sh-btn sh-btn-ghost sh-btn-icon" onclick={close} disabled={busy} aria-label={$t('shell.close')}><Icon name="close" /></button>
    </header>

    <div class="np-body">
      <div class="np-grid">
        <div class="np-field np-wide">
          <label class="sh-label" for="np-name">{$t('shell.np.name')}</label>
          <input id="np-name" class="sh-input" bind:value={name} maxlength="200" placeholder={$t('shell.np.namePlaceholder')} disabled={busy} />
        </div>
        <div class="np-field">
          <label class="sh-label" for="np-customer">{$t('shell.np.customer')} <span class="opt">{$t('shell.optional')}</span></label>
          <input id="np-customer" class="sh-input" bind:value={customer} maxlength="120" placeholder={$t('shell.np.customerPlaceholder')} disabled={busy} />
        </div>
        <div class="np-field">
          <label class="sh-label" for="np-type">{$t('shell.np.type')}</label>
          <select id="np-type" class="sh-select" bind:value={type} onchange={() => typeTouched = true} disabled={busy}>
            <option value="">{$t('shell.type.unset')}</option>
            {#each PROJECT_TYPES as ty (ty)}<option value={ty}>{$t(typeKey(ty))}</option>{/each}
          </select>
        </div>
        <div class="np-field np-wide">
          <label class="sh-label" for="np-desc">{$t('shell.np.description')} <span class="opt">{$t('shell.optional')}</span></label>
          <textarea id="np-desc" class="sh-textarea" bind:value={description} maxlength="1000" rows="2" placeholder={$t('shell.np.descriptionPlaceholder')} disabled={busy}></textarea>
        </div>
      </div>

      <fieldset class="np-start" disabled={busy}>
        <legend class="sh-label">{$t('shell.np.startWith')}</legend>
        <div class="np-options">
          <label class="np-option" class:on={startKind === 'blank'}>
            <input type="radio" name="np-start" value="blank" bind:group={startKind} />
            <span class="np-option-icon"><Icon name="plus" /></span>
            <span><strong>{$t('shell.np.blank')}</strong><small>{$t('shell.np.blankHelp')}</small></span>
          </label>
          {#if canImport}
            <label class="np-option" class:on={startKind === 'file'}>
              <input type="radio" name="np-start" value="file" bind:group={startKind} onchange={() => { if (!file) fileInput?.click(); }} />
              <span class="np-option-icon"><Icon name="upload" /></span>
              <span><strong>{$t('shell.np.import')}</strong><small>{file ? file.name : $t('shell.np.importHelp')}</small></span>
            </label>
          {/if}
          {#if houseTemplates.length}
            <label class="np-option" class:on={startKind === 'template'}>
              <input type="radio" name="np-start" value="template" bind:group={startKind} />
              <span class="np-option-icon"><Icon name="template" /></span>
              <span><strong>{$t('shell.np.template')}</strong><small>{$t('shell.np.templateHelp')}</small></span>
            </label>
          {/if}
        </div>
        <input bind:this={fileInput} type="file" accept={PLAN_FILE_ACCEPT} class="np-hidden" onchange={onFile} tabindex="-1" aria-hidden="true" />

        {#if startKind === 'file'}
          <div class="np-sub">
            <button type="button" class="sh-btn sh-btn-sm" onclick={() => fileInput?.click()}><Icon name="upload" size={15} />{file ? $t('shell.np.chooseOther') : $t('shell.np.chooseFile')}</button>
            <span class="sh-muted">{file ? file.name : $t('shell.np.fileTypes')}</span>
          </div>
        {:else if startKind === 'template'}
          <div class="np-templates" role="radiogroup" aria-label={$t('shell.np.template')}>
            {#each houseTemplates as tpl, i (tpl.name)}
              <label class="np-tpl" class:on={templateIndex === i}>
                <input type="radio" name="np-tpl" value={i} bind:group={templateIndex} />
                <span class="np-tpl-name">{tplName(i)}</span>
                <span class="np-tpl-area">{tpl.area}</span>
              </label>
            {/each}
          </div>
        {/if}
      </fieldset>

      {#if error}<p role="alert" class="sh-alert">{error}</p>{/if}
      {#if busy}<p role="status" class="sh-muted np-status">{step || (startKind === 'file' ? $t('planImport.status') : $t('shell.np.creating'))}</p>{/if}
    </div>

    <footer class="np-foot">
      <button type="button" class="sh-btn" onclick={close} disabled={busy}>{$t('library.cancel')}</button>
      <button type="submit" class="sh-btn sh-btn-primary" disabled={!ready}>{busy ? $t('shell.np.creating') : $t('shell.np.create')}</button>
    </footer>
  </form>
</dialog>

<style>
  .np { display: flex; flex-direction: column; max-height: calc(100vh - 32px); }
  .np-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 20px 22px 6px; }
  .np-head h2 { font-size: 19px; font-weight: 650; margin: 0; letter-spacing: -.01em; }
  .np-head p { margin: 4px 0 0; font-size: 13.5px; color: var(--sh-muted); }
  .np-body { padding: 14px 22px; overflow-y: auto; display: flex; flex-direction: column; gap: 18px; }
  .np-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .np-wide { grid-column: 1 / -1; }
  .opt { font-weight: 400; color: var(--sh-muted); }
  .np-start { border: 0; padding: 0; margin: 0; min-width: 0; }
  .np-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
  .np-option { position: relative; display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--sh-line-strong); border-radius: 10px; cursor: pointer; background: #fff; }
  .np-option:hover { border-color: #b3ad9f; }
  .np-option.on { border-color: var(--sh-primary); box-shadow: 0 0 0 1px var(--sh-primary); background: #fbfaf7; }
  .np-option input, .np-tpl input { position: absolute; opacity: 0; pointer-events: none; }
  .np-option:has(input:focus-visible), .np-tpl:has(input:focus-visible) { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .np-option-icon { flex: none; width: 32px; height: 32px; border-radius: 8px; background: #f0eee8; display: inline-flex; align-items: center; justify-content: center; color: var(--sh-ink-2); }
  .np-option strong { display: block; font-size: 14px; font-weight: 600; }
  .np-option small { display: block; font-size: 12.5px; color: var(--sh-muted); margin-top: 2px; line-height: 1.35; word-break: break-word; }
  .np-sub { display: flex; align-items: center; gap: 12px; margin-top: 12px; font-size: 13px; flex-wrap: wrap; }
  .np-hidden { display: none; }
  .np-templates { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
  .np-tpl { position: relative; display: flex; justify-content: space-between; gap: 8px; padding: 10px 12px; border: 1px solid var(--sh-line-strong); border-radius: 8px; cursor: pointer; font-size: 13.5px; }
  .np-tpl.on { border-color: var(--sh-primary); box-shadow: 0 0 0 1px var(--sh-primary); }
  .np-tpl-area { color: var(--sh-muted); white-space: nowrap; }
  .np-status { font-size: 13px; margin: 0; }
  .np-foot { display: flex; justify-content: flex-end; gap: 10px; padding: 14px 22px 20px; border-top: 1px solid var(--sh-line); }
  @media (max-width: 560px) {
    .np-grid, .np-templates { grid-template-columns: 1fr; }
  }
</style>
