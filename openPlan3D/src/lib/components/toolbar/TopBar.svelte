<script lang="ts">
  import { t, locale } from '$lib/i18n';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  let { onToggleLayers, layersOpen = false, onToggleHistory, historyOpen = false, onShowHelp }: { onToggleLayers?: () => void; layersOpen?: boolean; onToggleHistory?: (trigger: HTMLButtonElement) => void; historyOpen?: boolean; onShowHelp?: () => void } = $props();
  import EdIcon from '$lib/components/editor/EdIcon.svelte';
  import { canvasGrid, requestFit, previewMode, walkthroughPanelRequest } from '$lib/stores/editorUi';
  import { workstationAiUrl } from '$lib/workstation/aiWorkstations';
  import type WorkstationAiDialog from '$lib/components/sidebar/WorkstationAiDialog.svelte';
  import { captureMain3DPNG } from '$lib/utils/captureMain3D';
  import ExportNotice from '$lib/components/ExportNotice.svelte';
  import { exportNotice, exportPNGWithFeedback, exportPDFWithFeedback as exportPDF, exportSVGWithFeedback, exportDXFWithFeedback, exportDWGWithFeedback, downloadInterchangeJson, openInSiblingPlanner, USER_GUIDE_URL } from '$lib/stores/exportNotice';
  import { SIBLING_PLANNERS, type SiblingPlannerId } from '$lib/utils/transferLink';
  import { interchangeProjectName } from '$lib/utils/interchange';
  import { modalDialog, hasOpenModal } from '$lib/utils/modalDialog';
  import { focusInlineEditor } from '$lib/utils/inlineEditorFocus';
  import { MAX_FLOOR_NAME_LENGTH } from '$lib/utils/floors';
  import { openProject, openStoredProject } from '$lib/services/projectOpening';
  import { saveConflict, savingCopy, saveCurrentAsCopy } from '$lib/stores/saveStatus';
  import ImportError from '$lib/components/ImportError.svelte';
  import ProjectPackageDialog from '$lib/components/ProjectPackageDialog.svelte';
  import LibraryRestoreDialog from '$lib/components/LibraryRestoreDialog.svelte';
  import { isLibraryBackup, LibraryBackupFileError } from '$lib/services/libraryRestore';
  import AssistantShareDialog from '$lib/components/AssistantShareDialog.svelte';
  import { onMount, onDestroy } from 'svelte';
  import { loadShopProducts, openQuote, quoteItems, quoteUrl, shopProducts } from '$lib/services/shopQuote';
  import { planQuoteEnabled } from '$lib/services/planQuote';
  import PlanQuoteDialog from '$lib/components/quote/PlanQuoteDialog.svelte';
  import { base } from '$app/paths';
  import { orderedFloors } from '$lib/utils/floors';
  let quoteHint = $state(false);
  /** Office site (Phase 8): the quote is made here from everything in the plan that is a product, priced by the
   *  catalogue server. Elsewhere the store pieces go to the hosting site's quote page, as before. */
  const planQuotes = planQuoteEnabled();
  let planQuoteOpen = $state(false);
  function startQuote() {
    if (planQuotes) { planQuoteOpen = true; return; }
    const counts = quoteItems($currentProject, $shopProducts);
    if (Object.keys(counts).length) openQuote(counts); else quoteHint = true;
  }
  const quoteTip = () => planQuotes ? $t('planQuote.tooltip') : quoteHint ? $t('quote.empty') : $t('quote.tooltip');
  onMount(() => loadShopProducts());
  import type { FloorPosition, FloorSeed } from '$lib/stores/project';
  import { currentProject, viewMode, undo, redo, addFloor, removeFloor, renameFloor, setActiveFloor, updateProjectName, createDefaultProject, snapEnabled, canvasZoom, canvasMinimumZoom, panMode, showFurnitureStore, layerVisibility, activeFloor, selectedElementId, elevationWallId, elevationPickMode, selectedTool, activateMeasurementTool } from '$lib/stores/project';
  import { isWorkplace } from '$lib/utils/siteMode';
  /** Workplace plan: the toolbar in the Rockworth look (styles at the end), with a Measure button since
   *  the Build tab is not offered there. Same controls and handlers as elsewhere. */
  const workplace = isWorkplace();
  import { get } from 'svelte/store';
  import type { Floor } from '$lib/models/types';
  import { exportAsJSON } from '$lib/utils/export';
  import { createProjectFromRoomPlan, extractRoomJsonFromZip, isRoomPlanJson } from '$lib/utils/roomplanImport';
  import SettingsDialog from './SettingsDialog.svelte';
  import AreaSummaryPanel from '$lib/components/sidebar/AreaSummaryPanel.svelte';
  import { saveState, saveError, lastSavedAt, manualSave, autoSave, initAutoSave } from '$lib/stores/saveStatus';
  import { initVersionHistory, stopVersionHistory, snapshotOnAction } from '$lib/stores/versionHistory';
  import VersionHistoryPanel from './VersionHistoryPanel.svelte';

  const openingLifetime = new AbortController();
  onDestroy(() => openingLifetime.abort());

  let importError = $state<string | null>(null);
  let packageError = $state<string | null>(null);
  let packageOpen = $state(false);
  /** A library backup given to Import JSON opens in Restore library backup instead. */
  let restoreFile = $state.raw<File | null>(null);
  let assistantShareProject = $state<import('$lib/models/types').Project | null>(null);

  let settingsOpen = $state(false);
  let areaOpen = $state(false);
  let versionHistoryOpen = $state(false);

  let projectName = $state('');
  let mode = $state<'2d' | '3d'>('2d');
  let floors: Floor[] = $state([]);
  let activeFloorId = $state('');
  let editingName = $state(false);
  let exportOpen = $state(false);
  import { triggerTip } from '$lib/stores/onboarding.svelte';
  let exportRef: HTMLDivElement | undefined = $state();
  // Workplace bar: the AI and Share menus, and the workstation generator opened from AI.
  let aiOpen = $state(false), shareOpen = $state(false);
  let aiRef: HTMLDivElement | undefined = $state(), shareRef: HTMLDivElement | undefined = $state();
  let wsAiOpen = $state(false);
  let WsAiDialog = $state.raw<typeof WorkstationAiDialog>();
  async function openWorkstationAi() {
    aiOpen = false;
    WsAiDialog ??= (await import('$lib/components/sidebar/WorkstationAiDialog.svelte')).default;
    wsAiOpen = true;
  }
  /** The realistic walkthrough is made in the 3D view, from its walkthrough video panel. */
  function openWalkthrough() {
    aiOpen = false;
    viewMode.set('3d');
    walkthroughPanelRequest.update(n => n + 1);
  }
  /** Preview: the design in 3D on the whole window; Esc or Exit preview returns to editing. */
  function startPreview() {
    aiOpen = shareOpen = exportOpen = moreOpen = false;
    viewMode.set('3d');
    previewMode.set(true);
  }
  // Mobile (< md) overflow menu for secondary actions
  let moreOpen = $state(false);
  let moreRef: HTMLDivElement | undefined = $state();
  let moreButton: HTMLButtonElement | undefined = $state();
  // Floor-seed menu on the desktop + button
  let floorMenuOpen = $state(false);
  let floorMenuRef: HTMLDivElement | undefined = $state();
  // Inline rename of the current floor (the desktop selector, or the mobile overflow menu)
  let editingFloorName = $state(false);
  let floorName = $state('');

  onDestroy(currentProject.subscribe((p) => {
    if (p) {
      projectName = p.name;
      floors = orderedFloors(p.floors).map(entry => entry.floor);
      activeFloorId = p.activeFloorId;
    }
  }));
  onDestroy(viewMode.subscribe((m) => { mode = m; }));

  function setMode(m: '2d' | '3d') {
    viewMode.set(m);
  }

  /** Switch the 2D canvas area to the integrated elevation view.
   *  With a wall selected it opens that wall; otherwise it stays in Plan and
   *  arms pick mode — the next wall clicked in the canvas opens its elevation.
   *  In 3D this switches back to 2D first. */
  function enterElevation() {
    if (mode === '3d') viewMode.set('2d');
    const floor = get(activeFloor);
    const selId = get(selectedElementId);
    const wall = selId ? floor?.walls.find((w) => w.id === selId) : undefined;
    if (wall) {
      elevationPickMode.set(false);
      selectedElementId.set(wall.id);
      elevationWallId.set(wall.id);
    } else {
      // No wall selected — prompt the user to pick one on the plan canvas
      elevationPickMode.update((v) => !v); // pressing again cancels
    }
    moreOpen = false;
  }

  /** Return the 2D canvas area to the plan view */
  function exitElevation() {
    elevationWallId.set(null);
    elevationPickMode.set(false);
    moreOpen = false;
  }

  /** Mobile overflow item: toggle between plan and elevation */
  function toggleElevationView() {
    if (get(elevationWallId)) exitElevation();
    else enterElevation();
  }

  function onNameBlur() {
    editingName = false;
    updateProjectName(projectName);
  }

  function onNameKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    else if (e.key === 'Escape') {
      // Cancel: restore the saved name, so the blur's commit changes nothing. The Escape stays
      // with the field, so the 3D viewer does not also leave its edit mode.
      e.stopPropagation();
      projectName = get(currentProject)?.name ?? projectName;
      (e.target as HTMLInputElement).blur();
    }
  }

  function onAddFloor(seed: FloorSeed = 'outer', position: FloorPosition = 'top') {
    addFloor(undefined, seed, position);
    floorMenuOpen = false;
    moreOpen = false;
  }

  function startFloorRename() {
    floorName = floors.find(f => f.id === activeFloorId)?.name ?? '';
    editingFloorName = true;
  }

  /** Blank names are ignored by the store, so clearing the field and leaving it keeps the old name. */
  function onFloorNameBlur() {
    editingFloorName = false;
    renameFloor(activeFloorId, floorName);
    // Like the overflow menu's other items, renaming there closes it.
    moreOpen = false;
  }

  function onFloorNameKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    else if (e.key === 'Escape') {
      // Cancel: restore the saved name so the blur's commit changes nothing; keep the Escape here.
      e.stopPropagation();
      floorName = floors.find(f => f.id === activeFloorId)?.name ?? floorName;
      (e.target as HTMLInputElement).blur();
    }
  }

  function onRemoveFloor(id: string) {
    if (floors.length <= 1) return;
    removeFloor(id);
  }

  async function save() {
    await manualSave();
  }

  // Relative time for tooltip
  let secondsSinceSave = $state<number | null>(null);
  let lastSavedTime: Date | null = $state(null);
  onDestroy(lastSavedAt.subscribe(v => { lastSavedTime = v; updateLastSavedText(); }));
  const lastSavedText = $derived(secondsSinceSave === null ? $t('saveControls.never')
    : secondsSinceSave < 5 ? $t('saveControls.now')
    : secondsSinceSave < 60 ? $t('saveControls.seconds', { count: secondsSinceSave })
    : secondsSinceSave < 3600 ? $t('saveControls.minutes', { count: Math.floor(secondsSinceSave / 60) })
    : $t('saveControls.hours', { count: Math.floor(secondsSinceSave / 3600) }));

  function updateLastSavedText() {
    secondsSinceSave = lastSavedTime ? Math.floor((Date.now() - lastSavedTime.getTime()) / 1000) : null;
  }

  function onExport2DPNG() {
    const p = get(currentProject);
    if (p) void exportPNGWithFeedback(p);
    exportOpen = false;
  }

  // Share 3D view: the 3D scene as a view-only HTML file for a client (orbit and zoom, no editing).
  let sharing3D = $state(false);
  async function onShare3D() {
    if (sharing3D) return;
    const project = get(currentProject);
    sharing3D = true; exportOpen = false;
    viewMode.set('3d');
    try {
      const { shareViewOnly3D } = await import('$lib/services/viewOnlyShare');
      await shareViewOnly3D(project?.name || 'Plan');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not create the 3D view page.');
    } finally { sharing3D = false; }
  }

  let exporting3D = $state(false);
  async function onExport3DPNG() {
    if (exporting3D) return;
    const project = get(currentProject);
    const oldMode = mode;
    exporting3D = true; exportOpen = false; exportNotice.set(null);
    viewMode.set('3d');
    try {
      const blob = await captureMain3DPNG(openingLifetime.signal);
      const current = get(currentProject);
      if (current?.id !== project?.id || current?.activeFloorId !== project?.activeFloorId) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url; link.download = `${project?.name || 'floorplan'}-3d.png`; link.click();
      } finally { URL.revokeObjectURL(url); }
    } catch {
      if (!openingLifetime.signal.aborted) exportNotice.set({ title: 'exportNotice.png3DTitle', message: 'exportNotice.png3DFailed' });
    } finally {
      exporting3D = false;
      if (!openingLifetime.signal.aborted && oldMode === '2d' && get(viewMode) === '3d') viewMode.set('2d');
    }
  }

  function onExportJSON() {
    const p = get(currentProject);
    if (p) exportAsJSON(p);
    exportOpen = false;
  }

  async function onExportPackage() {
    const project = get(currentProject);
    exportOpen = false; packageError = null;
    if (!project) return;
    const snapshot = structuredClone(project);
    try {
      const { downloadProjectPackage } = await import('$lib/services/projectPackage');
      if (!openingLifetime.signal.aborted) downloadProjectPackage(snapshot);
    } catch (error) { packageError = error instanceof Error ? error.message : 'Could not export this project package.'; }
  }

  function onShareWithAssistant() {
    const project = get(currentProject);
    exportOpen = false;
    if (project) assistantShareProject = structuredClone(project);
  }

  function onExportInterchange() {
    const project = get(currentProject);
    exportOpen = false;
    if (project) downloadInterchangeJson(structuredClone(project));
  }

  /** The helper opens the tab synchronously, inside this click, before building the link. */
  function onOpenInPlanner(id: SiblingPlannerId) {
    const project = get(currentProject);
    exportOpen = false;
    if (project) void openInSiblingPlanner(structuredClone(project), id);
  }

  function onExportSVG() {
    const p = get(currentProject);
    if (p) exportSVGWithFeedback(p, get(locale));
    exportOpen = false;
  }

  function onExportDXF() {
    const p = get(currentProject);
    if (p) exportDXFWithFeedback(p, get(locale));
    exportOpen = false;
  }

  function onExportDWG() {
    const p = get(currentProject);
    exportOpen = false;
    if (p) exportDWGWithFeedback(p, get(locale));
  }

  function onExportPDF() {
    const p = get(currentProject);
    if (p) exportPDF(p, get(locale));
    exportOpen = false;
  }

  function onShareProject() {
    const p = get(currentProject);
    if (!p) return;
    const json = JSON.stringify(p, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.name || 'floorplan'}.openplan.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function newProject() {
    importError = null;
    exportOpen = false;
    try { await openProject(() => createDefaultProject(), 'new', openingLifetime.signal); }
    catch (error) { importError = error instanceof Error ? error.message : 'Could not open a new project.'; }
  }

  onMount(() => {
    const stopAutoSave = initAutoSave();
    initVersionHistory();
    const openSettings = () => { if (!hasOpenModal()) settingsOpen = true; };
    window.addEventListener('open-settings', openSettings);

    // Update relative timestamp every 15s
    const interval = setInterval(updateLastSavedText, 15000);

    function handleClickOutside(e: MouseEvent) {
      if (exportOpen && exportRef && !exportRef.contains(e.target as Node)) {
        exportOpen = false;
      }
      if (moreOpen && moreRef && !moreRef.contains(e.target as Node)) {
        moreOpen = false;
      }
      if (floorMenuOpen && floorMenuRef && !floorMenuRef.contains(e.target as Node)) {
        floorMenuOpen = false;
      }
      if (aiOpen && aiRef && !aiRef.contains(e.target as Node)) aiOpen = false;
      if (shareOpen && shareRef && !shareRef.contains(e.target as Node)) shareOpen = false;
    }
    function handleKeydown(e: KeyboardEvent) {
      if (hasOpenModal()) return;
      if (e.key !== 'Escape') return;
      if (exportOpen) exportOpen = false;
      if (aiOpen) aiOpen = false;
      if (shareOpen) shareOpen = false;
      if (e.key === 'Escape' && moreOpen) moreOpen = false;
      if (e.key === 'Escape' && floorMenuOpen) floorMenuOpen = false;
      if (e.key === 'Escape' && versionHistoryOpen) versionHistoryOpen = false;
      if (e.key === 'Escape' && areaOpen) areaOpen = false;
    }
    document.addEventListener('click', handleClickOutside, true);
    document.addEventListener('keydown', handleKeydown, true);
    return () => {
      window.removeEventListener('open-settings', openSettings);
      if (get(saveState) === 'unsaved') void autoSave();
      stopAutoSave();
      stopVersionHistory();
      document.removeEventListener('click', handleClickOutside, true);
      document.removeEventListener('keydown', handleKeydown, true);
      clearInterval(interval);
    };
  });

  function onImportJSON() {
    importError = null;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.zip';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await openProject(async () => {
          const data = /\.zip$/i.test(file.name)
            ? await extractRoomJsonFromZip(file)
            : JSON.parse(await file.text());
          if (isLibraryBackup(data)) throw new LibraryBackupFileError();
          return isRoomPlanJson(data)
            ? createProjectFromRoomPlan(data, interchangeProjectName(data, file.name.replace(/\.(json|zip)$/i, '')))
            : data;
        }, 'import', openingLifetime.signal);
      } catch (e: any) {
        if (e instanceof LibraryBackupFileError) { restoreFile = file; return; }
        const message = e?.message ?? 'Could not read this file.';
        importError = message.includes('No project was imported.') ? message : `${message} No project was imported.`;
      }
    };
    input.click();
    exportOpen = false;
  }

  function onImportPackage() {
    exportOpen = false; importError = null; packageOpen = true;
  }

  /** The imported copy is already in the library; switch the editor to it (the current plan is saved first). */
  async function openImportedPackage(id: string) {
    try {
      if (await openStoredProject(id, openingLifetime.signal)) packageOpen = false;
    } catch (error) {
      // The dialog stays on its "imported" message (the copy is in the library); this explains why it did not open here.
      importError = error instanceof Error ? error.message : 'Could not open the imported project.';
    }
  }
