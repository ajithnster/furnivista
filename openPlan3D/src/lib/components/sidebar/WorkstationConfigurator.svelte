<script lang="ts">
  /** A standard build's parameters (Phase 6): the product family it is configured in, a preset or custom
   *  dimensions (tabletop width and depth per seat, work-surface and divider heights, in mm), the pedestal's
   *  side, the component used for each kind of part, and what is wrong with the configuration or worth knowing:
   *  errors apart from warnings, each with what to do. Nothing is changed for the person: every fix is a button. */
  import { t, type TranslationKey } from '$lib/i18n';
  import type { WorkstationBuild } from '$lib/models/types';
  import { PARTS, PIECES, kindPart, type PartKind, type WorkstationConfig } from '$lib/workstation/workstationBom';
  import { formatRupees } from '$lib/workstation/workstationItem';
  import { assemblyToFree } from '$lib/workstation/workstationGeometry';
  import type { IssueCode } from '$lib/workstation/workstationAssembly';
  import { buildIssues, componentsFor } from '$lib/workstation/workstationConfigCheck';
  import { issueText } from '$lib/workstation/assemblyText';
  import { catalogVersion, productFamilies } from '$lib/workstation/workstationCatalog';
  import {
    HARD_LIMITS, STANDARD_DIMS, applyPreset, dimsOf, newConfigId, presetOf, resizeStrategy,
    type ProductFamily, type Range, type WorkstationDims,
  } from '$lib/workstation/workstationParams';

  let { build, onchange }: { build: WorkstationBuild; onchange: (build: WorkstationBuild) => void } = $props();
  const key = (k: string) => k as TranslationKey;

  let c = $derived(build as WorkstationConfig);
  let dims = $derived(dimsOf(c));
  let families = $derived($productFamilies.filter(f => f.status === 'active' || f.id === c.config?.family));
  let family = $derived<ProductFamily | undefined>($productFamilies.find(f => f.id === c.config?.family));
  let preset = $derived(presetOf(dims, family));
  // Everything checked (family ranges, swaps and sizes nothing meets, the parts as an assembly, a saved design the
  // library has moved on from, a changed price): errors stop saving and placing; the rest are for knowing.
  let issues = $derived.by(() => { void $catalogVersion; return buildIssues(c, family); });
  let errors = $derived(issues.filter(i => i.level === 'error').length);

  /** The build with these changes, its configuration record kept (an id from its first change on). */
  function set(changes: Partial<WorkstationConfig>) {
    const config = { ...(c.config ?? { id: newConfigId() }), ...(changes.config ?? {}) };
    onchange({ ...build, ...changes, config } as WorkstationBuild);
  }
  function setDims(next: Partial<WorkstationDims>) {
    const d = { ...dims, ...next }, std = STANDARD_DIMS(c.sides);
    // Only what differs from the standard is kept (a build at the standard size stays one).
    const kept = Object.fromEntries(Object.entries(d).filter(([k, v]) => v !== std[k as keyof WorkstationDims]));
    set({ dims: Object.keys(kept).length ? kept : undefined, config: { ...(c.config ?? { id: newConfigId() }), preset: presetOf(d, family)?.id } });
  }
  type DimKey = 'width' | 'depth' | 'height' | 'screenHeight';
  const FIELDS: [DimKey, keyof WorkstationDims, TranslationKey][] = [
    ['width', 'seatW', 'config.width'], ['depth', 'seatD', 'config.depth'], ['height', 'height', 'config.height'], ['screenHeight', 'screenH', 'config.screenHeight'],
  ];
  const range = (k: DimKey): Range => family?.rules[k] ?? HARD_LIMITS[k];
  const mm = (cm: number) => Math.round(cm * 10);
  function typed(field: keyof WorkstationDims, value: string) {
    const v = Number(value);
    if (!Number.isFinite(v) || v <= 0) return;
    setDims({ [field]: v / 10 } as Partial<WorkstationDims>);
  }
  function chooseFamily(id: string) {
    const f = $productFamilies.find(q => q.id === id);
    if (!f) { set({ config: { ...(c.config ?? { id: newConfigId() }), family: undefined, familyVersion: undefined, preset: undefined } }); return; }
    // The family's components where it names them (shown in the list below; each can be changed back).
    const components = f.rules.components ? { ...(c.components ?? {}), ...f.rules.components } : c.components;
    set({ components, config: { ...(c.config ?? { id: newConfigId() }), family: f.id, familyVersion: f.version, preset: presetOf(dims, f)?.id } });
  }

  // Components: for each kind the build has, those of that kind in the Parts Library (active), the cost sheet's first.
  let kinds = $derived.by(() => {
    void $catalogVersion;
    const present = new Set(c.parts ? [] : assemblyToFree({ ...c, dims: undefined, components: undefined }).map(p => p.kind));
    return [...present].map(kind => {
      const std = kindPart(kind, c.sides);
      const ids = [...new Set(PIECES[kind].map(q => q.part))].filter(id => PARTS[id] && (PARTS[id].status !== 'archived' || id === c.components?.[kind]));
      return { kind, std, ids: [std, ...ids.filter(id => id !== std)], chosen: c.components?.[kind] ?? std };
    }).filter(k => k.ids.length > 1);
  });
  function chooseComponent(kind: PartKind, id: string) {
    const next = { ...(c.components ?? {}) };
    if (id === kindPart(kind, c.sides)) delete next[kind]; else next[kind] = id;
    set({ components: Object.keys(next).length ? next : undefined });
  }
  const strategyKey = (id: string) => key(`config.strategy.${resizeStrategy(id)}`);
  const kindName = (k: string) => $t(key(`workstation.kind.${k}`));
  const partName = (id: string) => PARTS[id]?.name ?? id;

  /** The message for an issue. */
  function message(i: (typeof issues)[number]): string {
    const d = i.data;
    switch (i.code) {
      case 'out-of-range': return $t(d.by ? 'config.issue.outOfRangeFamily' : 'config.issue.outOfRange', { dim: $t(key(`config.${d.dim}`)), value: d.value, min: d.min, max: d.max, family: d.by });
      case 'off-step': return $t('config.issue.offStep', { dim: $t(key(`config.${d.dim}`)), value: d.value, step: d.step, family: d.by });
      case 'sides-not-offered': return $t('config.issue.sides', { family: d.by });
      case 'seats-not-offered': return $t('config.issue.seats', { seats: d.seats, offered: d.offered, family: d.by });
      case 'no-variant': return $t('config.issue.noVariant', { kind: kindName(String(d.kind)), part: partName(String(d.part)), size: d.size, nearest: d.nearest || '—' });
      case 'variant': return $t('config.issue.variant', { kind: kindName(String(d.kind)), from: partName(String(d.from)), to: partName(String(d.to)), size: d.size, count: d.count });
      case 'knee-space': return $t('config.issue.knee', { space: d.space, need: d.need });
      case 'pedestal-clearance': return $t('config.issue.pedestal', { height: d.height, room: d.room });
      case 'screen-too-low': return $t('config.issue.screenLow', { value: d.value });
      case 'family-changed': return $t('config.issue.familyChanged', { family: d.by });
      case 'family-archived': return $t('config.issue.familyArchived', { family: d.by });
      case 'custom': return $t('config.issue.custom', { family: d.by });
      case 'stale': return $t('config.issue.stale');
      case 'repriced': return $t('config.issue.repriced', { was: formatRupees(Number(d.was)), now: formatRupees(Number(d.now)) });
      case 'assembly': {
        const { code, ...rest } = d;
        return issueText($t, { id: '', level: 'error', code: code as IssueCode, data: rest });
      }
    }
  }
  /** What a fix does, where there is one. */
  function fixOf(i: (typeof issues)[number]): { label: string; run: () => void } | null {
    const d = i.data;
    if (i.code === 'out-of-range' || i.code === 'off-step') {
      const field = FIELDS.find(f => f[0] === d.dim)!;
      const r = range(field[0]), v = Number(d.value);
      let to = Math.min(Number(d.max ?? r.max), Math.max(Number(d.min ?? r.min), v));
      if (i.code === 'off-step' && r.step) to = r.min + Math.round((v - r.min) / r.step) * r.step;
      return { label: $t('config.fixSet', { value: to }), run: () => setDims({ [field[1]]: to / 10 } as Partial<WorkstationDims>) };
    }
    if (i.code === 'stale') return { label: $t('config.fixUpdate'), run: () => set({ config: { ...c.config!, snapshot: undefined } }) };
    if (i.code === 'family-changed' && family) return { label: $t('config.fixRecheck'), run: () => set({ config: { ...c.config!, familyVersion: family!.version } }) };
    if (i.code === 'no-variant') {
      // Another component of the kind that does meet the size (made to it, scaled, or a variant of it).
      const other = componentsFor(d.kind as PartKind, { w: Number(d.w), d: Number(d.d), h: Number(d.h) }, String(d.part))[0];
      return other ? { label: $t('config.fixUse', { part: partName(other) }), run: () => chooseComponent(d.kind as PartKind, other) } : null;
    }
    return null;
  }
  let standardSize = $derived(!c.dims || Object.keys(c.dims).length === 0);
