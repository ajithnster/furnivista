<script lang="ts">
  /** A workstation's finishes, part by part: top, privacy screen, panels, frame, pedestals; each part's
   *  finishes grouped by kind (wood, plain, metallic…). */
  import { t, type TranslationKey } from '$lib/i18n';
  import type { WorkstationBuild } from '$lib/models/types';
  import { WORKSTATION_PARTS, partPalette, workstationColors, type FinishGroup, type WorkstationPart } from '$lib/workstation/workstationItem';

  let { build, partColors, onpick, onreset }: { build: WorkstationBuild; partColors?: Record<string, string>; onpick: (part: WorkstationPart, color: string) => void;
    /** Back to the default finish (Phase 6): a component with its own 3D model shows the model's own finish again. */
    onreset?: (part: WorkstationPart) => void } = $props();

  let colors = $derived(workstationColors(build, partColors));
  const label: Record<WorkstationPart, TranslationKey> = {
    top: 'workstation.partTop', screen: 'workstation.partScreen', panel: 'workstation.partPanel', frame: 'workstation.partFrame', pedestal: 'workstation.partPedestal',
  };
  const groupName: Record<FinishGroup, TranslationKey> = {
    wood: 'workstation.finishWood', solid: 'workstation.finishSolid', metal: 'workstation.finishMetal', chrome: 'workstation.finishMetal',
    glass: 'workstation.finishGlass', fabric: 'workstation.finishFabric',
  };
  /** A part's finishes by kind, in the palette's order; chrome goes with the metallic ones. */
  const grouped = (palette: [string, TranslationKey, FinishGroup][]) => {
    const out: { key: TranslationKey; items: [string, TranslationKey, FinishGroup][] }[] = [];
    for (const f of palette) {
      const key = groupName[f[2]], g = out.find(x => x.key === key);
      if (g) g.items.push(f); else out.push({ key, items: [f] });
    }
    return out;
  };
  let parts = $derived(WORKSTATION_PARTS.filter(p => p !== 'pedestal' || build.pedestal));
</script>

<div class="wcol" role="group" aria-label={$t('workstation.colours')}>
  <span class="wcol-title">{$t('workstation.colours')}</span>
  {#each parts as part (part)}
    {@const palette = partPalette(part, build)}
    {@const current = palette.find(([v]) => v === colors[part])}
    <div class="wcol-row">
      <span class="wcol-name">{$t(label[part])}{#if current}<span class="wcol-value"> · {$t(current[1])}</span>{/if}
        {#if onreset && partColors?.[part]}<button type="button" class="wcol-reset" onclick={() => onreset(part)} aria-label={$t('config.finishDefaultFor', { part: $t(label[part]) })}>{$t('config.finishDefault')}</button>{/if}</span>
      {#each grouped(palette) as group (group.key)}
        <div class="wcol-group">
          <span class="wcol-kind">{$t(group.key)}</span>
          <div class="wcol-swatches">
            {#each group.items as [value, name, kind] (value)}
              <button type="button" class="wcol-swatch wcol-{kind}" class:wcol-on={colors[part] === value} style:--sw={value}
                title={$t(name)} aria-label={`${$t(label[part])}: ${$t(name)}`} aria-pressed={colors[part] === value}
                onclick={() => onpick(part, value)}></button>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {/each}
</div>

<style>
  .wcol { display: flex; flex-direction: column; gap: 0.4rem; font-size: 0.75rem; color: var(--rw-charcoal, #252925); }
  .wcol-title { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wcol-row { display: flex; flex-direction: column; gap: 0.2rem; }
  .wcol-name { font-weight: 500; }
  .wcol-value { font-weight: 400; color: var(--rw-muted, #6e6a60); }
  .wcol-reset { margin-left: 0.4rem; font-size: 0.66rem; text-decoration: underline; color: var(--rw-muted, #6e6a60); }
  .wcol-group { display: flex; align-items: center; gap: 0.5rem; }
  .wcol-kind { width: 3.6rem; flex: none; font-size: 0.68rem; color: var(--rw-muted, #6e6a60); }
  .wcol-swatches { display: flex; flex-wrap: wrap; gap: 5px; }
  .wcol-swatch { width: 1.5rem; height: 1.5rem; border-radius: 999px; border: 1px solid rgb(0 0 0 / 0.15); background: var(--sw); }
  /* Wood shows its grain; metal and chrome their sheen. */
  .wcol-wood { background: repeating-linear-gradient(100deg, rgb(0 0 0 / 0.13) 0 1px, transparent 1px 4px), repeating-linear-gradient(95deg, rgb(255 255 255 / 0.10) 0 2px, transparent 2px 7px), var(--sw); }
  .wcol-metal { background: linear-gradient(135deg, rgb(255 255 255 / 0.45), transparent 45%, rgb(0 0 0 / 0.18)), var(--sw); }
  .wcol-chrome { background: linear-gradient(135deg, #ffffff 0%, #c4c9ce 30%, #7d848b 52%, #e9ecef 70%, #9aa1a8 100%); }
  .wcol-swatch:hover { transform: scale(1.08); }
  .wcol-on { outline: 2px solid var(--rw-charcoal, #252925); outline-offset: 2px; }
</style>
