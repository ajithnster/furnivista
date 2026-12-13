<script lang="ts">
  /** A B1 workstation's build: sides, seats and options, with its price and parts. Used for the next one
   *  to place (Build panel) and for the selected one (Properties). */
  import { t } from '$lib/i18n';
  import type { WorkstationBuild } from '$lib/models/types';
  import { catalogVersion } from '$lib/workstation/workstationCatalog';
  import { PARTS, clusterPartLines, pedestalCosting, pedestalCount } from '$lib/workstation/workstationBom';
  import { SEAT_CHOICES, clusterCosting, formatRupees, workstationSize } from '$lib/workstation/workstationItem';

  let { build, onchange, compact = false }: { build: WorkstationBuild; onchange: (build: WorkstationBuild) => void; compact?: boolean } = $props();
  /** Assembled part by part: its parts are chosen in the designer, not by these options. */
  let assembled = $derived(!!build.assembly || !!build.parts);
  /** Laid out freely: its sides and seats follow from the parts, set in the designer. */
  let free = $derived(!!build.parts);

  const set = (changes: Partial<WorkstationBuild>) => {
    const next = { ...build, ...changes };
    // Switching sides keeps about the same run: 4 double ↔ 2 single seats along it.
    if (changes.sides && changes.sides !== build.sides) {
      const want = changes.sides === 'double' ? build.seats * 2 : Math.max(1, build.seats / 2);
      const choices = SEAT_CHOICES[changes.sides];
      next.seats = choices.reduce((best, n) => Math.abs(n - want) < Math.abs(best - want) ? n : best, choices[0]);
    }
    onchange(next);
  };

  // Prices follow the parts database once it is loaded.
  let costing = $derived.by(() => { void $catalogVersion; return clusterCosting(build); });
  let size = $derived(workstationSize(build));
  let parts = $derived.by(() => {
    void $catalogVersion;
    return clusterPartLines(build).map(l => ({ name: l.part.name, size: l.part.size, qty: l.qty, priced: l.price !== undefined, stretched: l.key.includes('@') }));
  });
  let pedestal = $derived(pedestalCosting({ cushionTop: false }));
  const options = [['pedestal', 'workstation.pedestal'], ['wireTray', 'workstation.wireTray'], ['flipbox', 'workstation.flipbox'], ['namePlate', 'workstation.namePlate']] as const;
</script>

<div class="ws">
  {#if free}
  <p class="ws-muted">{$t('workstation.freeSummary', { seats: build.seats, sides: $t(build.sides === 'double' ? 'workstation.double' : 'workstation.single').toLowerCase() })}</p>
  {:else}
  <div class="ws-row" role="radiogroup" aria-label={$t('workstation.sides')}>
    {#each [['double', 'workstation.double'], ['single', 'workstation.single']] as const as [sides, label]}
      <button type="button" role="radio" aria-checked={build.sides === sides} class="ws-seg" class:ws-on={build.sides === sides}
        onclick={() => set({ sides })}>{$t(label)}</button>
    {/each}
  </div>

  <div>
    <span class="ws-label">{$t('workstation.seats')}</span>
    <div class="ws-seats" role="radiogroup" aria-label={$t('workstation.seats')}>
      {#each SEAT_CHOICES[build.sides] as n}
        <button type="button" role="radio" aria-checked={build.seats === n} class="ws-seat" class:ws-on={build.seats === n}
          onclick={() => set({ seats: n })}>{n}</button>
      {/each}
    </div>
  </div>
  {/if}

  {#if !assembled}
  <div>
    <span class="ws-label">{$t('workstation.privacy')}</span>
    <div class="ws-row" role="radiogroup" aria-label={$t('workstation.privacy')}>
      {#each [['glass', 'workstation.glass'], ['fabric', 'workstation.fabric']] as const as [privacy, label]}
        <button type="button" role="radio" aria-checked={build.privacy === privacy} class="ws-seg" class:ws-on={build.privacy === privacy}
          onclick={() => set({ privacy })}>{$t(label)}</button>
      {/each}
    </div>
  </div>

  <div class="ws-options">
    {#each options as [key, label]}
      <label class="ws-check"><input type="checkbox" checked={build[key]} onchange={(e) => set({ [key]: (e.target as HTMLInputElement).checked })} /> {$t(label)}</label>
    {/each}
  </div>
  {/if}

  <div class="ws-price">
    <div class="ws-price-main"><span>{$t('workstation.price')}</span><strong>{formatRupees(costing.price)}</strong></div>
    <div class="ws-muted">{$t('workstation.size', { width: Math.round(size.width), depth: Math.round(size.depth) })} · {$t('workstation.cost', { cost: formatRupees(costing.cost) })}</div>
    {#if pedestalCount(build)}
      <div class="ws-muted">{$t('workstation.pedestals', { count: pedestalCount(build), price: formatRupees(pedestal.price * pedestalCount(build)) })}</div>
    {/if}
    {#if costing.uncosted.length}
      <div class="ws-warn">{$t('workstation.uncosted', { parts: costing.uncosted.map(id => PARTS[id]?.name ?? id).join(', ') })}</div>
    {/if}
  </div>

  {#if !compact}
    <details class="ws-parts">
      <summary>{$t('workstation.parts', { count: parts.reduce((n, p) => n + p.qty, 0) })}</summary>
      <ul>
        {#each parts as part}
          <li class:ws-muted={!part.priced}><span>{part.name}{part.size ? ` · ${part.size}` : ''}{part.stretched ? ` (${$t('workstation.stretched')})` : ''}</span><span>× {part.qty}</span></li>
        {/each}
      </ul>
    </details>
  {/if}
</div>

<style>
  .ws { display: flex; flex-direction: column; gap: 0.625rem; font-size: 0.8125rem; color: var(--rw-charcoal, #252925); }
  .ws-label { display: block; margin-bottom: 0.25rem; font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .ws-row { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 10px; background: var(--rw-ivory-deep, #efeadf); }
  .ws-seg { height: 2rem; border-radius: 8px; font-weight: 500; color: var(--rw-muted, #6e6a60); }
  .ws-seats { display: flex; flex-wrap: wrap; gap: 4px; }
  .ws-seat { min-width: 2rem; height: 2rem; padding: 0 0.4rem; border-radius: 8px; border: 1px solid var(--rw-line, #e2dccf); background: var(--rw-surface, #fbf9f5); font-weight: 500; }
  .ws-on { background: var(--rw-charcoal, #252925) !important; border-color: var(--rw-charcoal, #252925); color: #fff !important; }
  .ws-options { display: grid; grid-template-columns: 1fr 1fr; gap: 0.25rem 0.5rem; }
  .ws-check { display: flex; align-items: center; gap: 0.375rem; cursor: pointer; }
  .ws-check input { accent-color: var(--rw-olive, #657c3e); }
  .ws-price { padding: 0.5rem 0.625rem; border-radius: 10px; background: var(--rw-olive-soft, #eef0e4); }
  .ws-price-main { display: flex; justify-content: space-between; align-items: baseline; font-size: 0.875rem; }
  .ws-price-main strong { font-size: 1rem; }
  .ws-muted { color: var(--rw-muted, #6e6a60); font-size: 0.75rem; }
  .ws-warn { margin-top: 0.125rem; color: #92400e; font-size: 0.7rem; }
  .ws-parts summary { cursor: pointer; font-weight: 500; }
  .ws-parts ul { margin-top: 0.375rem; display: flex; flex-direction: column; gap: 0.125rem; }
  .ws-parts li { display: flex; justify-content: space-between; gap: 0.5rem; font-size: 0.75rem; }
</style>
