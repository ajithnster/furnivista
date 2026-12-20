<script module lang="ts">
  /** Card pictures are drawn one after another (models share one renderer). */
  let queue: Promise<unknown> = Promise.resolve();
</script>

<script lang="ts">
  /** A catalogue product's card picture: its picture, else its model drawn, else an icon. Drawn when the card
   *  first comes into view (models are drawn one at a time). */
  import Icon from '$lib/components/shell/Icon.svelte';
  import { productThumbnail } from '$lib/catalog/furnitureCatalogue';
  import type { CatalogueProduct } from '$lib/catalog/catalogueQuery';

  let { product, size }: { product: CatalogueProduct; size?: number } = $props();
  let src = $state<string | null>(null), done = $state(false), host = $state<HTMLElement>();

  $effect(() => {
    const p = product, el = host;
    if (!el) return;
    let gone = false;
    src = null; done = false;
    const load = () => { queue = queue.then(() => productThumbnail(p, null, size)).then(s => { if (!gone) { src = s; done = true; } }); };
    if (typeof IntersectionObserver === 'undefined') { load(); return () => { gone = true; }; }
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); load(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => { gone = true; io.disconnect(); };
  });
</script>

<span class="ct" bind:this={host} aria-busy={!done}>
  {#if src}<img {src} alt="" loading="lazy" />{:else}<Icon name={done ? 'image' : 'chair'} size={34} />{/if}
</span>

<style>
  .ct { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: #b9b3a4; }
  .ct img { width: 100%; height: 100%; object-fit: contain; }
</style>
