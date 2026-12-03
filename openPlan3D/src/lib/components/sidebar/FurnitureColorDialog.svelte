<script lang="ts">
  /** Big 3D view of one placed piece for colouring it part by part (furnitureParts.ts):
   *  click a part on the model (or in the list), pick its colour; optionally for every piece
   *  of the same kind on the floor at once. */
  import * as THREE from 'three';
  import { untrack } from 'svelte';
  import { en } from '$lib/i18n/locales/en';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
  import { t, locale, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { activeFloor, currentProject, matchingFurniture, updateFurnitureAppearance, applyAppearanceToMatching } from '$lib/stores/project';
  import { getCatalogItem } from '$lib/utils/furnitureCatalog';
  import { furnitureName, customModelName } from '$lib/i18n/furnitureNames';
  import { createPlacedFurnitureModel } from '$lib/utils/furnitureModelLoader';
  import { getModelFile } from '$lib/utils/furnitureModelFiles';
  import { disposeModel, loadCatalogModel } from '$lib/utils/furnitureModelResources';
  import { modelParts, partAtHit, regionInfo, regionMaterial, type FurniturePart, type RegionInfo } from '$lib/utils/furnitureParts';
  import type { FurnitureItem } from '$lib/models/types';

  let { itemId, onClose }: { itemId: string; onClose: () => void } = $props();

  const PRESETS = ['#ffffff', '#f5f5dc', '#d8d2c4', '#c9c6c0', '#9ca3af', '#6b7280', '#374151', '#1f2937', '#000000',
    '#d2b48c', '#c49a6c', '#8b5a2b', '#6b4a33', '#4a3223', '#7f1d1d', '#dc143c', '#ea580c', '#daa520',
    '#228b22', '#4d5a3a', '#0f766e', '#1e3a8a', '#191970', '#3b5b7a', '#6d28d9', '#be185d'];

  // A copy: the store edits items in place, so the same object would not count as a change.
  let item = $derived.by((): FurnitureItem | null => {
    const fi = $activeFloor?.furniture.find(f => f.id === itemId);
    return fi ? JSON.parse(JSON.stringify(fi)) : null;
  });
  let matching = $derived(item ? matchingFurniture(item) : []);
  let name = $derived(item ? customModelName(item, $currentProject) ?? (getCatalogItem(item.catalogId) ? furnitureName(item.catalogId, $locale) : $t('furnitureProperties.fallback')) : '');
  let parts = $state<FurniturePart[]>([]);
  let regions: RegionInfo | null = null;
  let selected = $state<string>('whole');          // 'whole' or a part id
  let linked = $state(false);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let note = $state('');
  let host = $state<HTMLDivElement>();

  $effect(() => { if (!item) onClose(); });

  const partLabel = (p: FurniturePart): string => {
    if (p.kind === 'region') return $t('furnitureColors.region', { n: Number(p.name) + 1 });
    const key = `furnitureColors.part.${p.name}`;
    if (Object.hasOwn(en, key)) return $t(key as TranslationKey);
    return p.name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim() || $t('furnitureColors.part._defaultMat');
  };
  const currentColor = (id: string, fi: FurnitureItem | null) => id === 'whole'
    ? fi?.color ?? getCatalogItem(fi?.catalogId ?? '')?.color ?? '#888888'
    : fi?.partColors?.[id] ?? parts.find(p => p.id === id)?.swatch ?? '#888888';
  let selectedLabel = $derived(selected === 'whole' ? $t('furnitureColors.whole') : partLabel(parts.find(p => p.id === selected) ?? parts[0]));

  function targets() { return linked ? matching.map(fi => fi.id) : [itemId]; }
  function setColor(color: string | undefined) {
    if (!item) return;
    if (selected === 'whole') { updateFurnitureAppearance(targets(), { color }); return; }
    const next = { ...item.partColors ?? {} };
    if (color) next[selected] = color.toLowerCase(); else delete next[selected];
    updateFurnitureAppearance(targets(), { partColors: Object.keys(next).length ? next : undefined });
  }
  function resetAll() { updateFurnitureAppearance(targets(), { color: undefined, partColors: undefined }); }
  function applyAll() {
    const n = applyAppearanceToMatching(itemId);
    note = $t('furnitureProperties.appliedToAll', { count: n });
  }

  // The parts, from a fresh copy of the model (the placed one may already be recoloured).
  let kind = $derived(item ? JSON.stringify([item.catalogId, item.customModelId ?? null]) : '');
  $effect(() => {
    if (!kind) return;
    const [catalogId, customModelId] = JSON.parse(kind) as [string, string | null];
    const fi = { catalogId, customModelId };
    let alive = true, release = () => {};
    const load = async (): Promise<THREE.Group | null> => {
      if (fi.customModelId) {
        const project = untrack(() => $currentProject); if (!project) return null;
        const { acquireCustomModel } = await import('$lib/services/customModelResources');
        const lease = acquireCustomModel(project, fi.customModelId); release = lease.release;
        return lease.model;
      }
      const file = getModelFile(fi.catalogId);
      return file ? loadCatalogModel(file) : null;
    };
    load().then(model => {
      if (!model) return;
      if (alive) {
        parts = modelParts(model);
        const region = regionMaterial(model);
        regions = parts[0]?.kind === 'region' && region
          ? regionInfo(region.material.map!.image as { width: number; height: number } & CanvasImageSource, region.meshes) : null;
      }
      disposeModel(model); release();
    }).catch(() => {});
    return () => { alive = false; };
  });

  // The 3D view. The scene is built once; the piece is rebuilt whenever its look changes.
  let showItem: (fi: FurnitureItem) => void = () => {};
  let shown = '';
  let flash: (id: string) => void = () => {};
  $effect(() => {
    if (!host) return;
    const element = host;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
    catch { status = 'failed'; return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    element.append(renderer.domElement);
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.setAttribute('aria-label', untrack(() => $t('furnitureColors.previewLabel')));
    renderer.domElement.style.cursor = 'pointer';
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#eef0f3');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8f8a82, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.8), fill = new THREE.DirectionalLight(0xffffff, 0.5);
    scene.add(key, fill);
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false; controls.enableDamping = false;
    let model: THREE.Group | null = null, framed = false, frame = 0;
    const render = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      key.position.copy(camera.position).add(new THREE.Vector3(0, camera.position.length() * 0.6, 0));
      fill.position.copy(camera.position).multiplyScalar(-1).setY(camera.position.y);
      renderer.render(scene, camera);
    }); };
    const fit = () => {
      if (!model || framed) return;
      const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()).length() || 100;
      const center = box.getCenter(new THREE.Vector3());
      camera.near = size / 100; camera.far = size * 50; camera.updateProjectionMatrix();
      controls.target.copy(center); controls.minDistance = size * 0.4; controls.maxDistance = size * 5;
      camera.position.copy(center).add(new THREE.Vector3(0.75, 0.55, 1).normalize().multiplyScalar(size * 1.5));
      controls.update(); framed = true;
    };
    showItem = (fi: FurnitureItem) => {
      const copy: FurnitureItem = { ...fi, position: { x: 0, y: 0 }, rotation: 0, elevation: 0,
        scale: { x: Math.abs(fi.scale?.x ?? 1), y: Math.abs(fi.scale?.y ?? 1), z: Math.abs(fi.scale?.z ?? 1) } };
      const next = createPlacedFurnitureModel(copy, () => { if (model === next) { status = 'ready'; fit(); render(); } }, untrack(() => $currentProject) ?? undefined);
      if (!next) { status = 'failed'; return; }
      if (model) { scene.remove(model); disposeModel(model); }
      model = next; scene.add(model);
      // Catalogue pieces without a model file stay procedural: ready at once.
      if (!fi.customModelId && !getModelFile(fi.catalogId)) status = 'ready';
      fit(); render();
    };
    flash = (id: string) => {
      if (!model || !id.startsWith('m:')) return;
      const mats: THREE.MeshStandardMaterial[] = [];
      model.traverse(o => { if (o instanceof THREE.Mesh) for (const m of Array.isArray(o.material) ? o.material : [o.material])
        if (m instanceof THREE.MeshStandardMaterial && `m:${m.name || ''}` === id && !mats.includes(m)) mats.push(m); });
      const before = mats.map(m => [m.emissive.clone(), m.emissiveIntensity] as const);
      mats.forEach(m => { m.emissive.set(0x3b82f6); m.emissiveIntensity = 0.45; }); render();
      const target = model;
      setTimeout(() => { if (model !== target) return; mats.forEach((m, i) => { m.emissive.copy(before[i][0]); m.emissiveIntensity = before[i][1]; }); render(); }, 450);
    };
    // A click (not a drag) picks the part under the pointer.
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      if (!down || !model || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
      down = null;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
      const hit = ray.intersectObject(model, true)[0];
      const id = hit ? partAtHit(hit, parts, regions) : null;
      if (id) { selected = id; flash(id); }
      else if (hit) selected = 'whole';
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    controls.addEventListener('change', render);
    const resize = () => {
      const w = Math.max(1, element.clientWidth), h = Math.max(1, element.clientHeight);
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); render();
    };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    shown = ''; untrack(() => { if (item) { shown = look; showItem(item); } });
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onDown); renderer.domElement.removeEventListener('pointerup', onUp);
      if (model) { scene.remove(model); disposeModel(model); }
      renderer.dispose(); renderer.domElement.remove(); showItem = () => {}; flash = () => {};
    };
  });
  // Rebuild the piece when its look changes (not when it is moved on the plan).
  let look = $derived(item ? JSON.stringify([item.catalogId, item.customModelId, item.color, item.material, item.partColors, item.width, item.depth, item.height]) : '');
  $effect(() => { const l = look; untrack(() => { if (item && l !== shown) { shown = l; showItem(item); } }); });
