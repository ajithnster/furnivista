<script lang="ts">
  /** A workstation's colours, part by part: top, privacy screen, panels, frame, pedestals. */
  import { t, type TranslationKey } from '$lib/i18n';
  import type { WorkstationBuild } from '$lib/models/types';
  import { WORKSTATION_PARTS, partPalette, workstationColors, type WorkstationPart } from '$lib/workstation/workstationItem';

  let { build, partColors, onpick }: { build: WorkstationBuild; partColors?: Record<string, string>; onpick: (part: WorkstationPart, color: string) => void } = $props();

  let colors = $derived(workstationColors(build, partColors));
  const label: Record<WorkstationPart, TranslationKey> = {
    top: 'workstation.partTop', screen: 'workstation.partScreen', panel: 'workstation.partPanel', frame: 'workstation.partFrame', pedestal: 'workstation.partPedestal',
  };
  let parts = $derived(WORKSTATION_PARTS.filter(p => p !== 'pedestal' || build.pedestal));
</script>

<div class="wcol" role="group" aria-label={$t('workstation.colours')}>
  <span class="wcol-title">{$t('workstation.colours')}</span>
  {#each parts as part (part)}
    {@const palette = partPalette(part, build)}
    {@const current = palette.find(([v]) => v === colors[part])}
    <div class="wcol-row">
      <span class="wcol-name">{$t(label[part])}{#if current}<span class="wcol-value"> · {$t(current[1] as TranslationKey)}</span>{/if}</span>
      <div class="wcol-swatches">
        {#each palette as [value, name] (value)}
          <button type="button" class="wcol-swatch" class:wcol-on={colors[part] === value} style:background={value}
            title={$t(name as TranslationKey)} aria-label={`${$t(label[part])}: ${$t(name as TranslationKey)}`} aria-pressed={colors[part] === value}
            onclick={() => onpick(part, value)}></button>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .wcol { display: flex; flex-direction: column; gap: 0.4rem; font-size: 0.75rem; color: var(--rw-charcoal, #252925); }
  .wcol-title { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wcol-row { display: flex; flex-direction: column; gap: 0.2rem; }
  .wcol-name { font-weight: 500; }
  .wcol-value { font-weight: 400; color: var(--rw-muted, #6e6a60); }
  .wcol-swatches { display: flex; flex-wrap: wrap; gap: 5px; }
  .wcol-swatch { width: 1.5rem; height: 1.5rem; border-radius: 999px; border: 1px solid rgb(0 0 0 / 0.15); }
  .wcol-swatch:hover { transform: scale(1.08); }
  .wcol-on { outline: 2px solid var(--rw-charcoal, #252925); outline-offset: 2px; }
</style>
