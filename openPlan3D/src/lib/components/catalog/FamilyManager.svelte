<script lang="ts">
  /** Product families (Phase 6): related workstation configurations that share permitted sides and seats,
   *  dimension ranges and steps (mm, as the manufacturer approves them), presets and component choices. Add one,
   *  change it (each change is a new version, so saved designs can say their family changed), archive or restore it.
   *  A family's components are chosen from the Parts Library, never copied into it. */
  import { t, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from '$lib/components/shell/Icon.svelte';
  import '$lib/components/shell/shell.css';
  import { PARTS, PIECES, kindPart, type PartKind, type Sides } from '$lib/workstation/workstationBom';
  import { catalogVersion, productFamilies, saveFamily, setFamilyStatus } from '$lib/workstation/workstationCatalog';
  import type { FamilyRules, Preset, ProductFamily, Range } from '$lib/workstation/workstationParams';

  let { onclose }: { onclose: () => void } = $props();
  const key = (k: string) => k as TranslationKey;

  type RangeForm = { min: string; max: string; step: string };
  type Form = {
    id?: string; version?: number; name: string; description: string; sides: Record<Sides, boolean>; seats: Record<Sides, string>;
    ranges: Record<'width' | 'depth' | 'height' | 'screenHeight', RangeForm>; presets: { id: string; name: string; width: string; depth: string; height: string; screenHeight: string }[];
    components: Partial<Record<PartKind, string>>;
  };
  const RANGES = ['width', 'depth', 'height', 'screenHeight'] as const;
  const KINDS: PartKind[] = ['top', 'endPanel', 'b1Leg', 'midLeg', 'glass', 'fabric', 'modesty', 'wireTray', 'pedestal'];
  const str = (v: number | undefined) => v === undefined ? '' : String(v);
  function formOf(f?: ProductFamily): Form {
    const r = f?.rules ?? {};
    const range = (x?: Range): RangeForm => ({ min: str(x?.min), max: str(x?.max), step: str(x?.step) });
    return {
      id: f?.id, version: f?.version, name: f?.name ?? '', description: f?.description ?? '',
      sides: { double: !r.sides || r.sides.includes('double'), single: !r.sides || r.sides.includes('single') },
      seats: { double: (r.seats?.double ?? []).join(', '), single: (r.seats?.single ?? []).join(', ') },
      ranges: { width: range(r.width), depth: range(r.depth), height: range(r.height), screenHeight: range(r.screenHeight) },
      presets: (r.presets ?? []).map(p => ({ id: p.id, name: p.name, width: str(p.width), depth: str(p.depth), height: str(p.height), screenHeight: str(p.screenHeight) })),
      components: { ...(r.components ?? {}) },
    };
  }
  let selected = $state<string | null>(null);
  let form = $state<Form>(formOf());
  let error = $state(''), status = $state(''), busy = $state(false);
  /** A family to edit, or a new one ('new'). */
  function open(f?: ProductFamily) { selected = f?.id ?? 'new'; form = formOf(f); error = ''; status = ''; }
  // The first family, to start with.
  $effect(() => { if (selected === null && $productFamilies.length) open($productFamilies[0]); });

  const num = (s: string) => s.trim() === '' ? undefined : Number(s);
  function rulesOf(f: Form): FamilyRules {
    const sides = (['double', 'single'] as Sides[]).filter(s => f.sides[s]);
    const seats: Partial<Record<Sides, number[]>> = {};
    for (const s of sides) {
      const list = f.seats[s].split(/[,\s]+/).filter(Boolean).map(Number);
      if (list.length) seats[s] = list;
    }
    const out: FamilyRules = { sides, ...(Object.keys(seats).length ? { seats } : {}) };
    for (const k of RANGES) {
      const r = f.ranges[k];
      if (r.min.trim() || r.max.trim()) out[k] = { min: num(r.min) ?? NaN, max: num(r.max) ?? NaN, ...(num(r.step) ? { step: num(r.step) } : {}) };
    }
    if (f.presets.length) out.presets = f.presets.map((p, i): Preset => ({
      id: p.id || `p${i + 1}`, name: p.name || `${p.width} × ${p.depth}`, width: num(p.width) ?? NaN, depth: num(p.depth) ?? NaN,
      ...(num(p.height) ? { height: num(p.height) } : {}), ...(num(p.screenHeight) ? { screenHeight: num(p.screenHeight) } : {}),
    }));
    const comps = Object.fromEntries(Object.entries(f.components).filter(([, v]) => v));
    if (Object.keys(comps).length) out.components = comps;
    return out;
  }
  async function save(e: Event) {
    e.preventDefault();
    if (busy) return;
    busy = true; error = ''; status = '';
    try {
      const saved = await saveFamily({ id: form.id, version: form.version, name: form.name.trim(), description: form.description.trim(), rules: rulesOf(form) });
      open(saved); status = $t('family.saved', { name: saved.name, version: saved.version });
    } catch (err) { error = err instanceof Error ? err.message : String(err); } finally { busy = false; }
  }
  async function archive(f: ProductFamily) {
    busy = true; error = '';
    try { const s = await setFamilyStatus(f.id, f.status === 'archived' ? 'active' : 'archived'); open(s); }
    catch (err) { error = err instanceof Error ? err.message : String(err); } finally { busy = false; }
  }
  // Components of each kind in the Parts Library.
  let choices = $derived.by(() => {
    void $catalogVersion;
    return Object.fromEntries(KINDS.map(k => [k, [...new Set(PIECES[k].map(q => q.part))].filter(id => PARTS[id] && PARTS[id].status !== 'archived')])) as Record<PartKind, string[]>;
  });
  let current = $derived($productFamilies.find(f => f.id === selected));
</script>

<dialog use:modalDialog class="sh-dialog sh-root fm" aria-labelledby="fm-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <header class="fm-head">
    <div><p class="fm-kicker">{$t('cat.admin')}</p><h2 id="fm-title">{$t('family.title')}</h2></div>
    <button type="button" class="fm-x" onclick={onclose} aria-label={$t('shell.item.close')} title={$t('shell.item.close')}><Icon name="close" size={18} /></button>
  </header>
  <div class="fm-body">
    <nav class="fm-list" aria-label={$t('family.title')}>
      {#each $productFamilies as f (f.id)}
        <button type="button" class="fm-item" class:fm-on={selected === f.id} onclick={() => open(f)}>
          <span class="fm-name">{f.name}</span>
          <span class="fm-meta">{f.status === 'archived' ? $t('config.archived') : $t('family.presetsCount', { count: f.rules.presets?.length ?? 0 })} · v{f.version}</span>
        </button>
      {/each}
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => open()}><Icon name="plus" size={14} />{$t('family.new')}</button>
    </nav>
    <form class="fm-form" onsubmit={save}>
      <p class="fm-help">{$t('family.help')}</p>
      <label><span class="sh-label">{$t('family.name')}</span><input id="fm-name" class="sh-input" bind:value={form.name} maxlength="80" required /></label>
      <label><span class="sh-label">{$t('family.description')}</span><input class="sh-input" bind:value={form.description} maxlength="400" /></label>
      <fieldset class="fm-set">
        <legend class="sh-label">{$t('family.sidesSeats')}</legend>
        {#each [['double', 'workstation.double'], ['single', 'workstation.single']] as const as [s, label]}
          <div class="fm-side">
            <label class="fm-check"><input type="checkbox" bind:checked={form.sides[s]} /> {$t(label)}</label>
            <input class="sh-input" disabled={!form.sides[s]} bind:value={form.seats[s]} placeholder={$t('family.seatsAny')} aria-label={$t('family.seatsFor', { sides: $t(label) })} />
          </div>
        {/each}
      </fieldset>
      <fieldset class="fm-set">
        <legend class="sh-label">{$t('family.ranges')}</legend>
        <div class="fm-ranges">
          <span></span><span class="fm-col">{$t('family.min')}</span><span class="fm-col">{$t('family.max')}</span><span class="fm-col">{$t('family.step')}</span>
          {#each RANGES as k (k)}
            <span>{$t(key(`config.${k}`))}</span>
            <input class="sh-input" id={`fm-${k}-min`} inputmode="numeric" bind:value={form.ranges[k].min} aria-label={`${$t(key(`config.${k}`))} ${$t('family.min')}`} />
            <input class="sh-input" id={`fm-${k}-max`} inputmode="numeric" bind:value={form.ranges[k].max} aria-label={`${$t(key(`config.${k}`))} ${$t('family.max')}`} />
            <input class="sh-input" inputmode="numeric" bind:value={form.ranges[k].step} aria-label={`${$t(key(`config.${k}`))} ${$t('family.step')}`} />
          {/each}
        </div>
      </fieldset>
      <fieldset class="fm-set">
        <legend class="sh-label">{$t('config.presets')}</legend>
        {#each form.presets as p, i (i)}
          <div class="fm-preset">
            <input class="sh-input" bind:value={p.name} placeholder={$t('family.presetName')} aria-label={$t('family.presetName')} />
            <input class="sh-input" inputmode="numeric" bind:value={p.width} placeholder={$t('config.width')} aria-label={$t('config.width')} />
            <input class="sh-input" inputmode="numeric" bind:value={p.depth} placeholder={$t('config.depth')} aria-label={$t('config.depth')} />
            <input class="sh-input" inputmode="numeric" bind:value={p.height} placeholder={$t('config.height')} aria-label={$t('config.height')} />
            <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => form.presets.splice(i, 1)} aria-label={$t('family.removePreset', { name: p.name })}>×</button>
          </div>
        {/each}
        <button type="button" class="sh-btn sh-btn-sm" onclick={() => form.presets.push({ id: `p${Date.now().toString(36)}`, name: '', width: '', depth: '', height: '', screenHeight: '' })}><Icon name="plus" size={14} />{$t('family.addPreset')}</button>
      </fieldset>
      <fieldset class="fm-set">
        <legend class="sh-label">{$t('config.components')}</legend>
        {#each KINDS.filter(k => choices[k].length > 1) as k (k)}
          <label class="fm-comp"><span>{$t(key(`workstation.kind.${k}`))}</span>
            <select class="sh-select" bind:value={form.components[k]}>
              <option value={undefined}>{$t('family.sheetComponent')}</option>
              {#each choices[k].filter(id => id !== kindPart(k, 'double') && id !== kindPart(k, 'single')) as id (id)}<option value={id}>{PARTS[id].name}</option>{/each}
            </select></label>
        {/each}
      </fieldset>
      {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
      <p class="fm-status" role="status">{status}</p>
      <div class="fm-actions">
        <button type="submit" class="sh-btn sh-btn-primary" disabled={busy || !form.name.trim()}>{form.id ? $t('family.save') : $t('family.add')}</button>
        {#if current}<button type="button" class="sh-btn" disabled={busy} onclick={() => archive(current!)}>{current.status === 'archived' ? $t('family.restore') : $t('family.archive')}</button>{/if}
      </div>
    </form>
  </div>
</dialog>

<style>
  .fm { width: min(900px, calc(100vw - 24px)); }
  .fm-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 22px 12px; border-bottom: 1px solid var(--sh-line); }
  .fm-kicker { margin: 0 0 2px; font-size: 11.5px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: var(--sh-accent); }
  .fm-head h2 { margin: 0; font-size: 19px; font-weight: 650; }
  .fm-x { width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent; display: grid; place-items: center; cursor: pointer; }
  .fm-body { display: grid; grid-template-columns: 220px 1fr; gap: 16px; padding: 12px 22px 18px; max-height: calc(100vh - 140px); overflow-y: auto; }
  .fm-list { display: flex; flex-direction: column; gap: 4px; }
  .fm-item { text-align: left; border: 1px solid var(--sh-line); border-radius: 8px; padding: 6px 9px; background: #fff; cursor: pointer; display: flex; flex-direction: column; }
  .fm-item.fm-on { border-color: var(--sh-accent); background: #f3f6ef; }
  .fm-name { font-weight: 600; font-size: 13.5px; }
  .fm-meta { font-size: 11.5px; color: var(--sh-muted); }
  .fm-form { display: flex; flex-direction: column; gap: 10px; }
  .fm-form label { display: flex; flex-direction: column; gap: 3px; }
  .fm-help { font-size: 13px; color: var(--sh-ink-2); margin: 0; line-height: 1.5; }
  .fm-set { border: 1px solid var(--sh-line); border-radius: 10px; padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
  .fm-side { display: grid; grid-template-columns: 140px 1fr; gap: 8px; align-items: center; }
  .fm-check { flex-direction: row !important; align-items: center; gap: 6px !important; }
  .fm-ranges { display: grid; grid-template-columns: 150px 1fr 1fr 1fr; gap: 6px; align-items: center; font-size: 13px; }
  .fm-col { font-size: 11.5px; color: var(--sh-muted); }
  .fm-preset { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr auto; gap: 6px; }
  .fm-comp { flex-direction: row !important; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
  .fm-comp select { max-width: 60%; }
  .fm-status { font-size: 12.5px; color: #166534; min-height: 1em; margin: 0; }
  .fm-actions { display: flex; gap: 8px; }
</style>
