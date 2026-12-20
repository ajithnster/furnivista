<script lang="ts">
  /** One component in the Parts Library, beside the list (not a modal): what it is, its laid-out sizes,
   *  its 3D model (preview, structure, versions) and where it is used; Edit turns the panel into its form.
   *  A new model replaces the old as the next version and keeps the description; the old versions are
   *  listed. Archive keeps it for the designs that use it and stops offering it for new ones. */
  import { untrack, type Component as SvelteComponent } from 'svelte';
  import { base } from '$app/paths';
  import { t, locale } from '$lib/i18n';
  import Icon from '$lib/components/shell/Icon.svelte';
  import ComponentThumb from './ComponentThumb.svelte';
  import { checkModelFile, imageSrc, IMAGE_TYPES, prepareImage, previewModel, uploadImage, type CheckedModel } from '$lib/catalog/furnitureCatalogue';
  import { componentCategories, componentPieces, components, setComponentArchived, updateComponent } from '$lib/catalog/componentLibrary';
  import { checkComponent, COMPONENT_UNITS, CONNECTIONS, MODEL_FITS, MODEL_TURNS, MOUNTINGS, draftOf, kindsOf, piecesOf, sizeMm, sizeText, type Component, type ComponentDraft, type ComponentField } from '$lib/catalog/componentQuery';
  import { piecePrice } from '$lib/workstation/workstationBom';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import type { PreparedCustomModel } from '$lib/services/customModelImport';
  import { formatRupees } from '$lib/workstation/workstationItem';

  let { component, usage, onclose, onchanged }: {
    component: Component; /** saved workstation products that lay it out */ usage: number;
    onclose: () => void; onchanged: (c: Component, message: string) => void;
  } = $props();

  let mode = $state<'view' | 'edit'>('view');
  let busy = $state(''), error = $state('');
  const cats = $derived(new Map($componentCategories.map(c => [c.id, c.name])));
  const pieces = $derived(piecesOf(component.id, $componentPieces));
  const dateTime = (s?: number) => s ? new Date(s * 1000).toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`;
  const num = (v: number) => (Math.round(v * 100) / 100).toLocaleString($locale === 'en' ? 'en-GB' : $locale);
  const mm = (cm: number) => Math.round(cm * 10);

  // ---- Model: preview and structure (opened on request; a model that cannot be read is flagged) ----
  let Preview = $state<SvelteComponent<{ model: PreparedCustomModel }> | null>(null);
  let prepared = $state.raw<PreparedCustomModel | null>(null), modelError = $state(''), modelBusy = $state(false), showModel = $state(false);
  let structure = $state<{ meshes: number; materials: number; named: string[] } | null>(null);
  $effect(() => { void component.id; showModel = false; mode = 'view'; error = ''; });
  $effect(() => {
    const m = component.info.model;
    if (!showModel || !m) return;
    const controller = new AbortController();
    let mine: PreparedCustomModel | null = null;
    modelBusy = true; modelError = ''; prepared = null; structure = null;
    void Promise.all([previewModel(m, controller.signal), import('$lib/components/sidebar/CustomModelPreview.svelte')])
      .then(([p, c]) => {
        if (controller.signal.aborted) { p.dispose(); return; }
        mine = p; Preview = c.default as typeof Preview; prepared = p;
        // What the file is made of: separate meshes are what a future extraction into sub-components would start from.
        const mats = new Set<unknown>(), named: string[] = [];
        let meshes = 0;
        (p.scene as { traverse(fn: (o: { isMesh?: boolean; name?: string; material?: unknown }) => void): void }).traverse(o => {
          if (!o.isMesh) return;
          meshes++;
          for (const mat of [o.material].flat()) mats.add(mat);
          if (o.name && !named.includes(o.name) && named.length < 12) named.push(o.name);
        });
        structure = { meshes, materials: mats.size, named };
      })
      .catch(e => { if (!controller.signal.aborted) modelError = e instanceof Error ? e.message : String(e); })
      .finally(() => { if (!controller.signal.aborted) modelBusy = false; });
    return () => { controller.abort(); prepared = null; mine?.dispose(); };
  });

  // ---- Details ----
  type Row = { label: string; value: string; mono?: boolean };
  const rows = $derived.by((): Row[] => {
    const i = component.info, out: Row[] = [{ label: $t('parts.code'), value: component.id, mono: true }];
    out.push({ label: $t('cat.sku'), value: i.sku ?? '—', mono: !!i.sku });
    if (i.manufacturer) out.push({ label: $t('parts.manufacturer'), value: i.manufacturer });
    out.push({ label: $t('cat.category'), value: [i.category && cats.get(i.category), i.subcategory && cats.get(i.subcategory)].filter(Boolean).join(' › ') || $t('parts.uncategorised') });
    const s = sizeMm(component, $componentPieces);
    if (s) out.push({ label: $t('parts.sizeLwh'), value: sizeText(s) + (i.dimensions ? '' : ` (${$t('parts.fromLayout')})`) });
    if (component.size) out.push({ label: $t('parts.sheetSize'), value: `${component.size} mm` });
    if (i.material) out.push({ label: $t('cat.material'), value: i.material });
    if (i.finish) out.push({ label: $t('cat.finish'), value: i.finish });
    if (i.colour) out.push({ label: $t('cat.colour'), value: i.colour });
    if (i.weight != null) out.push({ label: $t('cat.weight'), value: `${num(i.weight)} kg` });
    if (i.unitPrice != null) out.push({ label: $t('parts.unitPrice'), value: formatMoney(i.unitPrice, i.currency ?? 'INR', $locale) });
    if (component.priceDouble != null) out.push({ label: $t('parts.costPrice'), value: formatRupees(component.priceDouble) });
    // The pedestal is a product of its own in the cost sheet: priced there, not as a part.
    const pedestal = kindsOf(component.id, $componentPieces).includes('pedestal') && component.kind === 'uncosted';
    out.push({ label: $t('parts.make'), value: pedestal ? $t('parts.pedestalPriced', { price: formatRupees(piecePrice('pedestal', 0) ?? 0) }) : $t(`parts.make.${component.kind}`) });
    // How the workstation designer uses it (Phase 5).
    if (i.modelFit) out.push({ label: $t('parts.modelFit'), value: $t(`parts.modelFit.${i.modelFit}`) });
    if (i.modelTurn) out.push({ label: $t('parts.modelTurn'), value: $t(`parts.modelTurn.${i.modelTurn}`) });
    if (i.connection) out.push({ label: $t('parts.connection'), value: $t(`assembly.conn.${i.connection}`) });
    if (i.mounting) out.push({ label: $t('parts.mounting'), value: $t(`assembly.mount.${i.mounting}`) });
    if (i.fitsWith?.length) out.push({ label: $t('parts.fitsWith'), value: i.fitsWith.map(id => $components.find(c => c.id === id)?.name ?? id).join(', ') });
    out.push({ label: $t('cat.updated'), value: dateTime(component.updatedAt) });
    return out;
  });

  async function toggleArchived() {
    const archiving = component.status === 'active';
    if (archiving && !confirm($t(usage ? 'parts.archiveConfirmUsed' : 'parts.archiveConfirm', { name: component.name, count: usage }))) return;
    busy = 'status'; error = '';
    try {
      const c = await setComponentArchived(component, archiving);
      onchanged(c, $t(archiving ? 'parts.archivedOne' : 'parts.restoredOne', { name: c.name }));
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ''; }
  }

  // ---- Edit ----
  let draft = $state<ComponentDraft>(untrack(() => draftOf(component)));   // set again by edit()
  let problems = $state<Partial<Record<ComponentField, string>>>({});
  let picture = $state<string | null>(null), pendingImage = $state<string | null>(null), imageError = $state('');
  let checked = $state.raw<CheckedModel | null>(null), modelStep = $state<'checking' | 'optimizing' | ''>(''), modelPickError = $state('');
  function edit() {
    draft = draftOf(component); problems = {}; pendingImage = null; imageError = ''; checked?.prepared.dispose(); checked = null; modelPickError = '';
    mode = 'edit';
  }
  $effect(() => {
    const h = mode === 'edit' ? (pendingImage ? null : draft.image) : component.info.image;
    if (pendingImage) { picture = pendingImage; return; }
    picture = null;
    if (h) void imageSrc(h).then(s => picture = s).catch(() => picture = null);
  });
  const subs = $derived($componentCategories.filter(c => c.parent === draft.category));
  // Compatible components: any other component, found by name, code or SKU.
  let fitsFilter = $state('');
  const fitsChoices = $derived.by(() => {
    const q = fitsFilter.trim().toLowerCase();
    return $components.filter(c => c.id !== component.id && (c.status === 'active' || draft.fitsWith.includes(c.id))
      && (!q || [c.name, c.id, c.info.sku].some(v => v?.toLowerCase().includes(q))));
  });
  function toggleFits(id: string) { draft.fitsWith = draft.fitsWith.includes(id) ? draft.fitsWith.filter(f => f !== id) : [...draft.fitsWith, id]; }
  const taken = $derived(new Set($components.filter(c => c.id !== component.id && c.info.sku).map(c => c.info.sku!.toLowerCase())));

  async function pickImage(e: Event) {
    const input = e.currentTarget as HTMLInputElement, file = input.files?.[0];
    input.value = ''; imageError = '';
    if (!file) return;
    try { pendingImage = await prepareImage(file); } catch (err) { imageError = err instanceof Error ? err.message : String(err); }
  }
  async function pickModel(e: Event) {
    const input = e.currentTarget as HTMLInputElement, file = input.files?.[0];
    input.value = '';
    if (!file) return;
    checked?.prepared.dispose(); checked = null; modelPickError = ''; modelStep = 'checking';
    try {
      const [m, c] = await Promise.all([checkModelFile(file, undefined, s => modelStep = s), Preview ? null : import('$lib/components/sidebar/CustomModelPreview.svelte')]);
      if (c) Preview = c.default as typeof Preview;
      checked = m;
      // No size typed yet: take the model's.
      if (!draft.l && !draft.w && !draft.h) {
        const k = { mm: 10, cm: 1, m: 0.01, in: 1 / 2.54 }[draft.unit];
        const r = (v: number) => String(Math.round(v * k * 10) / 10);
        draft.l = r(m.size.width); draft.w = r(m.size.depth); draft.h = r(m.size.height);
      }
    } catch (err) { modelPickError = err instanceof Error ? err.message : String(err); }
    finally { modelStep = ''; }
  }
  function cancel() { checked?.prepared.dispose(); checked = null; mode = 'view'; }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    problems = checkComponent(draft, $componentCategories, taken);
    if (Object.keys(problems).length) {
      error = $t('parts.fixFields');
      document.getElementById(`cp-${Object.keys(problems)[0]}`)?.focus();
      return;
    }
    error = '';
    try {
      const out = { ...draft };
      if (pendingImage) { busy = $t('cat.uploadingPicture'); out.image = await uploadImage(pendingImage); }
      if (checked) { busy = $t('cat.uploadingModel'); out.model = await checked.upload(); }
      busy = $t('cat.saving');
      const replaced = !!checked && !!component.info.model;
      const c = await updateComponent(component, out);
      checked?.prepared.dispose(); checked = null; pendingImage = null; mode = 'view';
      onchanged(c, replaced ? $t('parts.modelReplaced', { name: c.name, version: c.info.modelVersion ?? 1 }) : $t('parts.savedOne', { name: c.name }));
    } catch (err) { error = err instanceof Error ? err.message : String(err); }
    finally { busy = ''; }
  }
  const p = (f: ComponentField) => problems[f];
</script>

{#snippet err(f: ComponentField)}{#if p(f)}<span class="cp-ferr" id="cp-{f}-err">{p(f)}</span>{/if}{/snippet}

<aside class="cp sh-card" aria-labelledby="cp-title">
  <header class="cp-head">
    <div class="cp-pic"><ComponentThumb {component} piece={pieces[0]} size={72} /></div>
    <div class="cp-title">
      <p class="cp-kicker">{$t('parts.component')}{#if component.status === 'archived'} · <span class="sh-badge archived">{$t('cat.archived')}</span>{/if}</p>
      <h2 id="cp-title">{component.name}</h2>
      <p class="cp-sub mono">{component.info.sku ?? component.id}</p>
    </div>
    <button type="button" class="cp-x" onclick={onclose} aria-label={$t('shell.item.close')} title={$t('shell.item.close')}><Icon name="close" size={18} /></button>
  </header>

  {#if mode === 'view'}
    <div class="cp-body">
      <div class="cp-acts">
        <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" onclick={edit} disabled={!!busy}><Icon name="settings" size={15} />{$t('parts.edit')}</button>
        <button type="button" class="sh-btn sh-btn-sm" onclick={toggleArchived} disabled={!!busy}
          title={component.status === 'active' ? $t('parts.archiveHint') : undefined}>{component.status === 'active' ? $t('cat.archive') : $t('cat.restore')}</button>
        <a class="sh-btn sh-btn-sm sh-btn-ghost" href="{base}/designer" title={$t('parts.openDesignerHint')}><Icon name="workstation" size={15} />{$t('parts.openDesigner')}</a>
      </div>
      {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
      {#if component.info.description}<p class="cp-desc">{component.info.description}</p>{/if}

      <dl class="cp-rows">
        {#each rows as r (r.label)}<div><dt>{r.label}</dt><dd class:mono={r.mono}>{r.value}</dd></div>{/each}
      </dl>

      <section class="cp-sec">
        <h3>{$t('parts.layoutSizes')}</h3>
        {#if pieces.length}
          <ul class="cp-pieces">
            {#each pieces as pc, i (i)}<li><span>{$t(`workstation.kind.${pc.kind}`)}</span><span class="mono">{mm(pc.w)} × {mm(pc.d)} × {mm(pc.h)} mm</span></li>{/each}
          </ul>
        {:else}<p class="cp-muted">{$t('parts.notLaidOut')}</p>{/if}
        <p class="cp-muted">{usage ? $t(usage === 1 ? 'parts.usedByOne' : 'parts.usedBy', { count: usage }) : $t('parts.usedByNone')}</p>
      </section>

      <section class="cp-sec">
        <h3>{$t('cat.model3d')}</h3>
        {#if component.info.model}{@const m = component.info.model}
          <p class="cp-model"><Icon name="cube" size={15} /><span><b>{m.filename}</b> · {mb(m.bytes)} · {$t('parts.version', { version: component.info.modelVersion ?? 1 })}
            {#if m.width}<br /><span class="cp-muted">{num(m.width)} × {num(m.depth ?? 0)} × {num(m.height ?? 0)} cm</span>{/if}</span></p>
          {#if !showModel}
            <button type="button" class="sh-btn sh-btn-sm" onclick={() => showModel = true}><Icon name="cube" size={15} />{$t('parts.previewModel')}</button>
          {:else if modelBusy}
            <p class="cp-status" role="status"><span class="spin" aria-hidden="true"></span>{$t('parts.modelLoading')}</p>
          {:else if modelError}
            <p class="sh-alert" role="alert" data-model-invalid>{$t('parts.modelInvalid', { reason: modelError })}</p>
          {:else if prepared && Preview}
            <div class="cp-preview"><Preview model={prepared} /></div>
            {#if structure}
              <p class="cp-muted" data-structure>{$t('parts.structure', { meshes: structure.meshes, materials: structure.materials })}
                {#if structure.meshes > 1}{' '}{$t('parts.structureMulti')}{/if}</p>
              {#if structure.named.length > 1}<p class="cp-names">{structure.named.join(' · ')}</p>{/if}
            {/if}
          {/if}
        {:else}
          <p class="cp-muted">{$t('parts.noModel')}</p>
        {/if}
        {#if component.info.modelHistory?.length}
          <details class="cp-hist">
            <summary>{$t('parts.earlierVersions', { count: component.info.modelHistory.length })}</summary>
            <ul>{#each [...component.info.modelHistory].reverse() as h (h.version + h.hash)}
              <li><span>{$t('parts.version', { version: h.version })}</span><span>{h.filename} · {mb(h.bytes)}</span><span class="cp-muted">{$t('parts.replacedOn', { date: dateTime(h.replacedAt) })}</span></li>
            {/each}</ul>
            <p class="cp-muted">{$t('parts.versionsHelp')}</p>
          </details>
        {/if}
      </section>
    </div>
  {:else}
    <form class="cp-body cp-form" onsubmit={save} novalidate>
      <p class="cp-muted">{$t('parts.editHelp')}</p>
      <label><span class="sh-label">{$t('cat.name')} *</span>
        <input class="sh-input" id="cp-name" bind:value={draft.name} maxlength="120" required aria-invalid={!!p('name')} aria-describedby={p('name') ? 'cp-name-err' : undefined} />{@render err('name')}</label>
      <div class="cp-grid">
        <label><span class="sh-label">{$t('cat.sku')}</span>
          <input class="sh-input mono" id="cp-sku" bind:value={draft.sku} maxlength="48" autocomplete="off" spellcheck="false" aria-invalid={!!p('sku')} aria-describedby={p('sku') ? 'cp-sku-err' : undefined} />{@render err('sku')}</label>
        <label><span class="sh-label">{$t('parts.manufacturer')}</span>
          <input class="sh-input" id="cp-manufacturer" bind:value={draft.manufacturer} maxlength="80" aria-invalid={!!p('manufacturer')} />{@render err('manufacturer')}</label>
        <label><span class="sh-label">{$t('cat.category')}</span>
          <select class="sh-select" id="cp-category" bind:value={draft.category} onchange={() => draft.subcategory = ''} aria-invalid={!!p('category')}>
            <option value="">{$t('parts.uncategorised')}</option>
            {#each $componentCategories.filter(c => !c.parent) as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
          </select>{@render err('category')}</label>
        <label><span class="sh-label">{$t('cat.subcategory')}</span>
          <select class="sh-select" id="cp-subcategory" bind:value={draft.subcategory} disabled={!subs.length} aria-invalid={!!p('subcategory')}>
            <option value="">—</option>
            {#each subs as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
          </select>{@render err('subcategory')}</label>
      </div>
      <label><span class="sh-label">{$t('cat.description')}</span>
        <textarea class="sh-input" id="cp-description" rows="3" bind:value={draft.description} maxlength="2000"></textarea>{@render err('description')}</label>

      <fieldset class="cp-size"><legend class="sh-label">{$t('parts.sizeLwh')}</legend>
        <input class="sh-input" id="cp-l" type="number" min="0" step="any" bind:value={draft.l} aria-label={$t('parts.length')} placeholder={$t('parts.lengthShort')} aria-invalid={!!p('l')} />
        <input class="sh-input" id="cp-w" type="number" min="0" step="any" bind:value={draft.w} aria-label={$t('parts.width')} placeholder={$t('parts.widthShort')} aria-invalid={!!p('w')} />
        <input class="sh-input" id="cp-h" type="number" min="0" step="any" bind:value={draft.h} aria-label={$t('parts.height')} placeholder={$t('parts.heightShort')} aria-invalid={!!p('h')} />
        <select class="sh-select" bind:value={draft.unit} aria-label={$t('cat.unit')}>{#each COMPONENT_UNITS as u (u)}<option value={u}>{u}</option>{/each}</select>
      </fieldset>
      {#if p('l') || p('w') || p('h')}<span class="cp-ferr">{p('l') ?? p('w') ?? p('h')}</span>{/if}
      <p class="cp-muted">{$t('parts.sizeHelp')}</p>

      <div class="cp-grid">
        <label><span class="sh-label">{$t('cat.material')}</span><input class="sh-input" id="cp-material" bind:value={draft.material} maxlength="80" />{@render err('material')}</label>
        <label><span class="sh-label">{$t('cat.finish')}</span><input class="sh-input" id="cp-finish" bind:value={draft.finish} maxlength="80" />{@render err('finish')}</label>
        <label><span class="sh-label">{$t('cat.colour')}</span><input class="sh-input" id="cp-colour" bind:value={draft.colour} maxlength="60" />{@render err('colour')}</label>
        <label><span class="sh-label">{$t('parts.weightKg')}</span><input class="sh-input" id="cp-weight" type="number" min="0" step="any" bind:value={draft.weight} aria-invalid={!!p('weight')} />{@render err('weight')}</label>
        <label><span class="sh-label">{$t('parts.unitPrice')}</span><input class="sh-input" id="cp-unitPrice" type="number" min="0" step="any" bind:value={draft.unitPrice} aria-invalid={!!p('unitPrice')} />{@render err('unitPrice')}</label>
        <label><span class="sh-label">{$t('cat.currency')}</span><input class="sh-input mono" id="cp-currency" bind:value={draft.currency} maxlength="3" placeholder="INR" oninput={() => draft.currency = draft.currency.toUpperCase()} aria-invalid={!!p('currency')} />{@render err('currency')}</label>
      </div>
      <p class="cp-muted">{$t('parts.priceHelp')}</p>

      <section class="cp-sec">
        <h3>{$t('cat.picture')}</h3>
        <div class="cp-media">
          <div class="cp-pic big">{#if picture}<img src={picture} alt={$t('cat.picturePreview')} />{:else}<Icon name="image" size={28} />{/if}</div>
          <div class="cp-acts">
            <label class="sh-btn sh-btn-sm cp-file"><Icon name="upload" size={15} />{draft.image || pendingImage ? $t('cat.replacePicture') : $t('cat.uploadPicture')}
              <input type="file" accept={IMAGE_TYPES.join(',')} onchange={pickImage} /></label>
            {#if draft.image || pendingImage}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => { draft.image = null; pendingImage = null; }}>{$t('cat.remove')}</button>{/if}
          </div>
        </div>
        {#if imageError}<p class="cp-ferr" role="alert">{imageError}</p>{/if}
      </section>

      <section class="cp-sec">
        <h3>{$t('cat.model3d')}</h3>
        {#if modelStep}<p class="cp-status" role="status"><span class="spin" aria-hidden="true"></span>{modelStep === 'optimizing' ? $t('cat.modelOptimizing') : $t('cat.modelChecking')}</p>
        {:else if checked}
          <p class="cp-status ok" role="status"><Icon name="cube" size={15} />{draft.model ? $t('parts.modelWillReplace', { version: (component.info.modelVersion ?? 0) + 1 }) : $t('parts.modelWillAdd')}</p>
          {#if checked.optimized}<p class="cp-muted">{$t('parts.modelOptimizedShort', { before: mb(checked.optimized.bytesBefore), after: mb(checked.optimized.bytesAfter) })}</p>{/if}
          {#if Preview}<div class="cp-preview"><Preview model={checked.prepared} /></div>{/if}
        {:else if draft.model}<p class="cp-status ok"><Icon name="cube" size={15} />{draft.model.filename} · {mb(draft.model.bytes)} · {$t('parts.version', { version: component.info.modelVersion ?? 1 })}</p>
        {:else}<p class="cp-muted">{$t('parts.noModel')}</p>{/if}
        {#if modelPickError}<p class="cp-ferr" role="alert">{$t('cat.modelInvalid', { reason: modelPickError })}</p>{/if}
        <div class="cp-acts">
          <label class="sh-btn sh-btn-sm cp-file" aria-disabled={!!modelStep}><Icon name="upload" size={15} />{draft.model || checked ? $t('cat.replaceModel') : $t('cat.uploadModel')}
            <input type="file" accept=".glb,model/gltf-binary" disabled={!!modelStep} onchange={pickModel} /></label>
          {#if draft.model || checked}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => { checked?.prepared.dispose(); checked = null; draft.model = null; }}>{$t('cat.remove')}</button>{/if}
        </div>
        <p class="cp-muted">{$t('parts.modelHelp')}</p>
      </section>

      <section class="cp-sec" aria-labelledby="cp-assembly">
        <h3 id="cp-assembly">{$t('parts.assembly')}</h3>
        <p class="cp-muted">{$t('parts.assemblyHelp')}</p>
        <div class="cp-grid">
          <label><span class="sh-label">{$t('parts.modelFit')}</span>
            <select class="sh-select" id="cp-modelFit" bind:value={draft.modelFit}>
              <option value="">{$t('parts.modelFit.fixed')}</option>
              {#each MODEL_FITS.filter(f => f !== 'fixed') as f (f)}<option value={f}>{$t(`parts.modelFit.${f}`)}</option>{/each}
            </select></label>
          <label><span class="sh-label">{$t('parts.modelTurn')}</span>
            <select class="sh-select" id="cp-modelTurn" bind:value={draft.modelTurn}>
              {#each MODEL_TURNS as turn (turn)}<option value={turn}>{$t(`parts.modelTurn.${turn}`)}</option>{/each}
            </select></label>
          <label><span class="sh-label">{$t('parts.connection')}</span>
            <select class="sh-select" id="cp-connection" bind:value={draft.connection}>
              <option value="">{$t('parts.notGiven')}</option>
              {#each CONNECTIONS as c (c)}<option value={c}>{$t(`assembly.conn.${c}`)}</option>{/each}
            </select></label>
          <label><span class="sh-label">{$t('parts.mounting')}</span>
            <select class="sh-select" id="cp-mounting" bind:value={draft.mounting}>
              <option value="">{$t('parts.notGiven')}</option>
              {#each MOUNTINGS as m (m)}<option value={m}>{$t(`assembly.mount.${m}`)}</option>{/each}
            </select></label>
        </div>
        <details class="cp-fits">
          <summary><span class="sh-label">{$t('parts.fitsWith')}</span>
            <span class="cp-muted">{draft.fitsWith.length ? $t('parts.fitsWithCount', { count: draft.fitsWith.length }) : $t('parts.anyComponent')}</span></summary>
          <p class="cp-muted">{$t('parts.fitsWithHelp')}</p>
          <input class="sh-input" type="search" bind:value={fitsFilter} placeholder={$t('parts.fitsWithFilter')} aria-label={$t('parts.fitsWithFilter')} />
          <ul>
            {#each fitsChoices as c (c.id)}
              <li><label><input type="checkbox" checked={draft.fitsWith.includes(c.id)} onchange={() => toggleFits(c.id)} />
                <span>{c.name}</span> <code>{c.id}</code></label></li>
            {/each}
          </ul>
        </details>
      </section>

      {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
      <div class="cp-foot">
        <span class="cp-status" role="status">{busy}</span>
        <button type="button" class="sh-btn" onclick={cancel} disabled={!!busy}>{$t('cat.cancel')}</button>
        <button type="submit" class="sh-btn sh-btn-primary" disabled={!!busy || !!modelStep}>{$t('cat.save')}</button>
      </div>
    </form>
  {/if}
</aside>

<style>
  .cp { display: flex; flex-direction: column; min-width: 0; max-height: calc(100vh - 120px); position: sticky; top: 16px; overflow: hidden; }
  .cp-head { display: grid; grid-template-columns: 72px 1fr auto; gap: 12px; align-items: center; padding: 14px 14px 12px 16px; border-bottom: 1px solid var(--sh-line); }
  .cp-pic { width: 72px; height: 72px; border-radius: 10px; background: #f3f1ec; display: grid; place-items: center; overflow: hidden; }
  .cp-pic.big { width: 112px; height: 112px; }
  .cp-pic img { width: 100%; height: 100%; object-fit: contain; }
  .cp-title { min-width: 0; }
  .cp-kicker { margin: 0 0 2px; font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; color: var(--sh-accent); }
  .cp-title h2 { margin: 0; font-size: 16.5px; font-weight: 650; line-height: 1.25; }
  .cp-sub { margin: 2px 0 0; font-size: 12.5px; color: var(--sh-muted); }
  .cp-x { width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent; color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; align-self: start; }
  .cp-x:hover { background: #efece5; }
  .cp-x:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .cp-fits summary { display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
  .cp-fits ul { max-height: 180px; overflow-y: auto; margin: 6px 0 0; padding: 0; list-style: none; border: 1px solid var(--sh-line); border-radius: 8px; }
  .cp-fits li label { display: flex; gap: 8px; align-items: center; padding: 5px 8px; font-size: 13px; }
  .cp-fits code { margin-left: auto; font-size: 11.5px; color: var(--sh-muted); }
  .cp-fits input[type=search] { margin-top: 6px; }
  .cp-body { padding: 14px 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
  .cp-acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .cp-desc { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--sh-ink-2); white-space: pre-line; }
  .cp-rows { margin: 0; display: grid; gap: 0; border: 1px solid var(--sh-line); border-radius: 10px; }
  .cp-rows div { display: grid; grid-template-columns: 130px 1fr; gap: 10px; padding: 7px 12px; border-bottom: 1px solid var(--sh-line); font-size: 13px; }
  .cp-rows div:last-child { border-bottom: 0; }
  .cp-rows dt { color: var(--sh-muted); }
  .cp-rows dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .cp-sec h3 { margin: 4px 0 8px; font-size: 13px; font-weight: 650; }
  .cp-pieces { list-style: none; margin: 0 0 6px; padding: 0; font-size: 13px; }
  .cp-pieces li { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; border-bottom: 1px dashed var(--sh-line); }
  .cp-muted { margin: 0; font-size: 12.5px; color: var(--sh-muted); line-height: 1.45; }
  .cp-model { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 8px; font-size: 13px; }
  .cp-model :global(svg) { flex: none; margin-top: 2px; color: var(--sh-accent); }
  .cp-preview { height: 260px; border-radius: 10px; overflow: hidden; margin: 6px 0; }
  .cp-names { margin: 4px 0 0; font: 500 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--sh-ink-2); overflow-wrap: anywhere; }
  .cp-hist { margin-top: 10px; font-size: 12.5px; }
  .cp-hist summary { cursor: pointer; font-weight: 600; }
  .cp-hist ul { list-style: none; margin: 6px 0; padding: 0; }
  .cp-hist li { display: grid; grid-template-columns: 80px 1fr auto; gap: 8px; padding: 4px 0; border-bottom: 1px dashed var(--sh-line); }
  .cp-status { display: flex; gap: 8px; align-items: center; margin: 0; font-size: 13px; color: var(--sh-muted); }
  .cp-status.ok { color: #4a5f26; }
  .spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .cp-form label { display: flex; flex-direction: column; gap: 4px; }
  .cp-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .cp-size { display: grid; grid-template-columns: 1fr 1fr 1fr 78px; gap: 8px; border: 0; padding: 0; margin: 0; }
  .cp-size legend { margin-bottom: 4px; }
  .cp-ferr { font-size: 12px; color: var(--sh-danger); }
  .cp-media { display: flex; gap: 12px; align-items: center; }
  .cp-file { position: relative; overflow: hidden; }
  .cp-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .cp-file:focus-within { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .cp-foot { display: flex; gap: 8px; align-items: center; justify-content: flex-end; position: sticky; bottom: -18px; background: #fff; padding: 10px 0 4px; border-top: 1px solid var(--sh-line); }
  .cp-foot .cp-status { margin-right: auto; }
  .mono { font: 500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
  @media (max-width: 1100px) { .cp { position: static; max-height: none; } }
  @media (max-width: 520px) { .cp-grid { grid-template-columns: 1fr; } .cp-size { grid-template-columns: 1fr 1fr; } .cp-rows div { grid-template-columns: 1fr; gap: 2px; } }
</style>
