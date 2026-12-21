<script lang="ts">
  /** Add a component to the Parts Library: a part bought in at a price, or not costed separately, that the
   *  workstation designer lays out as one of its kinds of part, at the size given. Its description, picture
   *  and 3D model are added afterwards in its panel. Made parts (cut from board, priced by recipe) stay with
   *  the cost sheet. Its cost (Phase 8 Step 2A) may be recorded with it; left out, its cost starts pending. */
  import { t } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from '$lib/components/shell/Icon.svelte';
  import '$lib/components/shell/shell.css';
  import { addComponent } from '$lib/workstation/workstationCatalog';
  import { PART_KINDS, type PartKind } from '$lib/workstation/workstationBom';
  import { componentById } from '$lib/catalog/componentLibrary';
  import { SKU_PATTERN } from '$lib/catalog/componentQuery';
  import { checkCost, costAccess, costBody, costDraft, costsToday, loadCostSummaries, sizeKey, type CostField } from '$lib/catalog/componentCost';
  import CostFields from './CostFields.svelte';

  let { onclose, oncreated }: { onclose: () => void; oncreated: (id: string, message: string) => void } = $props();

  let name = $state(''), kind = $state<PartKind>('top'), sku = $state('');
  let l = $state<number | null>(null), d = $state<number | null>(null), h = $state<number | null>(null);
  let make = $state<'bought' | 'uncosted'>('bought'), price = $state<number | null>(null);
  let problems = $state<Record<string, string>>({}), error = $state(''), busy = $state(false);
  const ok = (v: number | null) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 20000;
  let withCost = $state(false), cost = $state(costDraft($costsToday)), costProblems = $state<Partial<Record<CostField, string>>>({});
  const newSize = $derived(ok(l) && ok(d) && ok(h) ? [{ kind, w: l! / 10, d: d! / 10, h: h! / 10 }] : []);
  $effect(() => { if (withCost && !cost.effectiveFrom && $costsToday) cost.effectiveFrom = $costsToday; });
  $effect(() => { if (withCost && cost.basis === 'size' && newSize.length) cost.size = sizeKey(newSize[0]); });


  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    const p: Record<string, string> = {};
    if (!name.trim()) p.name = $t('parts.nameRequired');
    if (!ok(l) || !ok(d) || !ok(h)) p.size = $t('parts.sizeRequired');
    if (make === 'bought' && !(typeof price === 'number' && price >= 0)) p.price = $t('parts.priceRequired');
    if (sku.trim() && !SKU_PATTERN.test(sku.trim())) p.sku = 'Use 1 to 48 letters, digits, spaces or . _ / # - (starting with a letter or digit).';
    problems = p;
    costProblems = withCost ? checkCost(cost, { uom: 'pcs', today: $costsToday || cost.effectiveFrom, signedIn: !!$costAccess.user }) : {};
    if (Object.keys(p).length) { document.getElementById(`nc-${Object.keys(p)[0]}`)?.focus(); return; }
    if (Object.keys(costProblems).length) { document.getElementById(`nc-cost-${Object.keys(costProblems)[0]}`)?.focus(); return; }
    busy = true; error = '';
    try {
      // The designer works in cm; the form in mm.
      const id = await addComponent({ name: name.trim(), kind, w: l! / 10, d: d! / 10, h: h! / 10, make,
        ...(make === 'bought' ? { price: price! } : {}), info: { ...(sku.trim() ? { sku: sku.trim() } : {}), dimensions: { l: l!, w: d!, h: h! }, unit: 'mm' },
        ...(withCost ? { cost: costBody(cost, newSize) } : {}) });
      if (withCost) void loadCostSummaries().catch(() => { /* the list shows its own error */ });
      oncreated(id, $t('parts.created', { name: $componentById.get(id)?.name ?? name.trim() }));
    } catch (err) { error = err instanceof Error ? err.message : String(err); }
    finally { busy = false; }
  }
</script>