</script>

<div class="wcfg" role="group" aria-labelledby="wcfg-title">
  <div class="wcfg-head">
    <span id="wcfg-title" class="wcfg-title">{$t('config.title')}</span>
    <span class="wcfg-badge" class:wcfg-custom={!preset && !standardSize} data-testid="config-badge">
      {preset ? $t('config.badgePreset', { name: preset.name }) : standardSize ? $t('config.badgeStandard') : $t('config.badgeCustom')}
    </span>
  </div>

  {#if families.length}
    <label class="wcfg-field">
      <span class="wcfg-label">{$t('config.family')}</span>
      <select id="wcfg-family" value={c.config?.family ?? ''} onchange={(e) => chooseFamily((e.target as HTMLSelectElement).value)}>
        <option value="">{$t('config.noFamily')}</option>
        {#each families as f (f.id)}<option value={f.id}>{f.name}{f.status === 'archived' ? ` (${$t('config.archived')})` : ''}</option>{/each}
      </select>
    </label>
  {/if}

  {#if family?.rules.presets?.length}
    <div class="wcfg-presets" role="radiogroup" aria-label={$t('config.presets')}>
      {#each family.rules.presets as p (p.id)}
        <button type="button" role="radio" class="wcfg-preset" aria-checked={preset?.id === p.id} class:wcfg-on={preset?.id === p.id}
          onclick={() => setDims(applyPreset(dims, p))}>{p.name}</button>
      {/each}
      <span class="wcfg-preset wcfg-preset-custom" class:wcfg-on={!preset} aria-hidden="true">{$t('config.custom')}</span>
    </div>
  {/if}

  <div class="wcfg-dims">
    {#each FIELDS as [k, field, label] (k)}
      {@const r = range(k)}
      <label class="wcfg-dim">
        <span class="wcfg-label">{$t(label)}</span>
        <input id={`wcfg-${k}`} type="number" inputmode="numeric" min={r.min} max={r.max} step={r.step ?? 10} value={mm(dims[field] as number)}
          onchange={(e) => typed(field, (e.target as HTMLInputElement).value)} />
        <span class="wcfg-range">{r.min}–{r.max} mm</span>
      </label>
    {/each}
  </div>

  {#if build.pedestal}
    <div class="wcfg-row" role="radiogroup" aria-label={$t('config.pedestalSide')}>
      <span class="wcfg-label">{$t('config.pedestalSide')}</span>
      {#each [['right', 'config.right'], ['left', 'config.left']] as const as [side, label]}
        <button type="button" role="radio" class="wcfg-seg" aria-checked={dims.pedestal === side} class:wcfg-on={dims.pedestal === side}
          onclick={() => setDims({ pedestal: side })}>{$t(label)}</button>
      {/each}
    </div>
  {/if}

  {#if kinds.length}
    <div class="wcfg-comps">
      <span class="wcfg-label">{$t('config.components')}</span>
      {#each kinds as k (k.kind)}
        <label class="wcfg-comp">
          <span>{kindName(k.kind)}</span>
          <select aria-label={kindName(k.kind)} value={k.chosen} onchange={(e) => chooseComponent(k.kind, (e.target as HTMLSelectElement).value)}>
            {#each k.ids as id (id)}<option value={id}>{partName(id)}{id === k.std ? ` · ${$t('config.sheet')}` : ''} · {$t(strategyKey(id))}</option>{/each}
          </select>
        </label>
      {/each}
    </div>
  {/if}

  {#if issues.length}
    <ul class="wcfg-issues" aria-label={$t('config.checks')} data-errors={errors}>
      {#each issues as i, n (n)}
        {@const fix = fixOf(i)}
        <li class="wcfg-issue wcfg-{i.level}" role={i.level === 'error' ? 'alert' : undefined}>
          <span class="wcfg-level">{$t(i.level === 'error' ? 'config.error' : i.level === 'warn' ? 'config.warning' : 'config.note')}</span>
          <span>{message(i)}</span>
          {#if fix}<button type="button" class="wcfg-fix" onclick={fix.run}>{fix.label}</button>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if !standardSize || c.components}
    <button type="button" class="wcfg-reset" onclick={() => set({ dims: undefined, components: undefined, config: { ...(c.config ?? { id: newConfigId() }), preset: undefined } })}>{$t('config.reset')}</button>
  {/if}
</div>

<style>
  .wcfg { display: flex; flex-direction: column; gap: 0.5rem; font-size: 0.75rem; color: var(--rw-charcoal, #252925); }
  .wcfg-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  .wcfg-title, .wcfg-label { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wcfg-badge { font-size: 0.68rem; padding: 0.1rem 0.45rem; border-radius: 999px; background: #e7efe4; color: #2f5a2a; white-space: nowrap; }
  .wcfg-badge.wcfg-custom { background: #f6ecd9; color: #7a5410; }
  .wcfg-field, .wcfg-dim, .wcfg-comp { display: flex; flex-direction: column; gap: 0.15rem; }
  select, input { font: inherit; padding: 0.3rem 0.4rem; border: 1px solid var(--rw-line, #d8d3c8); border-radius: 0.35rem; background: #fff; min-width: 0; }
  .wcfg-presets, .wcfg-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; }
  .wcfg-preset, .wcfg-seg { padding: 0.25rem 0.55rem; border: 1px solid var(--rw-line, #d8d3c8); border-radius: 0.35rem; background: #fff; cursor: pointer; font: inherit; }
  .wcfg-preset-custom { cursor: default; color: var(--rw-muted, #6e6a60); border-style: dashed; }
  .wcfg-on { border-color: var(--rw-accent, #2f6f4f); background: #eef5f0; color: var(--rw-accent, #2f6f4f); font-weight: 600; }
  .wcfg-dims { display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem; }
  .wcfg-range { font-size: 0.65rem; color: var(--rw-muted, #6e6a60); }
  .wcfg-comps { display: flex; flex-direction: column; gap: 0.3rem; }
  .wcfg-comp { flex-direction: row; align-items: center; justify-content: space-between; gap: 0.4rem; }
  .wcfg-comp > span { flex: none; }
  .wcfg-comp select { flex: 1; max-width: 70%; }
  .wcfg-issues { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.3rem; }
  .wcfg-issue { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.3rem; padding: 0.35rem 0.45rem; border-radius: 0.35rem; border-left: 3px solid; line-height: 1.35; }
  .wcfg-error { background: #fbeceb; border-color: #c2412d; }
  .wcfg-warn { background: #fbf4e4; border-color: #c08a1e; }
  .wcfg-info { background: #eef3f7; border-color: #5b7d99; }
  .wcfg-level { font-weight: 700; font-size: 0.66rem; text-transform: uppercase; letter-spacing: 0.06em; }
  .wcfg-fix, .wcfg-reset { font: inherit; font-size: 0.7rem; padding: 0.15rem 0.45rem; border: 1px solid currentColor; border-radius: 0.3rem; background: #fff; cursor: pointer; }
  .wcfg-reset { align-self: flex-start; }
</style>
