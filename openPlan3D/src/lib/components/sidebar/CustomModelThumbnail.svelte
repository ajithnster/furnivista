<script lang="ts">
  /** An imported model's picture for its catalogue card: rendered like the catalogue's (furnitureThumbnails.ts) when the card comes into view. */
  import { untrack } from 'svelte';
  import { currentProject } from '$lib/stores/project';

  let { modelId, sha256, name }: { modelId: string; sha256: string; name: string } = $props();
  let element: HTMLDivElement;
  let src = $state<string | null>(null);

  $effect(() => {
    void sha256;
    if (!element) return;
    src = null;
    let disposed = false;
    const observer = new IntersectionObserver(async entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      const project = untrack(() => $currentProject); if (!project) return;
      try {
        const { generateCustomThumbnail } = await import('$lib/utils/furnitureThumbnails');
        const result = await generateCustomThumbnail(project, modelId);
        if (!disposed) src = result;
      } catch { /* keep the placeholder */ }
    });
    observer.observe(element);
    return () => { disposed = true; observer.disconnect(); };
  });
</script>

<div bind:this={element} class="flex h-full w-full items-center justify-center">
  {#if src}
    <img {src} alt={name} class="max-h-full max-w-full object-contain" />
  {:else}
    <div class="h-8 w-8 rounded-lg bg-gray-200/60"></div>
  {/if}
</div>
