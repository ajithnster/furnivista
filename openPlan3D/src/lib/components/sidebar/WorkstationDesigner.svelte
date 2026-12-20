<script lang="ts">
  import WorkstationAiDialog from './WorkstationAiDialog.svelte';
  import { workstationAiUrl } from '$lib/workstation/aiWorkstations';
  /** The workstation designer: builds a finished workstation product on a plain backdrop, away from the
   *  layout. Two ways to build it: the sheet's standard build with options, or laid out part by part (a
   *  placeholder outline, every part on the left to drag in, then move, stretch and turn them). The
   *  workstation is shown on the right in 3D (orbit with the mouse) or as a plan. It edits the builder's
   *  design (workstationDraft and its colours). A saved finished product can be opened here to edit it
   *  (editingProduct): saving then updates that product. */
  import { onDestroy, onMount, untrack } from 'svelte';
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { placingFurnitureId, selectedTool, workstationBlock, workstationDraft, workstationDraftColors, workstationToPlace } from '$lib/stores/project';
  import { SINGLE_PLACEMENT, WORKSTATION_ID, changeBuild, chosenFinishes, formatRupees, workstationColors, workstationLabel, workstationSize, workstationSpec } from '$lib/workstation/workstationItem';
  import { drawWorkstationPlan } from '$lib/workstation/workstationPlan';
  import { PARTS, PART_KINDS, PIECES, SEAT_CHOICES, STRETCH, pieceOf, piecePrice, stretchedParts, type FreePart, type PartKind, type WorkstationConfig } from '$lib/workstation/workstationBom';
  import { assemblyToFree, partsBounds, withParts } from '$lib/workstation/workstationGeometry';
  import { duplicateOf, nextId, placePiece, resizePart, snapMove, snapTargets, turnPart, type Frame } from '$lib/workstation/workstationLayout';
  import { catalogEndpoint, catalogVersion, productFamilies } from '$lib/workstation/workstationCatalog';
  import { clusterCosting } from '$lib/workstation/workstationItem';
  import { editingProduct, workstationProducts, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import WorkstationBuilder from './WorkstationBuilder.svelte';
  import WorkstationConfigurator from './WorkstationConfigurator.svelte';
  import WorkstationCompare from './WorkstationCompare.svelte';
  import WorkstationColors from './WorkstationColors.svelte';
  import WorkstationSave from './WorkstationSave.svelte';
  import WorkstationPalette from './WorkstationPalette.svelte';
  import WorkstationLayout from './WorkstationLayout.svelte';
  import WorkstationComponentInspector from './WorkstationComponentInspector.svelte';
  import WorkstationAssemblyTree from './WorkstationAssemblyTree.svelte';
  import { checkAssembly, followTops } from '$lib/workstation/workstationAssembly';
  import { buildIssues, hasErrors } from '$lib/workstation/workstationConfigCheck';
  import type { PartModelStatus } from '$lib/workstation/componentModels3d';

  /** standalone: opened on its own page, without a plan (nothing to place it on; saved products are
   *  placed from a plan's Products stage). */
  let { onclose, standalone = false, editProduct: opened, drawing }: { onclose: () => void; standalone?: boolean; /** a product to open for editing */ editProduct?: WorkstationProduct;
    /** a drawing to import at once (from the plan's furniture import), already read */ drawing?: { file: File; model: import('$lib/services/cadFurniture').CadModel } } = $props();
  /** Workstation generation with AI: its screen open over the designer. */
  let generating = $state(false);
  let comparing = $state(false);
  /** The configuration has errors (Phase 6): not placed until they are fixed. */
  let configBlocked = $derived.by(() => { void $catalogVersion; return hasErrors(buildIssues($workstationDraft, $productFamilies.find(f => f.id === $workstationDraft.config?.family))); });

  // Opened with a product to edit: it replaces the design before anything is shown.
  const first = untrack(() => opened);
  if (first) {
    workstationDraft.set({ ...first.build, name: undefined } as WorkstationConfig);
    workstationDraftColors.set({ ...first.partColors });
    editingProduct.set({ id: first.id, name: first.build.name });
  }

  /** Options: the sheet's standard build with its options. Parts: laid out part by part. */
  const startInParts = !!($workstationDraft.parts || $workstationDraft.assembly);
  let mode = $state<'options' | 'parts'>(startInParts ? 'parts' : 'options');
  let view = $state<'3d' | 'plan'>(startInParts ? 'plan' : '3d');

  /** Changed since it was opened or saved (opening another product asks first). */
  let dirty = false;
  const setDraft = (b: WorkstationConfig) => { dirty = true; workstationDraft.set({ ...b, name: undefined }); };

  // ---- The layout (parts mode) ----
  /** The parts as laid out (the draft holds them centred); the placeholder; the chosen part. */
  let parts = $state<FreePart[]>([]);
  let frame = $state<Frame>({ w: 245, d: 120 });
  let selected = $state<string | null>(null);
  type Snapshot = { parts: FreePart[]; frame: Frame };
  let undoStack = $state<Snapshot[]>([]), redoStack = $state<Snapshot[]>([]);

  const standardOf = (c: WorkstationConfig): WorkstationConfig => {
    const choices = SEAT_CHOICES[c.sides], seats = choices.reduce((best, n) => Math.abs(n - c.seats) < Math.abs(best - c.seats) ? n : best, choices[0]);
    return { ...c, parts: undefined, assembly: undefined, seats };
  };
  const frameAround = (list: FreePart[]): Frame => {
    const b = partsBounds(list);
    return list.length ? { w: Math.ceil(b.w / 5) * 5, d: Math.ceil(b.h / 5) * 5 } : { w: 245, d: 120 };
  };
  function loadLayout(list: FreePart[]) {
    parts = list; frame = frameAround(list); selected = null;
  }
  if (startInParts) {
    const list = $workstationDraft.parts ?? assemblyToFree($workstationDraft);
    loadLayout(list);
    if (!$workstationDraft.parts) setDraft(withParts($workstationDraft, list));
  }
  dirty = false;

  // Opened with a drawing (the plan's furniture import): a new product, laid out part by part from it; the
  // import starts once the designer is up (its state is declared further down).
  const given = untrack(() => drawing);
  if (given) {
    editingProduct.set(null);
    mode = 'parts'; view = 'plan'; loadLayout([]);
    setDraft(withParts(standardOf($workstationDraft), [])); dirty = false;
  }
  onMount(() => { if (given) void importDrawing(given.file, given.model); });

  /** Open a saved product to edit it: its design and colours replace the current design. */
  function openProduct(product: WorkstationProduct) {
    if ($editingProduct?.id === product.id && !dirty) return;
    if (dirty && !confirm($t('workstation.editReplaceConfirm', { name: product.build.name }))) return;
    const build = { ...product.build, name: undefined } as WorkstationConfig;
    workstationDraftColors.set({ ...product.partColors });
    review = null; importError = ''; importNote = ''; undoStack = []; redoStack = [];
    if (build.parts || build.assembly) {
      const list = build.parts ?? assemblyToFree(build);
      mode = 'parts'; view = 'plan'; loadLayout(list);
      workstationDraft.set(build.parts ? build : { ...withParts(build, list), name: undefined });
    } else {
      mode = 'options'; view = '3d'; selected = null;
      workstationDraft.set(build);
    }
    editingProduct.set({ id: product.id, name: product.build.name });
    dirty = false;
  }
  /** Keep the design but stop editing the product: saving then makes a new one. */
  function stopEditing() { editingProduct.set(null); }
  let editingNow = $derived($editingProduct && $workstationProducts.some(p => p.id === $editingProduct!.id) ? $editingProduct : null);

  const snapshot = (): Snapshot => ({ parts: $state.snapshot(parts) as FreePart[], frame: { ...frame } });
  /** Before a change: remember the layout for undo. */
  function begin() { undoStack = [...undoStack.slice(-99), snapshot()]; redoStack = []; }
  /** The layout changed: the draft (price, 3D, saving) follows. */
  function edit(next: FreePart[]) { parts = next; setDraft(withParts($workstationDraft, next)); }
  /** A part changed by hand: a top resized takes the parts attached to it along (Phase 6), each step of a drag
   *  from the one before. */
  const byHand = (next: FreePart[]) => followTops(parts, next);
  function change(next: FreePart[]) { begin(); edit(next); }
  function restore(s: Snapshot) {
    parts = s.parts; frame = s.frame;
    if (selected && !parts.some(p => p.id === selected)) selected = null;
    setDraft(withParts($workstationDraft, parts));
  }
  function undo() { const s = undoStack.at(-1); if (!s) return; redoStack = [...redoStack, snapshot()]; undoStack = undoStack.slice(0, -1); restore(s); }
  function redo() { const s = redoStack.at(-1); if (!s) return; undoStack = [...undoStack, snapshot()]; redoStack = redoStack.slice(0, -1); restore(s); }

  function toParts() {
    if (mode === 'parts') return;
    mode = 'parts'; view = 'plan';
    loadLayout(assemblyToFree($workstationDraft)); undoStack = []; redoStack = [];
    setDraft(withParts($workstationDraft, parts));
  }
  function toOptions() {
    if (mode === 'options') return;
    const standard = withParts(standardOf($workstationDraft), assemblyToFree(standardOf($workstationDraft)));
    if (JSON.stringify(standard.parts) !== JSON.stringify($workstationDraft.parts) && !confirm($t('workstation.dropAssembly'))) return;
    mode = 'options'; selected = null;
    setDraft(standardOf($workstationDraft));
  }
  function startStandard() {
    if (parts.length && !confirm($t('workstation.startStandardConfirm'))) return;
    begin(); const list = assemblyToFree(standardOf($workstationDraft));
    edit(list); frame = frameAround(list); selected = null;
  }
  function clearAll() {
    if (!parts.length || !confirm($t('workstation.clearConfirm'))) return;
    change([]); selected = null;
  }

  // ---- A finished product from a drawing (DWG / DXF): its parts found, checked, then laid out ----
  type CadProduct = typeof import('$lib/workstation/cadProduct');
  type Found = import('$lib/workstation/cadProduct').FoundPart & { group: string };
  let importInput = $state<HTMLInputElement>();
  let importBusy = $state(false);
  let importError = $state('');
  let importNote = $state('');
  /** products: a 3D drawing's workstations (a sheet may hold several), `pick` the one under review. */
  let review = $state<{ file: string; found: Found[]; lib: CadProduct; products?: import('$lib/workstation/cadProduct').SolidProduct[]; pick: number } | null>(null);
  async function importDrawing(file: File | undefined, read?: import('$lib/services/cadFurniture').CadModel) {
    if (!file) return;
    importBusy = true; importError = ''; importNote = ''; review = null;
    try {
      // Loaded on use: the DXF reader is browser-only and stays out of the page's first load.
      const [cad, lib] = await Promise.all([import('$lib/services/cadFurniture'), import('$lib/workstation/cadProduct')]);
      const model = read ?? cad.dxfToModel(await cad.cadFileText(file));
      if (model.solids.length) {
        // A 3D model of solids (a DWG of the manufacturer's blocks): its parts are read straight from them.
        const products = lib.solidProducts(model.solids);
        if (!products.length) throw new Error($t('workstation.importNoSolids'));
        outOfScale(products[0].boxes, model.unit.name);
        review = { file: file.name, found: foundOf(lib, products[0].boxes), lib, products, pick: 0 };
        return;
      }
      if (model.kind === '3d') throw new Error($t('workstation.importNo3d'));
      const boxes = model.partBoxes(model.top);
      if (!boxes) throw new Error(model.solidsSkipped ? $t('workstation.importSolidsUnread', { count: model.solidsSkipped }) : $t('workstation.importNoViews'));
      outOfScale(boxes, model.unit.name);
      review = { file: file.name, found: foundOf(lib, boxes), lib, pick: 0 };
    } catch (e) {
      importError = e instanceof Error ? e.message : String(e);
    } finally {
      importBusy = false;
      if (importInput) importInput.value = '';
    }
  }
  /** No workstation part is over 4 m: a drawing that reads so is in another unit than it says. */
  function outOfScale(boxes: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[], unit: string) {
    const longest = Math.max(...boxes.map(b => Math.max(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0)));
    if (longest > 4) throw new Error($t('workstation.importOutOfScale', { size: longest.toFixed(1), unit }));
  }
  function foundOf(lib: CadProduct, boxes: Parameters<CadProduct['findParts']>[0]): Found[] {
    const mmR = (v: number) => Math.round(v * 2) * 5;        // to 5 mm: a drawing's 95.5 and 96 mm are one size
    return lib.findParts(boxes).map(f => ({ ...f, group: `${f.kind}|${mmR(f.sx)}|${mmR(f.sy)}|${mmR(f.z1 - f.z0)}|${f.unsure}` }));
  }
  /** Another workstation of the drawing to review. */
  function pickProduct(i: number) {
    if (!review?.products?.[i]) return;
    review.found = foundOf(review.lib, review.products[i].boxes); review.pick = i;
  }
  /** The review list: one row per kind and size, with how many and whether the inventory has it. */
  let reviewRows = $derived.by(() => {
    void $catalogVersion;
    if (!review) return [];
    const rows = new Map<string, { group: string; first: Found; count: number }>();
    for (const f of review.found) {
      const row = rows.get(f.group);
      if (row) row.count++; else rows.set(f.group, { group: f.group, first: f, count: 1 });
    }
    const lib = review.lib;
    return [...rows.values()].map(r => {
      const part = r.first.kind ? lib.layoutParts([r.first])[0] : null;
      return { ...r, size: `${mm(r.first.sx)} × ${mm(r.first.sy)} × ${mm(r.first.z1 - r.first.z0)} mm`, known: part ? lib.inInventory(part) : null };
    });
  });
  function setKind(group: string, kind: string) {
    if (!review) return;
    review.found = review.found.map(f => f.group === group ? { ...f, kind: (kind || null) as PartKind | null, unsure: false } : f);
  }
  function layOutDrawing() {
    if (!review) return;
    const list = review.lib.layoutParts(review.found);
    if (parts.length && !confirm($t('workstation.importReplaceConfirm'))) return;
    begin(); edit(list); frame = frameAround(list); selected = null; view = 'plan';
    // What saving will offer: each new size once (as WorkstationSave lists them), if there is a parts database.
    const count = stretchedParts(withParts($workstationDraft, list)).filter(s => !PARTS[s.part.id]).length;
    importNote = !catalogEndpoint() ? $t('workstation.importDoneOffline')
      : count ? $t('workstation.importDone', { count }) : $t('workstation.importDoneNone');
    review = null;
  }

  /** A part from the palette: where it was dropped, or (clicked) in the middle of the placeholder, then
   *  snapped like a moved part. */
  function addPiece(kind: PartKind, piece: number, x = 0, y = 0) {
    const fresh = placePiece(parts, kind, piece, x, y);
    const { part } = snapMove(fresh, x, y, snapTargets(parts, new Set(), frame), 6);
    change([...parts, part]); selected = part.id;
  }

  let chosen = $derived(parts.find(p => p.id === selected) ?? null);
  /** Which palette piece a part is (a stretched one: its nearest standard piece). */
  const pieceKey = (p: FreePart) => `${p.kind}:${PIECES[p.kind].indexOf(pieceOf(p).piece)}`;
  let counts = $derived.by(() => {
    void $catalogVersion;                       // pieces change when the parts database is loaded
    return parts.reduce<Record<string, number>>((n, p) => { const k = pieceKey(p); n[k] = (n[k] ?? 0) + 1; return n; }, {});
  });
  /** Take one of a piece off the layout: the chosen one if it is that piece, else the last one put down. */
  function removePiece(kind: PartKind, piece: number) {
    const key = `${kind}:${piece}`;
    const gone = chosen && pieceKey(chosen) === key ? chosen : [...parts].reverse().find(p => pieceKey(p) === key);
    if (!gone) return;
    change(parts.filter(p => p.id !== gone.id));
    if (selected === gone.id) selected = null;
  }
  /** Pick out the next one of a piece on the layout (each click moves on to the next). */
  function pickPiece(kind: PartKind, piece: number) {
    const same = parts.filter(p => pieceKey(p) === `${kind}:${piece}`);
    if (!same.length) return;
    const at = same.findIndex(p => p.id === selected);
    selected = same[(at + 1) % same.length].id; view = 'plan';
  }
  const update = (p: FreePart) => change(byHand(parts.map(q => q.id === p.id ? p : q)));
  function remove() { if (!chosen) return; const id = chosen.id; change(parts.filter(p => p.id !== id)); selected = null; }
  function duplicate() { if (!chosen) return; const copy = duplicateOf(chosen, nextId(parts)); change([...parts, copy]); selected = copy.id; }
  function turn(dir: 1 | -1) { if (chosen) update(turnPart(chosen, dir)); }
  function nudge(dx: number, dy: number) { if (chosen) update({ ...chosen, x: Math.round((chosen.x + dx) * 10) / 10, y: Math.round((chosen.y + dy) * 10) / 10 }); }
  function setSize(dim: 'w' | 'd' | 'h', mm: number) { if (chosen) update(resizePart(chosen, dim, mm / 10)); }
  function setPos(axis: 'x' | 'y', mm: number) { if (chosen && Number.isFinite(mm)) update({ ...chosen, [axis]: Math.round(mm) / 10 }); }
  function setFrame(dim: 'w' | 'd', mm: number) {
    if (!Number.isFinite(mm)) return;
    begin(); frame = { ...frame, [dim]: Math.max(30, Math.min(2000, Math.round(mm / 10))) };
  }
  /** What the chosen part costs at its size. */
  let chosenPrice = $derived.by(() => {
    void $catalogVersion;
    if (!chosen) return undefined;
    const { piece, ratio } = pieceOf(chosen), base = piecePrice(chosen.kind, PIECES[chosen.kind].indexOf(piece));
    return base === undefined ? undefined : base * (chosen.kind === 'pedestal' ? 1 : ratio);
  });

  // ---- The layout as an assembly of components (Phase 5) ----
  /** How each part is drawn in 3D (its component's model, or generic and why), from the 3D view. */
  let modelStatus = $state<Record<string, PartModelStatus>>({});
  /** The checks: with the parts database loaded, a component it does not have is missing. */
  let issues = $derived.by(() => { void $catalogVersion; return mode === 'parts' ? checkAssembly(parts, !!catalogEndpoint() && $catalogVersion > 0) : []; });
  let flags = $derived(issues.reduce<Record<string, 'error' | 'warn'>>((m, i) => {
    if (i.level === 'error') m[i.id] = 'error'; else if (i.level === 'warn' && !m[i.id]) m[i.id] = 'warn';
    return m;
  }, {}));
  /** What the last component action did (replaced, aligned), shown until another part is chosen. */
  let notice = $state('');
  $effect(() => { void selected; notice = ''; });

  function keydown(e: KeyboardEvent) {
    if (mode !== 'parts' || view !== 'plan') return;
    const el = e.target as HTMLElement;
    if (el.closest('input, select, textarea') || (el.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter'))) return;
    const mod = e.metaKey || e.ctrlKey, step = e.shiftKey ? 10 : 1;
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && e.key.toLowerCase() === 'z') { handled(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { handled(); redo(); }
    else if (mod && e.key.toLowerCase() === 'd') { handled(); duplicate(); }
    else if (!chosen) return;
    else if (e.key === 'Delete' || e.key === 'Backspace') { handled(); remove(); }
    else if (e.key.toLowerCase() === 'r' && !mod) { handled(); turn(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { handled(); selected = null; }
    else if (e.key === 'ArrowLeft') { handled(); nudge(-step, 0); }
    else if (e.key === 'ArrowRight') { handled(); nudge(step, 0); }
    else if (e.key === 'ArrowUp') { handled(); nudge(0, -step); }
    else if (e.key === 'ArrowDown') { handled(); nudge(0, step); }
  }

  let colors = $derived(workstationColors($workstationDraft, $workstationDraftColors));

  // 3D: loaded when the designer opens.
  let host = $state<HTMLDivElement>();
  let preview: { update: (b: typeof $workstationDraft, c: typeof colors, chosen?: Partial<typeof colors>) => void; reset: () => void; select: (id: string | null) => void; dispose: () => void } | null = $state(null);
  let failed = $state(false);
  $effect(() => {
    if (!host || preview) return;
    const el = host;
    import('$lib/workstation/workstationPreview3d').then(m => {
      preview = m.createWorkstationPreview(el, { onstatus: s => { modelStatus = s; }, onpick: id => { if (mode === 'parts') selected = id; } });
    })
      .catch(() => { failed = true; view = 'plan'; });
  });
  $effect(() => { preview?.update($workstationDraft, colors, chosenFinishes($workstationDraft, $workstationDraftColors)); });
  $effect(() => { preview?.select(mode === 'parts' ? selected : null); });
  onDestroy(() => preview?.dispose());

  // Plan (standard build): the symbol with its overall dimensions, on the same plain backdrop.
  let planCanvas = $state<HTMLCanvasElement>();
  let planBox = $state({ w: 0, h: 0 });
  $effect(() => {
    const canvas = planCanvas, build = $workstationDraft, c = colors, { w, h } = planBox;
    if (!canvas || !w || !h || view !== 'plan' || mode !== 'options') return;
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    const ratio = devicePixelRatio || 1;
    canvas.width = w * ratio; canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const size = workstationSize(build), margin = 90;
    const k = Math.min((w - 2 * margin) / size.width, (h - 2 * margin) / (size.depth + 150));
    const pw = size.width * k, pd = size.depth * k;
    ctx.save(); ctx.translate(w / 2, h / 2); ctx.lineWidth = 1.2;
    drawWorkstationPlan(ctx, build, pw, pd, c, '#7c6a55');
    ctx.restore();
    // Dimensions in mm, as furniture is specified.
    ctx.strokeStyle = '#6e6a60'; ctx.fillStyle = '#3f3c36'; ctx.lineWidth = 1; ctx.font = '13px system-ui, sans-serif';
    const left = w / 2 - pw / 2, top = h / 2 - pd / 2;
    // Clear of the seat marks beyond the back edge (double-sided) or the screen (single).
    const y = top - (build.sides === 'double' ? 60 * k : 0) - 34, x = left + pw + 46;
    const tick = (x1: number, y1: number, x2: number, y2: number) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); };
    tick(left, y, left + pw, y); tick(left, y - 6, left, y + 6); tick(left + pw, y - 6, left + pw, y + 6);
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(`${Math.round(size.width * 10)} mm`, w / 2, y - 6);
    tick(x, top, x, top + pd); tick(x - 6, top, x + 6, top); tick(x - 6, top + pd, x + 6, top + pd);
    ctx.save(); ctx.translate(x + 8, top + pd / 2); ctx.rotate(Math.PI / 2); ctx.textBaseline = 'bottom'; ctx.fillText(`${Math.round(size.depth * 10)} mm`, 0, -4); ctx.restore();
  });

  function place() {
    workstationToPlace.set({ build: $workstationDraft, partColors: $workstationDraftColors });
    workstationBlock.set({ ...SINGLE_PLACEMENT });
    selectedTool.set('furniture');
    placingFurnitureId.set(WORKSTATION_ID);
    onclose();
  }
  const mm = (cm: number) => Math.round(cm * 10);
  const num = (e: Event) => Number((e.target as HTMLInputElement).value);
</script>

{#if generating}<WorkstationAiDialog onclose={() => generating = false} />{/if}
{#if comparing}<WorkstationCompare draft={$workstationDraft} draftColors={$workstationDraftColors} onclose={() => comparing = false} />{/if}

<dialog use:modalDialog class="wd" aria-labelledby="wd-title" oncancel={(e) => { e.preventDefault(); onclose(); }} onkeydown={keydown}>
  <div class="wd-shell">
    <aside class="wd-side">
      <div class="wd-head">
        <h2 id="wd-title" class="wd-title">{$t('workstation.designer')}</h2>
        <button type="button" class="wd-close" onclick={onclose} aria-label={$t(standalone ? 'workstation.backToProjects' : 'workstation.closeDesigner')} title={$t(standalone ? 'workstation.backToProjects' : 'workstation.closeDesigner')}>×</button>
      </div>
      {#if workstationAiUrl()}
        <button type="button" class="wd-ai" onclick={() => generating = true}>✨ {$t('workstation.aiGenerate')}</button>
      {/if}
      {#if editingNow}
        <div class="wd-editing" role="status">
          <span>{$t('workstation.editingProduct', { name: editingNow.name })}</span>
          <button type="button" class="wd-link" onclick={stopEditing}>{$t('workstation.stopEditing')}</button>
        </div>
      {/if}
      {#if $workstationProducts.length}
        <details class="wd-saved">
          <summary>{$t('workstation.savedProducts', { count: $workstationProducts.length })}</summary>
          <ul>
            {#each $workstationProducts as product (product.id)}
              <li class:wd-saved-on={editingNow?.id === product.id}>
                <span class="wd-saved-text">
                  <span class="wd-saved-name">{product.build.name}</span>
                  <span class="wd-saved-spec">{workstationSpec(product.build)} · {formatRupees(clusterCosting(product.build).price)}</span>
                  {#if product.build.config?.use === 'customer' || product.build.config?.basedOn || (product.status && product.status !== 'draft') || (product.revision ?? 1) > 1}
                    {@const from = $workstationProducts.find(q => q.build.config?.id === product.build.config?.basedOn)}
                    <span class="wd-saved-tags">
                      {#if (product.status && product.status !== 'draft') || (product.revision ?? 1) > 1}<span class="wd-tag wd-tag-plain" data-testid="saved-status">{$t('config.revisionStatus', { revision: product.revision ?? 1, status: $t(`config.status.${product.status ?? 'draft'}`) })}</span>{/if}
                      {#if product.build.config?.use === 'customer'}<span class="wd-tag">{$t('config.customerDesign')}{product.build.config.customer ? ` · ${product.build.config.customer}` : ''}</span>{/if}
                      {#if from}<span class="wd-tag wd-tag-plain">{$t('config.variationOf', { name: from.build.name })}</span>{/if}
                    </span>
                  {/if}
                </span>
                <button type="button" class="wd-small" disabled={editingNow?.id === product.id}
                  aria-label={$t('workstation.editProductNamed', { name: product.build.name })}
                  onclick={() => openProduct(product)}>{editingNow?.id === product.id ? $t('workstation.editingShort') : $t('workstation.editProduct')}</button>
              </li>
            {/each}
          </ul>
          {#if $workstationProducts.length > 1}
            <button type="button" class="wd-small wd-compare" onclick={() => comparing = true}>{$t('compare.open')}</button>
          {/if}
        </details>
      {/if}
      <div class="wd-modes" role="tablist" aria-label={$t('workstation.designMode')}>
        <button type="button" role="tab" aria-selected={mode === 'options'} class:wd-on={mode === 'options'} onclick={toOptions}>{$t('workstation.modeOptions')}</button>
        <button type="button" role="tab" aria-selected={mode === 'parts'} class:wd-on={mode === 'parts'} onclick={toParts}>{$t('workstation.modeParts')}</button>
      </div>
      {#if mode === 'options'}
        <p class="wd-help">{$t('workstation.modeOptionsHelp')}</p>
        <WorkstationConfigurator build={$workstationDraft} onchange={(b) => setDraft(changeBuild($workstationDraft, b))} />
      {:else}
        <p class="wd-help">{$t('workstation.partsHelp')}</p>
        <div class="wd-frame">
          <span class="wd-label">{$t('workstation.placeholderSize')}</span>
          <div class="wd-frame-row">
            <input type="number" min="300" max="20000" step="10" aria-label={$t('workstation.length')} value={mm(frame.w)} onchange={(e) => setFrame('w', num(e))} />
            <span>×</span>
            <input type="number" min="300" max="20000" step="10" aria-label={$t('workstation.depth')} value={mm(frame.d)} onchange={(e) => setFrame('d', num(e))} />
            <button type="button" class="wd-small" disabled={!parts.length} onclick={() => { begin(); frame = frameAround(parts); }}>{$t('workstation.fitPlaceholder')}</button>
          </div>
          <div class="wd-frame-row">
            <button type="button" class="wd-small" onclick={startStandard}>{$t('workstation.startStandard')}</button>
            <button type="button" class="wd-small" disabled={!parts.length} onclick={clearAll}>{$t('workstation.clearParts')}</button>
          </div>
          <div class="wd-frame-row">
            <button type="button" class="wd-small" disabled={importBusy} onclick={() => importInput?.click()}>
              {importBusy ? $t('workstation.importReading') : $t('workstation.importDrawing')}</button>
            <input bind:this={importInput} type="file" accept=".dxf,.dwg" hidden onchange={(e) => importDrawing((e.target as HTMLInputElement).files?.[0])} />
          </div>
          {#if importError}<p class="wd-error" role="alert">{importError}</p>{/if}
          {#if importNote}<p class="wd-note" role="status">{importNote}</p>{/if}
        </div>
        {#if review}
          <div class="wd-import" role="group" aria-labelledby="wd-import-title">
            <p id="wd-import-title" class="wd-import-title">{$t('workstation.importFoundTitle', { count: review.found.length, file: review.file })}</p>
            {#if review.products && review.products.length > 1}
              <label class="wd-import-pick">
                <span>{$t('workstation.importPick', { count: review.products.length })}</span>
                <select value={review.pick} onchange={(e) => pickProduct(+(e.target as HTMLSelectElement).value)}>
                  {#each review.products as p, i}
                    <option value={i}>{$t('workstation.importPickOption', { n: i + 1, size: `${Math.round(p.width * 1000)} × ${Math.round(p.depth * 1000)} mm`, tops: p.tops })}</option>
                  {/each}
                </select>
              </label>
            {/if}
            <p class="wd-help">{$t('workstation.importFoundHelp')}</p>
            <ul>
              {#each reviewRows as row (row.group)}
                <li>
                  <span class="wd-import-count">{row.count} ×</span>
                  <select value={row.first.kind ?? ''} aria-label={$t('workstation.importPartKind', { size: row.size })}
                    onchange={(e) => setKind(row.group, (e.target as HTMLSelectElement).value)}>
                    {#each PART_KINDS as kind}<option value={kind}>{$t(`workstation.kind.${kind}`)}</option>{/each}
                    <option value="">{$t('workstation.importLeaveOut')}</option>
                  </select>
                  {#if row.first.unsure}<span class="wd-import-guess" title={$t('workstation.importFoundHelp')}>?</span>{/if}
                  <span class="wd-import-size">{row.size}</span>
                  {#if row.known !== null}
                    <span class="wd-import-tag" class:wd-import-new={!row.known}>{row.known ? $t('workstation.importInInventory') : $t('workstation.importNewPart')}</span>
                  {/if}
                </li>
              {/each}
            </ul>
            <div class="wd-frame-row">
              <button type="button" class="wd-small wd-primary" disabled={!review.found.some(f => f.kind)} onclick={layOutDrawing}>
                {$t('workstation.importLayOut', { count: review.found.filter(f => f.kind).length })}</button>
              <button type="button" class="wd-small" onclick={() => review = null}>{$t('workstation.cancel')}</button>
            </div>
          </div>
        {/if}
        <section aria-label={$t('workstation.partsPalette')}>
          <span class="wd-label">{$t('workstation.partsPalette')}</span>
          <WorkstationPalette {colors} {counts} privacy={$workstationDraft.privacy} onadd={(kind, piece) => { view = 'plan'; addPiece(kind, piece); }}
            onremove={removePiece} onpick={pickPiece} />
        </section>
        {#if parts.length}
          <WorkstationAssemblyTree {parts} {issues} status={modelStatus} {selected} onselect={(id) => selected = id} />
        {/if}
      {/if}
      <WorkstationBuilder build={$workstationDraft} onchange={(b) => setDraft(changeBuild($workstationDraft, b))} />
      <WorkstationColors build={$workstationDraft} partColors={$workstationDraftColors}
        onpick={(part, color) => { dirty = true; workstationDraftColors.update(c => ({ ...c, [part]: color })); }}
        onreset={(part) => { dirty = true; workstationDraftColors.update(c => { const { [part]: _gone, ...rest } = c; return rest; }); }} />
      <WorkstationSave noPlan={standalone} build={$workstationDraft} partColors={$workstationDraftColors}
        onsaved={() => { dirty = false; }} />
      {#if standalone}
        <p class="wd-help">{$t('workstation.standaloneHelp')}</p>
      {:else}
        <button type="button" class="wd-place" disabled={(mode === 'parts' && !parts.length) || configBlocked} onclick={place}>{$t('workstation.placeDesign')}</button>
      {/if}
    </aside>

    <section class="wd-stage" aria-label={$t('workstation.preview')}>
      <div class="wd-bar">
        <div>
          <div class="wd-name">{workstationLabel($workstationDraft)}</div>
          <div class="wd-spec">{workstationSpec($workstationDraft)}</div>
        </div>
        <div class="wd-views" role="tablist" aria-label={$t('workstation.preview')}>
          <button type="button" role="tab" aria-selected={view === '3d'} class:wd-on={view === '3d'} disabled={failed} onclick={() => view = '3d'}>3D</button>
          <button type="button" role="tab" aria-selected={view === 'plan'} class:wd-on={view === 'plan'} onclick={() => view = 'plan'}>{$t('workstation.planView')}</button>
          {#if view === '3d' && preview}<button type="button" onclick={() => preview?.reset()} title={$t('workstation.resetView')}>⟲</button>{/if}
        </div>
      </div>
      <div class="wd-view" class:wd-hidden={view !== '3d'} bind:this={host}></div>
      {#if view === 'plan' && mode === 'options'}
        <div class="wd-view" bind:clientWidth={planBox.w} bind:clientHeight={planBox.h}>
          <canvas bind:this={planCanvas} style:width="{planBox.w}px" style:height="{planBox.h}px" aria-label={$t('workstation.planView')}></canvas>
        </div>
      {:else if view === 'plan'}
        <div class="wd-view wd-layout">
          <WorkstationLayout {parts} {frame} {selected} {colors} {flags} privacy={$workstationDraft.privacy}
            onbegin={begin} onedit={(next) => edit(byHand(next))} onselect={(id) => selected = id} onframe={(f) => frame = f}
            ondrop={(kind, piece, x, y) => addPiece(kind, piece, x, y)} />
        </div>
        <div class="wd-tools" role="toolbar" aria-label={$t('workstation.layoutCanvas')}>
          <button type="button" disabled={!undoStack.length} onclick={undo} title="{$t('workstation.undo')} (Ctrl+Z)">↶ {$t('workstation.undo')}</button>
          <button type="button" disabled={!redoStack.length} onclick={redo} title="{$t('workstation.redo')} (Ctrl+Shift+Z)">↷ {$t('workstation.redo')}</button>
        </div>
      {/if}
      {#if mode === 'parts'}
        <div class="wd-inspect" aria-label={chosen ? $t(`workstation.kind.${chosen.kind}`) : undefined}>
          {#if chosen}
            {@const stretch = STRETCH[chosen.kind]}
            <div class="wd-inspect-head">
              <strong>{$t(`workstation.kind.${chosen.kind}`)}</strong>
              <span>{chosenPrice === undefined ? $t('workstation.notPriced') : $t('workstation.partPrice', { price: formatRupees(chosenPrice) })}</span>
            </div>
            <div class="wd-grid">
              <label>{$t('workstation.posX')}<input type="number" step="10" value={mm(chosen.x)} onchange={(e) => setPos('x', num(e))} /></label>
              <label>{$t('workstation.posY')}<input type="number" step="10" value={mm(chosen.y)} onchange={(e) => setPos('y', num(e))} /></label>
              <label>{$t('workstation.length')}<input type="number" step="10" value={mm(chosen.w)} disabled={!stretch.includes('w')} onchange={(e) => setSize('w', num(e))} /></label>
              <label>{$t('workstation.depth')}<input type="number" step="10" value={mm(chosen.d)} disabled={!stretch.includes('d')} onchange={(e) => setSize('d', num(e))} /></label>
              <label>{$t('workstation.height')}<input type="number" step="10" value={mm(chosen.h)} disabled={!stretch.includes('h')} onchange={(e) => setSize('h', num(e))} /></label>
            </div>
            <div class="wd-inspect-actions">
              <button type="button" onclick={() => turn(-1)} class="wd-turn" title="{$t('workstation.turnBack')} (Shift+R)" aria-label={$t('workstation.turnBack')}>↺</button>
              <button type="button" onclick={() => turn(1)} class="wd-turn" title="{$t('workstation.turn')} (R)" aria-label={$t('workstation.turn')}>↻</button>
              <button type="button" onclick={duplicate} title="{$t('workstation.duplicate')} (Ctrl+D)">{$t('workstation.duplicate')}</button>
              <button type="button" class="wd-danger" onclick={remove} title="{$t('workstation.deletePart')} (Delete)">{$t('workstation.deletePart')}</button>
            </div>
            {#if notice}<p class="wd-notice" role="status">{notice}</p>{/if}
            <WorkstationComponentInspector part={chosen} {parts} status={modelStatus[chosen.id]} issues={issues.filter(i => i.id === chosen!.id)}
              catalogue={!!catalogEndpoint() && $catalogVersion > 0} onchange={(next, note) => { update(next); notice = note ?? ''; }} />
          {:else}
            <p>{$t('workstation.noPartSelected')}</p>
          {/if}
        </div>
      {/if}
      {#if view === '3d'}<p class="wd-hint">{$t('workstation.orbitHint')}</p>
      {:else if mode === 'parts'}<p class="wd-hint">{$t('workstation.layoutHint')}</p>{/if}
    </section>
  </div>
</dialog>

<style>
  .wd { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; }
  .wd::backdrop { background: rgb(37 41 37 / 0.45); }
  .wd-shell { position: absolute; inset: 1.25rem; display: grid; grid-template-columns: 22rem 1fr; overflow: hidden; border-radius: 18px; background: var(--rw-ivory, #f5f1e9); box-shadow: 0 20px 60px rgb(0 0 0 / 0.25); }
  .wd-side { display: flex; flex-direction: column; gap: 0.875rem; padding: 1.25rem; overflow-y: auto; border-right: 1px solid var(--rw-line, #e2dccf); }
  .wd-head { display: flex; align-items: center; justify-content: space-between; }
  .wd-title { font-size: 1.125rem; font-weight: 600; color: var(--rw-charcoal, #252925); }
  .wd-close { width: 2rem; height: 2rem; border-radius: 999px; font-size: 1.4rem; line-height: 1; color: var(--rw-muted, #6e6a60); }
  .wd-ai { height: 2.5rem; border-radius: 10px; background: linear-gradient(90deg, #5b3fd0, #7c4dde); color: #fff; font-size: 0.875rem; font-weight: 600; }
  .wd-ai:hover { filter: brightness(1.08); }
  .wd-close:hover { background: var(--rw-ivory-deep, #efeadf); color: var(--rw-charcoal, #252925); }
  .wd-help { font-size: 0.8125rem; color: var(--rw-muted, #6e6a60); }
  .wd-label { display: block; margin-bottom: 0.25rem; font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wd-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 12px; background: var(--rw-ivory-deep, #efeadf); border: 1px solid var(--rw-line, #e2dccf); }
  .wd-modes button { height: 2.25rem; border-radius: 9px; font-size: 0.875rem; font-weight: 500; color: var(--rw-muted, #6e6a60); }
  .wd-modes .wd-on { background: var(--rw-charcoal, #252925); color: #fff; }
  .wd-frame { display: flex; flex-direction: column; gap: 0.375rem; }
  .wd-frame-row { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; font-size: 0.8125rem; }
  .wd-frame-row input { width: 5.25rem; height: 2rem; padding: 0 0.5rem; border-radius: 8px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.8125rem; }
  .wd-small { height: 2rem; padding: 0 0.625rem; border-radius: 8px; border: 1px solid var(--rw-line, #e2dccf); background: var(--rw-surface, #fbf9f5); font-size: 0.75rem; font-weight: 500; }
  .wd-small:hover:not(:disabled) { border-color: var(--rw-charcoal, #252925); }
  .wd-small:disabled { opacity: 0.45; }
  .wd-editing { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; padding: 0.5rem 0.625rem; border-radius: 10px; background: var(--rw-olive-soft, #eef0e4); font-size: 0.8125rem; font-weight: 500; }
  .wd-link { font-size: 0.75rem; font-weight: 500; text-decoration: underline; color: var(--rw-muted, #6e6a60); }
  .wd-saved { border: 1px solid var(--rw-line, #e2dccf); border-radius: 10px; background: var(--rw-surface, #fbf9f5); }
  .wd-saved summary { padding: 0.5rem 0.625rem; font-size: 0.8125rem; font-weight: 600; cursor: pointer; }
  .wd-saved ul { display: flex; flex-direction: column; max-height: 16rem; overflow-y: auto; padding: 0 0.375rem 0.375rem; }
  .wd-saved li { display: flex; align-items: center; gap: 0.5rem; padding: 0.375rem 0.25rem; border-top: 1px solid var(--rw-line, #e2dccf); }
  .wd-saved-on { background: var(--rw-olive-soft, #eef0e4); border-radius: 8px; }
  .wd-saved-text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .wd-saved-name { font-size: 0.8125rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wd-saved-spec { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .wd-saved-tags { display: flex; flex-wrap: wrap; gap: 0.2rem; }
  .wd-tag { font-size: 0.62rem; padding: 0.02rem 0.35rem; border-radius: 999px; background: #f6ecd9; color: #7a5410; }
  .wd-tag-plain { background: #eef3f7; color: #3e5a72; }
  .wd-compare { margin-top: 0.4rem; }
  .wd-error { font-size: 0.75rem; color: #b91c1c; }
  .wd-note { font-size: 0.75rem; color: #166534; }
  .wd-primary { background: var(--rw-olive, #657c3e); border-color: var(--rw-olive, #657c3e); color: #fff; }
  .wd-primary:hover:not(:disabled) { background: var(--rw-olive-deep, #52662f); }
  .wd-import { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; border-radius: 12px; border: 1px solid #e5c07b; background: #fdf8ec; }
  .wd-import-title { font-size: 0.8125rem; font-weight: 600; overflow-wrap: anywhere; }
  .wd-import-pick { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem; font-weight: 600; }
  .wd-import-pick select { font: inherit; font-weight: 400; padding: 0.3rem 0.4rem; border-radius: 8px; border: 1px solid #d6c9a8; background: white; }
  .wd-import ul { display: flex; flex-direction: column; gap: 0.5rem; }
  .wd-import li { display: grid; grid-template-columns: auto 1fr auto; gap: 0.125rem 0.375rem; align-items: center; font-size: 0.75rem; }
  .wd-import select { min-width: 0; height: 1.875rem; padding: 0 0.25rem; border-radius: 7px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.75rem; }
  .wd-import-count { font-weight: 600; }
  .wd-import-guess { width: 1.125rem; height: 1.125rem; border-radius: 999px; background: #e5c07b; text-align: center; font-weight: 700; line-height: 1.125rem; }
  .wd-import-size { grid-column: 2; color: var(--rw-muted, #6e6a60); }
  .wd-import-tag { grid-column: 3; justify-self: end; color: #166534; }
  .wd-import-new { color: #92400e; font-weight: 600; }
  .wd-place { height: 2.5rem; border-radius: 10px; border: 1px solid var(--rw-charcoal, #252925); font-weight: 500; font-size: 0.875rem; color: var(--rw-charcoal, #252925); }
  .wd-place:hover:not(:disabled) { background: var(--rw-charcoal, #252925); color: #fff; }
  .wd-place:disabled { opacity: 0.45; }
  .wd-stage { position: relative; display: flex; flex-direction: column; min-width: 0; background: #f3f1ec; }
  .wd-bar { position: absolute; top: 0; left: 0; right: 0; z-index: 2; display: flex; justify-content: space-between; align-items: flex-start; padding: 1rem 1.25rem; pointer-events: none; }
  .wd-bar > * { pointer-events: auto; }
  .wd-name { font-size: 1rem; font-weight: 600; color: var(--rw-charcoal, #252925); }
  .wd-spec { font-size: 0.8125rem; color: var(--rw-muted, #6e6a60); }
  .wd-views { display: flex; gap: 3px; padding: 3px; border-radius: 10px; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
  .wd-views button { min-width: 2.5rem; height: 2rem; padding: 0 0.75rem; border-radius: 8px; font-size: 0.8125rem; font-weight: 500; color: var(--rw-muted, #6e6a60); }
  .wd-views button:disabled { opacity: 0.4; }
  .wd-views .wd-on { background: var(--rw-charcoal, #252925); color: #fff; }
  .wd-view { flex: 1; min-height: 0; }
  .wd-layout { position: relative; }
  .wd-hidden { display: none; }
  .wd-hint { position: absolute; bottom: 0.875rem; left: 0; right: 0; text-align: center; font-size: 0.75rem; color: var(--rw-muted, #6e6a60); pointer-events: none; }
  .wd-tools { position: absolute; left: 1.25rem; top: 4.5rem; z-index: 1; display: flex; gap: 3px; padding: 3px; border-radius: 10px; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
  .wd-tools button { height: 2rem; padding: 0 0.625rem; border-radius: 8px; font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
  .wd-tools button:hover:not(:disabled) { background: var(--rw-ivory-deep, #efeadf); }
  .wd-tools button:disabled { opacity: 0.35; }
  .wd-notice { margin-top: 0.5rem; font-size: 0.75rem; color: #166534 !important; }
  .wd-inspect { position: absolute; right: 1.25rem; top: 4.5rem; z-index: 1; width: 17.5rem; max-height: calc(100% - 7rem); overflow-y: auto; padding: 0.75rem; border-radius: 12px; background: #fff; box-shadow: 0 2px 10px rgb(0 0 0 / 0.1); font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
  .wd-inspect p { color: var(--rw-muted, #6e6a60); }
  .wd-inspect-head { display: flex; flex-direction: column; margin-bottom: 0.5rem; }
  .wd-inspect-head span { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wd-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.375rem; }
  .wd-grid label { min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .wd-grid input { width: 100%; min-width: 0; box-sizing: border-box; height: 1.875rem; padding: 0 0.4rem; border-radius: 7px; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
  .wd-grid input:disabled { background: var(--rw-ivory-deep, #efeadf); color: var(--rw-muted, #6e6a60); }
  .wd-inspect-actions { display: flex; gap: 0.25rem; margin-top: 0.625rem; flex-wrap: wrap; }
  .wd-inspect-actions button { height: 2rem; min-width: 2rem; padding: 0 0.5rem; border-radius: 8px; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.75rem; font-weight: 500; }
  .wd-inspect-actions button:hover { border-color: var(--rw-charcoal, #252925); }
  .wd-danger { color: #b91c1c; }
  .wd-turn { font-size: 1.05rem !important; }
  @media (max-width: 760px) { .wd-shell { inset: 0; border-radius: 0; grid-template-columns: 1fr; grid-template-rows: 45vh 1fr; } .wd-side { order: 2; border-right: 0; } .wd-inspect { display: none; } }
</style>
