<script lang="ts">
  /** Workplace plan, Layout stage: opens the workstation designer (a finished workstation product is built
   *  there, on a plain backdrop, away from the layout); downloads what the plan's workstations need. */
  import { t } from '$lib/i18n';
  import { currentProject, workstationDraft } from '$lib/stores/project';
  import { clusterCosting, downloadRequirements, formatRupees, workstationLabel, workstationOrders, workstationSpec } from '$lib/workstation/workstationItem';
  import { workstationProducts } from '$lib/workstation/workstationLibrary';
  import WorkstationDesigner from './WorkstationDesigner.svelte';

  let designing = $state(false);
  let count = $derived(workstationOrders($currentProject).reduce((n, o) => n + o.qty, 0));
</script>

<section class="wsc" aria-labelledby="wsc-title">
  <span id="wsc-title" class="wsc-title">{$t('workstation.build')}</span>
  <p class="wsc-help">{$t('workstation.buildHelp')}</p>
  <div class="wsc-current">
    <span class="wsc-name">{workstationLabel($workstationDraft)}</span>
    <span class="wsc-spec">{workstationSpec($workstationDraft)} · {formatRupees(clusterCosting($workstationDraft).price)}</span>
  </div>
  <button type="button" class="wsc-place" onclick={() => designing = true}>{$t('workstation.openDesigner')}</button>
  {#if $workstationProducts.length}
    <p class="wsc-help">{$t('workstation.savedCount', { count: $workstationProducts.length })}</p>
  {/if}
  {#if count && $currentProject}
    <button type="button" class="wsc-req" onclick={() => $currentProject && downloadRequirements($currentProject)}
      title={$t('workstation.requirementsHelp', { count })}>⤓ {$t('workstation.requirements', { count })}</button>
  {/if}
</section>

{#if designing}<WorkstationDesigner onclose={() => designing = false} />{/if}

<style>
  .wsc { display: flex; flex-direction: column; gap: 0.625rem; padding: 0.875rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 14px; background: var(--rw-surface, #fbf9f5); }
  .wsc-title { font-size: 0.75rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--rw-charcoal, #252925); }
  .wsc-help { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wsc-current { display: flex; flex-direction: column; padding: 0.5rem 0.625rem; border-radius: 10px; background: var(--rw-ivory-deep, #efeadf); }
  .wsc-name { font-size: 0.8125rem; font-weight: 600; color: var(--rw-charcoal, #252925); }
  .wsc-spec { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wsc-place { height: 2.5rem; border-radius: 10px; background: var(--rw-charcoal, #252925); color: #fff; font-weight: 500; }
  .wsc-place:hover { background: #000; }
  .wsc-req { height: 2.25rem; border-radius: 10px; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.8125rem; font-weight: 500; color: var(--rw-charcoal, #252925); }
  .wsc-req:hover { border-color: var(--rw-olive, #657c3e); color: var(--rw-olive, #657c3e); }
</style>
