<script lang="ts">
  /** Add or edit a catalogue product: its information, size, finish, picture, 3D model and variants.
   *  A picture or model is checked (and previewed) when chosen and uploaded when the product is saved;
   *  replacing the model keeps everything else. Problems are listed by field before anything is sent,
   *  and the server's answer (a SKU taken meanwhile, a product changed elsewhere) is shown as it is. */
  import { untrack, type Component } from 'svelte';
  import { t, locale } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from '$lib/components/shell/Icon.svelte';
  import '$lib/components/shell/shell.css';
  import type { PreparedCustomModel } from '$lib/services/customModelImport';
  import { furnitureCatalog, furnitureCategories } from '$lib/utils/furnitureCatalog';
  import { catalogCategoryLabels } from '$lib/i18n/catalogCategories';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { addProduct, catalogueCategories, catalogueProducts, checkModelFile, imageSrc, IMAGE_TYPES, prepareImage, updateProduct,
    uploadImage, type CheckedModel } from '$lib/catalog/furnitureCatalogue';
  import { checkDraft, distinct, fromCm, MAX_VARIANTS, proportionMismatch, sizeCm, UNITS, type CatalogueDraft, type CatalogueModel,
    type CatalogueProduct, type DraftField, type DraftProblem } from '$lib/catalog/catalogueQuery';

  let { product = null, start = null, onclose, onsaved }: {
    /** The product edited; null adds one. */
    product?: CatalogueProduct | null;
    /** What a new product starts from (a duplicate). */
    start?: CatalogueDraft | null;
    onclose: () => void; onsaved: (p: CatalogueProduct) => void;
  } = $props();

  const blank = (): CatalogueDraft => ({ name: '', sku: '', category: '', subcategory: null, brand: '', type: '', description: '', symbol: null, material: '', finish: '',
    colour: '', swatch: '', unit: 'mm', width: null, depth: null, height: null, weight: null, price: null, listPrice: null, currency: 'INR', url: '',
    image: null, model: null, variants: [] });
  const fromProduct = (p: CatalogueDraft): CatalogueDraft => {
    const { name, sku, category, subcategory, brand, type, description, symbol, material, finish, colour, swatch, unit, width, depth, height, weight, price, listPrice, currency, url, image, model, variants } = p;
    // A JSON copy: the product may be a reactive proxy, which structuredClone refuses.
    return JSON.parse(JSON.stringify({ name, sku, category, subcategory, brand: brand ?? '', type: type ?? '', description: description ?? '', symbol: symbol ?? null, material: material ?? '',
      finish: finish ?? '', colour: colour ?? '', swatch: swatch ?? '', unit, width, depth, height, weight: weight ?? null,
      price: price ?? null, listPrice: listPrice ?? null, currency: currency ?? 'INR', url: url ?? '', image: image ?? null, model: model ?? null,
      variants: variants.map(v => ({ ...v, swatch: v.swatch ?? '', price: v.price ?? null, listPrice: v.listPrice ?? null })) }));
  };
  let draft = $state<CatalogueDraft>(untrack(() => product ? fromProduct(product) : start ? fromProduct(start) : blank()));
  const initial = untrack(() => JSON.stringify(draft));

  // Pictures and models chosen but not yet uploaded (the product's, then each variant's).
  type Pending = { image?: string | null; model?: CheckedModel | null; modelBusy?: boolean; modelStep?: 'checking' | 'optimizing'; modelError?: string; imageError?: string };
  let pending = $state<Pending>({});
  let vpending = $state<Pending[]>(untrack(() => draft.variants.map(() => ({}))));
  let picture = $state<string | null>(null);
  $effect(() => {
    const hash = draft.image, local = pending.image;
    if (local !== undefined) { picture = local; return; }
    picture = null;
    if (hash) void imageSrc(hash).then(src => { if (draft.image === hash && pending.image === undefined) picture = src; }).catch(() => {});
  });

  let problems = $state<DraftProblem[]>([]), serverError = $state(''), saving = $state(''), tried = $state(false);
  const others = $derived($catalogueProducts.filter(p => p.id !== product?.id));
  const live = $derived(checkDraft(draft, $catalogueCategories, others));
  $effect(() => { if (tried) problems = live; });
  const problem = (f: DraftField, variant?: number) => problems.find(p => p.field === f && (variant === undefined || p.variant === variant))?.message;

  const topCats = $derived($catalogueCategories.filter(c => !c.parent));
  // Plan symbols: the furniture types an imported model may stand for (as in the model import).
  const symbolGroups = furnitureCategories.map(category => ({ category,
    items: furnitureCatalog.filter(item => item.category === category && !item.symbol && !item.hidden) })).filter(g => g.items.length);
  const subCats = $derived($catalogueCategories.filter(c => c.parent === draft.category));
  const types = $derived(distinct($catalogueProducts.map(p => p.type)));
  const brands = $derived(distinct($catalogueProducts.map(p => p.brand)));

  // ---- Picture ----
  async function pickImage(e: Event, v?: number) {
    const input = e.currentTarget as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const target = v === undefined ? pending : vpending[v];
    target.imageError = '';
    try { target.image = await prepareImage(file); }
    catch (err) { target.imageError = err instanceof Error ? err.message : String(err); }
  }
  function removeImage(v?: number) {
    if (v === undefined) { draft.image = null; pending.image = null; }
    else { draft.variants[v].image = null; vpending[v].image = null; }
  }

  // ---- 3D model ----
  let Preview = $state<Component<{ model: PreparedCustomModel }> | null>(null);
  let showPreview = $state(true);
  async function pickModel(e: Event, v?: number) {
    const input = e.currentTarget as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const target = v === undefined ? pending : vpending[v];
    target.model?.prepared.dispose();
    target.model = undefined; target.modelError = ''; target.modelBusy = true;
    try {
      const [checked, c] = await Promise.all([checkModelFile(file, undefined, step => { target.modelStep = step; }), Preview ? null : import('$lib/components/sidebar/CustomModelPreview.svelte')]);
      if (c) Preview = c.default as typeof Preview;
      target.model = checked;
      // A new product takes the model's size until one is typed.
      if (v === undefined && draft.width === null && draft.depth === null && draft.height === null) useModelSize(checked.size);
    } catch (err) {
      target.modelError = err instanceof Error ? err.message : String(err);
    } finally { target.modelBusy = false; }
  }
  function removeModel(v?: number) {
    if (v === undefined) { pending.model?.prepared.dispose(); pending.model = null; draft.model = null; }
    else { vpending[v].model?.prepared.dispose(); vpending[v].model = null; draft.variants[v].model = null; }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  function useModelSize(size: { width: number; depth: number; height: number }) {
    draft.width = round(fromCm(size.width, draft.unit)); draft.depth = round(fromCm(size.depth, draft.unit)); draft.height = round(fromCm(size.height, draft.unit));
  }
  const modelMeta = $derived<CatalogueModel | null>(pending.model ? { hash: '', filename: '', bytes: 0, ...pending.model.size } : pending.model === null ? null : draft.model ?? null);
  const mismatch = $derived(draft.width && draft.depth && draft.height ? proportionMismatch(modelMeta, sizeCm(draft)) : 0);
  const modelName = $derived(pending.model ? null : draft.model?.filename);
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`;
  const count = (n: number) => n.toLocaleString($locale === 'en' ? 'en-GB' : $locale);
  // What the optimiser removed, in plain words (tiling it baked in and WebP it converted are not losses).
  const removedEffects = (o: NonNullable<CheckedModel['optimized']>) => o.removed
    .filter(n => n !== 'EXT_texture_webp' && !(n === 'KHR_texture_transform' && o.baked))
    .map(n => n === 'KHR_texture_transform' ? 'texture tiling' : n.replace(/^KHR_materials_/, '').replace(/^(KHR|EXT)_/, '').replace(/_/g, ' '));

  // ---- Variants ----
  function addVariant() {
    draft.variants.push({ name: '', sku: draft.sku ? `${draft.sku}-` : '', colour: '', finish: '', material: '', upholstery: '', swatch: '', width: null, depth: null, height: null, price: null, listPrice: null, image: null, model: null });
    vpending.push({});
  }
  function removeVariant(i: number) {
    vpending[i].model?.prepared.dispose();
    draft.variants.splice(i, 1); vpending.splice(i, 1);
  }

  // ---- Save ----
  let form = $state<HTMLFormElement>();
  const clean = (s: string | null | undefined) => (s ?? '').trim() || null;
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    tried = true; serverError = '';
    problems = live;
    if (problems.length) {
      const first = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.focus();
      return;
    }
    try {
      const out: CatalogueDraft = $state.snapshot(draft) as CatalogueDraft;
      if (pending.image) { saving = $t('cat.uploadingPicture'); out.image = await uploadImage(pending.image); }
      if (pending.model) { saving = $t('cat.uploadingModel'); out.model = await pending.model.upload(); }
      for (const [i, vp] of vpending.entries()) {
        if (vp.image) { saving = $t('cat.uploadingPicture'); out.variants[i].image = await uploadImage(vp.image); }
        if (vp.model) { saving = $t('cat.uploadingModel'); out.variants[i].model = await vp.model.upload(); }
      }
      saving = $t('cat.saving');
      for (const k of ['brand', 'type', 'description', 'material', 'finish', 'colour', 'swatch', 'url'] as const) out[k] = clean(out[k]);
      const amount = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : null);
      out.price = amount(out.price); out.listPrice = amount(out.listPrice);
      const priced = out.price !== null || out.listPrice !== null || out.variants.some(v => amount(v.price) !== null || amount(v.listPrice) !== null);
      out.currency = priced ? clean(out.currency)?.toUpperCase() ?? null : null;
      out.symbol = out.symbol || null;
      out.name = out.name.trim(); out.sku = out.sku.trim();
      out.variants = out.variants.map(v => ({ ...v, name: v.name.trim(), sku: v.sku.trim(), colour: clean(v.colour), finish: clean(v.finish),
        material: clean(v.material), upholstery: clean(v.upholstery), swatch: clean(v.swatch), price: amount(v.price), listPrice: amount(v.listPrice) }));
      const saved = product ? await updateProduct(product, out) : await addProduct(out);
      dispose();
      onsaved(saved);
    } catch (err) {
      serverError = err instanceof Error ? err.message : String(err);
    } finally { saving = ''; }
  }
  function dispose() { pending.model?.prepared.dispose(); for (const v of vpending) v.model?.prepared.dispose(); }
  function close() {
    const changed = JSON.stringify($state.snapshot(draft)) !== initial || pending.image !== undefined || pending.model !== undefined || vpending.some(v => v.image || v.model);
    if (changed && !confirm($t('cat.discardConfirm'))) return;
    dispose(); onclose();
  }
  const id = (f: string) => `pe-${f}`;
</script>

{#snippet err(f: DraftField)}{#if problem(f)}<span class="pe-err" id={id(f) + '-err'}>{problem(f)}</span>{/if}{/snippet}

<dialog use:modalDialog class="sh-dialog sh-root pe" aria-labelledby="pe-title" oncancel={(e) => { e.preventDefault(); close(); }}>
  <form bind:this={form} onsubmit={save} novalidate>
    <header class="pe-head">
      <div><p class="pe-kicker">{$t('cat.admin')}</p><h2 id="pe-title">{product ? $t('cat.editTitle', { name: product.name }) : $t('cat.addTitle')}</h2></div>
      <button type="button" class="pe-x" onclick={close} aria-label={$t('shell.item.close')} title={$t('shell.item.close')}><Icon name="close" size={18} /></button>
    </header>

    <div class="pe-body">
      <section class="pe-sec">
        <h3>{$t('cat.secInfo')}</h3>
        <div class="pe-grid">
          <label class="span2"><span class="sh-label">{$t('cat.name')} <i>*</i></span>
            <input class="sh-input" id={id('name')} bind:value={draft.name} maxlength="120" aria-invalid={!!problem('name')} aria-describedby={problem('name') ? id('name') + '-err' : undefined} />
            {@render err('name')}</label>
          <label><span class="sh-label">{$t('cat.sku')} <i>*</i></span>
            <input class="sh-input mono" id={id('sku')} bind:value={draft.sku} maxlength="48" autocomplete="off" spellcheck="false" aria-invalid={!!problem('sku')} aria-describedby={problem('sku') ? id('sku') + '-err' : undefined} />
            {@render err('sku')}</label>
          <label><span class="sh-label">{$t('cat.brand')}</span>
            <input class="sh-input" bind:value={draft.brand} maxlength="80" list="pe-brands" /></label>
          <label><span class="sh-label">{$t('cat.category')} <i>*</i></span>
            <select class="sh-select" id={id('category')} bind:value={draft.category} onchange={() => draft.subcategory = null} aria-invalid={!!problem('category')} aria-describedby={problem('category') ? id('category') + '-err' : undefined}>
              <option value="" disabled>{$t('cat.chooseCategory')}</option>
              {#each topCats as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
            </select>{@render err('category')}</label>
          <label><span class="sh-label">{$t('cat.subcategory')}</span>
            <select class="sh-select" bind:value={draft.subcategory} disabled={!subCats.length} aria-invalid={!!problem('subcategory')}>
              <option value={null}>{subCats.length ? $t('cat.none') : $t('cat.noSubcategories')}</option>
              {#each subCats as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
            </select>{@render err('subcategory')}</label>
          <label class="span2"><span class="sh-label">{$t('cat.type')}</span>
            <input class="sh-input" bind:value={draft.type} maxlength="60" list="pe-types" placeholder={$t('cat.typePlaceholder')} /></label>
          <label class="span2"><span class="sh-label">{$t('cat.symbol')}</span>
            <select class="sh-select" bind:value={draft.symbol}>
              <option value={null}>{$t('customModel.typeGeneric')}</option>
              {#each symbolGroups as g (g.category)}
                <optgroup label={catalogCategoryLabels[g.category] ? $t(catalogCategoryLabels[g.category]) : g.category}>
                  {#each g.items as item (item.id)}<option value={item.id}>{furnitureName(item.id, $locale)}</option>{/each}
                </optgroup>
              {/each}
            </select><span class="pe-hint">{$t('cat.symbolHelp')}</span></label>
          <label class="span2"><span class="sh-label">{$t('cat.description')}</span>
            <textarea class="sh-textarea" bind:value={draft.description} maxlength="4000" rows="3"></textarea></label>
        </div>
        <datalist id="pe-types">{#each types as v (v)}<option value={v}></option>{/each}</datalist>
        <datalist id="pe-brands">{#each brands as v (v)}<option value={v}></option>{/each}</datalist>
      </section>

      <section class="pe-sec">
        <h3>{$t('cat.secSize')}</h3>
        <div class="pe-grid size">
          <label><span class="sh-label">{$t('cat.unit')}</span>
            <select class="sh-select" bind:value={draft.unit}>{#each UNITS as u (u)}<option value={u}>{u}</option>{/each}</select></label>
          {#each [['width', 'cat.width'], ['depth', 'cat.depth'], ['height', 'cat.height']] as const as [k, label] (k)}
            <label><span class="sh-label">{$t(label)} <i>*</i></span>
              <input class="sh-input" type="number" min="0" step="any" id={id(k)} bind:value={draft[k]} aria-invalid={!!problem(k)} aria-describedby={problem(k) ? id(k) + '-err' : undefined} />
              {@render err(k)}</label>
          {/each}
          <label><span class="sh-label">{$t('cat.weightKg')}</span>
            <input class="sh-input" type="number" min="0" step="any" bind:value={draft.weight} aria-invalid={!!problem('weight')} />{@render err('weight')}</label>
        </div>
        <p class="pe-help">{$t('cat.sizeHelp')}</p>
      </section>

      <section class="pe-sec">
        <h3>{$t('cat.secFinish')}</h3>
        <div class="pe-grid">
          <label><span class="sh-label">{$t('cat.material')}</span><input class="sh-input" bind:value={draft.material} maxlength="80" /></label>
          <label><span class="sh-label">{$t('cat.finish')}</span><input class="sh-input" bind:value={draft.finish} maxlength="80" /></label>
          <label><span class="sh-label">{$t('cat.colour')}</span><input class="sh-input" bind:value={draft.colour} maxlength="80" /></label>
          <label><span class="sh-label">{$t('cat.swatch')}</span><span class="pe-swatch"><span class="dot" style:background={draft.swatch && /^#[0-9a-fA-F]{6}$/.test(draft.swatch) ? draft.swatch : 'transparent'}></span>
            <input class="sh-input mono" id={id('swatch')} bind:value={draft.swatch} maxlength="7" placeholder="#838383" spellcheck="false" aria-invalid={!!problem('swatch')} aria-describedby={problem('swatch') ? id('swatch') + '-err' : undefined} /></span>{@render err('swatch')}</label>
        </div>
      </section>

      <section class="pe-sec">
        <h3>{$t('cat.secPrice')}</h3>
        <div class="pe-grid price">
          <label><span class="sh-label">{$t('cat.price')}</span>
            <input class="sh-input" type="number" min="0" step="any" id={id('price')} bind:value={draft.price} aria-invalid={!!problem('price')} aria-describedby={problem('price') ? id('price') + '-err' : undefined} />{@render err('price')}</label>
          <label><span class="sh-label">{$t('cat.listPrice')}</span>
            <input class="sh-input" type="number" min="0" step="any" id={id('listPrice')} bind:value={draft.listPrice} aria-invalid={!!problem('listPrice')} aria-describedby={problem('listPrice') ? id('listPrice') + '-err' : undefined} />{@render err('listPrice')}</label>
          <label><span class="sh-label">{$t('cat.currency')}</span>
            <input class="sh-input mono" id={id('currency')} bind:value={draft.currency} maxlength="3" autocomplete="off" spellcheck="false" oninput={() => draft.currency = (draft.currency ?? '').toUpperCase()}
              aria-invalid={!!problem('currency')} aria-describedby={problem('currency') ? id('currency') + '-err' : undefined} />{@render err('currency')}</label>
          <label class="span3"><span class="sh-label">{$t('cat.shopLink')}</span>
            <input class="sh-input" type="url" id={id('url')} bind:value={draft.url} maxlength="500" placeholder="https://" spellcheck="false" aria-invalid={!!problem('url')} aria-describedby={problem('url') ? id('url') + '-err' : undefined} />{@render err('url')}</label>
        </div>
        <p class="pe-help">{$t('cat.priceHelp')}</p>
      </section>

      <section class="pe-sec media">
        <div>
          <h3>{$t('cat.picture')}</h3>
          <div class="pe-pic">{#if picture}<img src={picture} alt={$t('cat.picturePreview')} />{:else}<Icon name="image" size={34} />{/if}</div>
          <div class="pe-row">
            <label class="sh-btn sh-btn-sm pe-file"><Icon name="upload" size={15} />{draft.image || pending.image ? $t('cat.replacePicture') : $t('cat.uploadPicture')}
              <input type="file" accept={IMAGE_TYPES.join(',')} onchange={(e) => pickImage(e)} /></label>
            {#if draft.image || pending.image}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => removeImage()}>{$t('cat.remove')}</button>{/if}
          </div>
          {#if pending.imageError}<p class="pe-err" role="alert">{pending.imageError}</p>{/if}
          <p class="pe-help">{$t('cat.pictureHelp')}</p>
        </div>
        <div>
          <h3>{$t('cat.model3d')}</h3>
          {#if pending.modelBusy}<p class="pe-status" role="status"><span class="spin" aria-hidden="true"></span>{pending.modelStep === 'optimizing' ? $t('cat.modelOptimizing') : $t('cat.modelChecking')}</p>
          {:else if pending.model}
            <p class="pe-status ok" role="status"><Icon name="cube" size={15} />{$t('cat.modelReady', { size: `${round(pending.model.size.width)} × ${round(pending.model.size.depth)} × ${round(pending.model.size.height)} cm` })}</p>
            {#if pending.model.optimized}{@const o = pending.model.optimized}
              <p class="pe-status ok" data-optimized>{$t('cat.modelOptimized', { before: mb(o.bytesBefore), after: mb(o.bytesAfter), trisBefore: count(o.trianglesBefore), trisAfter: count(o.trianglesAfter) })}
                {#if removedEffects(o).length}{' '}{$t('cat.modelOptimizedRemoved', { list: removedEffects(o).join(', ') })}{/if}</p>
            {/if}
            {#if Preview && showPreview}<div class="pe-preview"><Preview model={pending.model.prepared} /></div>{/if}
          {:else if modelName && draft.model}
            <p class="pe-status ok"><Icon name="cube" size={15} />{$t('cat.modelCurrent', { file: modelName, size: mb(draft.model.bytes) })}</p>
          {:else}<p class="pe-status">{$t('cat.modelNone')}</p>{/if}
          {#if pending.modelError}<p class="pe-err" role="alert">{$t('cat.modelInvalid', { reason: pending.modelError })}</p>{/if}
          <div class="pe-row">
            <label class="sh-btn sh-btn-sm pe-file" aria-disabled={pending.modelBusy}><Icon name="upload" size={15} />{draft.model || pending.model ? $t('cat.replaceModel') : $t('cat.uploadModel')}
              <input type="file" accept=".glb,model/gltf-binary" disabled={pending.modelBusy} onchange={(e) => pickModel(e)} /></label>
            {#if modelMeta}<button type="button" class="sh-btn sh-btn-sm" onclick={() => useModelSize({ width: modelMeta!.width ?? 0, depth: modelMeta!.depth ?? 0, height: modelMeta!.height ?? 0 })}
              disabled={!modelMeta.width} title={$t('cat.useModelSizeHint')}>{$t('cat.useModelSize')}</button>{/if}
            {#if draft.model || pending.model}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => removeModel()}>{$t('cat.remove')}</button>{/if}
          </div>
          {#if mismatch > 0.1}<p class="pe-warn" role="status"><Icon name="info" size={15} />{$t('cat.modelMismatch', { pct: Math.round(mismatch * 100) })}</p>{/if}
          <p class="pe-help">{$t('cat.modelHelp')}</p>
        </div>
      </section>

      <section class="pe-sec">
        <div class="pe-sec-head"><h3>{$t('cat.variants')}</h3>
          <button type="button" class="sh-btn sh-btn-sm" onclick={addVariant} disabled={draft.variants.length >= MAX_VARIANTS}><Icon name="plus" size={15} />{$t('cat.addVariant')}</button></div>
        <p class="pe-help">{$t('cat.variantsHelp')}</p>
        {#each draft.variants as v, i (i)}
          {@const vp = vpending[i] ?? {}}
          <fieldset class="pe-variant" class:bad={!!problem('variants', i)}>
            <legend>{$t('cat.variantN', { n: i + 1 })}{v.name ? ` · ${v.name}` : ''}</legend>
            <button type="button" class="pe-x small" onclick={() => removeVariant(i)} aria-label={$t('cat.removeVariant', { n: i + 1 })} title={$t('cat.removeVariant', { n: i + 1 })}><Icon name="close" size={15} /></button>
            <div class="pe-grid vgrid">
              <label><span class="sh-label">{$t('cat.name')} <i>*</i></span><input class="sh-input" bind:value={v.name} maxlength="80" placeholder={$t('cat.variantNamePlaceholder')} /></label>
              <label><span class="sh-label">{$t('cat.sku')} <i>*</i></span><input class="sh-input mono" bind:value={v.sku} maxlength="48" spellcheck="false" /></label>
              <label><span class="sh-label">{$t('cat.colour')}</span><input class="sh-input" bind:value={v.colour} maxlength="80" /></label>
              <label><span class="sh-label">{$t('cat.finish')}</span><input class="sh-input" bind:value={v.finish} maxlength="80" /></label>
              <label><span class="sh-label">{$t('cat.material')}</span><input class="sh-input" bind:value={v.material} maxlength="80" /></label>
              <label><span class="sh-label">{$t('cat.upholstery')}</span><input class="sh-input" bind:value={v.upholstery} maxlength="80" /></label>
              <label><span class="sh-label">{$t('cat.swatch')}</span><span class="pe-swatch"><span class="dot" style:background={v.swatch && /^#[0-9a-fA-F]{6}$/.test(v.swatch) ? v.swatch : 'transparent'}></span>
                <input class="sh-input mono" bind:value={v.swatch} maxlength="7" placeholder="#838383" spellcheck="false" /></span></label>
              <label><span class="sh-label">{$t('cat.price')}</span><input class="sh-input" type="number" min="0" step="any" bind:value={v.price} placeholder={draft.price != null ? String(draft.price) : ''} /></label>
              <label><span class="sh-label">{$t('cat.listPrice')}</span><input class="sh-input" type="number" min="0" step="any" bind:value={v.listPrice} placeholder={draft.listPrice != null ? String(draft.listPrice) : ''} /></label>
              {#each [['width', 'cat.width'], ['depth', 'cat.depth'], ['height', 'cat.height']] as const as [k, label] (k)}
                <label><span class="sh-label">{$t(label)} ({draft.unit})</span><input class="sh-input" type="number" min="0" step="any" bind:value={v[k]} placeholder={String(draft[k] ?? '')} /></label>
              {/each}
            </div>
            <div class="pe-row">
              <label class="sh-btn sh-btn-sm pe-file"><Icon name="image" size={15} />{v.image || vp.image ? $t('cat.replacePicture') : $t('cat.uploadPicture')}
                <input type="file" accept={IMAGE_TYPES.join(',')} onchange={(e) => pickImage(e, i)} /></label>
              {#if v.image || vp.image}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => removeImage(i)}>{$t('cat.removePicture')}</button>{/if}
              <label class="sh-btn sh-btn-sm pe-file"><Icon name="cube" size={15} />{v.model || vp.model ? $t('cat.replaceModel') : $t('cat.ownModel')}
                <input type="file" accept=".glb,model/gltf-binary" disabled={vp.modelBusy} onchange={(e) => pickModel(e, i)} /></label>
              {#if v.model || vp.model}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => removeModel(i)}>{$t('cat.removeModel')}</button>{/if}
              <span class="pe-vstate">{#if vp.modelBusy}{vp.modelStep === 'optimizing' ? $t('cat.modelOptimizing') : $t('cat.modelChecking')}{:else if vp.model}{$t('cat.variantModelReady')}{#if vp.model.optimized} ({$t('cat.modelOptimizedShort', { before: mb(vp.model.optimized.bytesBefore), after: mb(vp.model.optimized.bytesAfter) })}){/if}{:else if v.model}{v.model.filename}{:else}{$t('cat.variantUsesProduct')}{/if}</span>
            </div>
            {#if vp.modelError}<p class="pe-err" role="alert">{$t('cat.modelInvalid', { reason: vp.modelError })}</p>{/if}
            {#if vp.imageError}<p class="pe-err" role="alert">{vp.imageError}</p>{/if}
            {#each problems.filter(p => p.field === 'variants' && p.variant === i) as p (p.message)}<p class="pe-err">{p.message}</p>{/each}
          </fieldset>
        {/each}
      </section>
    </div>

    <footer class="pe-foot">
      {#if tried && problems.length}
        <div class="sh-alert pe-summary" role="alert"><b>{$t(problems.length === 1 ? 'cat.fixOne' : 'cat.fixMany', { count: problems.length })}</b>
          <ul>{#each problems as p (p.message)}<li>{p.message}</li>{/each}</ul></div>
      {/if}
      {#if serverError}<p class="sh-alert" role="alert">{serverError}</p>{/if}
      <div class="pe-actions">
        <button type="button" class="sh-btn" onclick={close}>{$t('cat.cancel')}</button>
        <button type="submit" class="sh-btn sh-btn-primary" disabled={!!saving || pending.modelBusy}>{saving || (product ? $t('cat.saveChanges') : $t('cat.addProduct'))}</button>
      </div>
    </footer>
  </form>
</dialog>

<style>
  .pe { width: min(860px, calc(100vw - 24px)); }
  .pe form { display: flex; flex-direction: column; max-height: calc(100vh - 32px); }
  .pe-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 18px 22px 12px; border-bottom: 1px solid var(--sh-line); }
  .pe-kicker { margin: 0 0 2px; font-size: 11.5px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: var(--sh-accent); }
  .pe-head h2 { margin: 0; font-size: 19px; font-weight: 650; }
  .pe-x { width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent; color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; flex: none; }
  .pe-x:hover { background: #efece5; }
  .pe-x.small { position: absolute; top: 6px; right: 6px; width: 28px; height: 28px; }
  .pe-x:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .pe-body { overflow-y: auto; padding: 6px 22px 18px; }
  .pe-sec { padding: 14px 0; border-bottom: 1px solid var(--sh-line); }
  .pe-sec:last-child { border-bottom: 0; }
  .pe-sec h3 { margin: 0 0 10px; font-size: 12px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase; color: var(--sh-muted); }
  .pe-sec-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .pe-sec-head h3 { margin: 0; }
  .pe-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; }
  .pe-grid.size { grid-template-columns: 90px repeat(4, minmax(0, 1fr)); }
  .pe-grid.vgrid, .pe-grid.price { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .pe-grid .span3 { grid-column: 1 / -1; }
  .pe-swatch { display: flex; align-items: center; gap: 8px; }
  .pe-swatch .dot { flex: none; width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--sh-line-strong); }
  .pe-swatch input { flex: 1; min-width: 0; }
  .pe-grid label { display: flex; flex-direction: column; min-width: 0; }
  .span2 { grid-column: span 2; }
  .sh-label i { color: var(--sh-danger); font-style: normal; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  [aria-invalid="true"].sh-input, [aria-invalid="true"].sh-select { border-color: var(--sh-danger); }
  .pe-err { color: var(--sh-danger); font-size: 12.5px; margin: 4px 0 0; }
  .pe-hint { font-size: 12px; color: var(--sh-muted); margin-top: 4px; }
  .pe-help { font-size: 12.5px; color: var(--sh-muted); margin: 8px 0 0; line-height: 1.45; }
  .pe-warn { display: flex; gap: 6px; align-items: flex-start; font-size: 12.5px; color: #8a5a07; background: #fbf0dc; border-radius: 6px; padding: 6px 8px; margin: 8px 0 0; }
  .pe-warn :global(svg) { flex: none; margin-top: 1px; }
  .media { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 20px; }
  .pe-pic { width: 220px; height: 170px; border-radius: 10px; background: #f4f2ed; display: grid; place-items: center; overflow: hidden; color: #b9b3a4; margin-bottom: 8px; }
  .pe-pic img { width: 100%; height: 100%; object-fit: contain; }
  .pe-preview { margin: 8px 0; }
  .pe-preview :global(> div:first-child) { height: 220px; border-radius: 10px; }
  .pe-preview :global(button) { min-height: 30px; font-size: 12px; border-color: var(--sh-line-strong); color: var(--sh-ink-2); }
  .pe-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; }
  .pe-file { position: relative; overflow: hidden; }
  .pe-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .pe-file:focus-within { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .pe-status { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--sh-ink-2); margin: 0 0 4px; }
  .pe-status.ok { color: #4a5f26; }
  .spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  .pe-variant { position: relative; border: 1px solid var(--sh-line); border-radius: 10px; padding: 10px 12px 12px; margin: 12px 0 0; }
  .pe-variant.bad { border-color: #efc9c4; }
  .pe-variant legend { font-size: 13px; font-weight: 600; padding: 0 4px; }
  .pe-vstate { font-size: 12px; color: var(--sh-muted); }
  .pe-foot { border-top: 1px solid var(--sh-line); padding: 12px 22px 16px; display: flex; flex-direction: column; gap: 10px; }
  .pe-summary ul { margin: 6px 0 0; padding-left: 18px; max-height: 110px; overflow-y: auto; }
  .pe-actions { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 720px) {
    .pe-grid, .pe-grid.vgrid, .pe-grid.price { grid-template-columns: 1fr; }
    .pe-grid.size { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .span2 { grid-column: auto; }
    .media { grid-template-columns: 1fr; }
  }
</style>
