<script lang="ts">
  /** The workstation designer on its own (Workplace plan): build and save finished workstation products
   *  without opening a plan. Saved products are then placed from any plan's 2 Products stage. */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n';
  import WorkstationDesigner from '$lib/components/sidebar/WorkstationDesigner.svelte';

  let ready = $state(false);
  onMount(() => { ready = true; });
</script>

<svelte:head><title>{$t('workstation.designer')}</title></svelte:head>

<div class="designer-page">
  {#if ready}<WorkstationDesigner standalone onclose={() => goto(`${base}/`)} />{/if}
</div>

<style>
  .designer-page { min-height: 100vh; background: #e8e4da; }
</style>
