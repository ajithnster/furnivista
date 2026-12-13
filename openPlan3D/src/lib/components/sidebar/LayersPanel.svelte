<script lang="ts">
  import { t, locale } from '$lib/i18n';
  import { furnitureName, customModelName } from '$lib/i18n/furnitureNames';
  import { entourageLabels } from '$lib/i18n/entourageLabels';
  import { onDestroy } from 'svelte';
  import { currentProject, activeFloor, selectedElementId, selectedElementIds, selectedRoomId, detectedRoomsStore, layerVisibility, revealSelection } from '$lib/stores/project';
  import { getCatalogItem, isProduct } from '$lib/utils/furnitureCatalog';
  import { workstationLabel } from '$lib/workstation/workstationItem';
  import { layoutLocked } from '$lib/stores/workplaceStage';
  import { shopProducts } from '$lib/services/shopQuote';
  import { currentFinish, productFinishes } from '$lib/utils/productFinishes';
  import { getEntourageDef } from '$lib/utils/entourageCatalog';
  import type { Floor } from '$lib/models/types';

  let floor: Floor | null = $state(null);
  onDestroy(activeFloor.subscribe(f => { floor = f; }));

  let selId: string | null = $state(null);
  onDestroy(selectedElementId.subscribe(id => { selId = id; }));

  let vis = $state({ walls: true, doors: true, windows: true, furniture: true, stairs: true, columns: true, guides: true, measurements: true, annotations: true, textAnnotations: true, entourage: true, floorBelow: true });
  onDestroy(layerVisibility.subscribe(v => { vis = v; }));

  // Collapsed state per category
  let collapsed: Record<string, boolean> = $state({});

  /** A section starts closed when it holds more than 20 rows (an imported office has hundreds of
   *  walls), so Furniture, listed by kind, stays in reach; otherwise it starts open. Furniture counts
   *  its kinds, not its pieces. */
  const LONG = 20;
  function isCollapsed(key: string, rows: number) { return collapsed[key] ?? rows > LONG; }
  function toggle(cat: string, rows = 0) {
    collapsed[cat] = !isCollapsed(cat, rows);
  }
  const rowCount = (cat: { key: string; items: unknown[] }) => cat.key === 'furniture' ? furnitureGroups.length : cat.items.length;

  function toggleVisibility(cat: Category['key']) {
    layerVisibility.update(v => ({ ...v, [cat]: !v[cat] }));
  }

  function select(id: string, category: Category['key']) {
    if (!vis[category]) layerVisibility.update(v => ({ ...v, [category]: true }));
    selectedElementIds.set(new Set());
    selectedRoomId.set(null);
    selectedElementId.set(id);
    revealSelection.update(n => n + 1);
  }

  /** Every piece of one kind selected together on the plan (as a selection box would), shown in view. */
  function selectGroup(ids: string[]) {
    if (!vis.furniture) layerVisibility.update(v => ({ ...v, furniture: true }));
    selectedRoomId.set(null);
    selectedElementIds.set(ids.length > 1 ? new Set(ids) : new Set());
    selectedElementId.set(ids[0] ?? null);
    revealSelection.update(n => n + 1);
  }

  /** Furniture by kind (same model and name), most numerous first: an imported office layout lists
   *  "Chair spot 48" instead of 48 rows. Each group opens to its pieces. Finished products (Workplace
   *  plan) are grouped by finish too ("Aurex Chair · Black 30") and come first. */
  interface FurnitureGroup { key: string; label: string; icon: string; ids: string[]; product: boolean }
  let furnitureGroups: FurnitureGroup[] = $derived.by(() => {
    const groups = new Map<string, FurnitureGroup>();
    for (const fi of floor?.furniture ?? []) {
      const name = customModelName(fi, $currentProject) ?? furnitureName(fi.catalogId, $locale);
      const product = !fi.customModelId && isProduct(fi.catalogId);
      const finishes = product ? productFinishes($shopProducts[fi.catalogId]) : [];
      const finish = finishes.length > 1 ? currentFinish(fi, finishes)?.value : undefined;
      const label = fi.workstation ? workstationLabel(fi.workstation) : finish ? `${name} · ${finish}` : name;
      const key = `${fi.catalogId}|${label}`;
      let group = groups.get(key);
      if (!group) groups.set(key, group = { key, label, icon: getCatalogItem(fi.catalogId)?.icon ?? '📦', ids: [], product });
      group.ids.push(fi.id);
    }
    return [...groups.values()].sort((a, b) => Number(b.product) - Number(a.product) || b.ids.length - a.ids.length || a.label.localeCompare(b.label));
  });
  /** Groups opened to show their pieces (closed by default, so a large layout stays short). */
  let openGroups: Record<string, boolean> = $state({});
  let multiIds = $state<Set<string>>(new Set());
  onDestroy(selectedElementIds.subscribe(ids => { multiIds = ids; }));
  const groupSelected = (ids: string[]) => ids.length > 1 ? multiIds.size === ids.length && ids.every(id => multiIds.has(id)) : selId === ids[0];

  let rooms = $derived.by(() => {
    const result = new Map((floor?.rooms ?? []).map(room => [room.id, room]));
    for (const room of $detectedRoomsStore) result.set(room.id, room);
    return [...result.values()];
  });

  interface Category {
    key: keyof typeof vis;
    label: string;
    icon: string;
    items: { id: string; label: string; icon: string }[];
  }

  let categories: Category[] = $derived.by(() => {
    if (!floor) return [];
    const cats: Category[] = [];

    cats.push({
      key: 'walls', label: $t('layers.walls'), icon: '🧱',
      items: floor.walls.map((w, i) => ({ id: w.id, label: $t('layers.wall', { number: i + 1 }), icon: '─' })),
    });

    cats.push({
      key: 'doors', label: $t('layers.doors'), icon: '🚪',
      items: floor.doors.map((d, i) => ({ id: d.id, label: $t('layers.door', { type: $t(`layers.value.${d.type}`), number: i + 1 }), icon: '🚪' })),
    });

    cats.push({
      key: 'windows', label: $t('layers.windows'), icon: '🪟',
      items: floor.windows.map((w, i) => ({ id: w.id, label: $t('layers.window', { type: $t(`layers.value.${w.type}`), number: i + 1 }), icon: '🪟' })),
    });

    cats.push({
      key: 'furniture', label: $t('layers.furniture'), icon: '🪑',
      items: floor.furniture.map((fi) => {
        const cat = getCatalogItem(fi.catalogId);
        return { id: fi.id, label: customModelName(fi, $currentProject) ?? furnitureName(fi.catalogId, $locale), icon: cat?.icon ?? '📦' };
      }),
    });

    if (floor.entourage?.length) {
      cats.push({
        key: 'entourage', label: $t('layers.entourage'), icon: '🌳',
        items: floor.entourage.map((en, i) => ({ id: en.id, label: entourageLabels[en.defId] ? $t(entourageLabels[en.defId]) : getEntourageDef(en.defId)?.name ?? $t('layers.custom', { number: i + 1 }), icon: '🌳' })),
      });
    }

    if (floor.stairs?.length) {
      cats.push({
        key: 'stairs', label: $t('layers.stairs'), icon: '🪜',
        items: floor.stairs.map((s, i) => ({ id: s.id, label: $t('layers.stair', { number: i + 1, direction: $t(`layers.value.${s.direction}`) }), icon: '🪜' })),
      });
    }

    if (floor.columns?.length) {
      cats.push({
        key: 'columns', label: $t('layers.columns'), icon: '🏛️',
        items: floor.columns.map((c, i) => ({ id: c.id, label: $t('layers.column', { shape: $t(`layers.value.${c.shape}`), number: i + 1 }), icon: '🏛️' })),
      });
    }

    if (floor.guides?.length) {
      cats.push({
        key: 'guides', label: $t('layers.guides'), icon: '📏',
        items: floor.guides.map((g, i) => ({ id: g.id, label: $t('layers.guide', { orientation: $t(`layers.value.${g.orientation}`), number: i + 1 }), icon: g.orientation === 'horizontal' ? '─' : '│' })),
      });
    }

    if (floor.measurements?.length) {
      cats.push({
        key: 'measurements', label: $t('layers.measurements'), icon: '📐',
        items: floor.measurements.map((m, i) => {
          const dist = Math.round(Math.hypot(m.x2 - m.x1, m.y2 - m.y1));
          return { id: m.id, label: $t('layers.measurement', { number: i + 1, distance: dist }), icon: '📐' };
        }),
      });
    }

    if (floor.annotations?.length) {
      cats.push({
        key: 'annotations', label: $t('layers.annotations'), icon: '📏',
        items: floor.annotations.map((a, i) => {
          const dist = Math.round(Math.hypot(a.x2 - a.x1, a.y2 - a.y1));
          const label = a.label || `${dist} cm`;
          return { id: a.id, label: $t('layers.annotation', { number: i + 1, label }), icon: '📏' };
        }),
      });
    }

    if (floor.textAnnotations?.length) {
      cats.push({
        key: 'textAnnotations', label: $t('layers.textAnnotations'), icon: 'T',
        items: floor.textAnnotations.map((note, i) => ({
          id: note.id,
          label: $t('layers.note', { number: i + 1, text: note.text.trim().replace(/\s+/g, ' ') || $t('layers.emptyNote') }),
          icon: 'T',
        })),
      });
    }

    // Products stage (Workplace plan): the layout is locked, so only furniture (and entourage) is listed.
    return $layoutLocked ? cats.filter(cat => cat.key === 'furniture' || cat.key === 'entourage') : cats;
  });
