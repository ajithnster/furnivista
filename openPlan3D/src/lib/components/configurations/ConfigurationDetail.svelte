<script lang="ts">
  /** A configuration (a saved workstation product): what it is, its lifecycle (submit, approve, return for changes,
   *  supersede, archive, restore), its kept revisions, cloning, and its bills of materials (generate from a revision,
   *  keep, open, make final, export). Approved revisions are kept as they were approved: editing one in the designer
   *  saves the next revision, and a BOM is generated from the revision chosen, never from the live library alone. */
  import { base } from '$app/paths';
  import { t, type TranslationKey } from '$lib/i18n';
  import Icon from '$lib/components/shell/Icon.svelte';
  import BomView from './BomView.svelte';
  import BomReadinessPanel from './BomReadinessPanel.svelte';
  import ComponentIdentityReview from './ComponentIdentityReview.svelte';
  import { cloneProduct, finaliseBom, listBoms, productFamilies, productRevisions, saveBom, setProductStatus,
    type ConfigStatus, type ProductRevision, type StoredBom } from '$lib/workstation/workstationCatalog';
  import { isFrozen, workstationProductThumbnail, type WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import { workstationSpec } from '$lib/workstation/workstationItem';
  import { generateBom, type Bom, type BomSource } from '$lib/workstation/manufacturingBom';
  import { componentCategories } from '$lib/catalog/componentLibrary';
  import type { PartKind, WorkstationConfig } from '$lib/workstation/workstationBom';

  let { product, onopen }: { product: WorkstationProduct; onopen: (id: string) => void } = $props();

  const say = (k: string, v?: Record<string, string | number>) => $t(k as TranslationKey, v);
  const status = $derived<ConfigStatus>(product.status ?? 'draft');
  const rev = $derived(product.revision ?? 1);
  const cfg = $derived(product.build.config);
  const family = $derived($productFamilies.find(f => f.id === cfg?.family));
  const when = (s?: number | null) => s ? new Date(s * 1000).toLocaleString() : '—';

  let revisions = $state<ProductRevision[]>([]), boms = $state<StoredBom<Bom>[]>([]);
  let loadError = $state(''), busy = $state(''), error = $state(''), message = $state('');
  let image = $state<string | null>(null);
  let who = $state(''), note = $state('');
  try { who = localStorage.getItem('officein.reviewer') ?? ''; } catch { /* fine */ }

  async function refresh() {
    loadError = '';
    try { [revisions, boms] = await Promise.all([productRevisions(product.id), listBoms<Bom>(product.id)]); }
    catch (e) { loadError = e instanceof Error ? e.message : String(e); }
  }
  $effect(() => { void product.id; void product.revision; void product.status; void refresh(); });
  $effect(() => { const p = product; image = null; void workstationProductThumbnail(p, 640).then(u => { if (p === product) image = u; }); });

  async function act(what: ConfigStatus | 'restore', of?: number) {
    if (what === 'archived' && !confirm($t('configs.archiveConfirm', { name: product.build.name }))) return;
    busy = what; error = ''; message = '';
    try { localStorage.setItem('officein.reviewer', who.trim()); } catch { /* fine */ }
    try {
      await setProductStatus(product.id, what, { by: who.trim() || undefined, note: note.trim() || undefined, ...(of ? { revision: of } : {}) });
      message = $t(`configs.did.${what}` as TranslationKey, { revision: of ?? rev });
      note = '';
      await refresh();
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ''; }
  }

  // ---- Clone ----
  let cloneOpen = $state(false), cloneName = $state(''), cloneFrom = $state(0), cloneUse = $state<'same' | 'standard' | 'customer'>('same');
  let cloneCustomer = $state(''), cloneProject = $state('');
  function openClone() {
    cloneName = $t('configs.copyName', { name: product.build.name }); cloneFrom = rev; cloneUse = 'same';
    cloneCustomer = cfg?.customer ?? ''; cloneProject = cfg?.project ?? ''; cloneOpen = true;
  }
  async function doClone(e: SubmitEvent) {
    e.preventDefault();
    busy = 'clone'; error = '';
    try {
      const copy = await cloneProduct(product.id, cloneName.trim(), cloneFrom === rev ? undefined : cloneFrom,
        cloneUse === 'same' ? undefined : cloneUse === 'standard' ? { use: 'standard' } : { use: 'customer', customer: cloneCustomer.trim(), project: cloneProject.trim() });
      cloneOpen = false;
      onopen(copy.id);
    } catch (err) { error = err instanceof Error ? err.message : String(err); }
    finally { busy = ''; }
  }

  // ---- Revisions a BOM can be generated from ----
  interface Source { revision: number; status: string; name: string; build: WorkstationProduct['build']; partColors: Record<string, string>; createdAt?: number; current: boolean }
  const sources = $derived.by((): Source[] => {
    const kept: Source[] = revisions.map(r => ({ revision: r.revision, status: r.status, name: r.name, build: r.build, partColors: r.partColors, createdAt: r.createdAt, current: r.revision === rev }));
    if (!kept.some(k => k.revision === rev))
      kept.push({ revision: rev, status, name: product.build.name, build: product.build, partColors: product.partColors, createdAt: product.updatedAt, current: true });
    else if (status === 'archived') for (const k of kept) if (k.current) k.status = 'archived';
    return kept.sort((a, b) => b.revision - a.revision);
  });
  let fromRev = $state<number | null>(null);
  const chosen = $derived(sources.find(s => s.revision === fromRev) ?? sources.find(s => s.status === 'approved') ?? sources[0]);

  // ---- BOMs ----
  let preview = $state<Bom | null>(null);
  let openBomId = $state<string | null>(null);
  const opened = $derived(openBomId ? boms.find(b => b.id === openBomId) ?? null : null);
  const keptBom = (b: StoredBom<Bom>): Bom => ({ ...b.data, revision: b.revision, status: b.status });
  const shownBom = $derived(preview ?? (opened ? keptBom(opened) : null));
  const previousBom = $derived.by(() => {
    const at = opened ? opened.revision : Infinity;
    const prev = boms.filter(b => b.revision < at).sort((a, b) => b.revision - a.revision)[0];
    return prev ? keptBom(prev) : null;
  });

  function generate() {
    if (!chosen) return;
    error = ''; message = '';
    const src: BomSource = { productId: product.id, name: chosen.name, revision: chosen.revision, status: chosen.status,
      build: chosen.build, partColors: chosen.partColors, createdAt: product.createdAt, updatedAt: chosen.createdAt ?? product.updatedAt };
    try {
      preview = generateBom(src, { say, language: 'en', family, categories: new Map($componentCategories.map(c => [c.id, c.name])),
        kindName: (k: PartKind) => $t(`workstation.kind.${k}` as TranslationKey) });
      openBomId = null;
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  async function keep() {
    if (!preview) return;
    busy = 'keep'; error = '';
    try {
      const saved = await saveBom<Bom>(product.id, preview.summary.revision, preview);
      boms = [saved, ...boms.filter(b => b.id !== saved.id)];
      preview = null; openBomId = saved.id;
      message = $t('bom.kept', { revision: saved.revision });
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ''; }
  }
  async function makeFinal() {
    if (!opened) return;
    busy = 'final'; error = '';
    try { localStorage.setItem('officein.reviewer', who.trim()); } catch { /* fine */ }
    try {
      await finaliseBom(opened.id, who.trim() || undefined);
      boms = await listBoms<Bom>(product.id);
      message = $t('bom.madeFinal', { revision: opened.revision });
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ''; }
  }
  const approvedRev = (n: number) => revisions.some(r => r.revision === n && r.status === 'approved');
</script>

<div class="detail" data-testid="config-detail">
  <div class="top">
    <div class="sh-card pic">{#if image}<img src={image} alt={product.build.name} />{:else}<span class="spin" aria-hidden="true"></span>{/if}</div>
    <div class="sh-card about">
      <div class="title">
        <h2>{product.build.name}</h2>
        <span class="badge s-{status}" data-testid="config-status">{$t(`config.status.${status}` as TranslationKey)}</span>
        <span class="rev" data-testid="config-revision">{$t('configs.rev', { revision: rev })}</span>
      </div>
      <p class="spec">{workstationSpec(product.build as WorkstationConfig)}</p>
      <dl>
        <dt>{$t('configs.col.config')}</dt><dd class="mono" data-testid="config-id">{cfg?.id ?? '—'}</dd>
        <dt>{$t('configs.col.family')}</dt><dd>{family?.name ?? '—'}{cfg?.preset ? ` · ${cfg.preset}` : ''}</dd>
        <dt>{$t('configs.col.use')}</dt><dd>{cfg?.use === 'customer' ? $t('config.customerDesign') : $t('config.useStandard')}</dd>
        {#if cfg?.customer}<dt>{$t('config.customer')}</dt><dd>{cfg.customer}</dd>{/if}
        {#if cfg?.project}<dt>{$t('config.projectRef')}</dt><dd>{cfg.project}</dd>{/if}
        {#if cfg?.basedOn}<dt>{$t('configs.basedOn')}</dt><dd class="mono">{cfg.basedOn}</dd>{/if}
        <dt>{$t('configs.created')}</dt><dd>{when(product.createdAt)}</dd>
        <dt>{$t('configs.col.updated')}</dt><dd>{when(product.updatedAt)}</dd>
      </dl>
      <p class="muted small">{cfg?.use === 'customer' ? $t('configs.customerNotInLibrary') : status === 'archived' ? $t('configs.archivedNotOffered') : $t('configs.standardInLibrary')}</p>
    </div>
  </div>

  <section class="sh-card lifecycle" aria-labelledby="cd-life">
    <h3 id="cd-life">{$t('configs.lifecycle')}</h3>
    <ol class="steps" aria-label={$t('configs.lifecycle')}>
      {#each ['draft', 'submitted', 'approved', 'superseded'] as st (st)}<li class:on={status === st}>{$t(`config.status.${st}` as TranslationKey)}</li>{/each}
    </ol>
    <p class="muted small">{$t(`configs.help.${status}` as TranslationKey)}</p>
    <div class="who">
      <label><span class="sh-label">{$t('configs.who')}</span><input class="sh-input" id="cd-who" bind:value={who} maxlength="80" placeholder={$t('configs.whoPlaceholder')} /></label>
      <label class="grow"><span class="sh-label">{$t('configs.note')}</span><input class="sh-input" id="cd-note" bind:value={note} maxlength="500" /></label>
    </div>
    <div class="actions">
      {#if status === 'draft'}
        <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" data-testid="cd-submit" disabled={!!busy} onclick={() => act('submitted')}>{$t('configs.submit')}</button>
      {:else if status === 'submitted'}
        <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" data-testid="cd-approve" disabled={!!busy || !who.trim()} title={who.trim() ? '' : $t('configs.whoNeeded')} onclick={() => act('approved', rev)}>{$t('configs.approve')}</button>
        <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-return" disabled={!!busy} onclick={() => act('draft')}>{$t('configs.returnDraft')}</button>
      {:else if status === 'approved'}
        <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-supersede" disabled={!!busy} onclick={() => act('superseded', rev)}>{$t('configs.supersede')}</button>
      {/if}
      {#if status === 'archived'}
        <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-restore" disabled={!!busy} onclick={() => act('restore')}>{$t('configs.restore')}</button>
      {:else}
        <a class="sh-btn sh-btn-sm" data-testid="cd-edit" href="{base}/designer?product={encodeURIComponent(product.id)}">
          <Icon name="workstation" size={15} />{isFrozen(product) ? $t('configs.editAsRevision', { revision: rev + 1 }) : $t('configs.edit')}</a>
      {/if}
      <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-clone" disabled={!!busy} onclick={openClone}>{$t('configs.clone')}</button>
      {#if status !== 'archived'}<button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" data-testid="cd-archive" disabled={!!busy} onclick={() => act('archived')}>{$t('configs.archive')}</button>{/if}
    </div>
    {#if cloneOpen}
      <form class="clone" onsubmit={doClone} data-testid="cd-clone-form">
        <div class="grid">
          <label><span class="sh-label">{$t('configs.cloneName')}</span><input class="sh-input" id="cd-clone-name" bind:value={cloneName} maxlength="80" required /></label>
          <label><span class="sh-label">{$t('configs.cloneFrom')}</span>
            <select class="sh-select" bind:value={cloneFrom}>{#each sources as s (s.revision)}<option value={s.revision}>{$t('configs.rev', { revision: s.revision })} · {$t(`config.status.${s.status}` as TranslationKey)}</option>{/each}</select></label>
          <label><span class="sh-label">{$t('configs.cloneAs')}</span>
            <select class="sh-select" id="cd-clone-use" bind:value={cloneUse}>
              <option value="same">{$t('configs.cloneSame')}</option>
              <option value="standard">{$t('configs.cloneStandard')}</option>
              <option value="customer">{$t('configs.cloneCustomer')}</option>
            </select></label>
          {#if cloneUse === 'customer'}
            <label><span class="sh-label">{$t('config.customer')}</span><input class="sh-input" id="cd-clone-customer" bind:value={cloneCustomer} maxlength="80" /></label>
            <label><span class="sh-label">{$t('config.projectRef')}</span><input class="sh-input" bind:value={cloneProject} maxlength="80" /></label>
          {/if}
        </div>
        <p class="muted small">{cloneUse === 'standard' ? $t('configs.cloneStandardHelp') : $t('configs.cloneHelp')}</p>
        <div class="actions">
          <button type="submit" class="sh-btn sh-btn-sm sh-btn-primary" data-testid="cd-clone-go" disabled={!!busy || !cloneName.trim()}>{$t('configs.cloneGo')}</button>
          <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => cloneOpen = false}>{$t('cat.cancel')}</button>
        </div>
      </form>
    {/if}
    <p class="live" role="status">{message}</p>
    {#if error}<p class="sh-alert" role="alert" data-testid="cd-error">{error}</p>{/if}
    {#if loadError}<p class="sh-alert" role="alert">{loadError}</p>{/if}
  </section>

  {#if revisions.length}
    <section class="sh-card revs" aria-labelledby="cd-revs">
      <h3 id="cd-revs">{$t('configs.revisions')}</h3>
      <table class="table" data-testid="cd-revisions">
        <thead><tr><th>{$t('configs.col.revision')}</th><th>{$t('configs.col.status')}</th><th>{$t('configs.submitted')}</th><th>{$t('configs.decided')}</th><th>{$t('configs.note')}</th><th></th></tr></thead>
        <tbody>
          {#each [...revisions].sort((a, b) => b.revision - a.revision) as r (r.revision)}
            <tr>
              <td>{$t('configs.rev', { revision: r.revision })}{r.revision === rev ? ` (${$t('configs.current')})` : ''}</td>
              <td><span class="badge s-{r.status}">{$t(`config.status.${r.status}` as TranslationKey)}</span></td>
              <td>{when(r.createdAt)}</td>
              <td>{r.decidedAt ? `${when(r.decidedAt)}${r.decidedBy ? ` · ${r.decidedBy}` : ''}` : '—'}</td>
              <td>{r.note || '—'}</td>
              <td class="nowrap">
                {#if r.revision !== rev && r.status === 'submitted'}<button type="button" class="sh-link" disabled={!!busy || !who.trim()} onclick={() => act('approved', r.revision)}>{$t('configs.approve')}</button>{/if}
                {#if r.revision !== rev && r.status === 'approved'}<button type="button" class="sh-link" disabled={!!busy} onclick={() => act('superseded', r.revision)}>{$t('configs.supersede')}</button>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}

  <BomReadinessPanel {product} {family} />
  {#if (product.build as WorkstationConfig).parts?.length}<ComponentIdentityReview {product} {who} />{/if}

  <section class="sh-card boms" aria-labelledby="cd-boms">
    <h3 id="cd-boms">{$t('bom.titlePlural')}</h3>
    <p class="muted small">{$t('bom.intro')}</p>
    <div class="gen">
      <label><span class="sh-label">{$t('bom.from')}</span>
        <select class="sh-select" id="cd-bom-from" value={chosen?.revision} onchange={(e) => fromRev = Number((e.currentTarget as HTMLSelectElement).value)}>
          {#each sources as s (s.revision)}<option value={s.revision}>{$t('configs.rev', { revision: s.revision })} · {$t(`config.status.${s.status}` as TranslationKey)}{s.current ? ` (${$t('configs.current')})` : ''}</option>{/each}
        </select></label>
      <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" data-testid="cd-bom-generate" disabled={!chosen || !!busy} onclick={generate}>{$t('bom.generate')}</button>
      {#if preview}
        <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-bom-keep" disabled={!!busy} onclick={keep}>{$t('bom.keep')}</button>
        <button type="button" class="sh-btn sh-btn-sm sh-btn-ghost" onclick={() => preview = null}>{$t('bom.discard')}</button>
      {/if}
      {#if opened && opened.status === 'draft'}
        <button type="button" class="sh-btn sh-btn-sm" data-testid="cd-bom-final" disabled={!!busy || opened.data.validation.errors.length > 0 || !approvedRev(opened.productRevision)}
          title={opened.data.validation.errors.length ? $t('bom.finalBlocked') : !approvedRev(opened.productRevision) ? $t('bom.finalNeedsApproval') : ''} onclick={makeFinal}>{$t('bom.makeFinal')}</button>
      {/if}
    </div>
    {#if chosen && chosen.status !== 'approved'}<p class="note-warn small">{$t('bom.notApprovedSource', { revision: chosen.revision })}</p>{/if}

    {#if boms.length}
      <table class="table kept" data-testid="cd-bom-list">
        <thead><tr><th>{$t('bom.col.bomRevision')}</th><th>{$t('bom.col.fromRevision')}</th><th>{$t('configs.col.status')}</th><th>{$t('bom.f.lines')}</th><th>{$t('bom.f.validation')}</th><th>{$t('configs.created')}</th><th></th></tr></thead>
        <tbody>
          {#each [...boms].sort((a, b) => b.revision - a.revision) as b (b.id)}
            <tr class:sel={openBomId === b.id && !preview}>
              <td>{$t('bom.revisionN', { revision: b.revision })}</td>
              <td>{$t('configs.rev', { revision: b.productRevision })}</td>
              <td><span class="badge b-{b.status}">{$t(`bom.status.${b.status}` as TranslationKey)}</span>{#if b.finalBy}<small>{b.finalBy}</small>{/if}</td>
              <td>{b.data.lines.length}</td>
              <td>{b.data.validation.errors.length ? $t('bom.blocked', { count: b.data.validation.errors.length }) : $t('bom.ready')}</td>
              <td>{when(b.createdAt)}</td>
              <td><button type="button" class="sh-link" data-testid="cd-bom-open" onclick={() => { preview = null; openBomId = b.id; }}>{$t('bom.open')}</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <p class="muted small">{$t('bom.noneKept')}</p>
    {/if}
  </section>

  {#if shownBom}
    {#key shownBom}<BomView bom={shownBom} previous={preview ? (boms.length ? keptBom([...boms].sort((a, b) => b.revision - a.revision)[0]) : null) : previousBom} {image} />{/key}
  {/if}
</div>

<style>
  .detail { display: flex; flex-direction: column; gap: 14px; }
  .top { display: grid; grid-template-columns: minmax(220px, 340px) 1fr; gap: 14px; }
  .pic { display: grid; place-items: center; min-height: 220px; padding: 8px; background: #f6f4ef; }
  .pic img { max-width: 100%; max-height: 300px; object-fit: contain; }
  .about { padding: 14px 18px; }
  .title { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .title h2 { margin: 0; font-size: 19px; }
  .rev { color: var(--sh-muted); font-weight: 600; font-size: 13px; }
  .spec { margin: 4px 0 10px; color: var(--sh-ink-2); font-size: 13.5px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; font-size: 13px; }
  dt { color: var(--sh-muted); }
  dd { margin: 0; }
  .mono { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
  .muted { color: var(--sh-muted); }
  .small { font-size: 12.5px; }
  section { padding: 14px 18px; }
  section h3 { margin: 0 0 8px; font-size: 15px; }
  .steps { list-style: none; display: flex; gap: 0; margin: 0 0 6px; padding: 0; flex-wrap: wrap; }
  .steps li { padding: 4px 14px; font-size: 12.5px; color: var(--sh-muted); border: 1px solid var(--sh-line); margin-left: -1px; background: #fff; }
  .steps li:first-child { border-radius: 999px 0 0 999px; margin-left: 0; }
  .steps li:last-child { border-radius: 0 999px 999px 0; }
  .steps li.on { background: var(--sh-ink); color: #fff; border-color: var(--sh-ink); font-weight: 600; }
  .who { display: flex; gap: 10px; flex-wrap: wrap; margin: 8px 0; }
  .who label { display: flex; flex-direction: column; gap: 4px; min-width: 200px; }
  .who .grow { flex: 1 1 260px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .clone { margin-top: 12px; padding: 12px; border: 1px solid var(--sh-line); border-radius: 10px; background: #faf9f6; }
  .clone .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
  .clone label { display: flex; flex-direction: column; gap: 4px; }
  .live { min-height: 1.2em; margin: 8px 0 0; font-size: 13px; color: #4a5f26; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; background: #efede7; color: var(--sh-ink-2); }
  .badge.s-submitted { background: #fdf1d8; color: #8a5a00; }
  .badge.s-approved, .badge.b-final { background: #e5efd9; color: #3f5a1c; }
  .badge.s-superseded, .badge.b-superseded { background: #ecebe8; color: #6e6a60; }
  .badge.s-archived { background: #f3f1ec; color: #8c877c; }
  .table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 8px 10px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 6px 10px; border-bottom: 1px solid var(--sh-line); }
  .table tr.sel td { background: #f3f0e8; }
  .table small { display: block; color: var(--sh-muted); font-size: 11.5px; }
  .nowrap { white-space: nowrap; }
  .gen { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; margin: 8px 0 10px; }
  .gen label { display: flex; flex-direction: column; gap: 4px; min-width: 240px; }
  .note-warn { color: #8a5a00; margin: 0 0 8px; }
  .kept { margin-top: 6px; }
  .spin { width: 18px; height: 18px; border-radius: 50%; border: 2px solid #cfcabd; border-top-color: var(--sh-accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (max-width: 800px) { .top { grid-template-columns: 1fr; } }
</style>
