<script lang="ts">
  /** Properties of a selected B1 workstation. Layout stage: its build (all selected workstations at
   *  once), saved as a finished product. Products stage: a finished product, so only its part colours
   *  change, for all of this product, this room's or just this one. Both: chair spots, requirements. */
  import { t } from '$lib/i18n';
  import type { FurnitureItem } from '$lib/models/types';
  import { activeFloor, addWorkstationChairSpots, currentProject, detectedRoomsStore, selectedElementIds, setWorkstationBuild, setWorkstationPartColor } from '$lib/stores/project';
  import { layoutLocked } from '$lib/stores/workplaceStage';
  import { findRoomAt } from '$lib/utils/hitTesting';
  import { getRoomPolygon } from '$lib/utils/roomDetection';
  import { changeBuild, clusterCosting, downloadRequirements, formatRupees, isWorkstation, workstationLabel, workstationSpec } from '$lib/workstation/workstationItem';
  import WorkstationBuilder from './WorkstationBuilder.svelte';
  import WorkstationColors from './WorkstationColors.svelte';
  import WorkstationSave from './WorkstationSave.svelte';

  let { item }: { item: FurnitureItem } = $props();

  const all = $derived(($activeFloor?.furniture ?? []).filter(isWorkstation));
  /** The selected workstations, if this one is among several selected. */
  const selected = $derived.by(() => {
    const chosen = all.filter(fi => $selectedElementIds.has(fi.id)).map(fi => fi.id);
    return chosen.includes(item.id) ? chosen : [item.id];
  });
  /** The same product (same name and build) on this floor, and those in this piece's room. */
  const key = (fi: FurnitureItem) => JSON.stringify(fi.workstation);
  const sameProduct = $derived(all.filter(fi => key(fi) === key(item)));
  const rooms = $derived([...($activeFloor?.rooms ?? []), ...$detectedRoomsStore]);
  // Each room's outline worked out once (not again for every piece: slow on a large imported plan).
  const polygons = $derived(new Map(rooms.map(r => [r.id, $activeFloor ? getRoomPolygon(r, $activeFloor.walls) : []])));
  const roomOf = (fi: FurnitureItem) => $activeFloor ? findRoomAt(fi.position, rooms, $activeFloor.walls, polygons)?.id : undefined;
  const room = $derived(roomOf(item));
  const sameRoom = $derived(room ? sameProduct.filter(fi => roomOf(fi) === room) : []);

  type Scope = 'selected' | 'all' | 'room' | 'one';
  let scope = $state<Scope>('all');
  const scopes = $derived(([
    ['selected', selected.length > 1 ? $t('workstation.scopeSelected', { count: selected.length }) : null],
    ['all', sameProduct.length > 1 ? $t('productFinish.all', { count: sameProduct.length, name: item.workstation?.name || $t('workstation.these') }) : null],
    ['room', room && sameRoom.length > 1 && sameRoom.length < sameProduct.length ? $t('productFinish.room', { count: sameRoom.length }) : null],
    ['one', sameProduct.length > 1 || selected.length > 1 ? $t('productFinish.one') : null],
  ] as [Scope, string | null][]).filter((s): s is [Scope, string] => s[1] !== null));
  const effective = $derived(scopes.some(([s]) => s === scope) ? scope : scopes[0]?.[0] ?? 'one');
  const colourIds = $derived(effective === 'selected' ? selected : effective === 'all' ? sameProduct.map(fi => fi.id)
    : effective === 'room' ? sameRoom.map(fi => fi.id) : [item.id]);

  let note = $state('');
</script>

{#if item.workstation}
  {@const build = item.workstation}
  <div class="space-y-3">
    <div>
      <p class="text-sm font-semibold text-gray-800">{workstationLabel(build)}</p>
      <p class="text-xs text-gray-500">{workstationSpec(build)}{$layoutLocked ? ` · ${formatRupees(clusterCosting(build).price)}` : ''}</p>
    </div>

    {#if !$layoutLocked}
      {#if selected.length > 1}<p class="text-xs text-gray-500">{$t('workstation.selected', { count: selected.length })}</p>{/if}
      <!-- Changing the build makes it a design again (no longer the named product). -->
      <WorkstationBuilder {build} onchange={(b) => setWorkstationBuild(selected, { ...changeBuild(build, b), name: undefined })} />
    {/if}

    {#if scopes.length > 1}
      <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={$t('productFinish.applyTo')}>
        {#each scopes as [s, label] (s)}
          <button type="button" role="radio" aria-checked={effective === s} onclick={() => scope = s}
            class="rounded-full border px-2.5 py-1 text-xs transition-colors {effective === s ? 'border-gray-800 bg-gray-800 text-white' : 'border-gray-300 text-gray-700 hover:border-gray-500'}">{label}</button>
        {/each}
      </div>
    {/if}
    <WorkstationColors {build} partColors={item.partColors ?? (item.color ? { top: item.color } : {})}
      onpick={(part, color) => setWorkstationPartColor(colourIds, part, color)} />

    {#if !$layoutLocked}
      <WorkstationSave {build} partColors={item.partColors}
        onsaved={(p) => setWorkstationBuild(selected, { ...build, name: p.build.name })} />
    {/if}

    <button type="button" class="w-full rounded-md border border-gray-200 py-1.5 text-sm hover:bg-gray-50"
      onclick={() => { const n = selected.reduce((sum, id) => sum + addWorkstationChairSpots(id), 0); note = $t('workstation.chairSpotsAdded', { count: n }); }}>
      {$t('workstation.chairSpots')}</button>
    {#if note}<p class="text-xs text-green-700" role="status">{note}</p>{/if}
    {#if $currentProject}
      <button type="button" class="w-full rounded-md border border-gray-200 py-1.5 text-sm hover:bg-gray-50"
        onclick={() => $currentProject && downloadRequirements($currentProject)}>⤓ {$t('workstation.requirementsShort')}</button>
    {/if}
  </div>
{/if}
