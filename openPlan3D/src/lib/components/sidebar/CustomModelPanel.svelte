<script lang="ts">
  import { onDestroy } from 'svelte';
  import { get } from 'svelte/store';
  import { t, locale } from '$lib/i18n';
  import { customModelError } from '$lib/i18n/customModelMessages';
  import { currentProject, commitItemDetails, canvasCamX, canvasCamY } from '$lib/stores/project';
  import { getSnapshots } from '$lib/stores/versionHistory';
  import { modalDialog } from '$lib/utils/modalDialog';
  import type { PreparedCustomModel } from '$lib/services/customModelImport';
  import { removeCustomModel, setCustomModelType } from '$lib/services/customModels';
  import { placeCustomModelAt } from '$lib/services/customModelPlacement';
  import { furnitureCatalog, furnitureCategories } from '$lib/utils/furnitureCatalog';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { catalogCategoryLabels } from '$lib/i18n/catalogCategories';
  import type CustomModelPreview from './CustomModelPreview.svelte';
  import type PhotoFurnitureDialog from './PhotoFurnitureDialog.svelte';
  import type AiFurnitureDialog from './AiFurnitureDialog.svelte';

  /** cadOnly: only the DXF / DWG import (and the imported models), as in the Workplace plan's Layout stage. */
  /** glbOnly: only the GLB import (and the imported models), as in the Workplace plan's Products stage. */
  /** onLayout: where a drawing that is really a floor layout goes (the Layouts tab's import), with its DXF text. */
  /** onWorkstation: where a drawing of workstations goes (the workstation designer's import), read. */
  let { cadOnly = false, glbOnly = false, onLayout, onWorkstation }: { cadOnly?: boolean; glbOnly?: boolean; onLayout?: (file: File, text: string) => void;
    onWorkstation?: (file: File, model: import('$lib/services/cadFurniture').CadModel) => void } = $props();
  // Inside {#if !cadOnly}, so declared as state (bound when shown).
  let input = $state<HTMLInputElement>(), photoInput = $state<HTMLInputElement>(), aiInput = $state<HTMLInputElement>();
  let cadInput = $state<HTMLInputElement>();
  // AutoCAD furniture (cadFurniture.ts): DXF, or DWG converted on the server. A 3D drawing becomes the GLB
  // at once; a 2D drawing (top view) first asks for the height its outline is raised to.
  let cad2d = $state.raw<{ model: import('$lib/services/cadFurniture').CadModel; base: string; note: string } | null>(null);
  let cadHeight = $state(75), cadNote = $state('');
  // A sheet with several views: which is the top view, and build from the front/side views or raise the top view.
  let cadTop = $state(0), cadThumbs = $state.raw<(string | null)[]>([]), cadCanAssemble = $state(false);
  let cadShape = $state<'views' | 'raised'>('raised'), cadHeightRead = $state(false);
  /** A drawing the size of a floor (or with several desks and chairs): offered to the layout import first. */
  let cadLayout = $state.raw<{ file: File; text: string; w: number; d: number; pieces: number } | null>(null);
  function setCadTop(i: number) {
    const m = cad2d?.model; if (!m) return;
    cadTop = i;
    const h = m.heightFrom(i); cadHeightRead = h !== null; cadHeight = h ? Math.round(h * 1000) / 10 : 75;
    cadCanAssemble = !!m.assembled(i); cadShape = cadCanAssemble ? 'views' : 'raised';
  }
  let AiDialog = $state.raw<typeof AiFurnitureDialog>();
  let aiFile = $state.raw<File | null>(null);
  let PhotoDialog = $state.raw<typeof PhotoFurnitureDialog>();
  let photoFile = $state.raw<File | null>(null);
  let Preview = $state.raw<typeof CustomModelPreview>();
  let open = $state(false), busy = $state(false), saving = $state(false), error = $state(''), status = $state('');
  let prepared = $state.raw<PreparedCustomModel | null>(null);
  let name = $state(''), attribution = $state(''), license = $state(''), sourceUrl = $state(''), width = $state(0), type = $state('');
  const typeGroups = furnitureCategories.map(category => ({ category,
    items: furnitureCatalog.filter(item => item.category === category && !item.symbol) })).filter(group => group.items.length);
  const scale = $derived(prepared && width > 0 ? width / (prepared.dimensions.width * 100) : 1);
  let removal = $state<string | null>(null);
  let controller: AbortController | undefined;
  let generation = 0, projectId: string | undefined;
  function close() {
    generation++; controller?.abort(); controller = undefined;
    prepared?.dispose(); prepared = null; photoFile = null; aiFile = null; open = false; busy = false; saving = false; error = '';
    cad2d = null; cadNote = ''; cadLayout = null;
  }
  onDestroy(currentProject.subscribe(project => {
    if (project?.id !== projectId) { close(); removal = null; status = ''; projectId = project?.id; }
  }));
  onDestroy(close);
  async function choose(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0]; input!.value = '';
    if (file) await load(file);
  }
  async function choosePhoto(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0]; photoInput!.value = '';
    if (!file || !$currentProject) return;
    close(); status = '';
    try { PhotoDialog = (await import('./PhotoFurnitureDialog.svelte')).default; photoFile = file; }
    catch { error = get(t)('photoModel.failed'); }
  }
  async function chooseAi(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0]; aiInput!.value = '';
    if (!file || !$currentProject) return;
    close(); status = '';
    try { AiDialog = (await import('./AiFurnitureDialog.svelte')).default; aiFile = file; }
    catch { error = get(t)('aiModel.error.unavailable'); }
  }
  /** The generated GLB goes through the same checked import, credited to its generator. */
  async function fromAi(model: File) {
    const { AI_SPACE_URL } = await import('$lib/services/aiFurniture');
    aiFile = null;
    nextMeta = { attribution: get(t)('aiModel.attribution'), sourceUrl: AI_SPACE_URL };
    await load(model);
  }
  async function chooseCad(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0]; cadInput!.value = '';
    if (!file || !$currentProject) return;
    close(); status = ''; open = true; busy = true;
    const request = generation, lifetime = new AbortController(); controller = lifetime;
    try {
      const cad = await import('$lib/services/cadFurniture');
      const text = await cad.cadFileText(file, lifetime.signal);
      if (request !== generation) return;
      if (onWorkstation) {
        // Workstations (a manufacturer's 3D blocks, or desks drawn in views): read part by part in the designer.
        const model = cad.dxfToModel(text);
        if (request !== generation) return;
        if (await (await import('$lib/workstation/cadProduct')).isWorkstationDrawing(model)) {
          close(); onWorkstation(file, model); return;
        }
        await cadAsFurniture(file, text, model); return;
      }
      if (onLayout) {
        const found = (await import('$lib/services/cadLayout')).layoutLike(text);
        if (request !== generation) return;
        if (found) { cadLayout = { file, text, ...found }; busy = false; return; }
      }
      await cadAsFurniture(file, text);
    } catch (e) {
      if (request === generation) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); busy = false; }
    }
  }
  /** The drawing as one piece of furniture: 3D at once, 2D through the view / height step. */
  async function cadAsFurniture(file: File, text: string, read?: import('$lib/services/cadFurniture').CadModel) {
    cadLayout = null; busy = true; error = '';
    const request = generation;
    try {
      const cad = await import('$lib/services/cadFurniture');
      const model = read ?? cad.dxfToModel(text), base = file.name.replace(/\.(dxf|dwg)$/i, '');
      const tr = get(t), notes = [tr(model.unit.guessed ? 'cadModel.unitsGuessed' : 'cadModel.units', { unit: model.unit.name })];
      if (model.solidsSkipped) notes.push(tr('cadModel.solidsSkipped', { count: model.solidsSkipped }));
      if (model.kind === '2d') {
        notes.unshift(tr('cadModel.flat'));
        cad2d = { model, base, note: notes.join(' ') }; cadThumbs = model.views.map(v => v.thumb()); setCadTop(model.top);
        busy = false; return;
      }
      await fromCad(model.build(), base, notes.join(' '));
    } catch (e) {
      if (request === generation) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); busy = false; }
    }
  }
  async function raiseCad() {
    const c = cad2d; if (!c || (cadShape === 'raised' && !(cadHeight > 0))) return;
    busy = true; error = '';
    try {
      const group = cadShape === 'views' ? c.model.assembled(cadTop) : c.model.build(cadHeight / 100, cadTop);
      if (!group) throw new Error(get(t)('customModel.failed'));
      await fromCad(group, c.base, c.note);
    }
    catch (e) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); busy = false; }
  }
  /** The drawing as a GLB, through the same checked import; its notes stay in the dialog. */
  async function fromCad(group: import('three').Group, base: string, note: string) {
    const { modelToGLB } = await import('$lib/services/cadFurniture');
    const glb = await modelToGLB(group, base);
    const loading = load(glb); cadNote = note;
    await loading;
  }
  /** A photo cut-out becomes an ordinary GLB and follows the same checked import path. */
  async function fromPhoto(model: File) {
    photoFile = null;
    await load(model);
  }
  /** Credits prefilled for the next import (an AI-generated model names its generator). */
  let nextMeta: { attribution?: string; sourceUrl?: string } = {};
  async function load(file: File) {
    if (!$currentProject) return;
    close(); open = true; busy = true; status = '';
    name = ''; license = ''; type = '';
    attribution = nextMeta.attribution ?? ''; sourceUrl = nextMeta.sourceUrl ?? ''; nextMeta = {};
    const request = generation, lifetime = new AbortController(); controller = lifetime;
    try {
      const [{ prepareCustomModel }, { normalizeImportedGLB }, preview] = await Promise.all([
        import('$lib/services/customModelImport'), import('$lib/services/glbTextureConversion'), import('./CustomModelPreview.svelte'),
      ]);
      if (request !== generation) return;
      Preview = preview.default;
      // AI generators such as TRELLIS embed WebP textures; convert them to JPG/PNG first.
      const source = await normalizeImportedGLB(file);
      if (request !== generation) return;
      const result = await prepareCustomModel(source, lifetime.signal);
      if (request !== generation) { result.dispose(); return; }
      prepared = result; name = result.sourceFilename.replace(/\.glb$/i, ''); width = Math.round(result.dimensions.width * 1000) / 10;
    } catch (e) {
      if (request === generation) error = e instanceof Error ? e.message : get(t)('customModel.failed');
    } finally { if (request === generation) busy = false; }
  }
  async function admit() {
    if (!prepared || saving) return;
    const project = get(currentProject), model = prepared, request = generation;
    if (!project) return;
    saving = true; error = '';
    try {
      const { attachCustomModel } = await import('$lib/services/customModelImport');
      const history = await getSnapshots(project.id);
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
      if (request !== generation) return;
      if (get(currentProject) !== project) throw new Error(get(t)('customModel.changed'));
      const result = attachCustomModel(project, model, { name: name.trim(), attribution: attribution.trim() || undefined,
        license: license.trim() || undefined, sourceUrl: sourceUrl.trim() || undefined, width, catalogId: type || undefined }, history, estimate);
      commitItemDetails(project, result.project, 'Imported custom model');
      close(); status = get(t)(result.reused ? 'customModel.reused' : 'customModel.saved');
    } catch (e) { if (request === generation) error = e instanceof Error ? e.message : get(t)('customModel.failed'); }
    finally { if (request === generation) saving = false; }
  }
  function place(id: string) {
    error = ''; status = '';
    try { if (placeCustomModelAt(id, { x: get(canvasCamX), y: get(canvasCamY) })) status = get(t)('customModel.placed'); }
    catch (e) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); }
  }
  function retype(id: string, catalogId: string) {
    const project = get(currentProject); if (!project) return;
    error = ''; status = '';
    try { commitItemDetails(project, setCustomModelType(project, id, catalogId || undefined), 'Changed custom model type'); status = get(t)('customModel.typeChanged'); }
    catch (e) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); }
  }
  function remove() {
    const project = get(currentProject); if (!project || !removal) return;
    try {
      commitItemDetails(project, removeCustomModel(project, removal), 'Removed custom model');
      removal = null; status = get(t)('customModel.removed');
    } catch (e) { error = e instanceof Error ? e.message : get(t)('customModel.failed'); removal = null; }
  }
