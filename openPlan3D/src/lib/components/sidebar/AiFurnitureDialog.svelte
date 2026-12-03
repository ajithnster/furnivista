<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { t, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { AI_ERRORS, AI_SPACE_URL, generateFurnitureGLB, isHuggingFaceToken, rememberToken, savedToken, type AiProgress } from '$lib/services/aiFurniture';

  let { file, onCreate, onCancel }: { file: File; onCreate: (model: File) => void | Promise<void>; onCancel: () => void } = $props();

  let token = $state(''), remember = $state(true), consent = $state(false);
  let progress = $state<AiProgress | null>(null), error = $state(''), preview = $state('');
  let controller: AbortController | undefined;

  const errorKeys: Record<string, TranslationKey> = {
    [AI_ERRORS.file]: 'aiModel.error.file', [AI_ERRORS.token]: 'aiModel.error.token', [AI_ERRORS.quota]: 'aiModel.error.quota',
    [AI_ERRORS.auth]: 'aiModel.error.auth', [AI_ERRORS.unavailable]: 'aiModel.error.unavailable', [AI_ERRORS.output]: 'aiModel.error.output',
    [AI_ERRORS.size]: 'aiModel.error.size', [AI_ERRORS.canceled]: 'aiModel.error.canceled',
  };
  const message = (e: unknown) => { const text = e instanceof Error ? e.message : ''; return errorKeys[text] ? get(t)(errorKeys[text]) : text || get(t)('aiModel.error.unavailable'); };

  onMount(() => {
    token = savedToken(); remember = true;
    preview = URL.createObjectURL(file);
    return () => { controller?.abort(); URL.revokeObjectURL(preview); };
  });

  async function generate() {
    if (progress) return;
    token = token.trim();
    if (!isHuggingFaceToken(token)) { error = get(t)('aiModel.error.token'); return; }
    rememberToken(remember ? token : null);
    error = ''; controller = new AbortController();
    progress = { stage: 'connecting' };
    try {
      const name = file.name.replace(/\.[^.]*$/, '').trim().slice(0, 200) || get(t)('aiModel.defaultName');
      const model = await generateFurnitureGLB(file, token, name,
        { signal: controller.signal, onProgress: next => progress = next });
      progress = null;
      await onCreate(model);
    } catch (e) {
      if (!controller.signal.aborted) error = message(e);
      progress = null;
    }
  }
  function cancel() { controller?.abort(); onCancel(); }
  const stageText = (p: AiProgress) => p.stage === 'queued'
    ? $t('aiModel.queued', { position: p.position ?? '?' }) : $t(`aiModel.stage.${p.stage}`);
</script>

<dialog use:modalDialog oncancel={event => { event.preventDefault(); cancel(); }} class="m-auto max-h-[90vh] w-[min(34rem,94vw)] overflow-y-auto rounded-xl p-5 shadow-xl backdrop:bg-black/40" aria-labelledby="ai-model-title">
  <h2 id="ai-model-title" class="text-lg font-semibold">{$t('aiModel.title')}</h2>
  <p class="mt-1 text-xs text-gray-600">{$t('aiModel.intro')}</p>
  {#if preview}
    <div class="my-3 flex h-48 items-center justify-center overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
      <img src={preview} alt={$t('aiModel.photoLabel')} class="max-h-full max-w-full object-contain" />
    </div>
  {/if}
  <form onsubmit={event => { event.preventDefault(); void generate(); }} class="space-y-2">
    <div class="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
      <p>{$t('aiModel.privacy')} <a class="underline" href={AI_SPACE_URL} target="_blank" rel="noopener noreferrer">TRELLIS.2</a></p>
      <label class="mt-1 flex items-start gap-2"><input type="checkbox" required bind:checked={consent} disabled={!!progress} />{$t('aiModel.consent')}</label>
    </div>
    <label class="block text-sm">{$t('aiModel.token')}
      <input type="password" autocomplete="off" spellcheck="false" required bind:value={token} disabled={!!progress} placeholder="hf_…" class="block w-full rounded border p-2 font-mono" />
    </label>
    <p class="text-xs text-gray-500">{$t('aiModel.tokenHelp')} <a class="text-blue-700 underline" href="https://huggingface.co/settings/tokens" target="_blank" rel="noopener noreferrer">{$t('aiModel.tokenLink')}</a></p>
    <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={remember} disabled={!!progress} />{$t('aiModel.remember')}</label>
    <button disabled={!!progress || !consent} class="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50">{$t('aiModel.generate')}</button>
  </form>
  {#if progress}
    <p role="status" class="my-3 flex items-center gap-2 text-sm">
      <span class="inline-block h-4 w-4 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" aria-hidden="true"></span>
      {stageText(progress)}
    </p>
    <p class="text-xs text-gray-500">{$t('aiModel.wait')}</p>
  {/if}
  {#if error}<p role="alert" class="my-2 text-sm text-red-700">{error}</p>{/if}
  <button type="button" onclick={cancel} class="mt-3 rounded border px-3 py-2 text-sm">{$t('customModel.cancel')}</button>
</dialog>
