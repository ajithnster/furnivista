<script lang="ts">
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { t, locale } from '$lib/i18n';
  import { entourageLabels } from '$lib/i18n/entourageLabels';
  import { catalogCategoryLabels, normalizeCatalogSearch } from '$lib/i18n/catalogCategories';
  import { workstationProducts } from '$lib/workstation/workstationLibrary';
  import { workstationSpec } from '$lib/workstation/workstationItem';
  import { roomPresetLabels, roomTemplateLabels } from '$lib/i18n/roomLabels';
  import { modalDialog } from '$lib/utils/modalDialog';
  import { openProject } from '$lib/services/projectOpening';
  import ImportError from '$lib/components/ImportError.svelte';
  import { onDestroy, tick, type Snippet } from 'svelte';
  import { get } from 'svelte/store';
  import { activateMeasurementTool, selectedTool, placingFurnitureId, placingDoorType, placingWindowType, placingStair, addStair, placingColumn, placingColumnShape, activeFloor, setBackgroundImage, canvasCamX, canvasCamY, placingEntourageId, addCustomEntourage } from '$lib/stores/project';
  import type { Tool } from '$lib/stores/project';
  import { toggleColumnPlacement, toggleStairPlacement } from '$lib/utils/placementArming';
  import type { Door, Window as Win, CustomEntourageDef } from '$lib/models/types';
  import { entourageCatalog, entourageCategories } from '$lib/utils/entourageCatalog';
  import { roomPresets, placePreset } from '$lib/utils/roomPresets';
  import { roomTemplates, placeRoomTemplate } from '$lib/utils/roomTemplates';
  import { furnitureCatalog, furnitureCategories, offeredInCatalog } from '$lib/utils/furnitureCatalog';
  import type { FurnitureDef } from '$lib/utils/furnitureCatalog';
  import { isWorkplace } from '$lib/utils/siteMode';
  import { workplaceStage, setWorkplaceStage } from '$lib/stores/workplaceStage';
  import { houseTemplates } from '$lib/utils/houseTemplates';
  import TemplateCard from '$lib/components/TemplateCard.svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import FurnitureThumbnail from './FurnitureThumbnail.svelte';
  import CustomModelPanel from './CustomModelPanel.svelte';
  import WorkstationCard from './WorkstationCard.svelte';
  import WorkstationProducts from './WorkstationProducts.svelte';
  import AiWorkstationProducts from './AiWorkstationProducts.svelte';
  import CatalogueProducts from './CatalogueProducts.svelte';
  import { replacedBuiltinIds } from '$lib/catalog/furnitureCatalogue';
  import WorkstationDesigner from './WorkstationDesigner.svelte';
  import CustomModelThumbnail from './CustomModelThumbnail.svelte';
  import { CUSTOM_PLACING } from '$lib/services/customModelPlacement';
  import { planImportEndpoint } from '$lib/services/planImageImport';
  import { createProjectFromRoomPlan, extractRoomJsonFromZip, importRoomPlanFloors, interchangeStateFromRoomPlan, roomPlanImportOptions, roomPlanStoryIndices, validateRoomPlan, ORTHO_VERSION } from '$lib/utils/roomplanImport';
  import { addRoomPlanFloorToFloor, addRoomPlanFloorsToProject, currentProject, selectImportedElements, isSeat } from '$lib/stores/project';
  import { orderedFloors } from '$lib/utils/floors';
  import { selectableContentIds, type AddedContent } from '$lib/utils/roomplanMerge';
  import { interchangeProjectName } from '$lib/utils/interchange';
  import { panMode, layersListOpen, NEW_WALL_THICKNESS, NEW_WALL_HEIGHT } from '$lib/stores/project';
  import { projectSettings, formatLength } from '$lib/stores/settings';
  import { EDITOR_SECTIONS, type EditorSection } from '$lib/stores/editorUi';
  import EdIcon, { type EdIconName } from '$lib/components/editor/EdIcon.svelte';

  /** Utility buttons (help, layers, history) shown in a fixed bar at the panel's foot (Workplace plan). */
  /** Office editor (Phase 2): `section` shows one section of the left tool panel (the rail picks it) in place
   *  of the tabs; `onClose` collapses the panel, `onSection` switches section where the rail is hidden (phones). */
  let { footer, section, onClose, onSection }: {
    footer?: Snippet; section?: EditorSection; onClose?: () => void; onSection?: (s: EditorSection) => void;
  } = $props();
  /** Lighting & Fixtures: the catalogue's light fittings (3D), then its electrical and plumbing plan symbols (2D). */
  const lightingItems = furnitureCatalog.filter(f => !f.hidden && f.category === 'Lighting');
  const electricalSymbols = furnitureCatalog.filter(f => !f.hidden && f.category === 'Electrical');
  const plumbingSymbols = furnitureCatalog.filter(f => !f.hidden && f.category === 'Plumbing');
  let panel = $state<HTMLDivElement>();
  /** Workplace catalogue: the Favourites filter behind the search box's filter button. */
  let showFilters = $state(false);

  const openingLifetime = new AbortController();
  onDestroy(() => openingLifetime.abort());

  let importError = $state<string | null>(null);
  let largeImageWarning = $state(false);
  let unsupportedImage = $state(false);

  // AreaSummaryPanel moved to top bar dialog
  // The Workplace plan (office showroom) has Furniture (office pieces) and Layouts (meeting rooms and
  // office floors to start from): no Build or Rooms tabs for now.
  const workplace = isWorkplace();
  let activeTab = $state<'draw' | 'rooms' | 'objects' | 'layouts'>(workplace ? 'objects' : 'draw');
  // The Products stage has only its catalogue (a project reopened in it, or switched by the Layers list).
  $effect(() => { if (workplace && $workplaceStage === 'products') activeTab = 'objects'; });
  let layoutError = $state<string | null>(null);
  /** The layout being opened, marked on its card. */
  let openingLayout = $state<number | null>(null);

  /** Opens a layout as a new project; the open plan stays in the library. */
  async function openLayout(index: number) {
    layoutError = null;
    openingLayout = index;
    try {
      const project = await openProject(houseTemplates[index].create, 'new', openingLifetime.signal);
      if (project) await goto(`${base}/editor?id=${encodeURIComponent(project.id)}`);
    } catch (error) { layoutError = error instanceof Error ? error.message : String(error); }
    finally { openingLayout = null; }
  }
  // AutoCAD layout (DWG / DXF): read here, checked in a short summary, then opened as a new plan.
  const cadLayouts = planImportEndpoint() !== '';
  let layoutInput = $state<HTMLInputElement>();
  let cadPlan = $state.raw<{ layout: import('$lib/services/cadLayout').CadLayout; name: string; size: (unitCm: number) => { w: number; d: number } } | null>(null);
  let cadUnit = $state(1);
  let cadBusy = $state<'reading' | 'opening' | null>(null);
  /** What the reading is doing now (a large DWG takes a while on a slow line): shown on the button. */
  let cadStep = $state('');
  const cadUnits = [{ cm: 0.1, key: 'cadLayout.unit.mm' }, { cm: 1, key: 'cadLayout.unit.cm' }, { cm: 100, key: 'cadLayout.unit.m' }, { cm: 2.54, key: 'cadLayout.unit.in' }, { cm: 30.48, key: 'cadLayout.unit.ft' }] as const;
  const cadSize = $derived(cadPlan ? {
    ...cadPlan.size(cadUnit),
    tables: cadPlan.layout.pieces.filter(p => p.kind === 'table').length,
    chairs: cadPlan.layout.pieces.filter(p => p.kind === 'chair').length,
  } : null);
  async function chooseCadLayout(e: Event) {
    const input = e.target as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (file) await readCadLayout(file);
  }
  /** A drawing of workstations from the Layout stage's furniture import, open in the designer. */
  let designerDrawing = $state<{ file: File; model: import('$lib/services/cadFurniture').CadModel } | null>(null);
  async function readCadLayout(file: File, given?: string) {
    if (cadBusy) return;
    layoutError = null; cadPlan = null;
    cadBusy = 'reading'; cadStep = '';
    try {
      // Loaded only here, in the browser: the DXF reader is not part of the server's page.
      const [{ readLayout, layoutSize }, { cadFileText, CAD_MAX_BYTES, cadConvertEndpoint }] = await Promise.all([import('$lib/services/cadLayout'), import('$lib/services/cadFurniture')]);
      if (file.size > CAD_MAX_BYTES) { layoutError = $t('cadLayout.tooLarge'); return; }
      if (/\.dwg$/i.test(file.name) && !cadConvertEndpoint()) { layoutError = $t('cadLayout.noDwg'); return; }
      const text = given ?? await cadFileText(file, openingLifetime.signal, p => {
        cadStep = p.phase === 'upload' ? $t('cadLayout.uploading', { pct: Math.round(p.done * 100), mb: (file.size / 1e6).toFixed(1) })
          : p.phase === 'convert' ? $t('cadLayout.converting') : $t('cadLayout.downloading', { mb: (p.bytes / 1e6).toFixed(1) });
      });
      cadStep = $t('cadLayout.reading');
      await new Promise(r => setTimeout(r, 30));              // let the button show it before the long read
      const layout = readLayout(text);
      cadPlan = { layout, name: file.name, size: unitCm => layoutSize(layout, unitCm) };
      cadUnit = cadUnits.reduce((best, u) => Math.abs(Math.log(u.cm / layout.unit.cm)) < Math.abs(Math.log(best.cm / layout.unit.cm)) ? u : best).cm;
    } catch (error) { layoutError = error instanceof Error ? error.message : String(error); }
    finally { cadBusy = null; }
  }
  async function openCadLayout() {
    const plan = cadPlan; if (!plan || cadBusy) return;
    layoutError = null; cadBusy = 'opening';
    try {
      const { layoutToProject } = await import('$lib/services/cadLayout');
      const project = await openProject(() => layoutToProject(plan.layout, plan.name, cadUnit, openingLifetime.signal), 'import', openingLifetime.signal);
      if (project) { cadPlan = null; await goto(`${base}/editor?id=${encodeURIComponent(project.id)}`); }
    } catch (error) { layoutError = error instanceof Error ? error.message : String(error); }
    finally { cadBusy = null; }
  }
  let constructionOpen = $state(true);
  let selectedCategory = $state<string>('All');
  // RoomPlan import dialog state
  let showImportDialog = $state(false);
  let importFileName = $state('');
  // Raw, not deep state: the import structured-clones parts of the scan, and a reactive proxy cannot be cloned.
  let importJsonData: any = $state.raw(null);
  let optStraighten = $state(true);
  let optOrthogonal = $state(true);
  let optMergeDistance = $state(15);
  /** 'add' stitches the scan into the open plan (issue #103); 'new' opens it as its own project. */
  let importTarget = $state<'new' | 'add'>('new');
  /** Floors in the capture: a single-storey scan goes onto the floor picked here, several go onto their matching levels. */
  let importStoreyCount = $state(1);
  let importFloorId = $state('');
  /** The open plan's floors, lowest first, as the floor switcher lists them. */
  const importFloors = $derived($currentProject ? orderedFloors($currentProject.floors).map(entry => entry.floor) : []);

  function setTool(tool: Tool) {
    if (tool === 'measure' || tool === 'annotate') activateMeasurementTool(tool);
    else selectedTool.set(tool);
    placingFurnitureId.set(null);
  }

  let currentTool = $state<Tool>('select');
  onDestroy(selectedTool.subscribe((t) => { currentTool = t; }));

  let currentPlacing = $state<string | null>(null);
  onDestroy(placingFurnitureId.subscribe((id) => { currentPlacing = id; }));

  function onPresetClick(presetId: string, templateName?: string) {
    const preset = roomPresets.find(p => p.id === presetId);
    if (preset) {
      let cx = 0, cy = 0;
      canvasCamX.subscribe(v => { cx = v; })();
      canvasCamY.subscribe(v => { cy = v; })();
      const template = templateName ? roomTemplates.find(t => t.name === templateName) ?? null : null;
      placeRoomTemplate(preset, { x: cx, y: cy }, template);
    }
  }

  function onFurnitureClick(item: FurnitureDef) {
    selectedTool.set('furniture');
    placingFurnitureId.set(item.id);
    addToRecent(item.id);
  }

  let withFurniture = $state(true);

  let search = $state('');

  // --- Recent Items (localStorage) ---
  const RECENT_KEY = 'o3d_recent_furniture';
  const MAX_RECENT = 10;
  let recentIds = $state<string[]>((() => {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
  })());

  function addToRecent(id: string) {
    recentIds = [id, ...recentIds.filter(r => r !== id)].slice(0, MAX_RECENT);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentIds)); } catch { /* Blocked or full storage: the list lasts for this session. */ }
  }

  /** Workplace plan: the Layout stage offers layout furniture (desks, workstations, tables; chairs are
   *  products, and chair spots stand in for them), the Products stage only finished products (the chairs). */
  // A built-in product a catalogue product now stands for (same SKU) is offered once, as the catalogue product.
  const inStage = (f: FurnitureDef) => !workplace || ($workplaceStage === 'products' ? !!f.product && !$replacedBuiltinIds.has(f.id) : !f.product && !isSeat(f.id));
  let recentItems = $derived(
    // Only what this site offers (the office showroom hides home pieces used on /showroomin).
    (recentIds.map(id => furnitureCatalog.find(f => f.id === id)).filter(Boolean) as FurnitureDef[]).filter(offeredInCatalog).filter(inStage)
  );

  // --- Favorites (localStorage) ---
  const FAV_KEY = 'o3d_favorite_furniture';
  let favoriteIds = $state<string[]>((() => {
    try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch { return []; }
  })());

  function toggleFavorite(id: string) {
    if (favoriteIds.includes(id)) {
      favoriteIds = favoriteIds.filter(f => f !== id);
    } else {
      favoriteIds = [...favoriteIds, id];
    }
    try { localStorage.setItem(FAV_KEY, JSON.stringify(favoriteIds)); } catch { /* Blocked or full storage: favorites last for this session. */ }
  }

  let favoriteItems = $derived(
    // Only what this site offers (the office showroom hides home pieces used on /showroomin).
    (favoriteIds.map(id => furnitureCatalog.find(f => f.id === id)).filter(Boolean) as FurnitureDef[]).filter(offeredInCatalog).filter(inStage)
  );

  // Imported models (DXF / DWG, GLB) as cards: in both stages of the Workplace plan (with what the designer
  // saved, all its furniture); the search finds them by name.
  /** Saved workstations the search finds (listed by WorkstationProducts), counted with the catalogue's. */
  let productMatches = $derived.by(() => {
    const q = normalizeCatalogSearch(search);
    return q ? $workstationProducts.filter(p => [p.build.name, workstationSpec(p.build)].some(v => normalizeCatalogSearch(v).includes(q))).length : 0;
  });
  let myModels = $derived(selectedCategory === 'Favorites' && (!workplace || $workplaceStage === 'products') ? [] : ($currentProject?.customModels ?? [])
    .filter(model => !search || normalizeCatalogSearch(model.name).includes(normalizeCatalogSearch(search))));
  /** An imported model's card works like a catalogue card: it arms placing, and a click on a table in
   *  the plan replaces that table, then All fills every table of that kind (Alt-click: all at once). */
  function placeMine(id: string) {
    selectedTool.set('furniture');
    placingFurnitureId.set(CUSTOM_PLACING + id);
  }
  /** Layout stage: the chairs on this plan (every floor), to place more of; the search narrows them. */
  let layoutSeats = $derived.by(() => {
    const ids = new Set(($currentProject?.floors ?? []).flatMap(f => f.furniture).filter(fi => !fi.customModelId && isSeat(fi.catalogId) && fi.catalogId !== 'chair_spot').map(fi => fi.catalogId));
    const s = normalizeCatalogSearch(search);
    return furnitureCatalog.filter(f => ids.has(f.id) && (!s || [f.name, furnitureName(f.id, $locale)].some(v => normalizeCatalogSearch(v).includes(s))));
  });
  let filtered = $derived(
    (() => {
      const s = normalizeCatalogSearch(search);
      let items = selectedCategory === 'Favorites'
        ? favoriteItems
        : furnitureCatalog.filter((f) => {
            const matchCat = selectedCategory === 'All' || f.category === selectedCategory;
            return matchCat && offeredInCatalog(f) && inStage(f);
          });
      if (s) {
        items = items.filter(f => [f.name, furnitureName(f.id, $locale), f.category, catalogCategoryLabels[f.category] ? $t(catalogCategoryLabels[f.category]) : f.category]
          .some(value => normalizeCatalogSearch(value).includes(s)));
      }
      return items;
    })()
  );

  const doorCatalog: { type: Door['type']; name: string; desc: string; icon: string }[] = $derived([
    { type: 'single', name: $t('openingCatalog.single'), desc: $t('openingCatalog.singleDescription'), icon: 'M6 3h12v18H6z' },
    { type: 'double', name: $t('openingCatalog.double'), desc: $t('openingCatalog.doubleDescription'), icon: 'M3 3h8v18H3zM13 3h8v18h-8z' },
    { type: 'sliding', name: $t('openingCatalog.sliding'), desc: $t('openingCatalog.slidingDescription'), icon: 'M3 6h18v12H3z' },
    { type: 'french', name: $t('openingCatalog.french'), desc: $t('openingCatalog.frenchDescription'), icon: 'M3 3h8v18H3zM13 3h8v18h-8z' },
    { type: 'pocket', name: $t('openingCatalog.pocket'), desc: $t('openingCatalog.pocketDescription'), icon: 'M6 3h12v18H6z' },
    { type: 'bifold', name: $t('openingCatalog.bifold'), desc: $t('openingCatalog.bifoldDescription'), icon: 'M3 3h5v18H3zM9 3h6v18H9zM16 3h5v18h-5z' },
    { type: 'opening', name: $t('openingCatalog.doorway'), desc: $t('openingCatalog.doorwayDescription'), icon: 'M6 3h2v18H6zM16 3h2v18h-2z' },
    { type: 'garage', name: $t('openingCatalog.garage'), desc: $t('openingCatalog.garageDescription'), icon: 'M3 5h18v14H3zM5 9h14M5 13h14M5 17h14' },
  ]);

  const windowCatalog: { type: Win['type']; name: string; desc: string }[] = $derived([
    { type: 'standard', name: $t('openingCatalog.standard'), desc: '120×120cm' },
    { type: 'fixed', name: $t('openingCatalog.fixed'), desc: '100×100cm' },
    { type: 'casement', name: $t('openingCatalog.casement'), desc: '80×130cm' },
    { type: 'sliding', name: $t('openingCatalog.sliding'), desc: '180×120cm' },
    { type: 'bay', name: $t('openingCatalog.bay'), desc: '200×150cm' },
  ]);

  let selectedDoorType = $state<Door['type']>('single');
  let selectedWindowType = $state<Win['type']>('standard');

  function setDoorType(type: Door['type']) {
    selectedDoorType = type;
    placingDoorType.set(type);
    setTool('door');
  }

  function setWindowType(type: Win['type']) {
    selectedWindowType = type;
    placingWindowType.set(type);
    setTool('window');
  }

  let isPlacingStair = $state(false);
  onDestroy(placingStair.subscribe(v => { isPlacingStair = v; }));

  // Entourage (2D presentation symbols)
  let placingEntId = $state<string | null>(null);
  onDestroy(placingEntourageId.subscribe(v => { placingEntId = v; }));
  let customEntDefs = $state<CustomEntourageDef[]>([]);
  onDestroy(currentProject.subscribe(p => { customEntDefs = p?.customEntourage ?? []; }));
  let entourageFileInput = $state<HTMLInputElement | null>(null);

  function armEntourage(id: string) {
    placingEntourageId.set(placingEntId === id ? null : id);
    setTool('select');
  }

  let symbolUploadError = $state<'tooLarge' | 'readFailed' | 'invalid' | null>(null);

  function onEntourageUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    symbolUploadError = null;
    if (file.size > 2 * 1024 * 1024) { symbolUploadError = 'tooLarge'; return; }
    const reader = new FileReader();
    reader.onerror = () => { symbolUploadError = 'readFailed'; };
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => { symbolUploadError = 'invalid'; };
      img.onload = () => {
        const aspect = img.naturalHeight / img.naturalWidth || 1;
        const id = addCustomEntourage(file.name.replace(/\.[^.]+$/, ''), dataUrl, aspect);
        placingEntourageId.set(id);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  let isPlacingColumn = $state(false);
  onDestroy(placingColumn.subscribe(v => { isPlacingColumn = v; }));
  let placingColShape = $state<'round' | 'square'>('round');
  onDestroy(placingColumnShape.subscribe(v => { placingColShape = v; }));
  const columnArmed = (shape: 'round' | 'square') => isPlacingColumn && placingColShape === shape;

  /** PNG, JPEG and GIF reach the iPhone package unchanged; any other decodable pick (WebP, BMP, …) is re-encoded as PNG so the package never drops it. */
  async function tracingImageDataUrl(file: File): Promise<string | undefined> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    if (/^data:image\/(?:png|jpeg|gif);base64,/.test(dataUrl)) return dataUrl;
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    // Bound the canvas so a huge WebP or BMP cannot exhaust memory.
    const scale = Math.min(1, Math.sqrt(24_000_000 / (image.naturalWidth * image.naturalHeight)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    return png.startsWith('data:image/png;base64,') ? png : undefined;
  }

  function onImportImage() {
    const input = document.createElement('input');
    input.type = 'file';
    // The formats a project package shares with iPhone, plus WebP, which is re-encoded as PNG.
    input.accept = 'image/png,image/jpeg,image/gif,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      unsupportedImage = false;
      const dataUrl = await tracingImageDataUrl(file).catch(() => undefined);
      if (!dataUrl) { unsupportedImage = true; return; }
      // A large image still imports; the note under the button replaces the old blocking alert.
      largeImageWarning = dataUrl.length * 3 / 4 > 5 * 1024 * 1024;
      setBackgroundImage({ dataUrl, position: { x: 0, y: 0 }, scale: 1, opacity: 0.4, rotation: 0, locked: false });
    };
    input.click();
  }

  async function onImportRoomPlan() {
    importError = null;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.zip';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        let jsonData: any;
        if (/\.zip$/i.test(file.name)) {
          jsonData = await extractRoomJsonFromZip(file);
        } else {
          const text = await file.text();
          jsonData = JSON.parse(text);
        }
        validateRoomPlan(jsonData);
        const options = roomPlanImportOptions(jsonData);
        optStraighten = options.straighten ?? true;
        optOrthogonal = options.orthogonal ?? true;
        optMergeDistance = options.mergeDistance ?? 15;
        importJsonData = jsonData;
        importStoreyCount = roomPlanStoryIndices(jsonData).length;
        importFloorId = get(currentProject)?.activeFloorId ?? '';
        importFileName = file.name.replace(/\.(json|zip)$/, '');
        showImportDialog = true;
      } catch (e: any) {
        importError = e.message;
      }
    };
    input.click();
  }

  async function confirmImport() {
    if (!importJsonData) return;
    const input = importJsonData;
    importError = null;
    const options = { straighten: optStraighten, orthogonal: optOrthogonal, mergeDistance: optMergeDistance };
    let added: AddedContent[] = [];
    try {
      if (importTarget === 'add') {
        // Stitch the scan into the open plan beside its current content; one Undo removes it again.
        // The file's sibling block, attributes, defaults and notes travel with the scan.
        // A single-storey scan goes onto the floor picked in the dialog, whatever level it was scanned as.
        const floors = importRoomPlanFloors(input, options), interchange = interchangeStateFromRoomPlan(input);
        const onPickedFloor = floors.length === 1 && get(currentProject)?.floors.some(f => f.id === importFloorId);
        added = (onPickedFloor ? addRoomPlanFloorToFloor(floors[0], importFloorId, undefined, interchange)
          : addRoomPlanFloorsToProject(floors, undefined, interchange)).added;
        selectAddedContent(added);
      } else {
        // Create a new project for the imported data instead of merging into current
        const projectName = interchangeProjectName(input, importFileName ? importFileName.replace(/\.(json|zip)$/i, '') : 'RoomPlan Import');
        await openProject(() => createProjectFromRoomPlan(input, projectName, options), 'import', openingLifetime.signal);
      }
    } catch (e: any) {
      if (importJsonData === input) importError = e.message;
    }
    if (importJsonData === input) {
      showImportDialog = false;
      importJsonData = null;
      if (added.some(entry => entry.ids.length)) await revealPlan();
    }
  }

  /** Show the stitched scan on its floor and select it, so it can be moved or rotated into place. */
  function selectAddedContent(added: AddedContent[]) {
    const first = added.find(entry => entry.ids.length), project = get(currentProject);
    if (!first || !project) return;
    const floor = project.floors.find(f => f.id === first.floorId);
    // Switches floor when needed and always leaves the select tool active with nothing being placed.
    selectImportedElements(first.floorId, floor ? selectableContentIds(floor, first.ids) : []);
  }

  /** The canvas owns its camera; its Zoom to Fit shortcut shows the plan and the new scan together once the dialog is gone. */
  async function revealPlan() {
    await tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' }));
  }

  function cancelImport() {
    showImportDialog = false;
    importJsonData = null;
  }

  // --- Hover Preview Tooltip ---
  let hoveredItem = $state<FurnitureDef | null>(null);
  let hoverTimeout = $state<ReturnType<typeof setTimeout> | null>(null);
  let hoverPos = $state<{ x: number; y: number }>({ x: 0, y: 0 });
  let showPreview = $state(false);

  function onItemMouseEnter(e: MouseEvent, item: FurnitureDef) {
    if (hoverTimeout) clearTimeout(hoverTimeout);
    hoveredItem = item;
    updateHoverPos(e);
    hoverTimeout = setTimeout(() => { showPreview = true; }, 300);
  }

  function onItemMouseMove(e: MouseEvent) {
    updateHoverPos(e);
  }

  function onItemMouseLeave() {
    if (hoverTimeout) clearTimeout(hoverTimeout);
    hoverTimeout = null;
    showPreview = false;
    hoveredItem = null;
  }

  function updateHoverPos(e: MouseEvent) {
    const sidebarRight = panel?.getBoundingClientRect().right ?? 256;   // the panel's width varies by site and screen
    const viewportW = window.innerWidth;
    const tooltipW = 220;
    // Position to the right of sidebar, or left if no space
    const x = (sidebarRight + tooltipW + 8) < viewportW ? sidebarRight + 8 : Math.max(8, sidebarRight - tooltipW - 8);
    // Vertically align near the mouse, clamped to viewport
    const y = Math.min(Math.max(e.clientY - 40, 8), window.innerHeight - 200);
    hoverPos = { x, y };
  }

  const categoryColors: Record<string, string> = {
    'Living Room': '#a78bfa',
    'Bedroom': '#60a5fa',
    'Kitchen': '#f87171',
    'Bathroom': '#93c5fd',
    'Office': '#34d399',
    'Dining': '#f59e0b',
    'Decor': '#c2956b',
    'Lighting': '#fbbf24',
    'Outdoor Furniture': '#b45309',
    'Landscaping': '#16a34a',
    'Fencing': '#a16207',
    'Structures': '#6b7280',
    'Electrical': '#2563eb',
    'Plumbing': '#0ea5e9',
  };