<dialog use:modalDialog class="sh-dialog sh-root nc" aria-labelledby="nc-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <header class="nc-head">
    <div><p class="nc-kicker">{$t('parts.title')}</p><h2 id="nc-title">{$t('parts.new')}</h2></div>
    <button type="button" class="nc-x" onclick={onclose} aria-label={$t('cat.cancel')}><Icon name="close" size={18} /></button>
  </header>
  <form class="nc-body" onsubmit={submit} novalidate>
    <p class="nc-help">{$t('parts.newHelp')}</p>
    <label><span class="sh-label">{$t('cat.name')} *</span>
      <input class="sh-input" id="nc-name" bind:value={name} maxlength="120" aria-invalid={!!problems.name} />
      {#if problems.name}<span class="nc-err">{problems.name}</span>{/if}</label>
    <div class="nc-grid">
      <label><span class="sh-label">{$t('parts.layoutAs')}</span>
        <select class="sh-select" id="nc-kind" bind:value={kind}>
          {#each PART_KINDS as k (k)}<option value={k}>{$t(`workstation.kind.${k}`)}</option>{/each}
        </select></label>
      <label><span class="sh-label">{$t('cat.sku')}</span>
        <input class="sh-input mono" id="nc-sku" bind:value={sku} maxlength="48" autocomplete="off" spellcheck="false" aria-invalid={!!problems.sku} />
        {#if problems.sku}<span class="nc-err">{problems.sku}</span>{/if}</label>
    </div>
    <fieldset class="nc-size"><legend class="sh-label">{$t('parts.designerSize')} *</legend>
      <input class="sh-input" id="nc-size" type="number" min="1" step="any" bind:value={l} aria-label={$t('parts.length')} placeholder={$t('parts.lengthShort')} aria-invalid={!!problems.size} />
      <input class="sh-input" type="number" min="1" step="any" bind:value={d} aria-label={$t('parts.width')} placeholder={$t('parts.widthShort')} aria-invalid={!!problems.size} />
      <input class="sh-input" type="number" min="1" step="any" bind:value={h} aria-label={$t('parts.height')} placeholder={$t('parts.heightShort')} aria-invalid={!!problems.size} />
    </fieldset>
    {#if problems.size}<span class="nc-err">{problems.size}</span>{/if}
    <fieldset class="nc-make"><legend class="sh-label">{$t('parts.costing')}</legend>
      <label><input type="radio" name="nc-make" value="bought" bind:group={make} />{$t('parts.costing.bought')}</label>
      <label><input type="radio" name="nc-make" value="uncosted" bind:group={make} />{$t('parts.costing.uncosted')}</label>
    </fieldset>
    {#if make === 'bought'}
      <label><span class="sh-label">{$t('parts.price')} *</span>
        <input class="sh-input" id="nc-price" type="number" min="0" step="any" bind:value={price} aria-invalid={!!problems.price} />
        {#if problems.price}<span class="nc-err">{problems.price}</span>{/if}</label>
    {/if}
    <section class="nc-cost" aria-labelledby="nc-cost-title">
      <h3 id="nc-cost-title" class="sh-label">{$t('cost.title')}</h3>
      <label class="nc-toggle"><input type="checkbox" id="nc-cost-toggle" bind:checked={withCost} />{$t('cost.newToggle')}</label>
      {#if withCost}
        <CostFields draft={cost} problems={costProblems} uom="pcs" sizes={newSize} prefix="nc-cost" user={$costAccess.user} />
        <p class="nc-help">{$t('cost.designerPriceNote')}</p>
      {:else}<p class="nc-help">{$t('cost.newHelp')}</p>{/if}
    </section>
    {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
    <div class="nc-foot">
      <button type="button" class="sh-btn" onclick={onclose} disabled={busy}>{$t('cat.cancel')}</button>
      <button type="submit" class="sh-btn sh-btn-primary" disabled={busy}>{$t('parts.create')}</button>
    </div>
  </form>
</dialog>

<style>
  .nc { width: min(520px, calc(100vw - 24px)); }
  .nc-head { display: flex; justify-content: space-between; gap: 12px; padding: 18px 22px 12px; border-bottom: 1px solid var(--sh-line); }
  .nc-kicker { margin: 0 0 2px; font-size: 11.5px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: var(--sh-accent); }
  .nc-head h2 { margin: 0; font-size: 19px; font-weight: 650; }
  .nc-x { width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent; color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; }
  .nc-x:hover { background: #efece5; }
  .nc-body { padding: 14px 22px 18px; display: flex; flex-direction: column; gap: 12px; max-height: calc(100vh - 140px); overflow-y: auto; }
  .nc-body label { display: flex; flex-direction: column; gap: 4px; }
  .nc-help { margin: 0; font-size: 13px; color: var(--sh-ink-2); line-height: 1.5; }
  .nc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .nc-size { border: 0; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .nc-size legend { margin-bottom: 4px; }
  .nc-make { border: 0; padding: 0; margin: 0; display: flex; gap: 18px; flex-wrap: wrap; }
  .nc-make legend { margin-bottom: 4px; }
  .nc-make label { flex-direction: row; align-items: center; gap: 6px; font-size: 14px; }
  .nc-err { font-size: 12.5px; color: #b42318; }
  .nc-cost { border-top: 1px solid var(--sh-line); padding-top: 12px; display: flex; flex-direction: column; gap: 10px; }
  .nc-cost h3 { margin: 0; }
  .nc-body label.nc-toggle { flex-direction: row; align-items: center; gap: 8px; font-size: 14px; }
  .nc-foot { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
</style>
