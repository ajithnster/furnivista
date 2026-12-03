<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { hasTransparentBorder, type RGBAImage } from '$lib/utils/photoCutout';
  import type { Cutout } from '$lib/services/photoFurniture';

  let { file, onCreate, onCancel }: { file: File; onCreate: (model: File) => void | Promise<void>; onCancel: () => void } = $props();

  let photo = $state.raw<RGBAImage | null>(null), cutout = $state.raw<Cutout | null>(null);
  let preview = $state(''), error = $state(''), busy = $state(true), creating = $state(false);
  let transparent = $state(false), tolerance = $state(40), removeShadow = $state(true);
  let name = $state(''), width = $state(100), depth = $state(60), height = $state(80), heightEdited = false;
  let service: typeof import('$lib/services/photoFurniture') | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const aspect = () => cutout ? cutout.height / cutout.width : 1;
  function suggestHeight() { if (!heightEdited) height = Math.max(1, Math.round(width * aspect())); }

  function cut() {
    if (!photo || !service) return;
    error = '';
    try {
      cutout = service.cutOutFurniture(photo, tolerance, removeShadow);
      preview = service.cutoutPreviewUrl(cutout);
      suggestHeight();
    } catch (e) { cutout = null; preview = ''; error = e instanceof Error ? e.message : get(t)('photoModel.failed'); }
  }
  function retune() { clearTimeout(timer); timer = setTimeout(cut, 120); }

  onMount(() => {
    name = file.name.replace(/\.[^.]*$/, '').trim().slice(0, 200) || get(t)('photoModel.defaultName');
    void (async () => {
      try {
        service = await import('$lib/services/photoFurniture');
        photo = await service.readFurniturePhoto(file);
        transparent = hasTransparentBorder(photo);
        cut();
      } catch (e) { error = e instanceof Error ? e.message : get(t)('photoModel.failed'); }
      finally { busy = false; }
    })();
    return () => clearTimeout(timer);
  });

  async function create() {
    if (!cutout || !service || creating) return;
    if (![width, depth, height].every(value => Number.isFinite(value) && value >= 1 && value <= 2000)) { error = get(t)('photoModel.sizeRange'); return; }
    creating = true; error = '';
    try { await onCreate(await service.cutoutToGLBFile(cutout, { width, depth, height }, name.trim() || get(t)('photoModel.defaultName'))); }
    catch (e) { error = e instanceof Error ? e.message : get(t)('photoModel.failed'); }
    finally { creating = false; }
  }
</script>

<dialog use:modalDialog oncancel={event => { event.preventDefault(); onCancel(); }} class="m-auto max-h-[90vh] w-[min(34rem,94vw)] overflow-y-auto rounded-xl p-5 shadow-xl backdrop:bg-black/40" aria-labelledby="photo-model-title">
  <h2 id="photo-model-title" class="text-lg font-semibold">{$t('photoModel.title')}</h2>
  <p class="mt-1 text-xs text-gray-600">{$t('photoModel.intro')}</p>
  {#if busy}<p role="status" class="my-4">{$t('photoModel.loading')}</p>{/if}
  {#if preview}
    <div class="checker my-3 flex h-64 items-center justify-center overflow-hidden rounded-lg border border-gray-200">
      <img src={preview} alt={$t('photoModel.previewLabel')} class="max-h-full max-w-full object-contain" />
    </div>
  {/if}
  {#if photo && !transparent}
    <label class="block text-sm">{$t('photoModel.tolerance')}
      <input type="range" min="5" max="120" step="1" bind:value={tolerance} oninput={retune} class="block w-full" />
    </label>
    <p class="text-xs text-gray-500">{$t('photoModel.toleranceHelp')}</p>
    <label class="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={removeShadow} onchange={cut} />{$t('photoModel.removeShadow')}</label>
    <p class="text-xs text-gray-500">{$t('photoModel.removeShadowHelp')}</p>
    {#if removeShadow && cutout && !cutout.shadowRemoved}<p role="status" class="text-xs text-amber-700">{$t('photoModel.shadowSkipped')}</p>{/if}
  {:else if photo}
    <p class="text-xs text-gray-500">{$t('photoModel.transparent')}</p>
  {/if}
  {#if cutout}
    <form onsubmit={event => { event.preventDefault(); void create(); }} class="mt-3 space-y-2">
      <label class="block text-sm">{$t('photoModel.name')}<input required maxlength="200" bind:value={name} class="block w-full rounded border p-2" /></label>
      <div class="grid grid-cols-3 gap-2">
        <label class="block text-sm">{$t('photoModel.width')}<input type="number" min="1" max="2000" step="1" required bind:value={width} oninput={suggestHeight} class="block w-full rounded border p-2" /></label>
        <label class="block text-sm">{$t('photoModel.depth')}<input type="number" min="1" max="2000" step="1" required bind:value={depth} class="block w-full rounded border p-2" /></label>
        <label class="block text-sm">{$t('photoModel.height')}<input type="number" min="1" max="2000" step="1" required bind:value={height} oninput={() => heightEdited = true} class="block w-full rounded border p-2" /></label>
      </div>
      <p class="text-xs text-gray-500">{$t('photoModel.sizeHelp')}</p>
      <button disabled={creating} class="rounded bg-blue-700 px-3 py-2 text-sm text-white">{$t(creating ? 'photoModel.creating' : 'photoModel.create')}</button>
    </form>
  {/if}
  {#if error}<p role="alert" class="my-2 text-sm text-red-700">{error}</p>{/if}
  <button type="button" onclick={onCancel} class="mt-3 rounded border px-3 py-2 text-sm">{$t('customModel.cancel')}</button>
</dialog>

<style>
  .checker {
    background-color: #fff;
    background-image: linear-gradient(45deg, #e5e7eb 25%, transparent 25%), linear-gradient(-45deg, #e5e7eb 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #e5e7eb 75%), linear-gradient(-45deg, transparent 75%, #e5e7eb 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }
</style>
