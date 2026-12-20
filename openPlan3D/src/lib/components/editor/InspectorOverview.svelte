<script lang="ts">
  /** The office editor's inspector with nothing selected: the project, this floor, and the canvas settings. */
  import { t } from '$lib/i18n';
  import { onMount } from 'svelte';
  import { currentProject, activeFloor, snapEnabled, layerVisibility } from '$lib/stores/project';
  import { projectSettings } from '$lib/stores/settings';
  import { canvasGrid } from '$lib/stores/editorUi';
  import { loadProjectMeta, type ProjectMeta } from '$lib/shell/projectMeta';
  import { typeKey, statusKey } from '$lib/shell/labels';
  import EdIcon from './EdIcon.svelte';

  let { is3D = false }: { is3D?: boolean } = $props();

  let meta = $state<ProjectMeta | null>(null);
  onMount(() => {
    const id = $currentProject?.id;
    if (!id) return;
    loadProjectMeta().then(all => { meta = all[id] ?? null; }).catch(() => { meta = null; });
  });

  const counts = $derived.by(() => {
    const f = $activeFloor;
    if (!f) return null;
    const pieces = f.furniture.filter(item => item.catalogId !== 'chair_spot' && item.catalogId !== 'table_spot');
    return {
      walls: f.walls.length,
      openings: f.doors.length + f.windows.length,
      furniture: pieces.length,
      workstations: pieces.filter(item => item.workstation).length,
    };
  });
  const floorName = $derived($activeFloor?.name ?? '');
  const GRID_SIZES = [10, 25, 50, 100];
</script>