</script>
{#snippet layoutsContent()}
      <div class="space-y-3 pt-1">
        <p class="text-xs leading-relaxed text-gray-600 px-1">{$t('buildTools.layoutsHelp')}</p>
        {#if cadLayouts}
          <section class="rounded-xl border border-gray-200 bg-white p-3 space-y-2" aria-label={$t('cadLayout.title')}>
            <input type="file" accept=".dxf,.dwg" class="hidden" bind:this={layoutInput} onchange={chooseCadLayout} />
            <button type="button" class="w-full rounded-lg border border-gray-800 px-3 py-2 text-sm font-medium text-gray-900 hover:bg-gray-50 disabled:opacity-60"
              disabled={cadBusy !== null} onclick={() => layoutInput?.click()}>
              {cadBusy === 'reading' ? cadStep || $t('cadLayout.reading') : $t('cadLayout.import')}</button>
            <p class="text-xs leading-relaxed text-gray-500">{$t(workplace ? 'cadLayout.helpWorkplace' : 'cadLayout.help')}</p>
            {#if cadPlan && cadSize}
              <div class="rounded-lg bg-gray-50 p-2.5 text-xs text-gray-700 space-y-2">
                <div class="font-semibold text-gray-900 break-all">{cadPlan.name}</div>
                <div>{$t('cadLayout.size', { w: cadSize.w.toFixed(1), d: cadSize.d.toFixed(1) })}</div>
                <label class="flex items-center gap-2">{$t('cadLayout.units')}
                  <select class="rounded border border-gray-300 bg-white px-1.5 py-1" bind:value={cadUnit} disabled={cadBusy !== null}>
                    {#each cadUnits as u}<option value={u.cm}>{$t(u.key)}</option>{/each}
                  </select>
                  {#if cadPlan.layout.unit.guessed}<span class="text-gray-400">{$t('cadLayout.guessed')}</span>{/if}
                </label>
                <div>{$t(workplace ? 'cadLayout.foundWorkplace' : 'cadLayout.found', { tables: cadSize.tables, chairs: cadSize.chairs })}</div>
                <div class="flex gap-2 pt-1">
                  <button type="button" class="flex-1 rounded-lg bg-gray-900 px-3 py-1.5 font-semibold text-white disabled:opacity-60" disabled={cadBusy !== null} onclick={openCadLayout}>
                    {cadBusy === 'opening' ? $t('cadLayout.opening') : $t('cadLayout.open')}</button>
                  <button type="button" class="rounded-lg border border-gray-300 px-3 py-1.5" disabled={cadBusy !== null} onclick={() => cadPlan = null}>{$t('cadLayout.cancel')}</button>
                </div>
              </div>
            {/if}
          </section>
        {/if}
        {#each houseTemplates as layout, i}
          <TemplateCard name={layout.name} description={layout.description} area={layout.area} create={layout.create}
            stacked selected={openingLayout === i} busy={openingLayout !== null} onclick={() => openLayout(i)} />
        {/each}
        {#if layoutError}<ImportError message={layoutError} onDismiss={() => layoutError = null} />{/if}
      </div>
{/snippet}

{#snippet workplaceCatalogue()}
      <div class="rw-catalogue">
        {#if $workplaceStage === 'layout'}
          <WorkstationCard />
          <!-- Furniture from drawings: workstations go to the designer's import (pick one, check its parts),
               anything else becomes a piece of furniture; floor layouts are opened from the Layouts tab. -->
          <CustomModelPanel cadOnly onWorkstation={(file, model) => designerDrawing = { file, model }} />
          {#if designerDrawing}<WorkstationDesigner drawing={designerDrawing} onclose={() => designerDrawing = null} />{/if}
          <div class="rw-search">
            <svg class="rw-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
            <input type="text" placeholder={$t('objectControls.search')} aria-label={$t('objectControls.search')} bind:value={search} />
            {#if search}
              <button class="rw-search-button" onclick={() => search = ''} title={$t('objectControls.clear')} aria-label={$t('objectControls.clear')}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            {/if}
          </div>
          <WorkstationProducts {search} inLayout />
          <!-- Spots by hand, where the drawing's chairs or desks were not found: a chair or workstation
               dropped on one then fills every spot of its kind, as on imported spots. -->
          <section class="flex flex-col gap-2" aria-labelledby="spots-title">
            <h3 id="spots-title" class="rw-label">{$t('spots.title')}</h3>
            <p class="text-xs text-[color:var(--rw-muted,#6e6a60)]">{$t('spots.help')}</p>
            <div class="grid grid-cols-2 gap-2">
              {#each [['chair_spot', 'spots.chair'], ['table_spot', 'spots.desk']] as const as [id, key] (id)}
                <button type="button" class="rw-spot" class:rw-placing={currentPlacing === id} aria-pressed={currentPlacing === id}
                  onclick={() => { selectedTool.set('furniture'); placingFurnitureId.set(id); }}>
                  <span class="rw-spot-mark rw-spot-{id}" aria-hidden="true"></span>{$t(key)}
                </button>
              {/each}
            </div>
          </section>
          {#if layoutSeats.length}
            <section class="flex flex-col gap-2.5">
              <h3 class="rw-label">{$t('stage.chairsInLayout')}</h3>
              <div class="grid grid-cols-2 gap-3">
                {#each layoutSeats as item (item.id)}
                  {@const name = furnitureName(item.id, $locale)}
                  <button class="rw-card" class:rw-placing={currentPlacing === item.id} onclick={() => onFurnitureClick(item)} draggable="true"
                    ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}>
                    <span class="rw-card-image"><FurnitureThumbnail catalogId={item.id} {name} color={item.color} /></span>
                    <span class="rw-card-text">
                      <span class="rw-card-name">{name}</span>
                      <span class="rw-card-size">{item.width} × {item.depth} cm</span>
                    </span>
                  </button>
                {/each}
              </div>
            </section>
          {/if}
          {#if myModels.length || search}{@render importedModels()}{/if}
          <button class="rw-next" onclick={() => setWorkplaceStage('products')}>{$t('stage.next')} →</button>
        {:else}
        <div class="rw-search">
          <svg class="rw-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          <input type="text" placeholder={$t('objectControls.search')} aria-label={$t('objectControls.search')} bind:value={search} />
          {#if search}
            <button class="rw-search-button" onclick={() => search = ''} title={$t('objectControls.clear')} aria-label={$t('objectControls.clear')}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          {/if}
          <button class="rw-search-button" class:rw-on={showFilters || selectedCategory === 'Favorites'} onclick={() => showFilters = !showFilters}
            aria-expanded={showFilters} aria-label={$t('buildTools.filters')} title={$t('buildTools.filters')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>
          </button>
        </div>
        {#if showFilters}
          <div class="flex gap-2">
            <button class="rw-chip" class:rw-chip-on={selectedCategory !== 'Favorites'} onclick={() => selectedCategory = 'All'}>{$t('objectControls.all')}</button>
            <button class="rw-chip" class:rw-chip-on={selectedCategory === 'Favorites'} onclick={() => selectedCategory = 'Favorites'}>
              {$t('objectControls.favorites')}{favoriteIds.length ? ` (${favoriteItems.length})` : ''}
            </button>
          </div>
        {/if}
        {#if search}
          {@const found = filtered.length + productMatches + myModels.length}
          <p class="rw-note">{$t(found === 1 ? 'objectControls.result' : 'objectControls.results', { count: found, query: search })}</p>
        {/if}

        <!-- GLB models (from a manufacturer or a 3D tool) come in here as products, listed under Imported. -->
        <CustomModelPanel glbOnly />
        <!-- The furniture catalogue's products (Furniture Library), shared by everyone. -->
        <CatalogueProducts {search} />
        <WorkstationProducts {search} />
        <!-- Workstations made with AI and added to products (shared, like the saved workstations above). -->
        <AiWorkstationProducts {search} />
        {#if myModels.length}{@render importedModels()}{/if}
        <!-- Recent: one compact row of the last four pieces placed -->
        {#if !search && selectedCategory !== 'Favorites' && recentItems.length > 0}
          <section class="rw-recent">
            <h3 class="rw-label">{$t('objectControls.recent')}</h3>
            <div class="grid grid-cols-4 gap-2">
              {#each recentItems.slice(0, 4) as item (item.id)}
                <button class="rw-recent-item" class:rw-placing={currentPlacing === item.id}
                  onclick={() => onFurnitureClick(item)} draggable="true"
                  ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}
                  onmouseenter={(e) => onItemMouseEnter(e, item)} onmousemove={onItemMouseMove} onmouseleave={onItemMouseLeave}
                  title={furnitureName(item.id, $locale)}>
                  <span class="rw-recent-image"><FurnitureThumbnail catalogId={item.id} name={furnitureName(item.id, $locale)} color={item.color} /></span>
                  <span class="rw-recent-name">{furnitureName(item.id, $locale)}</span>
                </button>
              {/each}
            </div>
          </section>
        {/if}

        <!-- Products: two columns of equal cards -->
        <div class="grid grid-cols-2 gap-3">
          {#each filtered as item (item.id)}
            {@const name = furnitureName(item.id, $locale)}
            <div class="relative">
              <button class="rw-card" class:rw-placing={currentPlacing === item.id}
                onclick={() => onFurnitureClick(item)} draggable="true"
                ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}
                onmouseenter={(e) => onItemMouseEnter(e, item)} onmousemove={onItemMouseMove} onmouseleave={onItemMouseLeave}>
                <span class="rw-card-image"><FurnitureThumbnail catalogId={item.id} {name} color={item.color} /></span>
                <span class="rw-card-text">
                  <span class="rw-card-cat">{catalogCategoryLabels[item.category] ? $t(catalogCategoryLabels[item.category]) : item.category}</span>
                  <span class="rw-card-name">{name}</span>
                  <span class="rw-card-size">{item.width} × {item.depth} cm</span>
                </span>
              </button>
              <button class="rw-heart" class:rw-heart-on={favoriteIds.includes(item.id)}
                onclick={() => toggleFavorite(item.id)}
                aria-label={$t(favoriteIds.includes(item.id) ? 'objectControls.remove' : 'objectControls.add', { name })}
                aria-pressed={favoriteIds.includes(item.id)}
                title={$t(favoriteIds.includes(item.id) ? 'objectControls.removeHint' : 'objectControls.addHint')}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill={favoriteIds.includes(item.id) ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/></svg>
              </button>
            </div>
          {/each}
        </div>
        {#if selectedCategory === 'Favorites' && filtered.length === 0}
          <p class="rw-note text-center py-6">{$t('buildTools.noFavorites')}</p>
        {/if}
        {/if}
      </div>
{/snippet}

{#snippet importedModels()}
            <section class="flex flex-col gap-2.5">
              <h3 class="rw-label">{$t('customModel.imported')}</h3>
              {#if myModels.length}
                <div class="grid grid-cols-2 gap-3">
                  {#each myModels as model (model.id)}
                    <div class="relative">
                      <button class="rw-card" class:rw-placing={currentPlacing === CUSTOM_PLACING + model.id} onclick={() => placeMine(model.id)} draggable="true" title={$t('customModel.cardHint')}
                        ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'custom-model'); e.dataTransfer?.setData('application/o3d-id', model.id); }}>
                        <span class="rw-card-image"><CustomModelThumbnail modelId={model.id} sha256={model.sha256} name={model.name} /></span>
                        <span class="rw-card-text">
                          <span class="rw-card-name">{model.name}</span>
                          <span class="rw-card-size">{Math.round(model.width * 10) / 10} × {Math.round(model.depth * 10) / 10} cm</span>
                        </span>
                      </button>
                      <span class="rw-mine">{$t('customModel.mine')}</span>
                    </div>
                  {/each}
                </div>
              {:else}
                <p class="rw-note">{$t('customModel.noneMatch', { query: search })}</p>
              {/if}
            </section>
{/snippet}

{#snippet toolRow(icon: EdIconName, label: string, help: string, key: string, on: boolean, act: () => void)}
  <button type="button" class="ed-tool" aria-pressed={on} onclick={act} title={key ? `${label} (${key})` : label}>
    <span class="ed-tool-icon"><EdIcon name={icon} size={18} /></span>
    <span class="ed-tool-text"><b>{label}</b><small>{help}</small></span>
    {#if key}<kbd>{key}</kbd>{/if}
  </button>
{/snippet}

{#snippet wallDefaults()}
  <p class="ed-wall-default">
    <span class="ed-wall-swatch" aria-hidden="true"></span>
    <span><b>{$t('editor.newWall', { thickness: formatLength(NEW_WALL_THICKNESS, $projectSettings.units), height: formatLength(NEW_WALL_HEIGHT, $projectSettings.units) })}</b>
    {$t('editor.newWallNote')}</span>
  </p>
{/snippet}

{#snippet catalogueCards(items: FurnitureDef[])}
  <div class="grid grid-cols-2 gap-3">
    {#each items as item (item.id)}
      {@const name = furnitureName(item.id, $locale)}
      <button class="rw-card" class:rw-placing={currentPlacing === item.id} onclick={() => onFurnitureClick(item)} draggable="true"
        title={$t('editor.cardHint')}
        ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}>
        <span class="rw-card-image"><FurnitureThumbnail catalogId={item.id} {name} color={item.color} /></span>
        <span class="rw-card-text">
          <span class="rw-card-cat">{catalogCategoryLabels[item.category] ? $t(catalogCategoryLabels[item.category]) : item.category}</span>
          <span class="rw-card-name">{name}</span>
          <span class="rw-card-size">{item.width} × {item.depth}{item.height ? ` × ${item.height}` : ''} cm</span>
        </span>
      </button>
    {/each}
  </div>
{/snippet}

{#if section}
<!-- Office editor: one section of the tool panel, picked on the rail. Every control calls the same
     tools, placement and import as the tabbed panel below. -->
<div bind:this={panel} class="rw-panel ed-panel" role="region" aria-label={$t(`editor.section.${section}`)}>
  <div class="ed-panel-head">
    <div class="min-w-0">
      <h2 class="ed-panel-title">{$t(`editor.section.${section}`)}</h2>
      <p class="ed-panel-help">{$t(`editor.section.${section}Help`)}</p>
    </div>
    {#if onClose}
      <button type="button" class="ed-panel-close" onclick={onClose} title={$t('editor.collapsePanel')} aria-label={$t('editor.collapsePanel')}>
        <EdIcon name="chevronLeft" size={18} />
      </button>
    {/if}
  </div>
  {#if onSection}
    <label class="ed-section-pick">
      <span class="sr-only">{$t('editor.sectionPick')}</span>
      <select value={section} onchange={(e) => onSection?.(e.currentTarget.value as EditorSection)}>
        {#each EDITOR_SECTIONS as s (s)}<option value={s}>{$t(`editor.section.${s}`)}</option>{/each}
      </select>
    </label>
  {/if}
  {#if section === 'furniture'}
    <div class="px-4 pb-3">
      <div class="rw-stages" role="tablist" aria-label={$t('stage.label')}>
        {#each [['layout', 'stage.layout'], ['products', 'stage.products']] as const as [stage, label], i}
          <button role="tab" aria-selected={$workplaceStage === stage} class="rw-stage" class:rw-stage-active={$workplaceStage === stage}
            title={$t(stage === 'layout' ? 'stage.layoutHelp' : 'stage.productsHelp')}
            onclick={() => setWorkplaceStage(stage)}>
            <span class="rw-stage-num" aria-hidden="true">{i + 1}</span>{$t(label)}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="flex-1 overflow-y-auto px-4 pt-1 pb-6">
    {#if section === 'select'}
      <div class="ed-tools">
        {@render toolRow('select', $t('buildTools.select'), $t('buildTools.selectHelp'), 'V', currentTool === 'select' && !$panMode, () => { panMode.set(false); setTool('select'); })}
        {@render toolRow('hand', $t('editor.tool.pan'), $t('editor.tool.panHelp'), 'Space', $panMode, () => panMode.update(v => !v))}
        {@render toolRow('ruler', $t('buildTools.measure'), $t('buildTools.measureHelp'), 'M', currentTool === 'measure', () => { panMode.set(false); setTool('measure'); })}
        {@render toolRow('layers', $t('layers.title'), $t('editor.tool.layersHelp'), 'L', $layersListOpen, () => layersListOpen.update(v => !v))}
      </div>
      <h3 class="rw-label mt-5 mb-2">{$t('editor.tips.title')}</h3>
      <ul class="ed-tips">
        <li><kbd>{$t('editor.tips.clickKey')}</kbd>{$t('editor.tips.click')}</li>
        <li><kbd>Shift + {$t('editor.tips.dragKey')}</kbd>{$t('editor.tips.box')}</li>
        <li><kbd>Ctrl + A</kbd>{$t('editor.tips.all')}</li>
        <li><kbd>R</kbd>{$t('editor.tips.rotate')}</li>
        <li><kbd>Esc</kbd>{$t('editor.tips.esc')}</li>
      </ul>

    {:else if section === 'draw'}
      <div class="ed-tools">
        {@render toolRow('wall', $t('buildTools.wall'), $t('buildTools.wallHelp'), 'W', currentTool === 'wall', () => setTool('wall'))}
        {@render wallDefaults()}
        {@render toolRow('dimension', $t('buildTools.dimension'), $t('buildTools.dimensionHelp'), 'N', currentTool === 'annotate', () => setTool('annotate'))}
        {@render toolRow('text', $t('buildTools.text'), $t('buildTools.textHelp'), 'T', currentTool === 'text', () => setTool('text'))}
        {@render toolRow('ruler', $t('buildTools.measure'), $t('buildTools.measureHelp'), 'M', currentTool === 'measure', () => setTool('measure'))}
      </div>
      <h3 class="rw-label mt-5 mb-1">{$t('editor.startLayout')}</h3>
      {@render layoutsContent()}

    {:else if section === 'furniture'}
      {@render workplaceCatalogue()}

    {:else if section === 'openings'}
      <p class="rw-note mb-3">{$t('editor.openingsHint')}</p>
      <h3 class="rw-label mb-2">{$t('layers.doors')}</h3>
      <div class="grid grid-cols-2 gap-2 mb-5">
        {#each doorCatalog as dc (dc.type)}
          <button type="button" class="ed-tile" aria-pressed={currentTool === 'door' && selectedDoorType === dc.type}
            onclick={() => setDoorType(dc.type)} draggable="true" title={dc.desc}
            ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'door'); e.dataTransfer?.setData('application/o3d-id', dc.type); }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={dc.icon}/></svg>
            <b>{dc.name}</b><small>{dc.desc}</small>
          </button>
        {/each}
      </div>
      <h3 class="rw-label mb-2">{$t('layers.windows')}</h3>
      <div class="grid grid-cols-2 gap-2">
        {#each windowCatalog as wc (wc.type)}
          <button type="button" class="ed-tile" aria-pressed={currentTool === 'window' && selectedWindowType === wc.type}
            onclick={() => setWindowType(wc.type)} draggable="true"
            ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'window'); e.dataTransfer?.setData('application/o3d-id', wc.type); }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16M3 12h18"/></svg>
            <b>{wc.name}</b><small>{wc.desc}</small>
          </button>
        {/each}
      </div>

    {:else if section === 'walls'}
      <div class="ed-tools">
        {@render toolRow('wall', $t('buildTools.wall'), $t('buildTools.wallHelp'), 'W', currentTool === 'wall', () => setTool('wall'))}
        {@render wallDefaults()}
      </div>
      <h3 class="rw-label mt-5 mb-2">{$t('editor.columns')}</h3>
      <div class="ed-tools">
        {@render toolRow('column', $t('buildTools.round'), $t('editor.columnHelp'), '', columnArmed('round'), () => toggleColumnPlacement('round'))}
        {@render toolRow('column', $t('buildTools.square'), $t('editor.columnHelp'), '', columnArmed('square'), () => toggleColumnPlacement('square'))}
      </div>
      <p class="ed-note-box mt-5">{$t('editor.partitionNote')}</p>

    {:else if section === 'lighting'}
      <h3 class="rw-label mb-2">{$t('editor.lightingFixtures')}</h3>
      {@render catalogueCards(lightingItems)}
      <h3 class="rw-label mt-5 mb-1">{$t('editor.electrical')}</h3>
      <p class="rw-note mb-2">{$t('editor.symbolsNote')}</p>
      {@render catalogueCards(electricalSymbols)}
      <h3 class="rw-label mt-5 mb-2">{$t('editor.plumbing')}</h3>
      {@render catalogueCards(plumbingSymbols)}

    {:else if section === 'imported'}
      <div class="rw-catalogue">
        <CustomModelPanel cadOnly onWorkstation={(file, model) => designerDrawing = { file, model }} />
        {#if designerDrawing}<WorkstationDesigner drawing={designerDrawing} onclose={() => designerDrawing = null} />{/if}
        <CustomModelPanel glbOnly />
        {#if ($currentProject?.customModels ?? []).length}
          {@render importedModels()}
        {:else}
          <div class="ed-empty">
            <EdIcon name="model" size={26} />
            <b>{$t('editor.importedEmpty')}</b>
            <small>{$t('editor.importedEmptyHelp')}</small>
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {#if footer}
    <div class="rw-footer">{@render footer()}</div>
  {/if}
</div>
{:else}
<!-- Workplace plan: a wider warm-ivory catalogue (300 px, 352 px on wide screens; at most 88% of a phone). -->
<div bind:this={panel} class="{workplace ? 'rw-panel w-[300px] xl:w-[352px] max-w-[88vw]' : 'w-64 bg-white'} border-r border-gray-200 flex flex-col h-full overflow-hidden">
  <!-- Tabs -->
  {#if workplace}
    <!-- Two stages: 1 · Layout (build the floor, lay out desks and spots), 2 · Products (furnish it). -->
    <div class="px-4 pt-4 pb-3 space-y-2.5">
      <div class="rw-stages" role="tablist" aria-label={$t('stage.label')}>
        {#each [['layout', 'stage.layout'], ['products', 'stage.products']] as const as [stage, label], i}
          <button role="tab" aria-selected={$workplaceStage === stage} class="rw-stage" class:rw-stage-active={$workplaceStage === stage}
            title={$t(stage === 'layout' ? 'stage.layoutHelp' : 'stage.productsHelp')}
            onclick={() => { setWorkplaceStage(stage); activeTab = 'objects'; }}>
            <span class="rw-stage-num" aria-hidden="true">{i + 1}</span>{$t(label)}
          </button>
        {/each}
      </div>
      {#if $workplaceStage === 'layout'}
        <div class="grid grid-cols-3 gap-2" role="tablist">
          {#each [['layouts', 'buildTools.layouts'], ['draw', 'stage.draw'], ['objects', 'buildTools.furniture']] as const as [tab, label]}
            <button role="tab" aria-selected={activeTab === tab} class="rw-tab rw-tab-small" class:rw-tab-active={activeTab === tab} onclick={() => activeTab = tab}>{$t(label)}</button>
          {/each}
        </div>
      {:else}
        <p class="rw-note">{$t('stage.productsHelp')}</p>
      {/if}
    </div>
  {:else}
  <div class="flex border-b border-gray-200">
    <button
      class="flex-1 py-2.5 text-xs font-semibold uppercase tracking-wide {activeTab === 'draw' ? 'text-slate-800 border-b-2 border-blue-500 bg-blue-50' : 'text-gray-500 hover:text-gray-700'}"
      onclick={() => activeTab = 'draw'}
    >{$t('buildTools.build')}</button>
    <button
      class="flex-1 py-2.5 text-xs font-semibold uppercase tracking-wide {activeTab === 'rooms' ? 'text-slate-800 border-b-2 border-blue-500 bg-blue-50' : 'text-gray-500 hover:text-gray-700'}"
      onclick={() => activeTab = 'rooms'}
    >{$t('buildTools.rooms')}</button>
    <button
      class="flex-1 py-2.5 text-xs font-semibold uppercase tracking-wide {activeTab === 'objects' ? 'text-slate-800 border-b-2 border-blue-500 bg-blue-50' : 'text-gray-500 hover:text-gray-700'}"
      onclick={() => activeTab = 'objects'}
    >{$t('buildTools.objects')}</button>
  </div>
  {/if}

  <div class="flex-1 overflow-y-auto {workplace ? 'px-4 pt-1 pb-6' : 'p-3'}">
    {#if activeTab === 'draw'}
      <div class="space-y-1">
        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2">{$t('buildTools.tools')}</h3>
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {currentTool === 'select' ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          onclick={() => setTool('select')}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {currentTool === 'select' ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/><path d="M13 13l6 6"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.select')} <span class="text-gray-400 text-xs ml-1">V</span></div>
            <div class="text-xs text-gray-400">{$t('buildTools.selectHelp')}</div>
          </div>
        </button>
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {currentTool === 'wall' ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          onclick={() => setTool('wall')}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {currentTool === 'wall' ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="8" rx="1"/><line x1="7" y1="8" x2="7" y2="16"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="17" y1="8" x2="17" y2="16"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.wall')} <span class="text-gray-400 text-xs ml-1">W</span></div>
            <div class="text-xs text-gray-400">{$t('buildTools.wallHelp')}</div>
          </div>
        </button>

        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2 mt-3">{$t('buildTools.structure')}</h3>
        {#if !workplace}
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {isPlacingStair ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          aria-pressed={isPlacingStair}
          onclick={toggleStairPlacement}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {isPlacingStair ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 5h-5V2h-3v6h-4V5H7v6H2v3h5v3h3v-3h4v3h3v-6h5z"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.stairs')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.stairsHelp')}</div>
          </div>
        </button>

        {/if}
        <div class="flex gap-2">
          <button
            class="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors {columnArmed('round') ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
            aria-pressed={columnArmed('round')}
            onclick={() => toggleColumnPlacement('round')}
          >
            <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {columnArmed('round') ? 'bg-blue-100' : ''}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="6"/><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </div>
            <div class="text-left">
              <div class="font-medium text-xs">{$t('buildTools.round')}</div>
            </div>
          </button>
          <button
            class="flex-1 flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm transition-colors {columnArmed('square') ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
            aria-pressed={columnArmed('square')}
            onclick={() => toggleColumnPlacement('square')}
          >
            <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {columnArmed('square') ? 'bg-blue-100' : ''}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="6" width="12" height="12"/><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </div>
            <div class="text-left">
              <div class="font-medium text-xs">{$t('buildTools.square')}</div>
            </div>
          </button>
        </div>

        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2 mt-3">{$t('buildTools.annotate')}</h3>
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {currentTool === 'text' ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          onclick={() => setTool('text')}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {currentTool === 'text' ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V4h16v3"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="8" y1="20" x2="16" y2="20"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.text')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.textHelp')}</div>
          </div>
        </button>

        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {currentTool === 'annotate' ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          onclick={() => setTool('annotate')}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {currentTool === 'annotate' ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><line x1="16" y1="5" x2="22" y2="5"/><line x1="19" y1="2" x2="19" y2="8"/><line x1="3" y1="12" x2="12" y2="12"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.dimension')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.dimensionHelp')}</div>
          </div>
        </button>
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors {currentTool === 'measure' ? 'bg-blue-50 text-slate-800 ring-1 ring-blue-200' : 'hover:bg-gray-50 text-gray-700'}"
          onclick={() => setTool('measure')}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center {currentTool === 'measure' ? 'bg-blue-100' : ''}">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h5l2-7 4 14 2-7h7"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.measure')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.measureHelp')}</div>
          </div>
        </button>

        {#if !workplace}
        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2 mt-3">{$t('buildTools.import')}</h3>
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors hover:bg-gray-50 text-gray-700"
          onclick={onImportImage}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.image')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.imageHelp')}</div>
          </div>
        </button>
        {#if largeImageWarning}
          <div role="status" class="mb-1 flex items-start justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <p><span class="font-semibold">{$t('buildTools.largeImageTitle')}</span> {$t('buildTools.largeImage')}</p>
            <button aria-label={$t('buildTools.largeImageDismiss')} class="rounded px-1 hover:bg-amber-100" onclick={() => largeImageWarning = false}>✕</button>
          </div>
        {/if}
        {#if unsupportedImage}
          <div role="alert" class="mb-1 flex items-start justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <p>{$t('buildTools.imageUnsupported')}</p>
            <button aria-label={$t('buildTools.largeImageDismiss')} class="rounded px-1 hover:bg-amber-100" onclick={() => unsupportedImage = false}>✕</button>
          </div>
        {/if}
        <button
          class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors hover:bg-gray-50 text-gray-700"
          onclick={onImportRoomPlan}
        >
          <div class="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
          </div>
          <div class="text-left">
            <div class="font-medium">{$t('buildTools.roomplan')}</div>
            <div class="text-xs text-gray-400">{$t('buildTools.roomplanHelp')}</div>
          </div>
        </button>

        {/if}
        <button
          class="w-full flex items-center justify-between px-1 py-2 mt-3"
          onclick={() => constructionOpen = !constructionOpen}
        >
          <h3 class="text-xs font-semibold text-gray-400 uppercase">{$t('layers.doors')}</h3>
          <span class="text-gray-400 text-xs">{constructionOpen ? '▼' : '▶'}</span>
        </button>

        {#if constructionOpen}
          <div class="grid grid-cols-2 gap-2 mb-3">
            {#each doorCatalog as dc}
              <button
                class="flex flex-col items-center gap-1 p-2.5 rounded-lg border-2 transition-colors cursor-grab active:cursor-grabbing {currentTool === 'door' && selectedDoorType === dc.type ? 'border-blue-400 bg-blue-50' : 'border-gray-100 hover:border-gray-200'}"
                onclick={() => setDoorType(dc.type)}
                draggable="true"
                ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'door'); e.dataTransfer?.setData('application/o3d-id', dc.type); }}
              >
                <div class="w-9 h-9 rounded-lg bg-amber-50 flex items-center justify-center">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#92400e" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="{dc.icon}"/></svg>
                </div>
                <span class="text-xs font-medium text-gray-600">{dc.name}</span>
                <span class="text-[10px] text-gray-400">{dc.desc}</span>
              </button>
            {/each}
          </div>

          <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2">{$t('layers.windows')}</h3>
          <div class="grid grid-cols-2 gap-2">
            {#each windowCatalog as wc}
              <button
                class="flex flex-col items-center gap-1 p-2.5 rounded-lg border-2 transition-colors cursor-grab active:cursor-grabbing {currentTool === 'window' && selectedWindowType === wc.type ? 'border-blue-400 bg-blue-50' : 'border-gray-100 hover:border-gray-200'}"
                onclick={() => setWindowType(wc.type)}
                draggable="true"
                ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'window'); e.dataTransfer?.setData('application/o3d-id', wc.type); }}
              >
                <div class="w-9 h-9 rounded-lg bg-cyan-50 flex items-center justify-center">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0e7490" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="1"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="3" y1="12" x2="21" y2="12"/></svg>
                </div>
                <span class="text-xs font-medium text-gray-600">{wc.name}</span>
                <span class="text-[10px] text-gray-400">{wc.desc}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

    {:else if activeTab === 'rooms'}
      <div class="space-y-2">
        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2">{$t('roomChoices.presets')}</h3>
        <p class="text-xs text-gray-400 mb-3">{$t('roomChoices.presetsHelp')}</p>
        <div class="grid grid-cols-2 gap-2">
          {#each roomPresets as preset}
            <button
              class="flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 border-gray-100 hover:border-blue-300 hover:bg-blue-50 transition-colors cursor-grab active:cursor-grabbing"
              onclick={() => onPresetClick(preset.id)}
              draggable="true"
              ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'room'); e.dataTransfer?.setData('application/o3d-id', preset.id); }}
            >
              <div class="w-12 h-12 rounded-lg bg-gray-50 flex items-center justify-center text-2xl font-mono">{preset.icon}</div>
              <span class="text-xs font-medium text-gray-600">{roomPresetLabels[preset.id] ? $t(roomPresetLabels[preset.id]) : preset.name}</span>
            </button>
          {/each}
        </div>

        <hr class="my-3 border-gray-200" />

        <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2">{$t('roomChoices.templates')}</h3>
        <p class="text-xs text-gray-400 mb-3">{$t('roomChoices.templatesHelp')}</p>
        <div class="grid grid-cols-2 gap-2">
          {#each roomTemplates as tmpl}
            <button
              class="flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 border-gray-100 hover:border-green-300 hover:bg-green-50 transition-colors cursor-grab active:cursor-grabbing"
              onclick={() => onPresetClick(tmpl.presetId, tmpl.name)}
              draggable="true"
              ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'room-template'); e.dataTransfer?.setData('application/o3d-id', tmpl.name); }}
            >
              <div class="w-12 h-12 rounded-lg bg-green-50 flex items-center justify-center text-lg">
                {#if tmpl.name === 'Living Room'}🛋️
                {:else if tmpl.name === 'Bedroom'}🛏️
                {:else if tmpl.name === 'Kitchen'}🍳
                {:else if tmpl.name === 'Bathroom'}🛁
                {:else if tmpl.name === 'Office'}🖥️
                {:else if tmpl.name === 'Dining Room'}🍽️
                {:else}🏠
                {/if}
              </div>
              <span class="text-xs font-medium text-gray-600">{roomTemplateLabels[tmpl.name] ? $t(roomTemplateLabels[tmpl.name]) : tmpl.name}</span>
              <span class="text-[10px] text-gray-400">{$t(tmpl.furniture.length === 1 ? 'roomChoices.item' : 'roomChoices.items', { count: tmpl.furniture.length })}</span>
            </button>
          {/each}
        </div>
      </div>

    {:else if activeTab === 'layouts'}
      {@render layoutsContent()}

    {:else if activeTab === 'objects' && workplace}
      <!-- Workplace catalogue in the Rockworth look. 1 Layout: only what is in this layout: the workstations
           and chairs on the plan, and the furniture imported into it (no built-in pieces, no library). 2 Products:
           everything to bring in, saved workstations first; the search covers both. -->
      {@render workplaceCatalogue()}

    {:else if activeTab === 'objects'}
      <div class="space-y-2">
        <CustomModelPanel />
        <!-- Search with clear button and result count -->
        <div class="relative">
          <input
            type="text"
            placeholder={$t('objectControls.search')} aria-label={$t('objectControls.search')}
            class="w-full px-3 py-2 pr-8 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-200 focus:border-blue-400 outline-none"
            bind:value={search}
          />
          {#if search}
            <button
              class="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 w-5 h-5 flex items-center justify-center rounded-full hover:bg-gray-100"
              onclick={() => search = ''}
              title={$t('objectControls.clear')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          {/if}
        </div>
        {#if search}
          <div class="text-[10px] text-gray-400 px-1">{$t(filtered.length === 1 ? 'objectControls.result' : 'objectControls.results', { count: filtered.length, query: search })}</div>
        {/if}
        <!-- Category filter -->
        <div class="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
          <button
            class="px-2 py-0.5 rounded-full text-[10px] font-medium {selectedCategory === 'All' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}"
            onclick={() => selectedCategory = 'All'}
          >{$t('objectControls.all')}</button>
          <button
            class="px-2 py-0.5 rounded-full text-[10px] font-medium {selectedCategory === 'Favorites' ? 'bg-pink-500 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}"
            onclick={() => selectedCategory = 'Favorites'}
          >♥ {$t('objectControls.favorites')}{favoriteIds.length ? ` (${favoriteIds.length})` : ''}</button>
          {#each furnitureCategories as cat}
            <button
              class="px-2 py-0.5 rounded-full text-[10px] font-medium {selectedCategory === cat ? 'text-white' : 'text-gray-600 hover:bg-gray-200'}"
              style={selectedCategory === cat ? `background-color: ${categoryColors[cat] ?? '#6b7280'}` : 'background-color: #f3f4f6'}
              onclick={() => selectedCategory = cat}
            >{catalogCategoryLabels[cat] ? $t(catalogCategoryLabels[cat]) : cat}</button>
          {/each}
        </div>

        <!-- Recent Items -->
        {#if !search && selectedCategory === 'All' && recentItems.length > 0}
          <div class="mt-1">
            <h4 class="text-[10px] font-semibold text-gray-400 uppercase mb-1.5">{$t('objectControls.recent')}</h4>
            <div class="grid grid-cols-2 gap-2">
              {#each recentItems as item}
                <div class="relative">
                  <button
                    class="w-full h-full flex flex-col items-center gap-1 p-2.5 rounded-lg border-2 transition-colors cursor-grab active:cursor-grabbing {currentPlacing === item.id ? 'border-blue-400 bg-blue-50 ring-1 ring-blue-300' : 'border-gray-100 hover:border-blue-300 hover:bg-blue-50'}"
                    onclick={() => onFurnitureClick(item)}
                    draggable="true"
                    ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}
                    onmouseenter={(e) => onItemMouseEnter(e, item)}
                    onmousemove={onItemMouseMove}
                    onmouseleave={onItemMouseLeave}
                  >
                    <div class="w-10 h-10"><FurnitureThumbnail catalogId={item.id} name={furnitureName(item.id, $locale)} color={item.color} /></div>
                    <span class="text-[10px] font-medium text-gray-600 leading-tight text-center">{furnitureName(item.id, $locale)}</span>
                  </button>
                  <button
                    class="absolute top-1 right-1 text-[12px] leading-none cursor-pointer {favoriteIds.includes(item.id) ? 'text-pink-500' : 'text-gray-300 hover:text-pink-400'}"
                    onclick={() => toggleFavorite(item.id)}
                    aria-label={$t(favoriteIds.includes(item.id) ? 'objectControls.remove' : 'objectControls.add', { name: furnitureName(item.id, $locale) })}
                    aria-pressed={favoriteIds.includes(item.id)}
                    title={$t(favoriteIds.includes(item.id) ? 'objectControls.removeHint' : 'objectControls.addHint')}
                  >{favoriteIds.includes(item.id) ? '♥' : '♡'}</button>
                </div>
              {/each}
            </div>
          </div>
          <hr class="border-gray-100" />
        {/if}

        <!-- Catalog grid -->
        <div class="grid grid-cols-2 gap-2 mt-2">
          {#each filtered as item}
            {@const s = search.toLowerCase()}
            <div class="relative">
              <button
                class="w-full h-full flex flex-col items-center gap-1 p-3 rounded-lg border-2 transition-colors cursor-grab active:cursor-grabbing {currentPlacing === item.id ? 'border-blue-400 bg-blue-50 ring-1 ring-blue-300' : 'border-gray-100 hover:border-blue-300 hover:bg-blue-50'}"
                onclick={() => onFurnitureClick(item)}
                draggable="true"
                ondragstart={(e) => { e.dataTransfer?.setData('application/o3d-type', 'furniture'); e.dataTransfer?.setData('application/o3d-id', item.id); }}
                onmouseenter={(e) => onItemMouseEnter(e, item)}
                onmousemove={onItemMouseMove}
                onmouseleave={onItemMouseLeave}
              >
                <div class="w-12 h-12"><FurnitureThumbnail catalogId={item.id} name={furnitureName(item.id, $locale)} color={item.color} /></div>
                {#if s && furnitureName(item.id, $locale).toLowerCase().includes(s)}
                  {@const idx = furnitureName(item.id, $locale).toLowerCase().indexOf(s)}
                  <span class="text-xs font-medium text-gray-600">{furnitureName(item.id, $locale).slice(0, idx)}<mark class="bg-yellow-200 text-gray-800 rounded-sm px-0.5">{furnitureName(item.id, $locale).slice(idx, idx + s.length)}</mark>{furnitureName(item.id, $locale).slice(idx + s.length)}</span>
                {:else}
                  <span class="text-xs font-medium text-gray-600">{furnitureName(item.id, $locale)}</span>
                {/if}
                <span class="text-[10px] text-gray-400">{item.width}×{item.depth}cm</span>
              </button>
              <button
                class="absolute top-1 right-1 text-[12px] leading-none cursor-pointer {favoriteIds.includes(item.id) ? 'text-pink-500' : 'text-gray-300 hover:text-pink-400'}"
                onclick={() => toggleFavorite(item.id)}
                aria-label={$t(favoriteIds.includes(item.id) ? 'objectControls.remove' : 'objectControls.add', { name: furnitureName(item.id, $locale) })}
                aria-pressed={favoriteIds.includes(item.id)}
                title={$t(favoriteIds.includes(item.id) ? 'objectControls.removeHint' : 'objectControls.addHint')}
              >{favoriteIds.includes(item.id) ? '♥' : '♡'}</button>
            </div>
          {/each}
        </div>

        <!-- Entourage: 2D presentation symbols (people, cars, planting) -->
        <div class="pt-3 mt-2 border-t border-gray-100">
          <h3 class="text-xs font-semibold text-gray-400 uppercase mb-2">{$t('entourageLabels.title')}</h3>
          {#each entourageCategories as cat}
            {@const defs = entourageCatalog.filter(d => d.category === cat.key)}
            <div class="mb-2">
              <span class="text-[10px] font-medium text-gray-500">{cat.icon} {$t(`entourageLabels.${cat.key}`)}</span>
              <div class="grid grid-cols-3 gap-1.5 mt-1">
                {#each defs as def}
                  {@const name = entourageLabels[def.id] ? $t(entourageLabels[def.id]) : def.name}
                  <button
                    class="p-1.5 rounded-lg border text-center hover:border-blue-300 hover:bg-blue-50 transition-colors {placingEntId === def.id ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-200' : 'border-gray-200'}"
                    title={$t('entourageLabels.placeHint', { name, width: def.width })}
                    onclick={() => armEntourage(def.id)}
                  >
                    <svg viewBox="0 0 100 {Math.round(100 * def.aspect)}" class="w-full h-8 text-gray-600" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
                      {#each def.paths as d}<path d={d} />{/each}
                    </svg>
                    <span class="text-[9px] text-gray-500 leading-tight block truncate">{name}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/each}
          {#if customEntDefs.length}
            <div class="mb-2">
              <span class="text-[10px] font-medium text-gray-500">🖼️ {$t('entourageLabels.custom')}</span>
              <div class="grid grid-cols-3 gap-1.5 mt-1">
                {#each customEntDefs as def}
                  <button
                    class="p-1.5 rounded-lg border text-center hover:border-blue-300 hover:bg-blue-50 transition-colors {placingEntId === def.id ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-200' : 'border-gray-200'}"
                    title={def.name}
                    onclick={() => armEntourage(def.id)}
                  >
                    <img src={def.dataUrl} alt={def.name} class="w-full h-8 object-contain" />
                    <span class="text-[9px] text-gray-500 leading-tight block truncate">{def.name}</span>
                  </button>
                {/each}
              </div>
            </div>
          {/if}
          <button
            class="w-full py-1.5 border border-dashed border-gray-300 rounded-lg text-xs text-gray-500 hover:border-blue-300 hover:text-blue-600 transition-colors"
            onclick={() => entourageFileInput?.click()}
          >+ {$t('entourageLabels.upload')}</button>
          {#if symbolUploadError}<p role="alert" class="text-xs text-red-700">{$t(`entourageLabels.${symbolUploadError}`)}</p>{/if}
          <input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" bind:this={entourageFileInput} onchange={onEntourageUpload} />
        </div>
      </div>
    {/if}
  </div>
  {#if footer}
    <!-- Fixed utility bar: outside the scrolling catalogue, so it never covers a card -->
    <div class="rw-footer">{@render footer()}</div>
  {/if}
</div>
{/if}

<!-- Furniture Hover Preview Tooltip -->
{#if showPreview && hoveredItem}
  {@const item = hoveredItem}
  <div
    class="fixed z-50 pointer-events-none"
    style="left: {hoverPos.x}px; top: {hoverPos.y}px;"
  >
    <div class="bg-white rounded-xl shadow-2xl border border-gray-200 overflow-hidden" style="width: 220px;">
      <div class="w-full h-[120px] bg-gray-50 flex items-center justify-center p-3">
        <div class="w-full h-full"><FurnitureThumbnail catalogId={item.id} name={furnitureName(item.id, $locale)} color={item.color} /></div>
      </div>
      <div class="p-3 space-y-1.5">
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold text-gray-800">{furnitureName(item.id, $locale)}</span>
          <span
            class="px-1.5 py-0.5 rounded-full text-[9px] font-semibold text-white"
            style="background-color: {categoryColors[item.category] ?? '#6b7280'}"
          >{catalogCategoryLabels[item.category] ? $t(catalogCategoryLabels[item.category]) : item.category}</span>
        </div>
        <div class="text-xs text-gray-500">
          {item.width} × {item.depth} × {item.height} cm
        </div>
      </div>
    </div>
  </div>
{/if}

<!-- RoomPlan Import Options Dialog -->
{#if showImportDialog}
  <dialog use:modalDialog class="modal-overlay fixed inset-0 bg-black/50 z-50 flex items-center justify-center" aria-label={$t('roomPlanDialog.title')} onclick={(e) => { if (e.target === e.currentTarget) cancelImport(); }} oncancel={(e) => { e.preventDefault(); cancelImport(); }}>
    <div class="bg-white rounded-xl shadow-2xl w-80 max-w-[calc(100vw-2rem)] max-h-[85vh] overflow-auto p-5">
      <h3 class="text-sm font-bold text-gray-800 mb-1">{$t('roomPlanDialog.title')}</h3>
      <p class="text-xs text-gray-400 mb-4">{importFileName}</p>

      <div class="space-y-3">
        <fieldset class="space-y-2 pb-3 border-b border-gray-100">
          <legend class="text-xs text-gray-500 mb-1">{$t('roomPlanDialog.target')}</legend>
          <label class="flex items-start gap-2.5 cursor-pointer">
            <input type="radio" name="roomplan-target" value="new" bind:group={importTarget} class="accent-blue-500 mt-0.5" />
            <div>
              <div class="text-sm font-medium text-gray-700">{$t('roomPlanDialog.newProject')}</div>
              <div class="text-xs text-gray-400">{$t('roomPlanDialog.newProjectHelp')}</div>
            </div>
          </label>
          <label class="flex items-start gap-2.5 cursor-pointer">
            <input type="radio" name="roomplan-target" value="add" bind:group={importTarget} class="accent-blue-500 mt-0.5" />
            <div>
              <div class="text-sm font-medium text-gray-700">{$t('roomPlanDialog.addToPlan')}</div>
              <div class="text-xs text-gray-400">{$t('roomPlanDialog.addToPlanHelp')}</div>
            </div>
          </label>
          {#if importTarget === 'add'}
            {#if importStoreyCount === 1}
              <label class="block pl-6">
                <div class="text-xs text-gray-500 mb-1">{$t('roomPlanDialog.floor')}</div>
                <select bind:value={importFloorId} class="w-full px-2 py-1 border border-gray-200 rounded text-sm bg-white">
                  {#each importFloors as floor (floor.id)}
                    <option value={floor.id}>{floor.id === $currentProject?.activeFloorId ? $t('roomPlanDialog.floorCurrent', { name: floor.name }) : floor.name}</option>
                  {/each}
                </select>
              </label>
            {:else}
              <p class="pl-6 text-xs text-gray-400">{$t('roomPlanDialog.floorsMatched', { count: importStoreyCount })}</p>
            {/if}
          {/if}
        </fieldset>

        <label class="flex items-start gap-2.5 cursor-pointer">
          <input type="checkbox" bind:checked={optStraighten} class="accent-blue-500 mt-0.5" />
          <div>
            <div class="text-sm font-medium text-gray-700">{$t('roomPlanDialog.straighten')}</div>
            <div class="text-xs text-gray-400">{$t('roomPlanDialog.straightenHelp')}</div>
          </div>
        </label>

        <label class="flex items-start gap-2.5 cursor-pointer">
          <input type="checkbox" bind:checked={optOrthogonal} class="accent-blue-500 mt-0.5" />
          <div>
            <div class="text-sm font-medium text-gray-700">{$t('roomPlanDialog.orthogonal')} <span class="text-xs text-blue-400 font-mono">{ORTHO_VERSION}</span></div>
            <div class="text-xs text-gray-400">{$t('roomPlanDialog.orthogonalHelp')}</div>
          </div>
        </label>

        <label class="block">
          <div class="text-xs text-gray-500 mb-1">{$t('roomPlanDialog.merge')}</div>
          <input type="number" bind:value={optMergeDistance} min="0" max="50" step="5" class="w-full px-2 py-1 border border-gray-200 rounded text-sm" />
        </label>
      </div>

      <div class="flex gap-2 mt-5">
        <button onclick={cancelImport} class="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50 transition-colors">{$t('roomPlanDialog.cancel')}</button>
        <button onclick={confirmImport} class="flex-1 px-3 py-2 bg-blue-500 text-white rounded-lg text-sm font-medium hover:bg-blue-600 transition-colors">{$t('roomPlanDialog.import')}</button>
      </div>
    </div>
  </dialog>
{/if}

{#if importError}
  <ImportError message={importError} onDismiss={() => importError = null} />
{/if}

<style>
  /* Workplace plan catalogue (Rockworth reference): warm ivory panel, charcoal text, olive accents,
     10–14 px radii, subtle warm borders. Colours are the brand tokens in app.css. */
  .rw-panel { background: var(--rw-ivory, #f5f1e9); color: var(--rw-charcoal, #252925); }
  .rw-tab {
    display: flex; align-items: center; justify-content: center; gap: 0.5rem; height: 2.75rem;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 12px; background: var(--rw-surface, #fbf9f5);
    font-size: 0.95rem; font-weight: 500; color: var(--rw-charcoal, #252925); transition: background-color 0.15s, color 0.15s, border-color 0.15s;
  }
  .rw-tab:hover { border-color: var(--rw-olive, #657c3e); }
  .rw-tab-active { background: var(--rw-olive, #657c3e); border-color: var(--rw-olive, #657c3e); color: #fff; box-shadow: 0 1px 2px rgb(37 41 37 / 0.15); }
  .rw-stages { display: grid; grid-template-columns: 1fr 1fr; padding: 3px; border-radius: 14px; background: var(--rw-ivory-deep, #efeadf); border: 1px solid var(--rw-line, #e2dccf); }
  .rw-stage { display: flex; align-items: center; justify-content: center; gap: 0.5rem; height: 2.5rem; border-radius: 11px;
    font-size: 0.95rem; font-weight: 500; color: var(--rw-muted, #6e6a60); transition: background-color 0.15s, color 0.15s; }
  .rw-stage:hover { color: var(--rw-charcoal, #252925); }
  .rw-stage-active { background: var(--rw-charcoal, #252925); color: #fff; box-shadow: 0 1px 2px rgb(37 41 37 / 0.2); }
  .rw-stage-active:hover { color: #fff; }
  .rw-stage-num { display: grid; place-items: center; width: 1.25rem; height: 1.25rem; border-radius: 999px; font-size: 0.7rem; font-weight: 600;
    border: 1px solid currentColor; }
  .rw-tab-small { height: 2.25rem; font-size: 0.8125rem; }
  .rw-next { margin-top: 0.25rem; height: 2.75rem; border-radius: 12px; background: var(--rw-olive, #657c3e); color: #fff; font-weight: 500; }
  .rw-next:hover { background: var(--rw-olive-deep, #52662f); }
  .rw-catalogue { display: flex; flex-direction: column; gap: 0.875rem; }
  .rw-search {
    display: flex; align-items: center; gap: 0.25rem; height: 2.875rem; padding: 0 0.375rem 0 0.875rem;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 12px; background: var(--rw-surface, #fbf9f5);
    box-shadow: 0 1px 2px rgb(37 41 37 / 0.04);
  }
  .rw-search:focus-within { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 3px rgb(101 124 62 / 0.15); }
  .rw-search-icon { flex: none; color: var(--rw-charcoal, #252925); }
  .rw-search input { flex: 1; min-width: 0; height: 100%; padding: 0 0.375rem; background: transparent; border: 0; outline: none; font-size: 0.9375rem; color: var(--rw-charcoal, #252925); }
  .rw-search input::placeholder { color: var(--rw-muted, #6e6a60); }
  .rw-search-button { flex: none; display: grid; place-items: center; width: 2.125rem; height: 2.125rem; border-radius: 9px; color: var(--rw-charcoal, #252925); }
  .rw-search-button:hover, .rw-search-button.rw-on { background: var(--rw-olive-soft, #eef0e4); color: var(--rw-olive, #657c3e); }
  .rw-chip { padding: 0.375rem 0.875rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 999px; font-size: 0.8125rem; color: var(--rw-charcoal, #252925); background: var(--rw-surface, #fbf9f5); }
  .rw-chip-on { background: var(--rw-olive, #657c3e); border-color: var(--rw-olive, #657c3e); color: #fff; }
  .rw-note { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .rw-label { margin-bottom: 0.5rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--rw-charcoal, #252925); }
  .rw-recent { padding-bottom: 0.875rem; border-bottom: 1px solid var(--rw-line, #e2dccf); }
  .rw-recent-item { display: flex; flex-direction: column; align-items: center; gap: 0.25rem; min-width: 0; cursor: grab; }
  .rw-recent-item:active { cursor: grabbing; }
  .rw-recent-image { display: block; width: 100%; height: 3.5rem; padding: 0.25rem; border-radius: 10px; background: #ece7dd; border: 1px solid transparent; transition: border-color 0.15s; }
  .rw-recent-item:hover .rw-recent-image, .rw-recent-item.rw-placing .rw-recent-image { border-color: var(--rw-olive, #657c3e); }
  .rw-recent-name { width: 100%; font-size: 0.6875rem; line-height: 1.2; text-align: center; color: var(--rw-charcoal, #252925); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .rw-card {
    display: flex; flex-direction: column; width: 100%; height: 100%; padding: 0; text-align: left; overflow: hidden;
    border: 1px solid var(--rw-line, #e2dccf); border-radius: 14px; background: var(--rw-surface, #fbf9f5);
    box-shadow: 0 1px 2px rgb(37 41 37 / 0.05); cursor: grab; transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
  }
  .rw-card:active { cursor: grabbing; }
  .rw-card:hover { border-color: #c9c1ae; box-shadow: 0 6px 18px -8px rgb(37 41 37 / 0.25); }
  .rw-card.rw-placing { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 2px rgb(101 124 62 / 0.35); }
  .rw-card-image { display: block; height: 8.25rem; padding: 0.75rem 0.75rem 0.5rem; background: linear-gradient(180deg, #f1ede5 0%, #e9e4d9 100%); }
  .rw-card-text { display: flex; flex-direction: column; gap: 0.125rem; min-height: 4.875rem; padding: 0.625rem 0.75rem 0.75rem; }
  .rw-card-name { font-size: 0.875rem; font-weight: 500; line-height: 1.25; letter-spacing: -0.005em; color: var(--rw-charcoal, #252925); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .rw-card-size { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); font-variant-numeric: tabular-nums; }
  .rw-heart { position: absolute; top: 0.5rem; right: 0.5rem; display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: 999px; color: var(--rw-olive, #657c3e); transition: background-color 0.15s; }
  .rw-heart:hover { background: rgb(255 255 255 / 0.7); }
  .rw-mine { position: absolute; top: 0.55rem; left: 0.55rem; padding: 0.1rem 0.45rem; border-radius: 999px; font-size: 0.68rem; font-weight: 600;
    background: var(--rw-olive, #657c3e); color: #fff; pointer-events: none; }
  .rw-footer {
    flex: none; display: flex; align-items: center; gap: 0.25rem; height: 3.5rem; padding: 0 1rem;
    border-top: 1px solid var(--rw-line, #e2dccf); background: var(--rw-surface, #fbf9f5);
  }
  .rw-spot { display: flex; align-items: center; gap: 0.5rem; height: 2.4rem; padding: 0 0.75rem; border-radius: 10px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.8125rem; font-weight: 500; color: var(--rw-charcoal, #252925); }
  .rw-spot:hover { border-color: var(--rw-olive, #657c3e); }
  .rw-spot.rw-placing { border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 2px rgb(101 124 62 / 0.25); }
  .rw-spot-mark { flex: none; border: 1.6px dashed #2563eb; background: rgb(37 99 235 / 0.18); }
  .rw-spot-chair_spot { width: 14px; height: 14px; border-radius: 3px; }
  .rw-spot-table_spot { width: 22px; height: 12px; border-radius: 2px; }

  /* ---- Office editor tool panel (Phase 2) ---- */
  .ed-panel { width: 100%; height: 100%; display: flex; flex-direction: column; overflow: hidden; border-right: 1px solid #e3dfd6; }
  .ed-panel-head { display: flex; align-items: flex-start; gap: 8px; padding: 16px 12px 10px 16px; }
  .ed-panel-title { font-size: 15px; font-weight: 650; color: #252925; letter-spacing: -.01em; }
  .ed-panel-help { margin-top: 2px; font-size: 12px; line-height: 1.4; color: var(--rw-muted, #6e6a60); }
  .ed-panel-close { margin-left: auto; flex: none; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 8px; color: #6e6a60; }
  .ed-panel-close:hover { background: rgb(37 41 37 / .07); color: #252925; }
  .ed-section-pick { display: none; padding: 0 16px 10px; }
  .ed-section-pick select { width: 100%; height: 36px; border-radius: 8px; border: 1px solid #d9d4c8; background: #fff; padding: 0 8px; font-size: 14px; }
  @media (max-width: 767px) { .ed-section-pick { display: block; } .ed-panel-close { display: none; } }
  .ed-tools { display: flex; flex-direction: column; gap: 4px; }
  .ed-tool { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 10px; text-align: left; border: 1px solid transparent; color: #3d413c; }
  .ed-tool:hover { background: #fff; border-color: #e3dfd6; }
  .ed-tool[aria-pressed="true"] { background: #fff; border-color: #657c3e; box-shadow: 0 0 0 1px #657c3e inset; }
  .ed-tool-icon { flex: none; width: 34px; height: 34px; display: grid; place-items: center; border-radius: 8px; background: rgb(37 41 37 / .06); color: #3d413c; }
  .ed-tool[aria-pressed="true"] .ed-tool-icon { background: #657c3e; color: #fff; }
  .ed-tool-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .ed-tool-text b { font-size: 13.5px; font-weight: 600; color: #252925; }
  .ed-tool-text small { font-size: 11.5px; line-height: 1.35; color: var(--rw-muted, #6e6a60); }
  .ed-tool kbd, .ed-tips kbd { font: 11px ui-monospace, SFMono-Regular, monospace; color: #6e6a60; border: 1px solid #d9d4c8; background: #fff; border-radius: 5px; padding: 1px 6px; white-space: nowrap; }
  .ed-tips { display: flex; flex-direction: column; gap: 8px; font-size: 12.5px; color: #3d413c; }
  .ed-tips li { display: flex; align-items: center; gap: 8px; }
  .ed-tile { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 10px 6px; border-radius: 10px; background: #fff; border: 1px solid #e3dfd6; color: #4f5a43; cursor: grab; text-align: center; }
  .ed-tile:hover { border-color: #b9b29f; }
  .ed-tile[aria-pressed="true"] { border-color: #657c3e; box-shadow: 0 0 0 1px #657c3e inset; background: #f6f8f1; }
  .ed-tile b { font-size: 12.5px; font-weight: 600; color: #252925; }
  .ed-tile small { font-size: 10.5px; line-height: 1.3; color: var(--rw-muted, #6e6a60); }
  .ed-note-box { font-size: 12px; line-height: 1.45; color: #5b574e; background: #fff; border: 1px dashed #d9d4c8; border-radius: 10px; padding: 10px 12px; }
  .ed-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; padding: 22px 12px; border: 1px dashed #d9d4c8; border-radius: 12px; color: #8b877c; }
  .ed-empty b { font-size: 13px; color: #3d413c; font-weight: 600; }
  .ed-empty small { font-size: 12px; line-height: 1.4; }
  .rw-card-cat { font-size: 10.5px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #8b877c; }
  .ed-wall-default { display: flex; gap: 8px; align-items: flex-start; margin: 2px 0 6px 10px; padding: 7px 10px; border-radius: 8px; background: #fff;
    border: 1px solid #e3dfd6; font-size: 11.5px; line-height: 1.4; color: #6e6a60; }
  .ed-wall-default b { color: #252925; font-weight: 600; }
  .ed-wall-swatch { flex: none; width: 18px; height: 6px; margin-top: 5px; border-radius: 2px; background: #3d413c; }
</style>