</script>
{#snippet typeOptions()}
  <option value="">{$t('customModel.typeGeneric')}</option>
  {#each typeGroups as group (group.category)}
    <optgroup label={catalogCategoryLabels[group.category] ? $t(catalogCategoryLabels[group.category]) : group.category}>
      {#each group.items as item (item.id)}<option value={item.id}>{furnitureName(item.id, $locale)}</option>{/each}
    </optgroup>
  {/each}
{/snippet}
<section class="space-y-2 rounded-lg border border-gray-200 p-2" aria-label={$t('customModel.heading')}>
  <h3 class="text-sm font-semibold">{$t('customModel.heading')}</h3>
  {#if !cadOnly}
  <input bind:this={input} type="file" accept=".glb,model/gltf-binary" class="hidden" onchange={choose} />
  <button class="rounded border border-blue-600 px-3 py-1.5 text-sm text-blue-700" onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); input!.click(); }} disabled={!$currentProject}>{$t('customModel.import')}</button>
  {/if}
  {#if !glbOnly}
  <input bind:this={cadInput} type="file" accept=".dxf,.dwg" class="hidden" onchange={chooseCad} />
  <button class="rounded border border-blue-600 px-3 py-1.5 text-sm text-blue-700" onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); cadInput!.click(); }} disabled={!$currentProject}>{$t('cadModel.open')}</button>
  {/if}
  {#if !cadOnly && !glbOnly}
  <input bind:this={photoInput} type="file" accept="image/jpeg,image/png,image/webp" class="hidden" onchange={choosePhoto} />
  <button class="rounded border border-blue-600 px-3 py-1.5 text-sm text-blue-700" onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); photoInput!.click(); }} disabled={!$currentProject}>{$t('photoModel.open')}</button>
  <input bind:this={aiInput} type="file" accept="image/jpeg,image/png,image/webp" class="hidden" onchange={chooseAi} />
  <button class="rounded border border-violet-600 px-3 py-1.5 text-sm text-violet-700" onclick={(event) => { event.currentTarget.focus({ preventScroll: true }); aiInput!.click(); }} disabled={!$currentProject}>✨ {$t('aiModel.open')}</button>
  {/if}
  {#if !cadOnly}<p class="text-xs text-gray-500">{$t('customModel.help')}</p>{/if}
  {#if !glbOnly}<p class="text-xs text-gray-500">{$t('cadModel.help')}</p>{/if}
  {#if !cadOnly && !glbOnly}
  <p class="text-xs text-gray-500">{$t('aiModel.help')}</p>
  <p class="text-xs text-gray-500">{$t('photoModel.help')}</p>
  {/if}
  {#each $currentProject?.customModels ?? [] as model (model.id)}
    <div class="rounded border border-gray-200 p-2 text-xs">
      <strong class="break-words">{model.name}</strong>
      <p>{model.width.toFixed(1)} × {model.depth.toFixed(1)} × {model.height.toFixed(1)} cm</p>
      <label class="mt-1 flex items-center gap-1">{$t('customModel.type')}
        <select aria-label={$t('customModel.type')} class="min-w-0 flex-1 rounded border p-0.5" value={model.catalogId ?? ''} onchange={event => retype(model.id, event.currentTarget.value)}>{@render typeOptions()}</select>
      </label>
      {#if model.attribution}<p class="break-words">{model.attribution}</p>{/if}
      {#if model.license}<p class="break-words">{model.license}</p>{/if}
      {#if model.sourceUrl}<a class="text-blue-700 underline" href={model.sourceUrl} target="_blank" rel="noopener noreferrer">{$t('customModel.source')}</a>{/if}
      <div class="mt-1 flex flex-wrap gap-2">
        <button class="text-blue-700 underline" onclick={() => place(model.id)}>{$t('customModel.place')}</button>
        <button class="text-red-700 underline" onclick={() => { error = ''; removal = model.id; }}>{$t('customModel.remove')}</button>
      </div>
    </div>
  {/each}
  {#if !open && error}<p role="alert" class="text-xs text-red-700">{customModelError(error, $locale)}</p>{/if}
  {#if status}<p role="status" class="text-xs text-gray-600">{status}</p>{/if}
</section>
{#if open}
  <dialog use:modalDialog oncancel={event => { event.preventDefault(); close(); }} class="m-auto max-h-[90vh] w-[min(32rem,94vw)] overflow-y-auto rounded-xl p-5 shadow-xl backdrop:bg-black/40" aria-labelledby="custom-model-title">
    <h2 id="custom-model-title" class="text-lg font-semibold">{$t('customModel.import')}</h2>
    {#if busy}<p role="status" class="my-4">{$t('customModel.loading')}</p>{/if}
    {#if cadLayout && !busy}
      <div class="my-3 space-y-3" role="group" aria-label={$t('cadModel.layoutTitle')}>
        <p class="text-sm">{$t('cadModel.layoutFound', { w: cadLayout.w, d: cadLayout.d })}</p>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="rounded bg-gray-900 px-3 py-2 text-sm font-semibold text-white"
            onclick={() => { const l = cadLayout!; close(); onLayout?.(l.file, l.text); }}>{$t('cadModel.openLayout')}</button>
          <button type="button" class="rounded border border-gray-300 px-3 py-2 text-sm"
            onclick={() => { const l = cadLayout!; void cadAsFurniture(l.file, l.text); }}>{$t('cadModel.asFurniture')}</button>
        </div>
      </div>
    {/if}
    {#if cad2d && !prepared && !busy}
      <form onsubmit={event => { event.preventDefault(); void raiseCad(); }} class="my-3 space-y-2">
        <p class="text-sm">{cad2d.note}</p>
        {#if cad2d.model.views.length > 1}
          <fieldset>
            <legend class="mb-1 text-sm font-medium">{$t('cadModel.whichTop', { count: cad2d.model.views.length })}</legend>
            <div class="flex flex-wrap gap-2">
              {#each cad2d.model.views as view, i (i)}
                <label class="w-28 cursor-pointer rounded border p-1 text-center text-xs {i === cadTop ? 'border-blue-600 ring-2 ring-blue-300' : 'border-gray-300'}">
                  <input type="radio" name="cad-top" class="sr-only" checked={i === cadTop} onchange={() => setCadTop(i)} />
                  {#if cadThumbs[i]}<img src={cadThumbs[i]} alt="" width="96" height="96" class="mx-auto" />{/if}
                  <span class="block break-words">{view.label || $t('cadModel.view', { n: i + 1 })}</span>
                </label>
              {/each}
            </div>
          </fieldset>
        {/if}
        <p class="text-xs text-gray-600">{$t('cadModel.footprint', { width: (cad2d.model.views[cadTop].size.width * 100).toFixed(1), depth: (cad2d.model.views[cadTop].size.depth * 100).toFixed(1) })}</p>
        {#if cadCanAssemble}
          <fieldset class="space-y-1 text-sm">
            <label class="flex items-start gap-2"><input type="radio" name="cad-shape" value="views" bind:group={cadShape} class="mt-1" />{$t('cadModel.shapeViews')}</label>
            <label class="flex items-start gap-2"><input type="radio" name="cad-shape" value="raised" bind:group={cadShape} class="mt-1" />{$t('cadModel.shapeRaised')}</label>
          </fieldset>
        {/if}
        {#if cadShape === 'raised'}
          <label class="block text-sm">{$t('cadModel.height')}<input type="number" required min="1" max="1000" step="0.5" bind:value={cadHeight} class="block w-full rounded border p-2" /></label>
          <p class="text-xs text-gray-500">{$t(cadHeightRead ? 'cadModel.heightRead' : 'cadModel.heightHelp')}</p>
        {/if}
        <button class="rounded bg-blue-700 px-3 py-2 text-sm text-white">{$t('cadModel.continue')}</button>
      </form>
    {/if}
    {#if prepared && cadNote}<p class="my-2 text-xs text-gray-700">{cadNote}</p>{/if}
    {#if prepared}
      {#if Preview}<Preview model={prepared} />{/if}
      <p class="my-2 text-xs text-gray-600">{$t('customModel.dimensions', { width: (prepared.dimensions.width * 100 * scale).toFixed(1), depth: (prepared.dimensions.depth * 100 * scale).toFixed(1), height: (prepared.dimensions.height * 100 * scale).toFixed(1) })}</p>
      <form onsubmit={event => { event.preventDefault(); void admit(); }} class="space-y-2">
        <label class="block text-sm">{$t('customModel.realWidth')}<input type="number" required min="0.1" max="100000" step="0.1" bind:value={width} class="block w-full rounded border p-2" /></label>
        <p class="text-xs text-gray-500">{$t('customModel.realWidthHelp')}</p>
        <label class="block text-sm">{$t('customModel.name')}<input required maxlength="256" bind:value={name} class="block w-full rounded border p-2" /></label>
        <label class="block text-sm">{$t('customModel.type')}<select aria-label={$t('customModel.type')} bind:value={type} class="block w-full rounded border p-2">{@render typeOptions()}</select></label>
        <p class="text-xs text-gray-500">{$t('customModel.typeHelp')}</p>
        <label class="block text-sm">{$t('customModel.attribution')}<textarea maxlength="2048" bind:value={attribution} class="block w-full rounded border p-2"></textarea></label>
        <label class="block text-sm">{$t('customModel.license')}<input maxlength="256" bind:value={license} class="block w-full rounded border p-2" /></label>
        <label class="block text-sm">{$t('customModel.source')}<input type="url" maxlength="2048" bind:value={sourceUrl} class="block w-full rounded border p-2" /></label>
        <button disabled={saving} class="rounded bg-blue-700 px-3 py-2 text-sm text-white">{$t(saving ? 'customModel.saving' : 'customModel.add')}</button>
      </form>
    {/if}
    {#if error}<p role="alert" class="my-2 text-sm text-red-700">{customModelError(error, $locale)}</p>{/if}
    <button type="button" onclick={close} class="mt-3 rounded border px-3 py-2 text-sm">{$t('customModel.cancel')}</button>
  </dialog>
{/if}
{#if photoFile && PhotoDialog}
  <PhotoDialog file={photoFile} onCreate={fromPhoto} onCancel={() => photoFile = null} />
{/if}
{#if aiFile && AiDialog}
  <AiDialog file={aiFile} onCreate={fromAi} onCancel={() => aiFile = null} />
{/if}
{#if removal}
  <dialog use:modalDialog oncancel={event => { event.preventDefault(); removal = null; }} aria-label={$t('customModel.remove')} class="m-auto max-w-sm rounded-xl p-5 shadow-xl backdrop:bg-black/40">
    <p class="mb-3">{$t('customModel.removeConfirm')}</p>
    <button onclick={remove} class="rounded bg-red-700 px-3 py-2 text-white">{$t('customModel.remove')}</button>
    <button onclick={() => removal = null} class="ml-2 rounded border px-3 py-2">{$t('customModel.cancel')}</button>
  </dialog>
{/if}
