<script lang="ts">
  import { t, locale } from '$lib/i18n';
  import { projectServiceMessage } from '$lib/i18n/projectServiceMessages';
  import { CaptureImportError } from '$lib/i18n/captureImportError';
  import { modalDialog, hasOpenModal } from '$lib/utils/modalDialog';
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { base } from '$app/paths';
  import { replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { reportLoadingFailure } from '$lib/services/deployment';
  import { currentProject, viewMode, selectedElementId, selectedRoomId, createDefaultProject, loadProject, selectedTool, placingFurnitureId, elevationWallId, elevationPickMode, layersListOpen } from '$lib/stores/project';
  import { USER_GUIDE_URL } from '$lib/stores/exportNotice';
  import { interchangeProjectName } from '$lib/utils/interchange';
  import { localStore, storageErrorMessage, downloadLibraryBackup } from '$lib/services/datastore';
  import { autoSave, markClean, saveState } from '$lib/stores/saveStatus';
  import { startAgentBridge } from '$lib/services/agentBridge';
  import { createProjectFromRoomPlan, isRoomPlanJson } from '$lib/utils/roomplanImport';
  import TopBar from '$lib/components/toolbar/TopBar.svelte';
  import BuildPanel from '$lib/components/sidebar/BuildPanel.svelte';
  import { isWorkplace } from '$lib/utils/siteMode';
  import PropertiesPanel from '$lib/components/sidebar/PropertiesPanel.svelte';
  import LayersPanel from '$lib/components/sidebar/LayersPanel.svelte';

  import FloorPlanCanvas from '$lib/components/editor/FloorPlanCanvas.svelte';
  import AlignmentToolbar from '$lib/components/editor/AlignmentToolbar.svelte';
  import UndoHistoryPanel from '$lib/components/editor/UndoHistoryPanel.svelte';
  import CommandPalette from '$lib/components/editor/CommandPalette.svelte';
  import ElevationView from '$lib/components/editor/ElevationView.svelte';
  import PrintLayout from '$lib/components/editor/PrintLayout.svelte';
  import OnboardingTooltip from '$lib/components/OnboardingTooltip.svelte';
  import EditorRail from '$lib/components/editor/EditorRail.svelte';
  import InspectorOverview from '$lib/components/editor/InspectorOverview.svelte';
  import EdIcon from '$lib/components/editor/EdIcon.svelte';
  import { editorSection, toolPanelOpen, toolPanelWidth, inspectorOpen, previewMode, PANEL_MIN, PANEL_MAX } from '$lib/stores/editorUi';

  let commandPaletteOpen = $state(false);
  let printOpen = $state(false);

  // Lazy-load ThreeViewer to avoid loading Three.js (~1.4MB) until 3D mode is activated
  let ThreeViewer: any = $state(null);
  $effect(() => {
    if (mode === '3d' && !ThreeViewer) {
      import('$lib/components/viewer3d/ThreeViewer.svelte').then(m => { ThreeViewer = m.default; }).catch(() => {
        viewMode.set('2d');
        reportLoadingFailure();
      });
    }
  });

  let mode = $state<'2d' | '3d'>('2d');
  /** Office editor (Phase 2): graphite bar, section rail, resizable tool panel, canvas, inspector column.
   *  Help, layers and history live on the rail and in the bar's More menu instead of floating buttons. */
  const workplace = isWorkplace();
  const utilitiesInPanel = workplace;
  /** Preview: the design in 3D with the editing chrome hidden (Esc or the button leaves it). */
  const previewing = $derived(workplace && $previewMode);

  /** Drag (or arrow keys on) the panel's edge to resize it; the canvas follows. */
  function startResize(event: PointerEvent) {
    const handle = event.currentTarget as HTMLElement;
    const startX = event.clientX, startWidth = $toolPanelWidth;
    handle.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => toolPanelWidth.set(Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, startWidth + e.clientX - startX))));
    const end = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
  function resizeByKey(event: KeyboardEvent) {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      toolPanelWidth.update(w => Math.min(PANEL_MAX, Math.max(PANEL_MIN, w + (event.key === 'ArrowRight' ? step : -step))));
    }
  }
  let ready = $state(false);
  let showHelp = $state(false);
  let shortcutCopyState = $state<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  let shortcutCopyGeneration = 0;
  $effect(() => {
    showHelp;
    shortcutCopyGeneration++;
    shortcutCopyState = 'idle';
  });
  let showUndoHistory = $state(false);
  let historyTrigger: HTMLButtonElement | undefined = $state();
  function toggleHistory(trigger: HTMLButtonElement) {
    historyTrigger = trigger;
    showUndoHistory = !showUndoHistory;
  }

  // Mobile (< md): BuildPanel becomes an off-canvas drawer toggled by the Tools FAB.
  let buildPanelOpen = $state(false);
  // Close the drawer once the user has picked a tool / item so the canvas is usable
  selectedTool.subscribe(() => { if (buildPanelOpen) buildPanelOpen = false; });
  placingFurnitureId.subscribe((id) => { if (id && buildPanelOpen) buildPanelOpen = false; });

  // iOS capture handoff (?import=CODE → fetch RoomPlan JSON from Firebase Storage inbox)
  let importingCapture = $state(false);
  let importError = $state<string | CaptureImportError | null>(null);
  let loadError = $state<string | null>(null);

  async function backupLibrary() {
    try { await downloadLibraryBackup(); }
    catch (error) { loadError = storageErrorMessage(error); }
  }

  /** Fetch a RoomPlan capture uploaded by the iOS app and open it as a new project. Returns true on success. */
  async function importCaptureFromCode(code: string): Promise<boolean> {
    importingCapture = true;
    try {
      const url = `https://firebasestorage.googleapis.com/v0/b/openplan3d.firebasestorage.app/o/inbox%2F${code}.json?alt=media`;
      let res: Response;
      try {
        res = await fetch(url);
      } catch {
        throw new CaptureImportError('captureImport.network');
      }
      if (res.status === 404) {
        throw new CaptureImportError('captureImport.missing', { code });
      }
      if (!res.ok) {
        throw new CaptureImportError('captureImport.http', { status: res.status });
      }
      let data: any;
      try {
        data = await res.json();
      } catch {
        throw new CaptureImportError('captureImport.json');
      }
      if (!isRoomPlanJson(data)) {
        throw new CaptureImportError('captureImport.format');
      }
      // A sibling planner's plan keeps its own title; iPhone captures keep the code-based name.
      const project = createProjectFromRoomPlan(data, interchangeProjectName(data, `Room Capture ${code}`));
      loadProject(project);
      // A storage failure must not discard a successfully downloaded capture.
      await autoSave();
      // Remove ?import=CODE so a refresh doesn't re-import
      replaceState(`${base}/editor?id=${project.id}`, page.state);
      return true;
    } catch (e: any) {
      importError = e instanceof CaptureImportError ? e : e?.message ?? new CaptureImportError('captureImport.fallback');
      return false;
    } finally {
      importingCapture = false;
    }
  }

  viewMode.subscribe((m) => {
    mode = m;
    if (m === '3d') {
      // Clear selection when entering 3D — start in view-only mode
      selectedElementId.set(null);
      selectedRoomId.set(null);
      elevationPickMode.set(false);
    }
  });

  async function initializeEditor() {
    loadError = null;
    try {
      const url = new URL(window.location.href);

      // iOS capture handoff: ?import=CODE
      const rawCode = url.searchParams.get('import');
      if (rawCode) {
        const code = rawCode.toUpperCase();
        if (/^[A-Z2-9]{4,32}$/.test(code)) {
          if (await importCaptureFromCode(code)) {
            ready = true;
            return;
          }
          // Import failed — fall through to the normal load flow (error shown via toast)
        } else {
          importError = new CaptureImportError('captureImport.code');
        }
      }

      const id = url.searchParams.get('id');
      if (id) {
        // A new/imported project may exist only in memory if its first save failed.
        const pending = get(currentProject);
        if (pending?.id === id && get(saveState) !== 'saved') { ready = true; return; }
        const project = await localStore.load(id);
        if (project) {
          loadProject(project);
          markClean();
          // ?view=3d (Walkthroughs page): open straight in the 3D view, where walkthroughs are recorded.
          if (url.searchParams.get('view') === '3d') viewMode.set('3d');
        } else {
          const p = createDefaultProject();
          loadProject(p);
          await autoSave();
          replaceState(`${base}/editor?id=${p.id}`, page.state);
        }
      } else {
        const p = createDefaultProject();
        loadProject(p);
        await autoSave();
        replaceState(`${base}/editor?id=${p.id}`, page.state);
      }
      ready = true;
    } catch (error) {
      loadError = storageErrorMessage(error);
    }
  }

  onMount(() => {
    void initializeEditor();
    // Local agent bridge (dev server only): agents read and edit this project; see docs/agent-bridge.md.
    const stopAgentBridge = startAgentBridge();
    // Imports can replace the active project from either sidebar or toolbar.
    // Keep reloads pointed at that project once initial route loading is complete.
    const stopSyncProjectUrl = currentProject.subscribe((project) => {
      if (!ready || !project) return;
      const url = new URL(window.location.href);
      if (url.searchParams.get('id') === project.id) return;
      url.searchParams.delete('import');
      url.searchParams.set('id', project.id);
      replaceState(url, page.state);
    });
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (get(saveState) !== 'saved') {
        void autoSave();
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden && get(saveState) === 'unsaved') void autoSave();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopAgentBridge();
      stopSyncProjectUrl();
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  });
  function onEditorKeydown(e: KeyboardEvent) {
    if (hasOpenModal()) return;
    const target = e.target as HTMLElement | null;
    const typing = !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'p' && mod) { e.preventDefault(); printOpen = true; }
    if ((e.key === 'k' && mod) || (e.key === '/' && !mod && !e.altKey && !typing)) {
      e.preventDefault(); commandPaletteOpen = !commandPaletteOpen;
    }
    if (e.key === '?' && !mod && !e.altKey && !typing) { showHelp = !showHelp; e.preventDefault(); }
    if (e.key === 'Escape' && showHelp) showHelp = false;
    else if (e.key === 'Escape' && previewing) { previewMode.set(false); e.preventDefault(); }
    if (e.key === 'l' && !mod && !e.altKey && !typing) $layersListOpen = !$layersListOpen;
  }