</script>

{#snippet floorControls()}
  <div class="tb-floor flex items-center gap-1 max-xl:hidden">
    {#if workplace}<svg class="tb-floor-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 3 8l9 5 9-5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5"/></svg>{/if}
    {#if editingFloorName && !moreOpen}
      <input
        use:focusInlineEditor={{ select: true }}
        type="text"
        maxlength={MAX_FLOOR_NAME_LENGTH}
        aria-label={$t('floorControls.name')}
        bind:value={floorName}
        onblur={onFloorNameBlur}
        onkeydown={onFloorNameKeydown}
        class="w-32 rounded bg-white/20 px-2 py-1 text-xs text-white border border-white/30 outline-none"
      />
    {:else}
      <select aria-label={$t('floorControls.current')} value={activeFloorId} onchange={(e) => setActiveFloor(e.currentTarget.value)}
        class="w-32 rounded bg-slate-700 px-2 py-1 text-xs text-white" title={$t('floorControls.switch')}>
        {#each floors as fl}<option value={fl.id}>{fl.name}</option>{/each}
      </select>
      <button
        onclick={startFloorRename}
        class="p-1 text-white/60 hover:text-white hover:bg-white/10 rounded transition-colors"
        title={$t('floorControls.rename')}
        aria-label={$t('floorControls.rename')}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
      </button>
    {/if}
    <div class="relative" bind:this={floorMenuRef}>
      <button
        onclick={() => floorMenuOpen = !floorMenuOpen}
        class="text-white/80 hover:text-white text-xs hover:bg-white/10 px-1.5 py-0.5 rounded transition-colors"
        title={$t('floorControls.add')}
        aria-label={$t('floorControls.add')}
        aria-expanded={floorMenuOpen}
      >+</button>
      {#if floorMenuOpen}
        <div data-popup="menu" class="absolute left-0 top-full mt-1 bg-white rounded-lg shadow-lg border border-gray-200 py-1 w-64 z-50">
          <div class="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">{$t('floorControls.top')}</div>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => onAddFloor('outer')}>
            {$t('floorControls.exterior')} <span class="text-gray-400">{$t('floorControls.footprint')}</span>
          </button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => onAddFloor('copy')}>
            {$t('floorControls.all')} <span class="text-gray-400">{$t('floorControls.partitions')}</span>
          </button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => onAddFloor('empty')}>
            {$t('floorControls.empty')}
          </button>
          <hr class="my-1 border-gray-100" />
          <div class="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">{$t('floorControls.below')}</div>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-label={`${$t('floorControls.below')}: ${$t('floorControls.exterior')}`} onclick={() => onAddFloor('outer', 'below')}>
            {$t('floorControls.exterior')} <span class="text-gray-400">{$t('floorControls.footprint')}</span>
          </button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-label={`${$t('floorControls.below')}: ${$t('floorControls.all')}`} onclick={() => onAddFloor('copy', 'below')}>
            {$t('floorControls.all')} <span class="text-gray-400">{$t('floorControls.partitions')}</span>
          </button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-label={`${$t('floorControls.below')}: ${$t('floorControls.empty')}`} onclick={() => onAddFloor('empty', 'below')}>
            {$t('floorControls.empty')}
          </button>
          <hr class="my-1 border-gray-100" />
          <button class="w-full px-3 py-2 text-sm text-red-700 hover:bg-gray-100 text-left disabled:opacity-40" disabled={floors.length <= 1}
            onclick={() => { onRemoveFloor(activeFloorId); floorMenuOpen = false; }}>{$t('floorControls.remove')}</button>
        </div>
      {/if}
    </div>
    <span class="tb-count text-white/40 text-[10px] ml-1">{floors.length}F</span>
  </div>

{/snippet}

{#if workplace}
<!-- Workplace editor top bar: project on the left; history, saving and the view on the canvas in the
     middle; the view mode and what to do with the design on the right. Same handlers as the bar below. -->
<header class="ed-bar" aria-label={$t('editor.toolbar')}>
  <div class="ed-left">
    <a class="ed-logo" href={`${base}/`} title={$t('editor.dashboard')} aria-label={$t('editor.dashboard')}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M5 4h6v16H5zM13 4h6v7h-6zM13 13h6v7h-6z" /></svg>
    </a>
    <nav class="ed-crumbs" aria-label={$t('editor.breadcrumb')}>
      <a href={`${base}/projects`} class="ed-crumb">{$t('projectToolbar.projects')}</a>
      <span class="ed-crumb-sep" aria-hidden="true"><EdIcon name="chevronRight" size={14} /></span>
      {#if editingName}
        <input use:focusInlineEditor={{ select: true }} type="text" aria-label={$t('projectToolbar.name')} bind:value={projectName}
          onblur={onNameBlur} onkeydown={onNameKeydown} class="ed-name-input" />
      {:else}
        <button class="ed-name" onclick={() => editingName = true} title={`${projectName} · ${$t('projectToolbar.rename')}`} aria-label={`${$t('projectToolbar.rename')}: ${projectName}`}>{projectName}</button>
      {/if}
    </nav>
    <div class="ed-floor">{@render floorControls()}</div>
  </div>

  <div class="ed-center">
    <div class="ed-group">
      <button class="ed-icon-btn" onclick={undo} title={$t('projectToolbar.undoHint')} aria-label={$t('projectToolbar.undo')}><EdIcon name="undo" /></button>
      <button class="ed-icon-btn" onclick={redo} title={$t('projectToolbar.redoHint')} aria-label={$t('projectToolbar.redo')}><EdIcon name="redo" /></button>
    </div>
    <span class="ed-sep" aria-hidden="true"></span>
    <button class="ed-save" aria-live="polite" data-state={$saveError ? 'failed' : $saveState} onclick={save}
      title={$saveError ? $t('editor.saveRetry') : `${lastSavedText} · ${$t('editor.saveNow')}`}>
      {#if $saveError}<EdIcon name="alert" size={15} /><span>{$t('editor.saveFailed')}</span>
      {:else if $saveState === 'saving'}<span class="ed-spinner" aria-hidden="true"></span><span>{$t('saveControls.saving')}</span>
      {:else if $saveState === 'saved'}<EdIcon name="check" size={15} /><span>{$t('editor.saved')}</span>
      {:else}<span class="ed-dot" aria-hidden="true"></span><span>{$t('editor.unsaved')}</span>{/if}
    </button>
    {#if mode === '2d'}
      <span class="ed-sep" aria-hidden="true"></span>
      <div class="ed-group ed-zoom" role="group" aria-label={$t('editor.zoom')}>
        <button class="ed-icon-btn" onclick={() => canvasZoom.update(z => Math.max($canvasMinimumZoom, z / 1.25))} title={$t('canvasZoom.outHint')} aria-label={$t('canvasZoom.out')}><EdIcon name="minus" /></button>
        <button class="ed-zoom-value" onclick={() => canvasZoom.set(1)} title={$t('canvasZoom.resetHint')} aria-label={$t('canvasZoom.reset')}>{$canvasZoom < 0.01 ? ($canvasZoom * 100).toPrecision(2) : Math.round($canvasZoom * 100)}%</button>
        <button class="ed-icon-btn" onclick={() => canvasZoom.update(z => Math.min(10, z * 1.25))} title={$t('canvasZoom.inHint')} aria-label={$t('canvasZoom.in')}><EdIcon name="plus" /></button>
        <button class="ed-icon-btn" onclick={() => requestFit('plan')} title={$t('canvasZoom.fitHint')} aria-label={$t('canvasZoom.fit')}><EdIcon name="fit" /></button>
      </div>
      <span class="ed-sep" aria-hidden="true"></span>
      <div class="ed-group">
        <button class="ed-icon-btn" aria-pressed={$canvasGrid} onclick={() => canvasGrid.update(v => !v)} title={$t('canvasDisplay.gridHint')} aria-label={$t('canvasDisplay.grid')}><EdIcon name="grid" /></button>
        <button class="ed-icon-btn" aria-pressed={$snapEnabled} onclick={() => snapEnabled.update(v => !v)}
          title={`${$t('toolbarView.snap')} (${$snapEnabled ? $t('toolbarView.on') : $t('toolbarView.off')})`} aria-label={$t('toolbarView.snap')}><EdIcon name="magnet" /></button>
      </div>
    {/if}
  </div>

  <div class="ed-right">
    <div class="ed-seg" role="group" aria-label={$t('editor.viewMode')}>
      <button onclick={() => setMode('2d')} aria-pressed={mode === '2d'} title={$t('editor.view2d')}>2D</button>
      <button onclick={() => setMode('3d')} aria-pressed={mode === '3d'} title={$t('editor.view3d')}>3D</button>
    </div>

    <div class="ed-menu-wrap" bind:this={aiRef}>
      <button class="ed-btn" aria-expanded={aiOpen} aria-haspopup="menu" onclick={() => { aiOpen = !aiOpen; shareOpen = exportOpen = moreOpen = false; }} title={$t('editor.aiHelp')} aria-label={$t('editor.ai')}>
        <EdIcon name="sparkles" /><span class="ed-label"><span class="ed-long">{$t('editor.ai')}</span><span class="ed-short">{$t('editor.aiShort')}</span></span><EdIcon name="chevronDown" size={14} />
      </button>
      {#if aiOpen}
        <div data-popup="menu" class="ed-menu" role="menu">
          {#if workstationAiUrl()}
            <button role="menuitem" class="ed-item" onclick={openWorkstationAi}><EdIcon name="sparkles" /><span><b>{$t('editor.aiWorkstation')}</b><small>{$t('editor.aiWorkstationHelp')}</small></span></button>
          {/if}
          <button role="menuitem" class="ed-item" onclick={openWalkthrough}><EdIcon name="play" /><span><b>{$t('editor.aiWalkthrough')}</b><small>{$t('editor.aiWalkthroughHelp')}</small></span></button>
          <div class="ed-menu-sep"></div>
          <a role="menuitem" class="ed-item" href={`${base}/studio`} target="_blank" rel="noopener" onclick={() => aiOpen = false}><EdIcon name="external" /><span><b>{$t('editor.aiStudio')}</b><small>{$t('editor.aiStudioHelp')}</small></span></a>
        </div>
      {/if}
    </div>

    <button class="ed-btn" onclick={startPreview} title={$t('editor.previewHelp')} aria-label={$t('editor.preview')}><EdIcon name="eye" /><span class="ed-label">{$t('editor.preview')}</span></button>

    <div class="ed-menu-wrap" bind:this={shareRef}>
      <button class="ed-btn" aria-expanded={shareOpen} aria-haspopup="menu" onclick={() => { shareOpen = !shareOpen; aiOpen = exportOpen = moreOpen = false; }} title={$t('editor.shareHelp')} aria-label={$t('editor.share')}>
        <EdIcon name="share" /><span class="ed-label">{$t('editor.share')}</span>
      </button>
      {#if shareOpen}
        <div data-popup="menu" class="ed-menu" role="menu">
          <button role="menuitem" class="ed-item" onclick={() => { shareOpen = false; void onShare3D(); }} disabled={sharing3D}><EdIcon name="cube" /><span><b>{sharing3D ? $t('editor.share3dBusy') : $t('editor.share3d')}</b><small>{$t('editor.share3dHelp')}</small></span></button>
          <button role="menuitem" class="ed-item" onclick={() => { shareOpen = false; void onExportPackage(); }}><EdIcon name="download" /><span><b>{$t('exportMenu.package')}</b><small>{$t('exportMenu.packageHelp')}</small></span></button>
          <button role="menuitem" class="ed-item" onclick={() => { shareOpen = false; onShareWithAssistant(); }}><EdIcon name="sparkles" /><span><b>{$t('exportMenu.assistant')}</b></span></button>
        </div>
      {/if}
    </div>

    <div class="ed-menu-wrap" bind:this={exportRef}>
      <button class="ed-btn" aria-expanded={exportOpen} aria-haspopup="menu" onclick={() => { exportOpen = !exportOpen; aiOpen = shareOpen = moreOpen = false; if (exportOpen) triggerTip('first-export', 300, 60); }} title={$t('exportMenu.title')} aria-label={$t('exportMenu.title')}>
        <EdIcon name="download" /><span class="ed-label">{$t('exportMenu.title')}</span>
      </button>
      {#if exportOpen}
        <div data-popup="menu" class="ed-menu ed-menu-wide" role="menu">
          <p class="ed-menu-head">{$t('editor.exportImages')}</p>
          <button role="menuitem" class="ed-item" onclick={() => { exportOpen = false; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true })); }}><EdIcon name="printer" /><span><b>{$t('print.entry')}</b></span><kbd>Ctrl P</kbd></button>
          <button role="menuitem" class="ed-item" onclick={onExport2DPNG}><EdIcon name="image" /><span><b>{$t('exportMenu.png2d')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onExport3DPNG} disabled={exporting3D}><EdIcon name="cube" /><span><b>{$t('exportMenu.png3d')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onExportPDF}><EdIcon name="file" /><span><b>{$t('exportMenu.pdf')}</b></span></button>
          <p class="ed-menu-head">{$t('editor.exportCad')}</p>
          <button role="menuitem" class="ed-item" onclick={onExportDWG}><EdIcon name="file" /><span><b>{$t('exportMenu.dwg')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onExportDXF}><EdIcon name="file" /><span><b>{$t('exportMenu.dxf')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onExportSVG}><EdIcon name="file" /><span><b>{$t('exportMenu.svg')}</b></span></button>
          <p class="ed-menu-note">{$t('exportMenu.planHelp')}</p>
          <p class="ed-menu-head">{$t('editor.exportData')}</p>
          <button role="menuitem" class="ed-item" onclick={onExportJSON}><EdIcon name="file" /><span><b>{$t('exportMenu.json')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onExportInterchange}><EdIcon name="file" /><span><b>{$t('exportMenu.interchange')}</b><small>{$t('exportMenu.interchangeHelp')}</small></span></button>
          {#each SIBLING_PLANNERS as planner (planner.id)}
            <button role="menuitem" class="ed-item" onclick={() => onOpenInPlanner(planner.id)}><EdIcon name="external" /><span><b>{$t('exportMenu.openIn', { name: planner.name })}</b></span></button>
          {/each}
          <p class="ed-menu-head">{$t('editor.importSection')}</p>
          <button role="menuitem" class="ed-item" onclick={onImportJSON}><EdIcon name="upload" /><span><b>{$t('exportMenu.import')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={onImportPackage}><EdIcon name="upload" /><span><b>{$t('exportMenu.importPackage')}</b></span></button>
        </div>
      {/if}
    </div>

    {#if quoteUrl() || planQuotes}
      <button class="ed-quote" onclick={startQuote}
        onmouseenter={() => { if (!planQuotes) loadShopProducts(); quoteHint = false; }} onfocus={() => { if (!planQuotes) loadShopProducts(); }}
        title={quoteTip()} aria-label={$t('quote.button')}>
        <EdIcon name="quote" size={16} /><span class="ed-label-quote"><span class="ed-long">{quoteHint ? $t('quote.empty') : $t('quote.button')}</span><span class="ed-short">{$t('editor.quoteShort')}</span></span>
      </button>
    {/if}

    <div class="ed-menu-wrap" bind:this={moreRef}>
      <button bind:this={moreButton} class="ed-icon-btn" aria-expanded={moreOpen} aria-haspopup="menu" onclick={() => { moreOpen = !moreOpen; aiOpen = shareOpen = exportOpen = false; }} title={$t('toolbarView.more')} aria-label={$t('toolbarView.moreActions')}>
        <EdIcon name="more" size={20} stroke={2.6} />
      </button>
      {#if moreOpen}
        <div data-popup="menu" class="ed-menu" role="menu">
          <p class="ed-menu-head">{$t('toolbarView.view')}</p>
          <button role="menuitemcheckbox" class="ed-item" aria-checked={!$elevationWallId && mode === '2d'} onclick={() => { if (mode === '3d') setMode('2d'); exitElevation(); }}><EdIcon name="plan" /><span><b>{$t('toolbarView.plan')}</b><small>{$t('toolbarView.planHint')}</small></span></button>
          <button role="menuitemcheckbox" class="ed-item" aria-checked={!!$elevationWallId || $elevationPickMode} onclick={enterElevation}><EdIcon name="elevation" /><span><b>{$t('toolbarView.elevation')}</b><small>{$elevationPickMode ? $t('toolbarView.pickHint') : $t('toolbarView.elevationHint')}</small></span></button>
          <button role="menuitemcheckbox" class="ed-item" aria-checked={$showFurnitureStore} onclick={() => layerVisibility.update(v => ({ ...v, furniture: !v.furniture }))}><EdIcon name="chair" /><span><b>{$t('toolbarView.showFurniture')}</b></span>{#if $showFurnitureStore}<EdIcon name="check" size={15} />{/if}</button>
          {#if onToggleLayers}
            <button role="menuitemcheckbox" class="ed-item" aria-checked={layersOpen} onclick={() => { onToggleLayers?.(); moreOpen = false; }}><EdIcon name="layers" /><span><b>{$t('layers.title')}</b></span><kbd>L</kbd></button>
          {/if}
          <div class="ed-menu-sep"></div>
          {#if onToggleHistory}
            <button role="menuitem" class="ed-item" aria-expanded={historyOpen} onclick={() => { if (moreButton) onToggleHistory?.(moreButton); moreOpen = false; }}><EdIcon name="history" /><span><b>{$t('undoHistory.title')}</b></span></button>
          {/if}
          <button role="menuitem" class="ed-item" onclick={() => { versionHistoryOpen = true; moreOpen = false; }}><EdIcon name="clock" /><span><b>{$t('versions.title')}</b></span></button>
          <button role="menuitem" class="ed-item" onclick={() => { areaOpen = true; moreOpen = false; }}><EdIcon name="area" /><span><b>{$t('areaSummary.title')}</b></span></button>
          <div class="ed-menu-sep"></div>
          <button role="menuitem" class="ed-item" onclick={() => { settingsOpen = true; moreOpen = false; }}><EdIcon name="settings" /><span><b>{$t('settings.title')}</b></span></button>
          {#if onShowHelp}<button role="menuitem" class="ed-item" onclick={() => { onShowHelp?.(); moreOpen = false; }}><EdIcon name="keyboard" /><span><b>{$t('shortcuts.title')}</b></span><kbd>?</kbd></button>{/if}
          <a role="menuitem" class="ed-item" href={USER_GUIDE_URL} target="_blank" rel="noopener" onclick={() => moreOpen = false}><EdIcon name="book" /><span><b>{$t('help.userGuide')}</b></span></a>
          <button role="menuitem" class="ed-item" onclick={newProject}><EdIcon name="plus" /><span><b>{$t('library.new')}</b></span></button>
        </div>
      {/if}
    </div>
  </div>
</header>
{#if wsAiOpen && WsAiDialog}<WsAiDialog onclose={() => wsAiOpen = false} />{/if}
{:else}
<div class={workplace ? 'rw-shell' : 'contents'}>
<div class="{workplace ? 'rw-bar' : 'h-12 bg-gradient-to-r from-slate-800 to-slate-700 shadow-sm'} flex items-center px-4 gap-2 max-xl:px-2 max-xl:gap-1 shrink-0">
  <!-- Back to Projects -->
  <a
    href={base || '/'}
    class="tb-text flex items-center gap-1 text-white/70 hover:text-white text-sm transition-colors"
    title={$t('projectToolbar.back')}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
    <span class="hidden sm:inline">{$t('projectToolbar.projects')}</span>
  </a>

  <div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>

  {#if editingName}
    <input
      use:focusInlineEditor={{ select: true }}
      type="text"
      aria-label={$t('projectToolbar.name')}
      bind:value={projectName}
      onblur={onNameBlur}
      onkeydown={onNameKeydown}
      class="bg-white/20 text-white font-semibold px-2 py-0.5 rounded border border-white/30 outline-none text-sm w-40"
    />
  {:else}
    <button
      class="tb-name font-semibold text-white text-sm hover:bg-white/10 px-2 py-0.5 rounded transition-colors max-w-[12rem] truncate max-xl:max-w-[4rem]"
      onclick={() => editingName = true}
      title={$t('projectToolbar.rename')}
    >{projectName}</button>
  {/if}

  <div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>

  <!-- Floor selector as buttons (in overflow menu on mobile) -->
  {@render floorControls()}

  <div class="flex-1"></div>

  <button onclick={undo} class="tb-icon p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors" title={$t('projectToolbar.undoHint')} aria-label={$t('projectToolbar.undo')}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
  </button>
  <button onclick={redo} class="tb-icon p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors" title={$t('projectToolbar.redoHint')} aria-label={$t('projectToolbar.redo')}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10"/></svg>
  </button>

  <div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>

  <!-- Snap to grid toggle: drawn from the store, which the Command Palette also toggles -->
  <button
    onclick={() => snapEnabled.update(v => !v)}
    class="tb-icon p-1.5 rounded transition-colors max-xl:hidden {$snapEnabled ? 'text-white bg-white/20' : 'text-white/40 hover:text-white/70 hover:bg-white/10'}"
    title={`${$t('toolbarView.snap')} (${$snapEnabled ? $t('toolbarView.on') : $t('toolbarView.off')})`}
    aria-label={$t('toolbarView.snap')}
    aria-pressed={$snapEnabled}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
    </svg>
  </button>

  <!-- Select / Pan toggle (mobile pans with two fingers; toggle lives in overflow menu) -->
  {#if mode === '2d'}
  <div class="tb-seg flex bg-white/15 rounded-full p-0.5 max-xl:hidden">
    <button
      onclick={() => panMode.set(false)}
      aria-pressed={!$panMode}
      class="px-2 py-1 text-xs font-semibold rounded-full transition-colors {!$panMode ? 'bg-white text-slate-800' : 'text-white/80 hover:text-white'}"
      title={$t('toolbarView.selectHint')}
      aria-label={$t('toolbarView.selectLabel')}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/><path d="M13 13l6 6"/></svg>
    </button>
    <button
      onclick={() => panMode.set(true)}
      aria-pressed={$panMode}
      class="px-2 py-1 text-xs font-semibold rounded-full transition-colors {$panMode ? 'bg-white text-slate-800' : 'text-white/80 hover:text-white'}"
      title={$t('toolbarView.panHint')}
      aria-label={$t('toolbarView.panLabel')}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v1"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>
    </button>
  </div>
  {/if}

  <!-- Furniture visibility toggle -->
  <button
    onclick={() => layerVisibility.update(v => ({ ...v, furniture: !v.furniture }))}
    aria-pressed={$showFurnitureStore}
    class="tb-icon p-1.5 rounded transition-colors max-xl:hidden {$showFurnitureStore ? 'text-white bg-white/20' : 'text-white/40 hover:text-white/70 hover:bg-white/10'}"
    title={`${$t('toolbarView.toggleFurniture')} (${$showFurnitureStore ? $t('toolbarView.visible') : $t('toolbarView.hidden')})`}
    aria-label={$t('toolbarView.toggleFurniture')}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2" y="12" width="20" height="8" rx="1"/><path d="M4 12V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5"/><line x1="12" y1="12" x2="12" y2="20"/>
    </svg>
  </button>

  <div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>

  <!-- Plan / Elevation sub-toggle (2D only) — sits left of the 2D/3D pill so the
       two switches read as a family; mobile (<md) uses the overflow menu instead -->
  {#if mode === '2d'}
    <div class="tb-seg tb-seg-light flex bg-white/15 rounded-full p-0.5 max-xl:hidden">
      <button
        onclick={exitElevation}
        class="px-3 py-1 text-xs font-semibold rounded-full transition-colors flex items-center gap-1.5 {!$elevationWallId ? 'bg-white text-slate-800' : 'text-white/80 hover:text-white'}"
        title={$t('toolbarView.planHint')}
        aria-pressed={!$elevationWallId}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 12h8"/><path d="M11 12v9"/><path d="M15 3v6"/></svg>
        <span>{$t('toolbarView.plan')}</span>
      </button>
      <button
        onclick={enterElevation}
        class="px-3 py-1 text-xs font-semibold rounded-full transition-colors flex items-center gap-1.5 {$elevationWallId ? 'bg-white text-slate-800' : $elevationPickMode ? 'bg-blue-500 text-white' : 'text-white/80 hover:text-white'}"
        title={$elevationPickMode ? $t('toolbarView.pickHint') : $t('toolbarView.elevationHint')}
        aria-pressed={!!$elevationWallId || $elevationPickMode}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9H3z"/><rect x="10" y="14" width="4" height="6"/><rect x="5.5" y="13" width="3" height="3"/></svg>
        <span>{$t('toolbarView.elevation')}</span>
      </button>
    </div>
  {/if}

  <!-- 2D/3D pill toggle -->
  <div class="tb-seg flex bg-white/15 rounded-full p-0.5">
    <button
      onclick={() => setMode('2d')}
      aria-pressed={mode === '2d'}
      class="px-3 max-xl:px-2 py-1 text-xs font-semibold rounded-full transition-colors {mode === '2d' ? 'bg-white text-slate-800' : 'text-white/80 hover:text-white'}"
    >2D</button>
    <button
      onclick={() => setMode('3d')}
      aria-pressed={mode === '3d'}
      class="px-3 max-xl:px-2 py-1 text-xs font-semibold rounded-full transition-colors {mode === '3d' ? 'bg-white text-slate-800' : 'text-white/80 hover:text-white'}"
    >3D</button>
  </div>

  <!-- Zoom remains available on the canvas and in the compact toolbar menu. -->

  {#if workplace}<div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>{/if}

  <!-- Measure (Workplace plan: the Build tab with its Measure tool is not offered there; M also works) -->
  {#if workplace && mode === '2d'}
    <button onclick={() => activateMeasurementTool('measure')} aria-pressed={$selectedTool === 'measure'}
      class="tb-icon p-1.5 rounded max-xl:hidden" title={$t('buildTools.measureHelp')} aria-label={$t('buildTools.measure')}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.3 8.7 8.7 21.3a1 1 0 0 1-1.4 0l-4.6-4.6a1 1 0 0 1 0-1.4L15.3 2.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4z"/><path d="m7.5 10.5 2 2M10.5 7.5l2 2M13.5 4.5l2 2M4.5 13.5l2 2"/></svg>
    </button>
  {/if}

  <!-- Version History button -->
  <button
    onclick={() => versionHistoryOpen = true}
    class="tb-icon p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors max-xl:hidden"
    title={$t('versions.title')}
    aria-label={$t('versions.title')}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
  </button>

  <!-- Area summary button -->
  <button
    onclick={() => areaOpen = true}
    class="tb-icon px-2 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors max-xl:hidden"
    title={$t('areaSummary.title')}
    aria-label={$t('areaSummary.title')}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 3v18"/></svg>
  </button>

  <!-- Settings button -->
  <button
    onclick={() => settingsOpen = true}
    class="tb-icon px-2 py-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors max-xl:hidden"
    title={$t('settings.title')}
    aria-label={$t('settings.title')}
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
  </button>

  <!-- Overflow menu (mobile only): secondary actions hidden from the condensed bar -->
  <div class="relative xl:hidden" bind:this={moreRef}>
    <button
      bind:this={moreButton}
      onclick={() => moreOpen = !moreOpen}
      class="tb-icon p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded transition-colors"
      title={$t('toolbarView.more')}
      aria-label={$t('toolbarView.moreActions')}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
    </button>
    {#if moreOpen}
      <div data-popup="menu" class="absolute right-0 top-full mt-1 bg-white rounded-lg shadow-lg border border-gray-200 py-1 w-56 z-50 max-h-[70vh] overflow-y-auto">
        {#if floors.length > 1 || mode === '2d'}
          <div class="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">{$t('floorControls.floors')}</div>
          {#each floors as fl}
            <button class="w-full px-3 py-2 text-sm hover:bg-gray-100 text-left flex items-center gap-2 {fl.id === activeFloorId ? 'text-blue-600 font-semibold' : 'text-gray-700'}" onclick={() => { setActiveFloor(fl.id); moreOpen = false; }}>
              {fl.name}{fl.id === activeFloorId ? ' ✓' : ''}
            </button>
          {/each}
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { onAddFloor('outer'); }}>+ {$t('floorControls.add')} <span class="text-gray-400">{$t('floorControls.outerHint')}</span></button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { onAddFloor('copy'); }}>+ {$t('floorControls.add')} <span class="text-gray-400">{$t('floorControls.allHint')}</span></button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { onAddFloor('empty'); }}>+ {$t('floorControls.add')} <span class="text-gray-400">{$t('floorControls.emptyHint')}</span></button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { onAddFloor('outer', 'below'); }}>+ {$t('floorControls.below')} <span class="text-gray-400">{$t('floorControls.outerHint')}</span></button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { onAddFloor('empty', 'below'); }}>+ {$t('floorControls.below')} <span class="text-gray-400">{$t('floorControls.emptyHint')}</span></button>
          {#if editingFloorName}
            <input
              use:focusInlineEditor={{ select: true }}
              type="text"
              maxlength={MAX_FLOOR_NAME_LENGTH}
              aria-label={$t('floorControls.name')}
              bind:value={floorName}
              onblur={onFloorNameBlur}
              onkeydown={onFloorNameKeydown}
              class="mx-3 my-1 w-[calc(100%-1.5rem)] rounded border border-gray-300 px-2 py-1 text-sm text-gray-800 outline-none focus:border-blue-400"
            />
          {:else}
            <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={startFloorRename}>{$t('floorControls.rename')}</button>
          {/if}
          <button class="w-full px-3 py-2 text-sm text-red-700 hover:bg-gray-100 text-left disabled:opacity-40" disabled={floors.length <= 1}
            onclick={() => { onRemoveFloor(activeFloorId); moreOpen = false; }}>{$t('floorControls.remove')}</button>
          <div class="h-px bg-gray-100 my-1"></div>
        {/if}
        {#if mode === '2d'}
          <div class="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400">{$t('toolbarView.view')}</div>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => canvasZoom.update(z => Math.min(10, z * 1.25))}>{$t('toolbarView.zoomIn')}</button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => canvasZoom.update(z => Math.max($canvasMinimumZoom, z / 1.25))}>{$t('toolbarView.zoomOut')}</button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => canvasZoom.set(1)}>{$t('toolbarView.resetZoom')} ({$canvasZoom < 0.01 ? ($canvasZoom * 100).toPrecision(2) : Math.round($canvasZoom * 100)}%)</button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => panMode.update(v => !v)}>{$panMode ? '✓ ' : ''}{$t('toolbarView.pan')}</button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-pressed={$snapEnabled} onclick={() => snapEnabled.update(v => !v)}>{$snapEnabled ? '✓ ' : ''}{$t('toolbarView.snap')}</button>
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => layerVisibility.update(v => ({ ...v, furniture: !v.furniture }))}>{$showFurnitureStore ? '✓ ' : ''}{$t('toolbarView.showFurniture')}</button>
          {#if onToggleLayers}
            <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-pressed={layersOpen} onclick={() => { onToggleLayers?.(); moreOpen = false; }}>{$t('layers.title')}</button>
          {/if}
          <div class="h-px bg-gray-100 my-1"></div>
        {/if}
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={toggleElevationView}>{$elevationWallId ? '✓ ' : ''}{$t('toolbarView.elevationView')}</button>
        {#if onToggleHistory}
          <button class="md:hidden w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" aria-expanded={historyOpen} aria-label={$t('editorPanels.history')} onclick={() => { if (moreButton) onToggleHistory?.(moreButton); moreOpen = false; }}>{$t('undoHistory.title')}</button>
        {/if}
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { versionHistoryOpen = true; moreOpen = false; }}>{$t('versions.title')}</button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { areaOpen = true; moreOpen = false; }}>{$t('areaSummary.title')}</button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { settingsOpen = true; moreOpen = false; }}>{$t('settings.title')}</button>
        <a href={USER_GUIDE_URL} target="_blank" rel="noopener" class="block w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => { moreOpen = false; }}>{$t('help.userGuide')}</a>
      </div>
    {/if}
  </div>

  <div class="tb-sep h-5 w-px bg-white/20 max-xl:hidden"></div>

  {#if quoteUrl() || planQuotes}
    <!-- Quote for the store furniture placed in the plan (hosting site's quote page) -->
    <button
      onclick={startQuote}
      onmouseenter={() => { if (!planQuotes) loadShopProducts(); quoteHint = false; }} onfocus={() => { if (!planQuotes) loadShopProducts(); }}
      class="tb-quote px-3 py-1.5 max-xl:px-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
      title={quoteTip()}
      aria-label={$t('quote.button')}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/></svg>
      <span class="max-xl:hidden">{quoteHint ? $t('quote.empty') : $t('quote.button')}</span>
    </button>
  {/if}

  <!-- Export dropdown -->
  <div class="relative" bind:this={exportRef}>
    <button
      onclick={() => { exportOpen = !exportOpen; if (exportOpen) triggerTip('first-export', 300, 60); }}
      class="tb-text-btn px-3 py-1.5 max-xl:px-2 text-sm text-white/90 hover:text-white hover:bg-white/10 rounded transition-colors flex items-center gap-1.5"
      title={$t('exportMenu.title')}
      aria-label={$t('exportMenu.title')}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
      <span class="max-xl:hidden">{$t('exportMenu.title')}</span>
    </button>
    {#if exportOpen}
      <div data-popup="menu" class="absolute right-0 top-full mt-1 bg-white rounded-lg shadow-lg border border-gray-200 py-1 w-56 z-50 max-h-[70vh] overflow-y-auto">
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={() => { exportOpen = false; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true })); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
          {$t('print.entry')}
        </button>
        <div class="h-px bg-gray-100 my-1"></div>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExport2DPNG}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
          {$t('exportMenu.png2d')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExport3DPNG} disabled={exporting3D}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
          {$t('exportMenu.png3d')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onShare3D} disabled={sharing3D}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
          {sharing3D ? 'Preparing 3D view…' : 'Share 3D view (HTML, view only)'}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExportSVG}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
          {$t('exportMenu.svg')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExportDXF}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 16h2"/><path d="M14 16h2"/></svg>
          {$t('exportMenu.dxf')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExportDWG}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 16h6"/></svg>
          {$t('exportMenu.dwg')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExportPDF}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 11v6"/><path d="M8 11v6"/><path d="M12 11v6"/></svg>
          {$t('exportMenu.pdf')}
        </button>
        <p class="px-3 pb-2 text-xs text-gray-500">{$t('exportMenu.planHelp')}</p>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onExportJSON}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
          {$t('exportMenu.json')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={onExportPackage}>{$t('exportMenu.package')}</button>
        <p class="px-3 pb-2 text-xs text-gray-500">{$t('exportMenu.packageHelp')}</p>
        <div class="h-px bg-gray-100 my-1"></div>
        <p class="px-3 pt-1 pb-1 text-xs text-gray-500">{$t('exportMenu.plannersTitle')}</p>
        {#each SIBLING_PLANNERS as planner (planner.id)}
          <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={() => onOpenInPlanner(planner.id)}>{$t('exportMenu.openIn', { name: planner.name })}</button>
        {/each}
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={onExportInterchange}>{$t('exportMenu.interchange')}</button>
        <p class="px-3 pb-2 text-xs text-gray-500">{$t('exportMenu.interchangeHelp')}</p>
        <div class="h-px bg-gray-100 my-1"></div>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left" onclick={onShareWithAssistant}>{$t('exportMenu.assistant')}</button>
        <div class="h-px bg-gray-100 my-1"></div>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onImportJSON}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          {$t('exportMenu.import')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={onImportPackage}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
          {$t('exportMenu.importPackage')}
        </button>
        <button class="w-full px-3 py-2 text-sm text-gray-700 hover:bg-gray-100 text-left flex items-center gap-2" onclick={newProject}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          {$t('library.new')}
        </button>
      </div>
    {/if}
  </div>

  <!-- Reserve the widest translated status so autosave cannot move toolbar targets. -->
  <span class="tb-status inline-grid shrink-0 text-[11px] font-medium max-xl:hidden">
    {#each (['saveControls.saving', 'saveControls.saved', 'saveControls.unsaved'] as const) as key}
      <span aria-hidden="true" data-save-label={$t(key)} class="invisible col-start-1 row-start-1 whitespace-nowrap before:content-[attr(data-save-label)]"></span>
    {/each}
    <span class="col-start-1 row-start-1 whitespace-nowrap transition-colors duration-300 {$saveState === 'saved' ? 'text-emerald-400' : $saveState === 'saving' ? 'text-amber-300 animate-pulse' : 'text-white/50'}" title={lastSavedText}>
    {#if $saveState === 'saving'}
      {$t('saveControls.saving')}
    {:else if $saveState === 'saved'}
      {$t('saveControls.saved')}
    {:else}
      {$t('saveControls.unsaved')}
    {/if}
    </span>
  </span>
  <button onclick={save} class="tb-save px-3 py-1.5 max-xl:px-2.5 text-sm bg-white text-slate-800 font-semibold rounded-lg hover:bg-blue-50 transition-colors shadow-sm">
    {$t('saveControls.save')}
  </button>
</div>
</div>
{/if}

{#if $saveError}
  <div role="alert" class="flex flex-wrap items-center gap-3 bg-red-50 border-b border-red-200 px-4 py-3 text-sm text-red-900">
    <span class="flex-1 min-w-48">{$t('saveControls.error')} {projectServiceMessage($saveError, $locale)}</span>
    {#if $saveConflict}
      <button class="font-semibold underline disabled:opacity-50" disabled={$savingCopy} onclick={saveCurrentAsCopy}>{$savingCopy ? $t('saveControls.savingCopy') : $t('saveControls.copy')}</button>
    {:else}
      <button class="font-semibold underline" onclick={save}>{$t('saveControls.retry')}</button>
    {/if}
    <button class="font-semibold underline" onclick={onExportJSON}>{$t('saveControls.backup')}</button>
  </div>
{/if}

<SettingsDialog bind:open={settingsOpen} />
<VersionHistoryPanel bind:open={versionHistoryOpen} />

{#if areaOpen}
<dialog use:modalDialog class="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/40" aria-label={$t('areaSummary.title')} onclick={(e) => { if (e.target === e.currentTarget) areaOpen = false; }} oncancel={(e) => { e.preventDefault(); areaOpen = false; }}>
  <div class="bg-white rounded-xl shadow-2xl w-[420px] max-w-[calc(100vw-2rem)] max-h-[80vh] overflow-hidden">
    <div class="flex items-center justify-between px-5 py-3 border-b border-gray-200">
      <h2 class="text-base font-semibold text-gray-800">📐 {$t('areaSummary.title')}</h2>
      <button aria-label={$t('areaSummary.close')} onclick={() => areaOpen = false} class="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
    </div>
    <div class="overflow-y-auto max-h-[calc(80vh-52px)] p-1">
      <AreaSummaryPanel />
    </div>
  </div>
</dialog>
{/if}

{#if importError}
  <ImportError title={$t('projectToolbar.openError')} message={importError} onDismiss={() => importError = null} />
{/if}
{#if packageError}<ImportError title={$t('projectToolbar.packageError')} message={packageError} onDismiss={() => packageError = null} />{/if}
{#if packageOpen}<ProjectPackageDialog onclose={() => packageOpen = false} onimported={openImportedPackage} />{/if}
{#if restoreFile}<LibraryRestoreDialog file={restoreFile} onclose={() => restoreFile = null} onrestored={async () => {}} />{/if}
{#if assistantShareProject}<AssistantShareDialog project={assistantShareProject} onclose={() => assistantShareProject = null} />{/if}
{#if planQuoteOpen}<PlanQuoteDialog onclose={() => planQuoteOpen = false} />{/if}

<ExportNotice />

<style>
  /* Workplace plan toolbar (Rockworth reference): a rounded charcoal-green bar on warm ivory; groups of
     equal-height controls with subtle separators; olive for active states and Get a quote; an ivory Save. */
  .rw-shell { flex: none; padding: 0.5rem 0.75rem; background: var(--rw-ivory, #f5f1e9); }
  .rw-bar {
    --tb-ink: #f5f1e9; --tb-muted: rgb(245 241 233 / 0.72); --tb-olive: #657c3e; --tb-hover: rgb(245 241 233 / 0.09);
    height: 3.5rem; padding: 0 0.625rem; gap: 0.375rem; border-radius: 14px; background: #202923; color: var(--tb-ink);
    box-shadow: 0 1px 2px rgb(32 41 35 / 0.2), 0 8px 24px -12px rgb(32 41 35 / 0.45);
  }
  /* Icons 18 px in the bar (menus keep theirs). */
  .rw-bar :global(svg:not([data-popup] *)) { width: 18px; height: 18px; }
  .rw-bar .tb-sep { height: 1.5rem; margin: 0 0.25rem; background: rgb(245 241 233 / 0.14); }
  .rw-bar .tb-text { height: 2.25rem; padding: 0 0.5rem; border-radius: 10px; color: var(--tb-muted); font-size: 0.875rem; font-weight: 500; }
  .rw-bar .tb-text:hover { color: var(--tb-ink); background: var(--tb-hover); }
  .rw-bar .tb-name { min-width: 7rem; height: 2.25rem; padding: 0 0.625rem; border-radius: 10px; color: var(--tb-ink); font-size: 0.9375rem; font-weight: 600; }
  .rw-bar .tb-name:hover { background: var(--tb-hover); }
  .rw-bar .tb-floor { height: 2.25rem; padding: 0 0.375rem 0 0.75rem; gap: 0.25rem; border-radius: 999px; background: rgb(245 241 233 / 0.07); color: var(--tb-muted); }
  .rw-bar .tb-floor :global(select) { width: 7.5rem; height: 2rem; background: transparent; color: var(--tb-ink); font-size: 0.875rem; font-weight: 500; border-radius: 8px; padding: 0 0.25rem; cursor: pointer; }
  .rw-bar .tb-floor :global(select option) { color: #252925; }
  .rw-bar .tb-floor :global(button) { color: var(--tb-muted); border-radius: 8px; }
  .rw-bar .tb-floor :global(button:hover) { color: var(--tb-ink); background: var(--tb-hover); }
  .rw-bar .tb-count { display: none; }   /* the floor list shows the floors */
  .rw-bar .tb-icon { display: grid; place-items: center; width: 2.25rem; height: 2.25rem; padding: 0; border-radius: 10px; color: var(--tb-muted); background: transparent; }
  .rw-bar .tb-icon:hover { color: var(--tb-ink); background: var(--tb-hover); }
  .rw-bar .tb-icon[aria-pressed="true"] { color: #fff; background: var(--tb-olive); }
  .rw-bar .tb-seg { height: 2.25rem; padding: 3px; gap: 2px; border-radius: 999px; background: rgb(245 241 233 / 0.08); }
  .rw-bar .tb-seg > :global(button) { height: 100%; padding: 0 0.75rem; border-radius: 999px; color: var(--tb-muted); background: transparent; font-size: 0.875rem; font-weight: 500; }
  .rw-bar .tb-seg > :global(button:hover) { color: var(--tb-ink); }
  .rw-bar .tb-seg > :global(button[aria-pressed="true"]) { color: #fff; background: var(--tb-olive); }
  .rw-bar .tb-seg-light > :global(button[aria-pressed="true"]) { color: #202923; background: var(--tb-ink); }
  .rw-bar .tb-quote { height: 2.25rem; padding: 0 1rem; border-radius: 999px; background: var(--tb-olive); color: #fff; font-size: 0.875rem; }
  .rw-bar .tb-quote:hover { background: #71893f; }
  .rw-bar .tb-text-btn { height: 2.25rem; padding: 0 0.75rem; border-radius: 10px; color: var(--tb-ink); font-size: 0.875rem; font-weight: 500; }
  .rw-bar .tb-text-btn:hover { background: var(--tb-hover); }
  .rw-bar .tb-status { font-size: 0.8125rem; padding: 0 0.25rem; }
  .rw-bar .tb-status :global(.text-emerald-400) { color: #9db46a; }
  .rw-bar .tb-save { height: 2.25rem; padding: 0 1.25rem; border-radius: 999px; background: var(--tb-ink); color: #202923; font-size: 0.875rem; box-shadow: none; }
  .rw-bar .tb-save:hover { background: #fff; }
  .rw-bar :focus-visible { outline: 2px solid #9db46a; outline-offset: 2px; }
  /* Narrower desktops: Plan, Elevation and Export show their icons; the labels stay for screen readers
     (and as tooltips), so every control remains in the bar. Below 1280 px the compact bar and its
     overflow menu take over as elsewhere. */
  @media (max-width: 1535px) {
    .rw-bar { gap: 0.25rem; padding: 0 0.5rem; }
    .rw-bar .tb-sep { margin: 0 0.125rem; }
    .rw-bar .tb-seg-light > :global(button) { padding: 0 0.625rem; }
    .rw-bar .tb-seg-light > :global(button span), .rw-bar .tb-text-btn > :global(span) {
      position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap;
    }
  }

  /* ---- Workplace editor bar (Phase 2): graphite, three groups, 52 px. ---- */
  .ed-bar { --ink: #f2efe8; --muted: #a9b0a5; --hover: rgb(255 255 255 / .08); --line: rgb(255 255 255 / .12); --olive: #657c3e; --olive-2: #9db46a;
    flex: none; height: 52px; display: flex; align-items: center; gap: 12px; padding: 0 10px 0 8px; background: #1f2421; color: var(--ink);
    border-bottom: 1px solid #141816; position: relative; z-index: 30; }
  .ed-left { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 8px; }
  .ed-short { display: none; }
  .ed-center { flex: none; display: flex; align-items: center; gap: 6px; }
  /* The actions keep their natural width at every size; the left side (project name) gives way first. */
  .ed-right { flex: 0 0 auto; display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
  .ed-logo { width: 34px; height: 34px; border-radius: 9px; background: var(--olive); color: #fff; display: grid; place-items: center; flex: none; }
  .ed-logo:hover { background: #71893f; }
  .ed-crumbs { display: flex; align-items: center; gap: 2px; min-width: 0; }
  .ed-crumb { color: var(--muted); font-size: 13px; padding: 6px 6px; border-radius: 7px; white-space: nowrap; }
  .ed-crumb:hover { color: var(--ink); background: var(--hover); }
  .ed-crumb-sep { color: #6c7468; }
  .ed-name { color: var(--ink); font-size: 14px; font-weight: 600; padding: 6px 8px; border-radius: 7px; min-width: 0; max-width: 18rem;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ed-name:hover { background: var(--hover); }
  .ed-name-input { width: 14rem; height: 32px; padding: 0 8px; border-radius: 7px; background: rgb(255 255 255 / .1); border: 1px solid var(--line); color: var(--ink); font-size: 14px; outline: none; }
  .ed-floor { flex: none; }
  .ed-floor :global(.tb-floor) { display: flex; height: 32px; padding: 0 4px 0 6px; gap: 2px; border-radius: 8px; background: rgb(255 255 255 / .06); color: var(--muted); }
  .ed-floor :global(.tb-floor select) { width: 8.5rem; height: 28px; background: transparent; color: var(--ink); font-size: 13px; border-radius: 6px; padding: 0 4px; cursor: pointer; }
  .ed-floor :global(.tb-floor select option) { color: #252925; }
  .ed-floor :global(.tb-floor > button), .ed-floor :global(.tb-floor .relative > button) { color: var(--muted); border-radius: 6px; padding: 4px 6px; }
  .ed-floor :global(.tb-floor button:hover) { color: var(--ink); background: var(--hover); }
  .ed-floor :global(.tb-count) { display: none; }
  .ed-floor :global(.tb-floor input) { background: rgb(255 255 255 / .1); color: var(--ink); }
  .ed-group { display: flex; align-items: center; gap: 2px; }
  .ed-sep { width: 1px; height: 22px; background: var(--line); margin: 0 4px; }
  .ed-icon-btn { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 8px; color: var(--muted); }
  .ed-icon-btn:hover { color: var(--ink); background: var(--hover); }
  .ed-icon-btn[aria-pressed="true"] { color: #fff; background: rgb(101 124 62 / .85); }
  .ed-icon-btn[aria-expanded="true"] { color: var(--ink); background: var(--hover); }
  .ed-zoom-value { min-width: 52px; height: 30px; padding: 0 6px; border-radius: 7px; font-size: 12.5px; font-variant-numeric: tabular-nums; color: var(--ink); }
  .ed-zoom-value:hover { background: var(--hover); }
  .ed-save { height: 30px; display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 999px; font-size: 12.5px; font-weight: 550;
    white-space: nowrap; border: 1px solid var(--line); color: var(--muted); min-width: 7.5rem; justify-content: center; }
  .ed-save[data-state="saved"] { color: var(--olive-2); }
  .ed-save[data-state="saving"] { color: #e6c66e; }
  .ed-save[data-state="unsaved"] { color: var(--ink); border-color: rgb(230 198 110 / .5); }
  .ed-save[data-state="failed"] { color: #ffb4a8; border-color: rgb(255 120 100 / .55); background: rgb(160 40 30 / .25); }
  .ed-save:hover { background: var(--hover); }
  .ed-dot { width: 7px; height: 7px; border-radius: 50%; background: #e6c66e; }
  .ed-spinner { width: 12px; height: 12px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: ed-spin .8s linear infinite; }
  @keyframes ed-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .ed-spinner { animation: none; } }
  .ed-seg { display: flex; height: 34px; padding: 3px; gap: 2px; border-radius: 9px; background: rgb(255 255 255 / .07); margin-right: 4px; }
  .ed-seg button { min-width: 40px; padding: 0 10px; border-radius: 7px; font-size: 13px; font-weight: 600; color: var(--muted); }
  .ed-seg button:hover { color: var(--ink); }
  .ed-seg button[aria-pressed="true"] { background: var(--ink); color: #1f2421; }
  .ed-btn { height: 34px; display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: 8px; color: var(--ink); font-size: 13px; font-weight: 500; white-space: nowrap; }
  .ed-btn:hover, .ed-btn[aria-expanded="true"] { background: var(--hover); }
  .ed-quote { height: 34px; display: inline-flex; align-items: center; gap: 6px; padding: 0 14px; border-radius: 8px; background: var(--olive); color: #fff;
    font-size: 13px; font-weight: 600; white-space: nowrap; margin-left: 4px; }
  .ed-quote:hover { background: #71893f; }
  .ed-menu-wrap { position: relative; }
  .ed-menu { position: absolute; right: 0; top: calc(100% + 8px); width: 300px; max-height: min(70vh, 640px); overflow-y: auto; z-index: 60;
    background: #fff; color: #252925; border: 1px solid #e3dfd6; border-radius: 12px; padding: 6px; box-shadow: 0 18px 40px -12px rgb(20 24 22 / .35); }
  .ed-menu-wide { width: 330px; }
  .ed-menu-head { margin: 8px 8px 4px; font-size: 11px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: #8b877c; }
  .ed-menu-head:first-child { margin-top: 4px; }
  .ed-menu-note { margin: 0 10px 6px 38px; font-size: 11.5px; line-height: 1.4; color: #8b877c; }
  .ed-menu-sep { height: 1px; background: #eeebe4; margin: 6px 4px; }
  .ed-item { width: 100%; display: flex; align-items: flex-start; gap: 10px; padding: 8px 10px; border-radius: 8px; text-align: left; color: #3d413c; font-size: 13.5px; }
  .ed-item:hover { background: #f4f2ed; }
  .ed-item:disabled { opacity: .5; }
  .ed-item :global(svg) { margin-top: 1px; color: #6b7066; }
  .ed-item > span { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .ed-item b { font-weight: 550; color: #252925; }
  .ed-item small { font-size: 12px; line-height: 1.35; color: #8b877c; }
  .ed-item[aria-checked="true"] b { color: #4f6131; }
  .ed-item kbd { font: 11px ui-monospace, monospace; color: #8b877c; border: 1px solid #e3dfd6; border-radius: 4px; padding: 1px 5px; align-self: center; }
  .ed-bar :focus-visible { outline: 2px solid var(--olive-2); outline-offset: 2px; }
  .ed-menu :focus-visible { outline: 2px solid var(--olive); outline-offset: -2px; }
  /* Short labels ("AI", "Quote") below 1700 px, the "Projects ›" crumb from 1800 px, compact buttons below 1600 px. Below 1180 px only icons
     remain; tooltips and accessible names stay at every width. */
  @media (max-width: 1799px) { .ed-crumb, .ed-crumb-sep { display: none; } }
  @media (max-width: 1699px) { .ed-long { display: none; } .ed-short { display: inline; } }
  @media (max-width: 1599px) {
    .ed-bar { gap: 8px; }
    .ed-btn { padding: 0 7px; gap: 4px; }
    .ed-btn :global(svg:last-child:not(:first-child)) { display: none; }
    .ed-name { max-width: 11rem; }
    .ed-floor :global(.tb-floor select) { width: 7rem; }
    .ed-quote { padding: 0 11px; }
  }
  @media (max-width: 1179px) {
    .ed-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  }
  @media (max-width: 1400px) {
    .ed-save { min-width: 0; }
  }
  @media (max-width: 1180px) {
    .ed-floor, .ed-zoom, .ed-label-quote { display: none; }
    .ed-quote { padding: 0 10px; }
  }
  @media (max-width: 760px) {
    .ed-center .ed-group:not(:first-child), .ed-center .ed-sep { display: none; }
    .ed-save span:not(.ed-dot):not(.ed-spinner) { display: none; }
  }
</style>