</script>

<!-- Keep the list above the 45vh phone properties sheet, with room for the 3rem toolbar. -->
<div class="w-56 bg-white border-l border-gray-200 flex flex-col overflow-hidden text-xs select-none {(selId || $selectedRoomId || floor?.backgroundImage) ? 'max-md:max-h-[calc(55vh-3rem)]' : ''}">
  <div class="shrink-0 px-3 py-2 border-b border-gray-100 font-semibold text-gray-700 text-sm flex items-center gap-1.5">
    🗂 {$t('layers.title')}
  </div>
  <div class="flex-1 min-h-0 overflow-y-auto">
    {#each categories as cat}
      <div class="border-b border-gray-50 relative">
        <!-- Category header -->
        <button
          class="w-full flex items-center gap-1.5 px-2 py-1.5 hover:bg-gray-50 text-left"
          onclick={() => toggle(cat.key, rowCount(cat))}
        >
          <span class="text-[10px] text-gray-400 w-3">{isCollapsed(cat.key, rowCount(cat)) ? '▸' : '▾'}</span>
          <span>{cat.icon}</span>
          <span class="font-medium text-gray-700 flex-1">{cat.label}</span>
          <span class="text-gray-400 mr-1">{cat.items.length}</span>
        </button>
        <!-- Visibility toggle (outside button to avoid nesting) -->
        <span
          role="button"
          tabindex="0"
          class="inline-flex p-0.5 rounded hover:bg-gray-200 text-sm leading-none cursor-pointer absolute right-2 top-1.5"
          class:opacity-30={!vis[cat.key]}
          onclick={(e) => { e.stopPropagation(); toggleVisibility(cat.key); }}
          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleVisibility(cat.key); } }}
          title={vis[cat.key] ? $t('layers.hide', { category: cat.label }) : $t('layers.show', { category: cat.label })}
        >👁</span>
        <!-- Items (furniture: by kind, with counts) -->
        {#if !isCollapsed(cat.key, rowCount(cat)) && cat.key === 'furniture' && furnitureGroups.length}
          {#each furnitureGroups as group (group.key)}
            <div class="flex items-center" class:opacity-40={!vis.furniture}>
              {#if group.ids.length > 1}
                <button class="ml-3 w-4 shrink-0 text-[10px] text-gray-400 hover:text-gray-700" aria-expanded={!!openGroups[group.key]}
                  aria-label={$t(openGroups[group.key] ? 'layers.hideEach' : 'layers.showEach', { name: group.label })}
                  onclick={() => openGroups[group.key] = !openGroups[group.key]}>{openGroups[group.key] ? '▾' : '▸'}</button>
              {:else}<span class="ml-3 w-4 shrink-0"></span>{/if}
              <button class="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-0.5 pr-2 text-left transition-colors hover:bg-blue-50"
                class:bg-blue-100={groupSelected(group.ids)} class:text-blue-700={groupSelected(group.ids)}
                title={group.ids.length > 1 ? $t('layers.selectAll', { count: group.ids.length, name: group.label }) : undefined}
                onclick={() => selectGroup(group.ids)}>
                <span class="text-[10px]">{group.icon}</span>
                <span class="truncate flex-1">{group.label}</span>
                <span class="text-gray-400 tabular-nums">{group.ids.length}</span>
              </button>
            </div>
            {#if openGroups[group.key] && group.ids.length > 1}
              {#each group.ids as id, i (id)}
                <button class="w-full flex items-center gap-1.5 pl-11 pr-2 py-1 hover:bg-blue-50 text-left transition-colors"
                  class:bg-blue-100={selId === id && multiIds.size === 0} class:text-blue-700={selId === id && multiIds.size === 0}
                  class:opacity-40={!vis.furniture} onclick={() => select(id, 'furniture')}>
                  <span class="truncate flex-1 text-gray-600">{$t('layers.piece', { name: group.label, number: i + 1 })}</span>
                </button>
              {/each}
            {/if}
          {/each}
        {:else if !isCollapsed(cat.key, rowCount(cat))}
          {#each cat.items as item}
            <button
              class="w-full flex items-center gap-1.5 pl-7 pr-2 py-1 hover:bg-blue-50 text-left transition-colors"
              class:bg-blue-100={selId === item.id}
              class:text-blue-700={selId === item.id}
              class:opacity-40={!vis[cat.key]}
              onclick={() => select(item.id, cat.key)}
            >
              <span class="text-[10px]">{item.icon}</span>
              <span class="truncate flex-1">{item.label}</span>
            </button>
          {/each}
          {#if cat.items.length === 0}
            <div class="pl-7 pr-2 py-1 text-gray-300 italic">{$t('layers.empty')}</div>
          {/if}
        {/if}
      </div>
    {/each}
    {#if rooms.length && !$layoutLocked}
      <div class="border-b border-gray-100">
        <button onclick={() => toggle('rooms', rooms.length)} class="flex w-full items-center gap-1.5 px-2 py-1.5 text-left hover:bg-gray-50">
          <span class="w-3 text-[10px] text-gray-400">{isCollapsed('rooms', rooms.length) ? '▸' : '▾'}</span>
          <span>🏠</span><span class="flex-1 font-medium text-gray-700">{$t('layers.rooms')}</span><span class="text-gray-400">{rooms.length}</span>
        </button>
        {#if !isCollapsed('rooms', rooms.length)}
          {#each rooms as room (room.id)}
            <button aria-label={$t('layers.selectRoom', { name: room.name || $t('layers.unnamed') })} onclick={() => { selectedElementId.set(null); selectedElementIds.set(new Set()); selectedRoomId.set(room.id); }} class="w-full truncate py-1 pl-7 pr-2 text-left hover:bg-blue-50" class:bg-blue-100={$selectedRoomId === room.id}>{room.name || $t('layers.unnamed')}</button>
          {/each}
        {/if}
      </div>
    {/if}
    {#if categories.length === 0}
      <div class="p-4 text-gray-400 text-center">{$t('layers.none')}</div>
    {/if}
  </div>
</div>
