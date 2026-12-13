<script lang="ts">
  /** A finished product's real finishes (Workplace plan), applied to all of this model, this room's,
   *  or just this one; with each finish's price and how many of each are in the plan. */
  import { t, locale } from '$lib/i18n';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import type { FurnitureItem } from '$lib/models/types';
  import { activeFloor, detectedRoomsStore, updateFurnitureAppearance } from '$lib/stores/project';
  import { formatPrice, shopProducts } from '$lib/services/shopQuote';
  import { findRoomAt } from '$lib/utils/hitTesting';
  import { getRoomPolygon } from '$lib/utils/roomDetection';
  import { currentFinish, finishAppearance, productFinishes, type ProductFinish } from '$lib/utils/productFinishes';

  let { item }: { item: FurnitureItem } = $props();

  const shop = $derived($shopProducts[item.catalogId]);
  const finishes = $derived(productFinishes(shop));
  const current = $derived(currentFinish(item, finishes));
  const name = $derived(furnitureName(item.catalogId, $locale));

  /** This model on this floor, and the ones in the same room as this piece. */
  const sameModel = $derived(($activeFloor?.furniture ?? []).filter(fi => fi.catalogId === item.catalogId && !fi.customModelId));
  const rooms = $derived([...($activeFloor?.rooms ?? []), ...$detectedRoomsStore]);
  // Each room's outline worked out once (not again for every piece: slow on a large imported plan).
  const polygons = $derived(new Map(rooms.map(r => [r.id, $activeFloor ? getRoomPolygon(r, $activeFloor.walls) : []])));
  const roomOf = (fi: FurnitureItem) => $activeFloor ? findRoomAt(fi.position, rooms, $activeFloor.walls, polygons)?.id : undefined;
  const room = $derived(roomOf(item));
  const sameRoom = $derived(room ? sameModel.filter(fi => roomOf(fi) === room) : []);

  type Scope = 'all' | 'room' | 'one';
  let scope = $state<Scope>('all');
  const scopes = $derived(([
    ['all', sameModel.length > 1 ? $t('productFinish.all', { count: sameModel.length, name }) : null],
    ['room', room && sameRoom.length > 1 && sameRoom.length < sameModel.length ? $t('productFinish.room', { count: sameRoom.length }) : null],
    ['one', sameModel.length > 1 ? $t('productFinish.one') : null],
  ] as [Scope, string | null][]).filter((s): s is [Scope, string] => s[1] !== null));
  const effectiveScope = $derived(scopes.some(([s]) => s === scope) ? scope : 'all');

  /** Finishes in this plan: "Black 30 · White 18". */
  const inPlan = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const fi of sameModel) { const f = currentFinish(fi, finishes)?.value; if (f) counts.set(f, (counts.get(f) ?? 0) + 1); }
    return [...counts.entries()];
  });

  function choose(finish: ProductFinish) {
    const ids = effectiveScope === 'one' || sameModel.length < 2 ? [item.id]
      : (effectiveScope === 'room' ? sameRoom : sameModel).map(fi => fi.id);
    updateFurnitureAppearance(ids, finishAppearance(finish));
  }
</script>

{#if finishes.length}
  <section class="space-y-2" aria-label={$t('productFinish.title')}>
    <div class="flex items-baseline justify-between">
      <span class="text-xs font-semibold uppercase tracking-wide text-gray-600">{$t('productFinish.title')}</span>
      {#if current}<span class="text-xs text-gray-500">{current.value} · {formatPrice(current.price)}</span>{/if}
    </div>
    {#if finishes.length === 1}
      <p class="text-xs text-gray-500">{$t('productFinish.only', { finish: finishes[0].value })}</p>
    {:else}
      {#if scopes.length > 1}
        <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={$t('productFinish.applyTo')}>
          {#each scopes as [s, label] (s)}
            <button type="button" role="radio" aria-checked={effectiveScope === s} onclick={() => scope = s}
              class="rounded-full border px-2.5 py-1 text-xs transition-colors {effectiveScope === s ? 'border-gray-800 bg-gray-800 text-white' : 'border-gray-300 text-gray-700 hover:border-gray-500'}">{label}</button>
          {/each}
        </div>
      {/if}
      <div class="grid grid-cols-2 gap-2">
        {#each finishes as finish (finish.value)}
          <button type="button" onclick={() => choose(finish)} aria-pressed={current?.value === finish.value}
            class="flex items-center gap-2 rounded-lg border p-2 text-left transition-colors {current?.value === finish.value ? 'border-gray-800 ring-1 ring-gray-800' : 'border-gray-200 hover:border-gray-400'}">
            <span class="h-7 w-7 shrink-0 rounded-full border border-black/10" style:background={finish.swatch}></span>
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium text-gray-800">{finish.value}</span>
              <span class="block text-xs text-gray-500 tabular-nums">{formatPrice(finish.price)}</span>
            </span>
          </button>
        {/each}
      </div>
      {#if sameModel.length > 1}
        <p class="text-xs text-gray-500">{$t('productFinish.inPlan')} {inPlan.map(([f, n]) => `${f} ${n}`).join(' · ')}</p>
      {/if}
    {/if}
  </section>
{/if}
