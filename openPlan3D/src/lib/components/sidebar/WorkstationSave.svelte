<script lang="ts">
  /** Save a workstation design as a finished product: named, it is offered in the Products stage like the
   *  chairs, with its colours. A design with parts stretched to sizes the parts database does not have
   *  first lists them, priced in proportion to their standard size (editable), to add as parts of their own.
   *  Editing a saved product (editingProduct): saving updates that product, renamed if the name was changed;
   *  "Save as a new product" keeps it and saves the design under another name. */
  import { t } from '$lib/i18n';
  import type { WorkstationBuild } from '$lib/models/types';
  import { setWorkplaceStage } from '$lib/stores/workplaceStage';
  import { defaultProductName, formatRupees } from '$lib/workstation/workstationItem';
  import { NameTakenError, editingProduct, isFrozen, librarySyncError, saveWorkstationProduct, workstationProducts, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import { PARTS, clusterCosting, stretchedParts, type StretchedPart, type WorkstationConfig } from '$lib/workstation/workstationBom';
  import { addParts, catalogEndpoint, catalogVersion, productFamilies } from '$lib/workstation/workstationCatalog';
  import { buildIssues, hasErrors } from '$lib/workstation/workstationConfigCheck';
  import { withSnapshot } from '$lib/workstation/workstationGeometry';
  import { newConfigId } from '$lib/workstation/workstationParams';

  let { build, partColors = {}, onsaved, noPlan = false }: { build: WorkstationBuild; partColors?: Record<string, string>; onsaved?: (product: WorkstationProduct) => void; /** no plan open (the designer on its own page) */ noPlan?: boolean } = $props();

  let name = $state('');
  let saved = $state('');
  /** A standard catalogue product, or one customer's design (kept apart from the catalogue). */
  let use = $state<'standard' | 'customer'>('standard');
  let customer = $state('');
  /** Phase 7: the customer's project or order reference. */
  let project = $state('');
  // Editing a product: its name, to keep or change.
  let editingId = '';
  $effect(() => {
    const e = $editingProduct;
    if ((e?.id ?? '') !== editingId) {
      editingId = e?.id ?? ''; name = e?.name ?? ''; saved = ''; failed = ''; offers = null;
      use = build.config?.use ?? 'standard'; customer = build.config?.customer ?? ''; project = build.config?.project ?? '';
    }
  });
  /** A configuration with errors (Phase 6: out of its family's range, a size no component meets, …) is not saved. */
  let blocked = $derived.by(() => { void $catalogVersion; return hasErrors(buildIssues(build as WorkstationConfig, $productFamilies.find(f => f.id === build.config?.family))); });
  /** Save as a new product (while editing one). */
  let asNew = $state(false);
  // A new design suggests its own name; the field keeps what was typed.
  let editing = $derived($editingProduct && $workstationProducts.some(p => p.id === $editingProduct!.id) ? $editingProduct : null);
  // Editing a product, an empty field keeps its name.
  let suggested = $derived(editing?.name || build.name || defaultProductName(build));
  let replaces = $derived($workstationProducts.some(p => p.build.name.toLowerCase() === (name.trim() || suggested).toLowerCase()));
  /** Phase 7: the product being edited is submitted, approved or superseded: saving makes its next revision. */
  let frozen = $derived(editing ? $workstationProducts.find(p => p.id === editing!.id) : undefined);
  let nextRevision = $derived(isFrozen(frozen) ? (frozen!.revision ?? 1) + 1 : null);

  /** Stretched sizes not yet parts of their own, to offer before saving. */
  type Offer = { s: StretchedPart; add: boolean; price: number | null; estimate: number | null };
  let offers = $state<Offer[] | null>(null);
  let busy = $state(false);
  let failed = $state('');
  const sides = () => build.sides;
  const priceFor = (s: StretchedPart) => sides() === 'double' ? s.part.priceDouble ?? s.part.priceSingle : s.part.priceSingle ?? s.part.priceDouble;

  function save(newProduct = false) {
    failed = ''; asNew = newProduct;
    if (blocked) { failed = $t('config.blocked'); return; }
    const finalName = name.trim() || suggested;
    if (asNew && $workstationProducts.some(p => p.build.name.toLowerCase() === finalName.toLowerCase())) {
      failed = $t('workstation.saveAsNewName'); return;
    }
    if (!asNew && editing && $workstationProducts.some(p => p.id !== editing!.id && p.build.name.toLowerCase() === finalName.toLowerCase())) {
      failed = $t('workstation.nameTaken', { name: finalName }); return;
    }
    // A product of this name that is approved (or submitted) is not replaced by a new design of the same name.
    const named = !editing || asNew ? $workstationProducts.find(p => p.build.name.toLowerCase() === finalName.toLowerCase()) : undefined;
    if (named && isFrozen(named)) { failed = $t('config.frozenName', { name: named.build.name, status: $t(`config.status.${named.status ?? 'draft'}`) }); return; }
    const fresh = catalogEndpoint() ? stretchedParts(build as WorkstationConfig).filter(s => !PARTS[s.part.id]) : [];
    if (fresh.length) {
      offers = fresh.map(s => ({ s, add: true, price: priceFor(s), estimate: priceFor(s) }));
      return;
    }
    finish();
  }
  /** The offer opens below the fold of a long panel: bring it into view. */
  const shown = (el: HTMLElement) => { el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); };
  function finish() {
    let product: WorkstationProduct;
    // Its configuration record: kept when saved again; a new variation gets its own id and names the one it came from.
    const prev = build.config;
    const record = {
      ...(prev ?? {}), id: asNew || !prev?.id ? newConfigId() : prev.id,
      ...(asNew && prev?.id ? { basedOn: prev.id } : {}),
      use, ...(use === 'customer' && customer.trim() ? { customer: customer.trim() } : { customer: undefined }),
      ...(use === 'customer' && project.trim() ? { project: project.trim() } : { project: undefined }),
    };
    try {
      const kept = withSnapshot(build as WorkstationConfig, record);
      kept.config = { ...kept.config!, priced: { price: Math.round(clusterCosting(kept).price), at: Date.now() } };
      product = saveWorkstationProduct(kept as WorkstationBuild, name.trim() || suggested, partColors, asNew ? undefined : editing?.id, !asNew && nextRevision !== null);
    } catch (e) {
      failed = e instanceof NameTakenError ? $t('workstation.nameTaken', { name: e.taken }) : String(e); return;
    }
    saved = product.build.name; offers = null; failed = '';
    // The saved product is the one being edited from now on (a new design becomes it once saved).
    editingId = product.id; name = product.build.name;
    editingProduct.set({ id: product.id, name: product.build.name });
    onsaved?.(product);
  }
  /** Add the ticked sizes as parts (the price typed for this design's sides; the other sides' price follows
   *  in the same proportion), then save. */
  async function addAndSave() {
    if (!offers) return;
    const chosen = offers.filter(o => o.add);
    if (chosen.some(o => o.s.part.kind !== 'uncosted' && (o.price === null || !Number.isFinite(o.price) || o.price < 0))) {
      failed = $t('workstation.newPartPriceNeeded'); return;
    }
    busy = true; failed = '';
    try {
      await addParts(chosen.map(o => {
        const f = o.estimate && o.price !== null ? o.price / o.estimate : 1, round = (v: number | null) => v === null ? null : Math.round(v * f * 100) / 100;
        return { ...o.s, part: { ...o.s.part, priceDouble: round(o.s.part.priceDouble), priceSingle: round(o.s.part.priceSingle) } };
      }));
      finish();
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
    } finally { busy = false; }
  }