<div class="ov">
  <section>
    <h3>{$t('editor.inspector.project')}</h3>
    <p class="ov-name">{$currentProject?.name ?? ''}</p>
    {#if meta && (meta.customer || meta.type || meta.status)}
      <dl class="ov-meta">
        {#if meta.customer}<dt>{$t('editor.inspector.customer')}</dt><dd>{meta.customer}</dd>{/if}
        {#if meta.type}<dt>{$t('editor.inspector.type')}</dt><dd>{$t(typeKey(meta.type))}</dd>{/if}
        <dt>{$t('editor.inspector.status')}</dt><dd>{$t(statusKey(meta.status))}</dd>
      </dl>
    {/if}
  </section>

  {#if counts}
    <section>
      <h3>{floorName || $t('editor.inspector.floor')}</h3>
      <div class="ov-stats">
        <div><b>{counts.walls}</b><span>{$t('editor.inspector.walls')}</span></div>
        <div><b>{counts.openings}</b><span>{$t('editor.inspector.openings')}</span></div>
        <div><b>{counts.furniture}</b><span>{$t('editor.inspector.furniture')}</span></div>
        <div><b>{counts.workstations}</b><span>{$t('editor.inspector.workstations')}</span></div>
      </div>
    </section>
  {/if}

  {#if !is3D}
    <section>
      <h3 class="ov-head">{$t('editor.inspector.canvas')}<span class="ov-scope">{$t('editor.inspector.allProjects')}</span></h3>
      <p class="ov-scope-note">{$t('editor.inspector.globalNote')}</p>
      <label class="ov-row"><span>{$t('editor.inspector.grid')}</span>
        <input type="checkbox" role="switch" checked={$canvasGrid} onchange={(e) => canvasGrid.set(e.currentTarget.checked)} /></label>
      <label class="ov-row"><span>{$t('editor.inspector.snap')}</span>
        <input type="checkbox" role="switch" checked={$snapEnabled} onchange={(e) => snapEnabled.set(e.currentTarget.checked)} /></label>
      <label class="ov-row"><span>{$t('editor.inspector.gridSize')}</span>
        <select value={$projectSettings.gridSize} onchange={(e) => projectSettings.update(s => ({ ...s, gridSize: Number(e.currentTarget.value) }))}>
          {#each GRID_SIZES as size (size)}<option value={size}>{size} cm</option>{/each}
          {#if !GRID_SIZES.includes($projectSettings.gridSize)}<option value={$projectSettings.gridSize}>{$projectSettings.gridSize} cm</option>{/if}
        </select></label>
      <label class="ov-row"><span>{$t('editor.inspector.units')}</span>
        <select value={$projectSettings.units} onchange={(e) => projectSettings.update(s => ({ ...s, units: e.currentTarget.value as 'metric' | 'imperial' }))}>
          <option value="metric">{$t('editor.inspector.metric')}</option>
          <option value="imperial">{$t('editor.inspector.imperial')}</option>
        </select></label>
    </section>
    <section>
      <h3 class="ov-head">{$t('editor.inspector.display')}<span class="ov-scope">{$t('editor.inspector.allProjects')}</span></h3>
      <label class="ov-row"><span>{$t('editor.inspector.dimensions')}</span>
        <input type="checkbox" role="switch" checked={$projectSettings.showDimensions} onchange={(e) => projectSettings.update(s => ({ ...s, showDimensions: e.currentTarget.checked }))} /></label>
      <label class="ov-row"><span>{$t('editor.inspector.showFurniture')}</span>
        <input type="checkbox" role="switch" checked={$layerVisibility.furniture} onchange={(e) => layerVisibility.update(v => ({ ...v, furniture: e.currentTarget.checked }))} /></label>
      <label class="ov-row"><span>{$t('editor.inspector.roomLabels')}</span>
        <input type="checkbox" role="switch" checked={$layerVisibility.roomLabels} onchange={(e) => layerVisibility.update(v => ({ ...v, roomLabels: e.currentTarget.checked }))} /></label>
    </section>
  {/if}

  <p class="ov-hint"><EdIcon name="info" size={16} /><span>{$t(is3D ? 'editor.inspector.hint3d' : 'editor.inspector.hint')}</span></p>
</div>

<style>
  .ov { display: flex; flex-direction: column; gap: 18px; color: #252925; }
  section { display: flex; flex-direction: column; gap: 8px; }
  section + section { padding-top: 16px; border-top: 1px solid #efece5; }
  h3 { font-size: 11px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: #8b877c; }
  .ov-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ov-scope { font-size: 10.5px; font-weight: 600; letter-spacing: .02em; text-transform: none; color: #4f6131; background: #eef2e4; border-radius: 999px; padding: 2px 8px; }
  .ov-scope-note { margin-top: -2px; font-size: 11.5px; line-height: 1.4; color: #8b877c; }
  .ov-name { font-size: 15px; font-weight: 600; line-height: 1.3; word-break: break-word; }
  .ov-meta { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-size: 12.5px; }
  .ov-meta dt { color: #8b877c; }
  .ov-meta dd { color: #3d413c; min-width: 0; overflow-wrap: anywhere; }
  .ov-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ov-stats div { display: flex; flex-direction: column; padding: 8px 10px; border-radius: 10px; background: #f6f4ef; }
  .ov-stats b { font-size: 17px; font-weight: 650; font-variant-numeric: tabular-nums; }
  .ov-stats span { font-size: 11.5px; color: #6e6a60; }
  .ov-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 32px; font-size: 13px; color: #3d413c; cursor: pointer; }
  .ov-row select { height: 30px; border: 1px solid #ddd8cd; border-radius: 7px; padding: 0 6px; font-size: 12.5px; background: #fff; }
  .ov-row input[type="checkbox"] { appearance: none; width: 34px; height: 20px; border-radius: 999px; background: #d6d1c6; position: relative; cursor: pointer; transition: background .15s; flex: none; }
  .ov-row input[type="checkbox"]::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .25); transition: transform .15s; }
  .ov-row input[type="checkbox"]:checked { background: #657c3e; }
  .ov-row input[type="checkbox"]:checked::after { transform: translateX(14px); }
  .ov-row input:focus-visible, .ov-row select:focus-visible { outline: 2px solid #657c3e; outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .ov-row input, .ov-row input::after { transition: none; } }
  .ov-hint { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; line-height: 1.45; color: #6e6a60; background: #f6f4ef; border-radius: 10px; padding: 10px 12px; }
  .ov-hint :global(svg) { flex: none; margin-top: 1px; }
</style>
