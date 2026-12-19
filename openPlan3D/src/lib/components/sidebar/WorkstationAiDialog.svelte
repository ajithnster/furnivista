<script lang="ts" module>
  import { env } from '$env/dynamic/public';
  /** The AI workstation generator (aigen/b123d, officein-aigen.service): a chat that collects the
   *  workstation's details, then builds its 3D model. Set by the hosting site, e.g. /officein/aigen/. */
  export const workstationAiUrl = (): string => env.PUBLIC_WORKSTATION_AI_URL ?? '';
</script>

<script lang="ts">
  /** Workstation generation with AI, opened from the workstation designer: the generator's own screen
   *  (chat on one side, the generated model and its downloads on the other), over the designer. Each build
   *  it reports can be added to the plan's products: its GLB goes through the checked model import and
   *  then appears under Imported furniture, in both stages of the Workplace plan. */
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { t, locale } from '$lib/i18n';
  import { customModelError } from '$lib/i18n/customModelMessages';
  import { currentProject, commitItemDetails } from '$lib/stores/project';
  import { getSnapshots } from '$lib/stores/versionHistory';
  import { modalDialog } from '$lib/utils/modalDialog';

  let { onclose }: { onclose: () => void } = $props();

  type AiBuild = { id: string; summary: string; glb: string; widthMm?: number; depthMm?: number };
  let frame = $state<HTMLIFrameElement>();
  let build = $state.raw<AiBuild | null>(null);
  let adding = $state(false), added = $state<string | null>(null), status = $state(''), error = $state('');

  /** Only a build from the generator in this screen, served from this site under its own path. */
  function received(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    const d = event.data as Partial<AiBuild> & { type?: unknown };
    if (d?.type !== 'workstation-ai-build' || typeof d.id !== 'string' || typeof d.glb !== 'string') return;
    let url: URL;
    try { url = new URL(d.glb); } catch { return; }
    const base = new URL(workstationAiUrl(), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(base.pathname) || !url.pathname.endsWith('.glb')) return;
    const size = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
    build = { id: d.id, summary: typeof d.summary === 'string' ? d.summary : '', glb: url.href, widthMm: size(d.widthMm), depthMm: size(d.depthMm) };
    if (added !== d.id) { status = ''; error = ''; }
  }
  onMount(() => window.addEventListener('message', received));
  onDestroy(() => window.removeEventListener('message', received));

  async function addToProducts() {
    const b = build, project = get(currentProject);
    if (!b || !project || adding) return;
    adding = true; status = ''; error = '';
    let prepared: import('$lib/services/customModelImport').PreparedCustomModel | undefined;
    try {
      const response = await fetch(b.glb, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(get(t)('workstation.aiFetchFailed'));
      const name = b.widthMm && b.depthMm ? `AI workstation ${b.widthMm} × ${b.depthMm}` : 'AI workstation';
      const file = new File([await response.blob()], `${name}.glb`, { type: 'model/gltf-binary' });
      const [{ prepareCustomModel, attachCustomModel }, { normalizeImportedGLB }] = await Promise.all([
        import('$lib/services/customModelImport'), import('$lib/services/glbTextureConversion')]);
      prepared = await prepareCustomModel(await normalizeImportedGLB(file));
      const history = await getSnapshots(project.id);
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
      if (get(currentProject) !== project) throw new Error(get(t)('customModel.changed'));
      // The generator exports in metres at true size, so the model keeps its own scale (no width given).
      const result = attachCustomModel(project, prepared, { name, attribution: b.summary || undefined }, history, estimate);
      commitItemDetails(project, result.project, 'Added AI workstation to products');
      added = b.id;
      status = get(t)(result.reused ? 'workstation.aiAlreadyAdded' : 'workstation.aiAdded', { name });
    } catch (e) {
      error = customModelError(e instanceof Error ? e.message : get(t)('customModel.failed'), get(locale));
    } finally {
      prepared?.dispose(); adding = false;
    }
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
    <button type="button" class="wai-add" disabled={!build || adding || added === build?.id || !$currentProject}
      title={!$currentProject ? $t('workstation.aiNoProject') : !build ? $t('workstation.aiAddHint') : ''}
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
