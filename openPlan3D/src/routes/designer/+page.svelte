<script lang="ts">
  /** The workstation designer on its own (Workplace plan): build and save finished workstation products
   *  without opening a plan. Saved products are then placed from any plan's 2 Products stage. ?product=<id> opens a
   *  saved product for editing (from the Configurations page). */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { t } from '$lib/i18n';
  import WorkstationDesigner from '$lib/components/sidebar/WorkstationDesigner.svelte';
  import { workstationProducts, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import { catalogEndpoint, loadCatalog } from '$lib/workstation/workstationCatalog';

  let ready = $state(false);
  let product = $state<WorkstationProduct | undefined>(undefined);
  onMount(async () => {
    const id = page.url.searchParams.get('product');
    if (id && catalogEndpoint()) await loadCatalog();
    product = id ? $workstationProducts.find(p => p.id === id) : undefined;
    ready = true;
  });
</script>

<svelte:head><title>{$t('workstation.designer')}</title></svelte:head>

<div class="designer-page">
  {#if ready}<WorkstationDesigner standalone editProduct={product} onclose={() => goto(`${base}/`)} />{/if}
</div>

<style>
  .designer-page { min-height: 100vh; background: #e8e4da; }
</style>
