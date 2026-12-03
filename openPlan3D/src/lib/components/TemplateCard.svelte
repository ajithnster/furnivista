<script lang="ts">
  import type { Project } from '$lib/models/types';
  import { planPreview } from '$lib/utils/planPreview';

  /** A template (or layout) to start a plan from: its floor plan drawn from its own data, name, area
   *  pill and description. `selected` marks the one open or being opened (olive border and check).
   *  `stacked` puts the preview above the text, for narrow panels. */
  let { name, description, area, create, selected = false, stacked = false, busy = false, onclick }: {
    name: string; description: string; area: string; create: () => Project;
    selected?: boolean; stacked?: boolean; busy?: boolean; onclick: () => void;
  } = $props();

  let preview = $state<string | null>(null);
  let element = $state<HTMLButtonElement>();
  // Drawn when the card first scrolls into view (a large office plan takes a moment).
  $effect(() => {
    if (!element) return;
    const key = name, make = create;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      requestAnimationFrame(() => { try { preview = planPreview(key, make); } catch { preview = null; } });
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
</script>

<button bind:this={element} type="button" {onclick} disabled={busy} aria-pressed={selected}
  class="tpl-card group relative w-full text-left rounded-[14px] border bg-white transition-[border-color,box-shadow,transform] duration-200
         {selected ? 'border-blue-500 ring-1 ring-blue-500' : 'border-gray-200 hover:border-gray-300 hover:shadow-[0_8px_24px_-14px_rgba(37,41,37,0.35)]'}
         focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-70
         {stacked ? 'flex flex-col p-2.5 gap-2.5' : 'flex flex-col sm:flex-row sm:items-stretch p-3 gap-3 sm:gap-4'}">
  <span class="block shrink-0 overflow-hidden rounded-[10px] bg-gray-50 border border-gray-100
               {stacked ? 'w-full aspect-[16/10]' : 'w-full aspect-[16/10] sm:w-44 sm:aspect-auto sm:h-auto sm:min-h-[7.5rem]'}">
    {#if preview}
      <img src={preview} alt="" class="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.03]" />
    {:else}
      <span class="block h-full w-full animate-pulse bg-gray-100"></span>
    {/if}
  </span>
  <span class="flex min-w-0 flex-1 flex-col gap-1.5 {stacked ? 'px-1 pb-1' : 'py-1 pr-1'}">
    <span class="flex items-start justify-between gap-3">
      <span class="font-semibold leading-snug text-gray-900 {stacked ? 'text-[15px]' : 'text-[17px]'}">{name}</span>
      <span class="shrink-0 rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700 {selected ? 'mr-6' : ''}">{area}</span>
    </span>
    <span class="text-[13px] leading-relaxed text-gray-600">{description}</span>
  </span>
  {#if selected}
    <span class="absolute -top-2.5 -right-2.5 grid h-7 w-7 place-items-center rounded-full bg-blue-500 text-white shadow" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>
    </span>
  {/if}
</button>
