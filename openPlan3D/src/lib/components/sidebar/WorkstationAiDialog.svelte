<script lang="ts" module>
  import { env } from '$env/dynamic/public';
  /** The AI workstation generator (aigen/b123d, officein-aigen.service): a chat that collects the
   *  workstation's details, then builds its 3D model. Set by the hosting site, e.g. /officein/aigen/. */
  export const workstationAiUrl = (): string => env.PUBLIC_WORKSTATION_AI_URL ?? '';
</script>

<script lang="ts">
  /** Workstation generation with AI, opened from the workstation designer: the generator's own screen
   *  (chat on one side, the generated model and its downloads on the other), over the designer. */
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';

  let { onclose }: { onclose: () => void } = $props();
</script>

<dialog use:modalDialog class="wai" aria-labelledby="wai-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <div class="wai-head">
    <button type="button" class="wai-back" onclick={onclose}>← {$t('workstation.aiBack')}</button>
    <h2 id="wai-title" class="wai-title">✨ {$t('workstation.aiGenerate')}</h2>
    <span class="wai-help">{$t('workstation.aiHelp')}</span>
  </div>
  <iframe class="wai-frame" src={workstationAiUrl()} title={$t('workstation.aiGenerate')}></iframe>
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
  .wai-frame { flex: 1; width: 100%; border: 0; background: #fff; }
</style>