</script>

<dialog use:modalDialog oncancel={e => { e.preventDefault(); onClose(); }}
  class="m-auto h-[min(46rem,92vh)] w-[min(72rem,96vw)] overflow-hidden rounded-xl p-0 shadow-xl backdrop:bg-black/40" aria-labelledby="furniture-colors-title">
  <div class="flex h-full flex-col md:flex-row">
    <div class="relative min-h-[16rem] flex-1 bg-gray-100">
      <div bind:this={host} class="absolute inset-0"></div>
      {#if status === 'loading'}<p class="pointer-events-none absolute left-3 top-3 rounded bg-white/85 px-2 py-1 text-xs text-gray-600">{$t('furnitureColors.loading')}</p>{/if}
      {#if status === 'failed'}<p class="absolute left-3 top-3 right-3 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{$t('furnitureColors.unavailable')}</p>{/if}
    </div>
    <div class="flex w-full flex-col gap-3 overflow-y-auto border-l border-gray-200 p-4 md:w-80">
      <div>
        <h2 id="furniture-colors-title" class="text-base font-semibold">{$t('furnitureColors.title', { name })}</h2>
        <p class="mt-1 text-xs text-gray-500">{$t('furnitureColors.intro')}</p>
      </div>

      <div role="radiogroup" aria-label={$t('furnitureColors.parts')}>
        <span class="mb-1 block text-xs font-medium text-gray-500">{$t('furnitureColors.parts')}</span>
        <div class="space-y-1">
          {#each [{ id: 'whole', label: $t('furnitureColors.whole') }, ...parts.map(p => ({ id: p.id, label: partLabel(p) }))] as row (row.id)}
            <button type="button" role="radio" aria-checked={selected === row.id}
              class="flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-sm transition-colors {selected === row.id ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}"
              onclick={() => { selected = row.id; flash(row.id); }}>
              <span class="h-5 w-5 shrink-0 rounded border border-gray-300" style="background-color: {currentColor(row.id, item)}"></span>
              <span class="flex-1">{row.label}</span>
              {#if row.id !== 'whole' && item?.partColors?.[row.id]}<span class="text-[10px] text-blue-600">●</span>{/if}
            </button>
          {/each}
        </div>
        {#if !parts.length && status === 'ready'}<p class="mt-1 text-xs text-gray-500">{$t('furnitureColors.noParts')}</p>{/if}
      </div>

      <div>
        <span class="mb-1.5 block text-xs font-medium text-gray-500">{$t('furnitureColors.partColor', { part: selectedLabel })}</span>
        <div class="grid grid-cols-9 gap-1.5">
          {#each PRESETS as color}
            <button type="button"
              class="h-6 w-6 rounded border-2 transition-colors hover:border-gray-400 {currentColor(selected, item).toLowerCase() === color ? 'border-blue-500 ring-1 ring-blue-200' : 'border-gray-200'}"
              style="background-color: {color}" title={$t('furnitureProperties.colorValue', { color })}
              aria-label={$t('furnitureProperties.colorValue', { color })} onclick={() => setColor(color)}></button>
          {/each}
        </div>
        <div class="mt-2 flex items-center gap-2">
          <span class="text-xs text-gray-500">{$t('furnitureProperties.custom')}</span>
          <input type="color" aria-label={$t('furnitureProperties.customColor')} value={currentColor(selected, item)}
            oninput={e => setColor((e.target as HTMLInputElement).value)} class="h-7 w-10 cursor-pointer rounded border border-gray-200" />
          <button type="button" class="ml-auto text-xs text-blue-700 underline disabled:text-gray-400 disabled:no-underline"
            disabled={selected === 'whole' ? !item?.color : !item?.partColors?.[selected]}
            onclick={() => setColor(undefined)}>{selected === 'whole' ? $t('furnitureColors.original') : $t('furnitureColors.resetPart')}</button>
        </div>
      </div>

      {#if matching.length > 1}
        <div class="space-y-2 rounded-lg border border-gray-200 p-2">
          <label class="flex items-start gap-2 text-sm">
            <input type="checkbox" bind:checked={linked} class="mt-0.5" />
            <span>{$t('furnitureColors.linked', { count: matching.length, name })}</span>
          </label>
          <button type="button" class="w-full rounded-md border border-blue-200 bg-blue-50 py-1.5 text-sm text-blue-700 hover:bg-blue-100" onclick={applyAll}>
            {$t('furnitureColors.applyAll', { count: matching.length })}</button>
          {#if note}<p class="text-xs text-green-700" role="status">{note}</p>{/if}
        </div>
      {/if}

      <div class="mt-auto flex gap-2 pt-2">
        <button type="button" class="rounded-md border border-gray-200 px-3 py-1.5 text-sm hover:bg-gray-50" onclick={resetAll}>{$t('furnitureColors.resetAll')}</button>
        <button type="button" class="ml-auto rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500" onclick={onClose}>{$t('furnitureColors.done')}</button>
      </div>
    </div>
  </div>
</dialog>
