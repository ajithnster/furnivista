<script lang="ts">
  /** Saved workstation configurations side by side (Phase 6): dimensions, components, finishes, positions,
   *  quantities and price, the rows where they differ marked. Up to four at once, the design open in the
   *  designer among them if wanted. Read-only: it changes nothing. */
  import { t, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import type { WorkstationBuild } from '$lib/models/types';
  import { PARTS, clusterCosting, clusterPartLines, type PartKind, type WorkstationConfig } from '$lib/workstation/workstationBom';
  import { freePartsOf } from '$lib/workstation/workstationGeometry';
  import { finishSummary, formatRupees, workstationSize, workstationSpec } from '$lib/workstation/workstationItem';
  import { workstationProducts } from '$lib/workstation/workstationLibrary';
  import { catalogVersion, productFamilies } from '$lib/workstation/workstationCatalog';
  import { dimsOf, presetOf } from '$lib/workstation/workstationParams';

  let { draft, draftColors = {}, onclose }: { draft?: WorkstationBuild; draftColors?: Record<string, string>; onclose: () => void } = $props();
  const key = (k: string) => k as TranslationKey;

  type Entry = { id: string; name: string; build: WorkstationConfig; partColors: Record<string, string> };
  let entries = $derived<Entry[]>([
    ...(draft ? [{ id: 'draft', name: $t('compare.current'), build: draft as WorkstationConfig, partColors: draftColors }] : []),
    ...$workstationProducts.map(p => ({ id: p.id, name: p.build.name, build: p.build as WorkstationConfig, partColors: p.partColors })),
  ]);
  let picked = $state<string[]>([]);
  // The first three to start with (once: unticking all of them leaves none).
  let started = false;
  $effect(() => { if (!started && entries.length) { started = true; picked = entries.slice(0, 3).map(e => e.id); } });
  const toggle = (id: string) => {
    picked = picked.includes(id) ? picked.filter(x => x !== id) : picked.length >= 4 ? picked : [...picked, id];
  };
  let shown = $derived(entries.filter(e => picked.includes(e.id)));

  const mm = (cm: number) => Math.round(cm * 10);
  type Row = { label: string; values: string[]; group?: string };
  let rows = $derived.by((): Row[] => {
    void $catalogVersion;
    const out: Row[] = [];
    const row = (label: string, f: (e: Entry) => string, group?: string) => out.push({ label, values: shown.map(f), group });
    const fam = (e: Entry) => $productFamilies.find(f => f.id === e.build.config?.family);
    row($t('compare.spec'), e => workstationSpec(e.build));
    row($t('config.family'), e => fam(e)?.name ?? '—');
    row($t('compare.configuration'), e => {
      if (e.build.parts) return $t('compare.layout');
      const p = presetOf(dimsOf(e.build), fam(e));
      return p ? p.name : e.build.dims ? $t('config.custom') : $t('config.badgeStandard');
    });
    row($t('config.use'), e => e.build.config?.use === 'customer' ? `${$t('config.useCustomer')}${e.build.config.customer ? ` · ${e.build.config.customer}` : ''}` : $t('config.useStandard'));
    const group = $t('compare.dimensions');
    row($t('compare.overall'), e => { const s = workstationSize(e.build); return `${mm(s.width)} × ${mm(s.depth)} × ${mm(s.height)} mm`; }, group);
    row($t('config.width'), e => e.build.parts ? '—' : `${mm(dimsOf(e.build).seatW)} mm`, group);
    row($t('config.depth'), e => e.build.parts ? '—' : `${mm(dimsOf(e.build).seatD)} mm`, group);
    row($t('config.height'), e => e.build.parts ? '—' : `${mm(dimsOf(e.build).height)} mm`, group);
    row($t('config.screenHeight'), e => e.build.parts ? '—' : `${mm(dimsOf(e.build).screenH)} mm`, group);
    row($t('config.pedestalSide'), e => !e.build.pedestal ? '—' : e.build.parts ? '—' : $t(dimsOf(e.build).pedestal === 'left' ? 'config.left' : 'config.right'), group);
    // Components: what each kind of part is, from the parts it is drawn with.
    const kinds = new Set<PartKind>();
    const partsOf = new Map(shown.map(e => [e.id, freePartsOf(e.build)]));
    for (const l of partsOf.values()) for (const p of l) kinds.add(p.kind);
    const cgroup = $t('config.components');
    for (const kind of kinds) row($t(key(`workstation.kind.${kind}`)), e => {
      const list = partsOf.get(e.id)!.filter(p => p.kind === kind);
      if (!list.length) return '—';
      const names = new Map<string, number>();
      for (const p of list) {
        const n = `${(p.partId && PARTS[p.partId]?.name) || $t(key(`workstation.kind.${kind}`))} ${mm(p.w)} × ${mm(p.d)} × ${mm(p.h)}`;
        names.set(n, (names.get(n) ?? 0) + 1);
      }
      return [...names].map(([n, q]) => `${q} × ${n}`).join('; ');
    }, cgroup);
    row($t('workstation.colours'), e => finishSummary(e.build, e.partColors, $t));
    // Positions: where the pedestals and screens are (their places on the plan, mm from the centre).
    row($t('compare.positions'), e => {
      const l = partsOf.get(e.id)!.filter(p => p.kind === 'pedestal' || p.kind === 'glass' || p.kind === 'fabric');
      return l.length ? l.map(p => `${$t(key(`workstation.kind.${p.kind}`))} (${mm(p.x)}, ${mm(p.y)})`).join('; ') : '—';
    });
    row($t('compare.quantities'), e => clusterPartLines(e.build).map(l => `${l.qty} × ${l.part.name}${l.key.includes('@') ? ` ${l.part.size}` : ''}`).join('; '));
    const pgroup = $t('compare.price');
    row($t('compare.cost'), e => formatRupees(clusterCosting(e.build).cost), pgroup);
    row($t('workstation.price'), e => formatRupees(clusterCosting(e.build).price), pgroup);
    return out;
  });
  const differs = (r: Row) => new Set(r.values).size > 1;
  let onlyDiff = $state(false);
</script>

<dialog use:modalDialog class="wcmp" aria-labelledby="wcmp-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <div class="wcmp-head">
    <h2 id="wcmp-title">{$t('compare.title')}</h2>
    <button type="button" class="wcmp-close" onclick={onclose} aria-label={$t('compare.close')}>×</button>
  </div>
  <fieldset class="wcmp-pick">
    <legend>{$t('compare.pick')}</legend>
    {#each entries as e (e.id)}
      <label><input type="checkbox" checked={picked.includes(e.id)} disabled={!picked.includes(e.id) && picked.length >= 4} onchange={() => toggle(e.id)} /> {e.name}</label>
    {/each}
  </fieldset>
  <label class="wcmp-only"><input type="checkbox" bind:checked={onlyDiff} /> {$t('compare.onlyDifferences')}</label>
  {#if shown.length < 2}
    <p class="wcmp-note">{$t('compare.pickTwo')}</p>
  {:else}
    <div class="wcmp-scroll">
      <table class="wcmp-table">
        <thead><tr><th scope="col"></th>{#each shown as e (e.id)}<th scope="col">{e.name}</th>{/each}</tr></thead>
        <tbody>
          {#each rows as r, i (i)}
            {#if !onlyDiff || differs(r)}
              {#if r.group && r.group !== rows[i - 1]?.group}<tr class="wcmp-group"><th colspan={shown.length + 1} scope="colgroup">{r.group}</th></tr>{/if}
              <tr class:wcmp-diff={differs(r)}>
                <th scope="row">{r.label}</th>
                {#each r.values as v, j (j)}<td>{v}</td>{/each}
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</dialog>

<style>
  .wcmp { width: min(1100px, 96vw); max-height: 92vh; padding: 1rem 1.25rem; border: none; border-radius: 14px; box-shadow: 0 20px 60px rgb(0 0 0 / 0.3); font-size: 0.8rem; color: var(--rw-charcoal, #252925); }
  .wcmp::backdrop { background: rgb(20 22 20 / 0.45); }
  .wcmp-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
  .wcmp-head h2 { font-size: 1.05rem; font-weight: 600; }
  .wcmp-close { font-size: 1.4rem; line-height: 1; padding: 0 0.4rem; }
  .wcmp-pick { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 10px; padding: 0.4rem 0.7rem 0.6rem; }
  .wcmp-pick legend { font-size: 0.7rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: var(--rw-muted, #6e6a60); padding: 0 0.3rem; }
  .wcmp-pick label, .wcmp-only { display: flex; align-items: center; gap: 0.3rem; cursor: pointer; }
  .wcmp-only { margin: 0.5rem 0; }
  .wcmp-note { color: var(--rw-muted, #6e6a60); }
  .wcmp-scroll { overflow: auto; max-height: 62vh; border: 1px solid var(--rw-line, #e2dccf); border-radius: 10px; }
  .wcmp-table { border-collapse: collapse; width: 100%; }
  .wcmp-table th, .wcmp-table td { padding: 0.4rem 0.6rem; border-bottom: 1px solid #efebe2; text-align: left; vertical-align: top; }
  .wcmp-table thead th { position: sticky; top: 0; background: #f7f4ee; font-weight: 600; }
  .wcmp-table tbody th { width: 11rem; font-weight: 500; color: var(--rw-muted, #6e6a60); }
  .wcmp-group th { background: #fbfaf6; font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--rw-muted, #6e6a60); }
  .wcmp-diff td { background: #fff7e3; }
</style>