</script>

<svelte:window on:keydown={onEditorKeydown} />

{#if ready}
  <div class="h-screen flex flex-col overflow-hidden" class:ed-page={workplace}>
    {#if !previewing}
      <TopBar onToggleLayers={() => $layersListOpen = !$layersListOpen} layersOpen={$layersListOpen} onToggleHistory={toggleHistory} historyOpen={showUndoHistory} onShowHelp={() => showHelp = true} />
    {/if}
    <!-- Keep canvas/viewer controls beneath toolbar menus and project dialogs. -->
    <div class="flex flex-1 overflow-hidden isolate">
      {#if workplace && mode === '2d' && !previewing}
        {#if buildPanelOpen}
          <div class="md:hidden fixed inset-x-0 top-[52px] bottom-0 bg-black/40 z-40" onclick={() => buildPanelOpen = false} aria-hidden="true"></div>
        {/if}
        <div class="max-md:hidden h-full"><EditorRail footer={railUtilities} /></div>
        <div class="ed-tool-wrap {buildPanelOpen ? '' : 'max-md:-translate-x-full'} {$toolPanelOpen ? '' : 'md:hidden'}" style="--panel-w: {$toolPanelWidth}px">
          <BuildPanel section={$editorSection} onClose={() => toolPanelOpen.set(false)} onSection={(s) => editorSection.set(s)} />
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a focusable separator is the ARIA window-splitter pattern) -->
          <div class="ed-resizer" role="separator" aria-orientation="vertical" aria-label={$t('editor.resizePanel')} title={$t('editor.resizePanel')}
            aria-valuenow={$toolPanelWidth} aria-valuemin={PANEL_MIN} aria-valuemax={PANEL_MAX} tabindex="0"
            onpointerdown={startResize} onkeydown={resizeByKey} ondblclick={() => toolPanelWidth.set(320)}></div>
        </div>
      {:else if workplace}
        <!-- 3D or preview: no tool panel -->
      {:else if mode === '2d'}
        <!-- Build panel: inline sidebar on md+, off-canvas drawer on phones -->
        {#if buildPanelOpen}
          <div
            class="md:hidden fixed inset-x-0 top-12 bottom-0 bg-black/40 z-40"
            onclick={() => buildPanelOpen = false}
            aria-hidden="true"
          ></div>
        {/if}
        <div class="h-full max-md:fixed max-md:left-0 max-md:top-12 max-md:bottom-0 max-md:h-auto max-md:z-50 max-md:shadow-2xl max-md:transition-transform max-md:duration-200 {buildPanelOpen ? '' : 'max-md:-translate-x-full'}">
          <BuildPanel />
        </div>
      {/if}
      <div class="flex-1 min-w-0 relative">
        {#if mode === '2d'}
          <FloorPlanCanvas />
          <AlignmentToolbar />
          {#if $elevationWallId}
            <!-- Integrated elevation view replaces the plan canvas area (sidebars stay) -->
            <ElevationView />
          {/if}
        {:else}
          {#if ThreeViewer}
            <ThreeViewer />
          {:else}
            <div class="flex items-center justify-center h-full text-slate-400">{$t('shortcuts.loading3d')}</div>
          {/if}
        {/if}
      </div>
      {#if $layersListOpen && mode === '2d' && !previewing}
        <LayersPanel />
      {/if}
      {#if workplace}
        {#if !previewing}
          <aside class="ed-inspector" class:ed-collapsed={!$inspectorOpen} class:ed-inspector-3d={mode === '3d'} aria-label={$t('editor.inspector.title')}>
            <div class="ed-inspector-head">
              <h2>{$t('editor.inspector.title')}</h2>
              <button type="button" onclick={() => inspectorOpen.set(false)} title={$t('editor.inspector.hide')} aria-label={$t('editor.inspector.hide')}><EdIcon name="chevronRight" size={18} /></button>
            </div>
            <PropertiesPanel embedded is3D={mode === '3d'} empty={inspectorOverview} />
          </aside>
          {#if !$inspectorOpen}
            <button type="button" class="ed-inspector-tab" onclick={() => inspectorOpen.set(true)} title={$t('editor.inspector.show')} aria-label={$t('editor.inspector.show')}>
              <EdIcon name="panelRight" size={18} />
            </button>
          {/if}
        {/if}
      {:else}
        <PropertiesPanel is3D={mode === '3d'} />
      {/if}
    </div>
  </div>

  {#if previewing}
    <button type="button" class="ed-preview-exit" onclick={() => previewMode.set(false)}>
      <EdIcon name="close" size={16} />{$t('editor.exitPreview')}<kbd>Esc</kbd>
    </button>
  {/if}
  {#if workplace && mode === '2d' && !previewing && !$toolPanelOpen}
    <button type="button" class="ed-panel-tab max-md:hidden" onclick={() => toolPanelOpen.set(true)} title={$t('editor.expandPanel')} aria-label={$t('editor.expandPanel')}>
      <EdIcon name="chevronRight" size={16} />
    </button>
  {/if}

  {#snippet inspectorOverview()}<InspectorOverview is3D={mode === '3d'} />{/snippet}
  {#snippet railUtilities()}
    <button type="button" class="ed-rail-util" onclick={() => showHelp = !showHelp} title={`${$t('shortcuts.title')} (?)`} aria-label={$t('shortcuts.title')}><EdIcon name="keyboard" size={18} /></button>
    <button type="button" class="ed-rail-util" aria-pressed={showUndoHistory} onclick={(event) => toggleHistory(event.currentTarget)} title={$t('undoHistory.title')} aria-label={$t('editorPanels.history')} aria-expanded={showUndoHistory}><EdIcon name="history" size={18} /></button>
  {/snippet}

  <!-- Tools drawer FAB (mobile only) -->
  {#if mode === '2d' && !previewing}
    <button
      class="md:hidden fixed bottom-4 left-4 w-12 h-12 rounded-full bg-blue-600 text-white shadow-lg active:bg-blue-700 transition-colors z-40 flex items-center justify-center"
      onclick={() => buildPanelOpen = !buildPanelOpen}
      title={$t('buildTools.tools')}
      aria-label={$t('editorPanels.tools')}
      aria-expanded={buildPanelOpen}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
    </button>
  {/if}


  <!-- Layers toggle button -->
  {#if mode === '2d' && !utilitiesInPanel}
    <button
      class="max-md:hidden fixed bottom-4 left-14 w-8 h-8 rounded-full shadow-lg hover:bg-slate-600 transition-colors z-50 text-sm"
      class:bg-blue-600={$layersListOpen}
      class:text-white={$layersListOpen}
      class:bg-slate-700={!$layersListOpen}
      class:text-gray-300={!$layersListOpen}
      onclick={() => $layersListOpen = !$layersListOpen}
      title={$t('editorPanels.layersTitle')}
      aria-label={$t('editorPanels.layers')}
      aria-expanded={$layersListOpen}
    >🗂</button>
  {/if}

  <!-- Undo History toggle button -->
  {#if !utilitiesInPanel}
  <button
    class="max-md:hidden fixed bottom-4 left-24 w-8 h-8 rounded-full shadow-lg hover:bg-slate-600 transition-colors z-50 text-sm"
    class:bg-blue-600={showUndoHistory}
    class:text-white={showUndoHistory}
    class:bg-slate-700={!showUndoHistory}
    class:text-gray-300={!showUndoHistory}
    onclick={(event) => toggleHistory(event.currentTarget)}
    title={$t('undoHistory.title')}
    aria-label={$t('editorPanels.history')}
      aria-expanded={showUndoHistory}
  >⟲</button>
  {/if}

  <UndoHistoryPanel bind:visible={showUndoHistory} returnFocusTo={historyTrigger} />

  <!-- Help button (desktop only — keyboard shortcuts are meaningless on touch) -->
  {#if !utilitiesInPanel}
  <button
    class="max-md:hidden fixed bottom-4 left-4 w-8 h-8 rounded-full bg-slate-700 text-white text-sm font-bold shadow-lg hover:bg-slate-600 transition-colors z-50"
    onclick={() => showHelp = !showHelp}
    title={`${$t('shortcuts.title')} (?)`}
    aria-label={$t('shortcuts.title')}
  >?</button>
  {/if}

  <!-- Shortcuts overlay -->
  {#if showHelp}
    <dialog use:modalDialog class="modal-overlay fixed inset-0 bg-black/50 flex items-center justify-center z-50" onclick={(e) => { if (e.target === e.currentTarget) showHelp = false; }} oncancel={(e) => { e.preventDefault(); showHelp = false; }} onkeydown={(e) => { if (e.key === '?') { e.preventDefault(); showHelp = false; } }} aria-label={$t('shortcuts.title')}>
      <div class="bg-white rounded-2xl shadow-2xl max-w-2xl w-full mx-4 max-h-[85vh] flex flex-col">
        <!-- Header -->
        <div class="flex items-center justify-between px-6 pt-5 pb-3 border-b border-gray-100">
          <div class="flex items-center gap-2">
            <svg class="w-5 h-5 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707"/></svg>
            <h2 class="text-lg font-bold text-slate-800">{$t('shortcuts.title')}</h2>
          </div>
          <div class="flex items-center gap-2">
            <a
              href={USER_GUIDE_URL} target="_blank" rel="noopener"
              class="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-800 transition-colors"
            >{$t('help.userGuide')}</a>
            <button
              class="text-xs px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-800 transition-colors flex items-center gap-1.5"
              disabled={shortcutCopyState === 'copying'}
              onclick={async () => {
                const generation = ++shortcutCopyGeneration;
                shortcutCopyState = 'copying';
                const text = [
                  $t('shortcuts.title') + ' — OpenPlan3D',
                  '',
                  '── ' + $t('shortcuts.tools') + ' ──',
                  "V          " + $t('shortcuts.select'),
                  "W          " + $t('shortcuts.wall'),
                  "D          " + $t('shortcuts.door'),
                  "H          " + $t('shortcuts.pan'),
                  "M          " + $t('shortcuts.measure'),
                  "N          " + $t('shortcuts.annotate'),
                  "T          " + $t('shortcuts.text'),
                  "S          " + $t('shortcuts.snap'),
                  '',
                  '── ' + $t('shortcuts.edit') + ' ──',
                  "Ctrl+Z     " + $t('shortcuts.undo'),
                  "Ctrl+Y     " + $t('shortcuts.redo'),
                  "Ctrl+C     " + $t('shortcuts.copy'),
                  "Ctrl+V     " + $t('shortcuts.paste'),
                  "Ctrl+A     " + $t('shortcuts.selectAll'),
                  "Ctrl+D     " + $t('shortcuts.deselectAll'),
                  "Ctrl+S     " + $t('shortcuts.save'),
                  "Esc        " + $t('shortcuts.cancel'),
                  '',
                  '── ' + $t('shortcuts.elements') + ' ──',
                  "R          " + $t('shortcuts.rotate'),
                  "Del/Back   " + $t('shortcuts.delete'),
                  "Ctrl+L     " + $t('shortcuts.lock'),
                  "Ctrl+G     " + $t('shortcuts.group'),
                  "Ctrl+\u21e7+G   " + $t('shortcuts.ungroup'),
                  '',
                  '── ' + $t('shortcuts.view') + ' ──',
                  "Tab        " + $t('shortcuts.mode'),
                  "F          " + $t('shortcuts.fit'),
                  "G          " + $t('shortcuts.grid'),
                  "L          " + $t('shortcuts.layers'),
                  "?          " + $t('shortcuts.show'),
                  '',
                  '── ' + $t('shortcuts.canvas') + ' ──',
                  $t('shortcuts.scroll') + ' ' + $t('shortcuts.zoom'),
                  "+/-        " + $t('shortcuts.zoom'),
                  $t('shortcuts.spaceDrag') + ' ' + $t('shortcuts.panCanvas'),
                  '',
                  '── ' + $t('shortcuts.walls') + ' ──',
                  $t('shortcuts.doubleClick') + ' ' + $t('shortcuts.finishWall'),
                  "C          " + $t('shortcuts.closeWall'),
                ].join('\n');
                try {
                  await navigator.clipboard.writeText(text);
                  if (generation === shortcutCopyGeneration) shortcutCopyState = 'copied';
                } catch {
                  if (generation === shortcutCopyGeneration) shortcutCopyState = 'failed';
                }
              }}
              aria-label={$t('shortcuts.copyLabel')}
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
              {$t('shortcuts.copyAll')}
            </button>
            <button class="text-gray-400 hover:text-gray-600 text-xl leading-none" onclick={() => showHelp = false} aria-label={$t('shortcuts.close')}>✕</button>
          </div>
        </div>

        <!-- Body -->
        <div class="overflow-y-auto px-6 py-4">
          <div class="grid grid-cols-2 gap-x-8 gap-y-0 text-sm">
            <!-- Left column -->
            <div>
              <!-- Tools -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-indigo-500">{$t('shortcuts.tools')}</span>
                <div class="flex-1 h-px bg-indigo-100"></div>
              </div>
              <div class="space-y-1.5 mb-5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.select')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">V</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.wall')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">W</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.door')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">D</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.pan')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">H</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.measure')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">M</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.annotate')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">N</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.text')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">T</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.snap')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">S</kbd></div>
              </div>

              <!-- Edit -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-amber-500">{$t('shortcuts.edit')}</span>
                <div class="flex-1 h-px bg-amber-100"></div>
              </div>
              <div class="space-y-1.5 mb-5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.undo')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+Z</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.redo')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+Y</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.copy')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+C</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.paste')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+V</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.selectAll')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+A</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.deselectAll')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+D</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.save')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+S</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.cancel')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Esc</kbd></div>
              </div>
            </div>

            <!-- Right column -->
            <div>
              <!-- Elements -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-emerald-500">{$t('shortcuts.elements')}</span>
                <div class="flex-1 h-px bg-emerald-100"></div>
              </div>
              <div class="space-y-1.5 mb-5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.rotate')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">R</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.delete')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Del</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.lock')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+L</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.group')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+G</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.ungroup')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Ctrl+⇧+G</kbd></div>
              </div>

              <!-- View -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-blue-500">{$t('shortcuts.view')}</span>
                <div class="flex-1 h-px bg-blue-100"></div>
              </div>
              <div class="space-y-1.5 mb-5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.mode')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">Tab</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.fit')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">F</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.grid')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">G</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.layers')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">L</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.show')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">?</kbd></div>
              </div>

              <!-- Canvas -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-purple-500">{$t('shortcuts.canvas')}</span>
                <div class="flex-1 h-px bg-purple-100"></div>
              </div>
              <div class="space-y-1.5 mb-5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.zoom')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">{$t('shortcuts.scroll')}</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.zoom')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">+ / −</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.panCanvas')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">{$t('shortcuts.spaceDrag')}</kbd></div>
              </div>

              <!-- Walls -->
              <div class="flex items-center gap-2 mb-2">
                <span class="text-xs font-bold uppercase tracking-wider text-rose-500">{$t('shortcuts.walls')}</span>
                <div class="flex-1 h-px bg-rose-100"></div>
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.finishWall')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">{$t('shortcuts.doubleClick')}</kbd></div>
                <div class="flex justify-between"><span class="text-gray-600">{$t('shortcuts.closeWall')}</span><kbd class="px-1.5 py-0.5 bg-gray-100 rounded text-xs font-mono text-slate-700 border border-gray-200">C</kbd></div>
              </div>
            </div>
          </div>
        </div>

        {#if shortcutCopyState !== 'idle'}
          <p role="status" class="px-6 py-2 text-xs text-slate-600">{$t(`shortcuts.${shortcutCopyState}`)}</p>
        {/if}

        <!-- Footer -->
        <div class="px-6 py-3 border-t border-gray-100 text-center">
          <p class="text-xs text-gray-400">{$t('shortcuts.footer')}</p>
        </div>
      </div>
    </dialog>
  {/if}

  <CommandPalette bind:open={commandPaletteOpen} />
  <PrintLayout bind:open={printOpen} />
  <OnboardingTooltip />
{:else}
  <div class="h-screen flex flex-col items-center justify-center gap-3">
    {#if loadError}
      <p role="alert" class="max-w-lg px-6 text-center text-red-700">{projectServiceMessage(loadError, $locale)}</p>
      <button class="text-blue-700 underline" onclick={initializeEditor}>{$t('library.retry')}</button>
      <button class="text-blue-700 underline" onclick={backupLibrary}>{$t('library.backup')}</button>
      <a class="text-blue-700 underline" href={`${base}/`}>{$t('editorRecovery.back')}</a>
    {:else if importingCapture}
      <div class="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" aria-hidden="true"></div>
      <p class="text-gray-400">{$t('editorRecovery.importing')}</p>
    {:else}
      <p class="text-gray-400">{$t('editorRecovery.loading')}</p>
    {/if}
  </div>
{/if}

<!-- iOS capture import error toast -->
{#if importError}
  <div class="fixed top-16 left-1/2 -translate-x-1/2 z-[100] w-[calc(100vw-2rem)] max-w-md bg-red-50 border border-red-200 text-red-700 rounded-lg shadow-lg px-4 py-3 flex items-start gap-3" role="alert">
    <svg class="w-5 h-5 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
    <div class="flex-1 text-sm">
      <p class="font-semibold">{$t('editorRecovery.failed')}</p>
      <p>{importError instanceof CaptureImportError ? $t(importError.key, importError.variables) : importError}</p>
    </div>
    <button class="text-red-400 hover:text-red-600 text-lg leading-none" onclick={() => importError = null} aria-label={$t('editorRecovery.dismiss')}>✕</button>
  </div>
{/if}

<style>
  .ed-tool-wrap { position: relative; height: 100%; flex: none; width: var(--panel-w, 320px); }
  @media (max-width: 767px) {
    .ed-tool-wrap { position: fixed; left: 0; top: 52px; bottom: 0; height: auto; z-index: 50; width: min(340px, 88vw); box-shadow: 0 25px 50px -12px rgb(0 0 0 / .25); transition: transform .2s; }
  }
  .ed-resizer { position: absolute; top: 0; right: -3px; width: 7px; height: 100%; cursor: col-resize; z-index: 5; touch-action: none; }
  .ed-resizer::after { content: ''; position: absolute; left: 3px; top: 0; width: 1px; height: 100%; background: transparent; transition: background .15s; }
  .ed-resizer:hover::after, .ed-resizer:focus-visible::after { background: #657c3e; width: 2px; left: 2px; }
  .ed-resizer:focus-visible { outline: none; }
  @media (max-width: 767px) { .ed-resizer { display: none; } }
  .ed-inspector { flex: none; width: 292px; height: 100%; display: flex; flex-direction: column; background: #fff; border-left: 1px solid #e3dfd6; }
  .ed-inspector-3d { width: 320px; }
  @media (min-width: 768px) { .ed-inspector.ed-collapsed { display: none; } }
  @media (min-width: 1700px) { .ed-inspector { width: 320px; } .ed-inspector-3d { width: 340px; } }
  .ed-inspector-head { flex: none; display: flex; align-items: center; justify-content: space-between; padding: 10px 10px 6px 16px; border-bottom: 1px solid #efece5; }
  .ed-inspector-head h2 { font-size: 13px; font-weight: 650; color: #252925; }
  .ed-inspector-head button { width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; color: #6e6a60; }
  .ed-inspector-head button:hover { background: #f4f2ed; color: #252925; }
  .ed-inspector :global(.ed-inspector-body) { flex: 1; min-height: 0; }
  @media (max-width: 767px) { .ed-inspector { width: 0; border: 0; } .ed-inspector-head { display: none; } }
  .ed-inspector-tab, .ed-panel-tab { position: fixed; z-index: 30; display: grid; place-items: center; background: #fff; color: #3d413c; border: 1px solid #e3dfd6;
    box-shadow: 0 4px 12px -4px rgb(20 24 22 / .2); }
  .ed-inspector-tab { right: 10px; top: 64px; width: 34px; height: 34px; border-radius: 9px; }
  .ed-panel-tab { left: 74px; top: 50%; width: 22px; height: 48px; border-radius: 0 9px 9px 0; border-left: 0; }
  .ed-inspector-tab:hover, .ed-panel-tab:hover { background: #f4f2ed; }
  @media (max-width: 767px) { .ed-inspector-tab { display: none; } }
  .ed-rail-util { width: 40px; height: 36px; display: grid; place-items: center; border-radius: 9px; color: #a9b0a5; }
  .ed-rail-util:hover, .ed-rail-util[aria-pressed="true"] { color: #f2efe8; background: rgb(255 255 255 / .08); }
  .ed-preview-exit { position: fixed; top: 14px; left: 14px; z-index: 60; display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 14px; border-radius: 10px;
    background: #1f2421; color: #f2efe8; font-size: 13px; font-weight: 600; box-shadow: 0 10px 25px -8px rgb(0 0 0 / .45); }
  .ed-preview-exit:hover { background: #2c332e; }
  .ed-preview-exit kbd { font: 11px ui-monospace, monospace; color: #a9b0a5; border: 1px solid rgb(255 255 255 / .2); border-radius: 4px; padding: 1px 5px; }
  :global(.ed-page) :focus-visible { outline-color: #657c3e; }
</style>