</script>

<div class="wsave">
  <label class="wsave-label" for="wsave-name">{$t('workstation.productName')}</label>
  <div class="wsave-row">
    <input id="wsave-name" type="text" bind:value={name} placeholder={suggested} maxlength="60"
      onkeydown={(e) => { if (e.key === 'Enter') save(); }} />
  </div>
  <div class="wsave-use" role="radiogroup" aria-label={$t('config.use')}>
    {#each [['standard', 'config.useStandard'], ['customer', 'config.useCustomer']] as const as [value, label]}
      <label class="wsave-use-opt"><input type="radio" name="wsave-use" {value} bind:group={use} /> {$t(label)}</label>
    {/each}
  </div>
  {#if use === 'customer'}
    <input id="wsave-customer" class="wsave-customer" type="text" bind:value={customer} maxlength="80" placeholder={$t('config.customerName')} aria-label={$t('config.customerName')} />
    <input id="wsave-project" class="wsave-customer" type="text" bind:value={project} maxlength="80" placeholder={$t('config.projectRef')} aria-label={$t('config.projectRef')} />
  {/if}
  {#if offers}
    <div class="wsave-new" role="group" aria-labelledby="wsave-new-title" use:shown>
      <p id="wsave-new-title" class="wsave-new-title">{$t('workstation.newPartsTitle', { count: offers.length })}</p>
      <p class="wsave-new-help">{$t('workstation.newPartsHelp')}</p>
      <ul>
        {#each offers as o (o.s.part.id)}
          <li>
            <label class="wsave-new-check">
              <input type="checkbox" bind:checked={o.add} />
              <span><strong>{o.s.part.name}</strong><span class="wsave-new-size">{o.s.part.size} · {$t('workstation.newPartBase', { base: o.s.baseSize })}</span></span>
            </label>
            {#if o.s.part.kind === 'uncosted'}
              <span class="wsave-new-size">{$t('workstation.notPriced')}</span>
            {:else}
              <label class="wsave-new-price">₹<input type="number" min="0" step="1" disabled={!o.add} bind:value={o.price}
                aria-label={$t('workstation.newPartPrice', { part: `${o.s.part.name} ${o.s.part.size}` })} /></label>
            {/if}
            {#if o.estimate !== null && o.price !== o.estimate}<span class="wsave-new-est">{$t('workstation.newPartEstimate', { price: formatRupees(o.estimate) })}</span>{/if}
          </li>
        {/each}
      </ul>
      {#if failed}<p class="wsave-error" role="alert">{failed}</p>{/if}
      <div class="wsave-new-actions">
        <button type="button" class="wsave-button" disabled={busy || !offers.some(o => o.add)} onclick={addAndSave}>
          {$t('workstation.addPartsAndSave', { count: offers.filter(o => o.add).length })}</button>
        <button type="button" class="wsave-plain" disabled={busy} onclick={finish}>{$t('workstation.saveWithoutParts')}</button>
        <button type="button" class="wsave-plain" disabled={busy} onclick={() => { offers = null; failed = ''; }}>{$t('workstation.cancel')}</button>
      </div>
    </div>
  {:else}
    {#if blocked}<p class="wsave-error" role="alert">{$t('config.blocked')}</p>{/if}
    {#if nextRevision !== null}<p class="wsave-note" data-testid="wsave-revision">{$t('config.savesRevision', { revision: nextRevision - 1, status: $t(`config.status.${frozen?.status ?? 'approved'}`), next: nextRevision })}</p>{/if}
    <button type="button" class="wsave-button" disabled={blocked} onclick={() => save()}>
      {nextRevision !== null ? $t('config.saveRevision', { revision: nextRevision }) : editing ? $t('workstation.updateEdited', { name: editing.name }) : replaces ? $t('workstation.updateProduct') : $t('workstation.saveProduct')}</button>
    {#if editing}<button type="button" class="wsave-plain" disabled={blocked} onclick={() => save(true)}>{$t('workstation.saveAsNew')}</button>{/if}
    {#if failed}<p class="wsave-error" role="alert">{failed}</p>{/if}
  {/if}
  {#if saved}
    <p class="wsave-note" role="status">{$t('workstation.saved', { name: saved })}
      {#if !noPlan}<button type="button" class="wsave-link" onclick={() => setWorkplaceStage('products')}>{$t('workstation.goProducts')} →</button>{/if}</p>
  {/if}
  {#if $librarySyncError}<p class="wsave-error" role="alert">{$t('workstation.syncFailed', { error: $librarySyncError })}</p>{/if}
</div>

<style>
  .wsave { display: flex; flex-direction: column; gap: 0.375rem; }
  .wsave-label { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wsave-row input { width: 100%; height: 2.25rem; padding: 0 0.625rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 9px; background: #fff; font-size: 0.8125rem; }
  .wsave-row input:focus { outline: none; border-color: var(--rw-olive, #657c3e); box-shadow: 0 0 0 3px rgb(101 124 62 / 0.15); }
  .wsave-button { height: 2.5rem; padding: 0 0.75rem; border-radius: 10px; background: var(--rw-olive, #657c3e); color: #fff; font-weight: 500; font-size: 0.875rem; }
  .wsave-button:hover:not(:disabled) { background: var(--rw-olive-deep, #52662f); }
  .wsave-button:disabled { opacity: 0.5; }
  .wsave-plain { height: 2.25rem; padding: 0 0.625rem; border-radius: 9px; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.8125rem; }
  .wsave-plain:hover:not(:disabled) { border-color: var(--rw-charcoal, #252925); }
  .wsave-note { font-size: 0.75rem; color: #166534; }
  .wsave-error { font-size: 0.75rem; color: #b91c1c; }
  .wsave-link { margin-left: 0.25rem; font-weight: 600; text-decoration: underline; }
  .wsave-new { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; border-radius: 12px; border: 1px solid #e5c07b; background: #fdf8ec; }
  .wsave-new-title { font-size: 0.8125rem; font-weight: 600; }
  .wsave-new-help { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); }
  .wsave-new ul { display: flex; flex-direction: column; gap: 0.5rem; }
  .wsave-new li { display: grid; grid-template-columns: 1fr auto; gap: 0.25rem 0.5rem; align-items: center; font-size: 0.75rem; }
  .wsave-new-check { display: flex; gap: 0.375rem; align-items: flex-start; cursor: pointer; }
  .wsave-new-check input { margin-top: 0.2rem; accent-color: var(--rw-olive, #657c3e); }
  .wsave-new-check > span { display: flex; flex-direction: column; }
  .wsave-new-size { color: var(--rw-muted, #6e6a60); }
  .wsave-new-price { display: flex; align-items: center; gap: 0.2rem; }
  .wsave-new-price input { width: 5.5rem; height: 1.875rem; padding: 0 0.375rem; border-radius: 7px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.8125rem; }
  .wsave-new-est { grid-column: 1 / -1; justify-self: end; color: var(--rw-muted, #6e6a60); font-size: 0.7rem; }
  .wsave-new-actions { display: flex; flex-wrap: wrap; gap: 0.375rem; }
  .wsave-use { display: flex; flex-wrap: wrap; gap: 0.25rem 0.75rem; font-size: 0.75rem; }
  .wsave-use-opt { display: flex; align-items: center; gap: 0.25rem; cursor: pointer; }
  .wsave-use-opt input { accent-color: var(--rw-olive, #657c3e); }
  .wsave-customer { height: 2rem; padding: 0 0.5rem; border: 1px solid var(--rw-line, #e2dccf); border-radius: 8px; font-size: 0.8125rem; }
</style>
