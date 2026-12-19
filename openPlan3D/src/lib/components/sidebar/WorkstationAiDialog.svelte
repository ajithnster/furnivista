<script lang="ts">
  /** Workstation generation with AI, opened from the workstation designer: the generator's own screen
   *  (chat on one side, the generated model and its downloads on the other), over the designer. Each build
   *  it reports can be added to products (aiWorkstations.ts): a shared list, so this works with or without
   *  a plan open; in a plan they are under Products → AI workstations. */
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { addAiWorkstation, workstationAiUrl } from '$lib/workstation/aiWorkstations';

  let { onclose }: { onclose: () => void } = $props();

  type AiBuild = { id: string };
  let frame = $state<HTMLIFrameElement>();
  let build = $state.raw<AiBuild | null>(null);
  let adding = $state(false), added = $state<string | null>(null), status = $state(''), error = $state('');

  /** Only a build from the generator in this screen (same site, this frame). */
  function received(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    const d = event.data as { type?: unknown; id?: unknown };
    if (d?.type !== 'workstation-ai-build' || typeof d.id !== 'string' || !/^[0-9a-f]{10}$/.test(d.id)) return;
    build = { id: d.id };
    if (added !== d.id) { status = ''; error = ''; }
  }
  onMount(() => window.addEventListener('message', received));
  onDestroy(() => window.removeEventListener('message', received));

  async function addToProducts() {
    const b = build;
    if (!b || adding) return;
    adding = true; status = ''; error = '';
    try {
      const { product, added: isNew } = await addAiWorkstation(b.id);
      added = b.id;
      status = get(t)(isNew ? 'workstation.aiAdded' : 'workstation.aiAlreadyAdded', { name: product.name });
    } catch {
      error = get(t)('workstation.aiAddFailed');
    } finally { adding = false; }
  }
</script>

<dialog use:modalDialog class="wai" aria-labelledby="wai-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <div class="wai-head">
    <button type="button" class="wai-back" onclick={onclose}>← {$t('workstation.aiBack')}</button>
    <h2 id="wai-title" class="wai-title">✨ {$t('workstation.aiGenerate')}</h2>
    <span class="wai-help">{$t('workstation.aiHelp')}</span>
    <span class="wai-grow"></span>
    {#if status}<span role="status" class="wai-status">{status}</span>{/if}
    {#if error}<span role="alert" class="wai-error">{error}</span>{/if}
    <button type="button" class="wai-add" disabled={!build || adding || added === build?.id}
      title={!build ? $t('workstation.aiAddHint') : ''}
      onclick={addToProducts}>{adding ? $t('workstation.aiAdding') : added && added === build?.id ? `✓ ${$t('workstation.aiAddedShort')}` : `+ ${$t('workstation.aiAdd')}`}</button>
  </div>
  <iframe bind:this={frame} class="wai-frame" src={workstationAiUrl()} title={$t('workstation.aiGenerate')}></iframe>
</dialog>

<style>
  .wai { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0;
    display: flex; flex-direction: column; background: var(--rw-ivory, #f6f3ec); }
  .wai::backdrop { background: rgb(0 0 0 / 0.4); }
  .wai-head { display: flex; align-items: center; gap: 1rem; padding: 0.625rem 1rem; border-bottom: 1px solid var(--rw-line, #e2dccf); background: var(--rw-surface, #fbf9f5); }
  .wai-back { height: 2.25rem; padding: 0 0.875rem; border-radius: 10px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
  .wai-back:hover { background: var(--rw-ivory-deep, #efeadf); }
  .wai-title { font-size: 1rem; font-weight: 600; color: var(--rw-charcoal, #252925); }
  .wai-help { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wai-grow { flex: 1; }
  .wai-status { font-size: 0.8125rem; color: #2f6b3a; }
  .wai-error { font-size: 0.8125rem; color: #b42318; }
  .wai-add { height: 2.25rem; padding: 0 1rem; border-radius: 10px; background: var(--rw-charcoal, #252925); color: #fff; font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
  .wai-add:disabled { opacity: 0.45; cursor: not-allowed; }
  .wai-frame { flex: 1; width: 100%; border: 0; background: #fff; }
</style>
