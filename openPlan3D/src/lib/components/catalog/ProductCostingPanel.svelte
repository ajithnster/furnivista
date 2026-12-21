<script lang="ts">
  /** One product's manufacturing cost (Phase 8 Step 2B): the calculation as it would be now (from the chosen BOM and
   *  costing date), what differs from the last saved one, the component breakdown, the additional manufacturing cost
   *  lines and every saved calculation. Everything is worked out by the catalogue service; this only shows it. A saved
   *  calculation is never changed: Recalculate saves a new one. Internal: nothing here reaches a quote or a customer. */
  import { base } from '$app/paths';
  import { t, locale } from '$lib/i18n';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import { COST_GROUPS, EXTRA_BASES, EXTRA_CATEGORIES, EXTRA_STATUSES, calculateProductCost, checkExtra, extraBody, extraDraft, loadProductCosting,
    loadSnapshot, saveExtraCost, totalParts, type Calculation, type Changes, type CostingDetail, type ExtraDraft, type ExtraField, type ExtraLine,
    type Snapshot } from '$lib/catalog/productCosting';
  import Icon from '$lib/components/shell/Icon.svelte';

  let { productId, onclose, onchanged }: { productId: string; onclose: () => void; onchanged: () => void } = $props();

  let detail = $state<CostingDetail | null>(null), loadError = $state(''), busy = $state(false), error = $state(''), message = $state('');
  let bom = $state(''), at = $state(''), note = $state('');
  let viewing = $state<(Snapshot & { data: Calculation }) | null>(null);
  let saved = $state<Snapshot | null>(null);       // the calculation just saved, with what changed
  let editing = $state<ExtraDraft | null>(null), problems = $state<Partial<Record<ExtraField, string>>>({}), extraError = $state('');

  async function load(o: { bom?: string; at?: string } = {}) {
    loadError = '';
    try {
      const d = await loadProductCosting(productId, { bom: o.bom || null, at: o.at || null });
      detail = d; bom = d.current?.bom.id ?? ''; at = d.at;
    } catch (e) { loadError = e instanceof Error ? e.message : String(e); }
  }
  $effect(() => { void productId; detail = null; viewing = null; saved = null; editing = null; message = ''; void load(); });

  const shown = $derived(viewing?.data ?? detail?.current ?? null);
  const money = (a: number | null, cur: string | null) => a === null || !cur ? '—' : formatMoney(a, cur, $locale);
  const exactMoney = (a: number | null, cur: string | null) => a === null || !cur ? '—'
    : new Intl.NumberFormat($locale === 'en' ? 'en-IN' : $locale, { style: 'currency', currency: cur, maximumFractionDigits: 4 }).format(a);
  const date = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const when = (s: number) => new Date(s * 1000).toLocaleString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const uomText = (u: string) => $t(`bom.uom.${u}` as 'bom.uom.pcs');

  async function recalculate() {
    if (!detail?.current) return;
    busy = true; error = ''; message = '';
    try {
      saved = await calculateProductCost(productId, { bom: detail.current.bom.id, at: detail.at, ...(note.trim() ? { note: note.trim() } : {}) });
      note = ''; viewing = null;
      message = $t('costing.saved');
      await load({ bom, at });
      onchanged();
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
  async function view(id: string) {
    error = '';
    try { viewing = await loadSnapshot(id); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }

  function startExtra(from?: ExtraLine) { editing = extraDraft(detail?.today ?? '', from ?? null); problems = {}; extraError = ''; }
  async function saveExtra(e: SubmitEvent) {
    e.preventDefault();
    if (!editing) return;
    problems = checkExtra(editing);
    if (Object.keys(problems).length) { extraError = $t('parts.fixFields'); document.getElementById(`xc-${Object.keys(problems)[0]}`)?.focus(); return; }
    busy = true; extraError = '';
    try {
      detail = await saveExtraCost(productId, extraBody(editing));
      await load({ bom, at });
      editing = null; message = $t('costing.extraSaved'); onchanged();
    } catch (err) { extraError = err instanceof Error ? err.message : String(err); }
    finally { busy = false; }
  }
  async function removeExtra(x: ExtraLine) {
    if (!confirm($t('costing.extraRemoveConfirm', { name: x.description }))) return;
    busy = true; error = '';
    try {
      await saveExtraCost(productId, { line: x.line, remove: true, effectiveFrom: detail?.today, replaces: x.id });
      await load({ bom, at }); message = $t('costing.extraRemoved'); onchanged();
    } catch (err) { error = err instanceof Error ? err.message : String(err); }
    finally { busy = false; }
  }
</script>

{#snippet badge(status: string, kind = 'cg')}<span class="{kind}-badge {kind}-{status}" data-status={status}>{$t(`costing.status.${status}` as 'costing.status.complete')}</span>{/snippet}
{#snippet lineBadge(state: string)}<span class="lb lb-{state}" data-line-state={state}>{$t(`costing.line.${state}` as 'costing.line.verified')}</span>{/snippet}

{#snippet changesView(c: Changes, title: string)}
  <div class="chg" data-testid="costing-changes">
    <h4>{title}</h4>
    {#if !c.changed}<p class="muted">{$t('costing.noChanges')}</p>{:else}
      <ul>
        {#if c.status}<li>{$t('costing.chg.status')}: {@render badge(c.status.from)} → {@render badge(c.status.to)}</li>{/if}
        {#each Object.entries(c.totals) as [cur, v] (cur)}<li>{$t('costing.chg.total')} ({cur}): {money(v.from, cur)} → {money(v.to, cur)}</li>{/each}
        {#each c.costs as x (x.line)}<li data-chg="cost">{$t('costing.chg.cost')}: <b>{x.name}</b> {exactMoney(x.from.unitCost, x.from.currency)} ({$t(`costing.line.${x.from.state}`)}) → {exactMoney(x.to.unitCost, x.to.currency)} ({$t(`costing.line.${x.to.state}`)})</li>{/each}
        {#each c.newlyMissing as x (x.line)}<li data-chg="missing">{$t('costing.chg.missing')}: <b>{x.name}</b> ({$t(`costing.reason.${x.reason}`)})</li>{/each}
        {#each c.nowCosted as x (x.line)}<li data-chg="costed">{$t('costing.chg.costed')}: <b>{x.name}</b></li>{/each}
        {#each c.quantities as x (x.line)}<li data-chg="qty">{$t('costing.chg.qty')}: <b>{x.name}</b> {x.from} → {x.to} {uomText(x.uom)}</li>{/each}
        {#each c.added as x (x.line)}<li data-chg="added">{$t('costing.chg.added')}: <b>{x.name}</b> × {x.qty}</li>{/each}
        {#each c.removed as x (x.line)}<li data-chg="removed">{$t('costing.chg.removed')}: <b>{x.name}</b> × {x.qty}</li>{/each}
        {#each c.additional as x (x.line)}<li data-chg="additional">{$t('costing.chg.additional')}: <b>{x.description}</b>
          {x.from ? money(x.from.amount, x.from.currency) : '—'} → {x.to ? money(x.to.amount, x.to.currency) : $t('costing.removed')}</li>{/each}
      </ul>
    {/if}
  </div>
{/snippet}

{#snippet calcView(c: Calculation)}
  <section class="sh-card ov" data-testid="costing-overview">
    <div class="ov-grid">
      <div><span class="k">{$t('costing.product')}</span><span class="v">{c.name}</span><span class="mono s">{c.configId}</span></div>
      <div><span class="k">{$t('costing.revision')}</span><span class="v">{c.productRevision}{#if c.productRevision !== c.currentRevision} <small class="warn">({$t('costing.currentIs', { revision: c.currentRevision })})</small>{/if}</span></div>
      <div><span class="k">{$t('costing.bom')}</span><span class="v">{$t('costing.bomRev', { revision: c.bom.revision })}</span><span class="s">{$t(`bom.status.${c.bom.status}` as 'bom.status.draft')} · <span class="mono">{c.bom.id}</span></span></div>
      <div><span class="k">{$t('costing.date')}</span><span class="v">{date(c.costingDate)}</span></div>
      <div><span class="k">{$t('costing.status')}</span><span class="v">{@render badge(c.status)}</span></div>
    </div>
    <p class="muted st-help">{$t(`costing.statusHelp.${c.status}`)}</p>
    {#each c.warnings as w (w)}<p class="note" data-warning={w}><Icon name="info" size={14} /> {$t(`costing.warn.${w}`)}</p>{/each}
    {#if c.bomProblems?.length}
      <ul class="bom-problems" data-testid="costing-bom-problems">{#each c.bomProblems as b, i (i)}<li data-code={b.code}>{b.message}</li>{/each}</ul>
    {/if}
    <div class="totals" data-testid="costing-totals">
      {#each Object.entries(c.totals) as [cur, tt] (cur)}
        <table class="tt">
          <caption>{c.currencies.length > 1 ? $t('costing.subtotalIn', { currency: cur }) : c.status === 'incomplete' ? $t('costing.knownSoFar', { currency: cur }) : cur}</caption>
          <tbody>
            {#each COST_GROUPS as g (g)}<tr><th scope="row">{$t(`costing.group.${g}`)}</th><td>{money(tt[g], cur)}</td></tr>{/each}
            <tr class="sub"><th scope="row">{$t('costing.componentTotal')}</th><td>{money(tt.components, cur)}</td></tr>
            <tr><th scope="row">{$t('costing.additionalTotal')}</th><td>{money(tt.additional, cur)}</td></tr>
            <tr class="grand"><th scope="row">{c.total !== null ? $t('costing.total') : $t('costing.notTotal')}</th>
              <td data-testid="costing-total">{c.total !== null ? money(c.total, c.currency) : money(tt.total, cur)}</td></tr>
          </tbody>
        </table>
      {:else}<p class="muted">{$t('costing.nothingKnown')}</p>{/each}
    </div>
  </section>

  <section class="sh-card sec">
    <h3>{$t('costing.components')} <small class="muted">{$t('costing.counts', { lines: c.counts.lines, verified: c.counts.verified, estimated: c.counts.estimated, missing: c.counts.missing, excluded: c.counts.excluded })}</small></h3>
    <div class="table-wrap">
      <table class="table" data-testid="costing-lines">
        <thead><tr><th>#</th><th>{$t('costing.col.component')}</th><th>{$t('cat.sku')}</th><th class="r">{$t('costing.col.qty')}</th>
          <th class="r">{$t('costing.col.unitCost')}</th><th class="r">{$t('costing.col.total')}</th><th>{$t('costing.col.status')}</th></tr></thead>
        <tbody>
          {#each c.lines as l (l.line)}
            <tr class:missing={l.state === 'missing'} class:excluded={l.state === 'excluded'} data-component={l.component}>
              <td class="muted">{l.no ?? ''}</td>
              <td>{l.name}{#if l.sizeText}<small>{l.sizeText}{l.role === 'process' ? ` · ${$t('costing.process')}` : ''}</small>{:else if l.role === 'process'}<small>{$t('costing.process')}</small>{/if}
                {#if l.classification}<small>{$t(`cost.class.${l.classification}`)}</small>{/if}</td>
              <td class="mono">{l.sku ?? '—'}</td>
              <td class="r nowrap">{l.qty} {uomText(l.uom)}</td>
              <td class="r nowrap">{l.unitCost === null ? '—' : exactMoney(l.unitCost, l.currency)}
                {#if l.costUnit && l.costUnit !== l.uom && l.perBomUnit}<small>{exactMoney(l.amount, l.currency)} / {uomText(l.costUnit)} × {l.perBomUnit}</small>{/if}</td>
              <td class="r nowrap" data-testid="line-cost">{l.lineCost === null ? '—' : exactMoney(l.lineCost, l.currency)}</td>
              <td>{@render lineBadge(l.state)}
                {#if l.reason}<small>{$t(`costing.reason.${l.reason}`)}</small>{/if}
                {#if (l.state === 'missing' || l.state === 'estimated') && l.component}<a class="sh-link fix" href="{base}/parts?id={encodeURIComponent(l.component)}" data-testid="open-part">{$t('costing.openPart')}</a>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{/snippet}

<div class="pc" data-testid="costing-detail">
  <div class="pc-head">
    <button type="button" class="sh-btn sh-btn-sm" onclick={onclose}>← {$t('costing.back')}</button>
    {#if detail}
      <h2>{detail.name} <span class="sh-badge">{$t(`costing.type.${detail.type}`)}</span> <small class="muted">{$t('costing.revisionNow', { revision: detail.revision })} · {$t(`config.status.${detail.productStatus}` as 'config.status.draft')}</small></h2>
    {/if}
  </div>
  <p class="live" role="status">{message}</p>
  {#if loadError}<p class="sh-alert" role="alert">{$t('costing.loadFailed', { reason: loadError })}</p>
  {:else if !detail}<p class="muted">…</p>
  {:else if !detail.current}
    <div class="sh-card sh-empty"><h3>{$t('costing.noBom')}</h3><p>{$t('costing.noBomHelp')}</p><p><a class="sh-btn sh-btn-sm" href="{base}/configurations?id={encodeURIComponent(detail.product)}">{$t('costing.openConfigurations')}</a></p></div>
  {:else}
    <div class="sh-card controls">
      <label><span class="sh-label">{$t('costing.bom')}</span>
        <select class="sh-select" bind:value={bom} onchange={() => { viewing = null; void load({ bom, at }); }} data-testid="costing-bom">
          {#each detail.boms as b (b.id)}<option value={b.id}>{$t('costing.bomOption', { revision: b.revision, productRevision: b.productRevision, status: $t(`bom.status.${b.status}` as 'bom.status.draft') })}</option>{/each}
        </select></label>
      <label><span class="sh-label">{$t('costing.date')}</span>
        <input class="sh-input" type="date" bind:value={at} onchange={() => { viewing = null; void load({ bom, at }); }} data-testid="costing-date" /></label>
      {#if detail.canEdit}
        <label class="grow"><span class="sh-label">{$t('costing.note')}</span><input class="sh-input" bind:value={note} maxlength="500" /></label>
        <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" onclick={recalculate} disabled={busy} data-testid="costing-recalculate">{$t('costing.recalculate')}</button>
      {/if}
    </div>
    <p class="muted help">{$t('costing.recalculateHelp')}</p>
    {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}

    {#if detail.recalcReasons.length && !viewing}
      <p class="recalc" data-testid="costing-recalc">{$t('costing.needsRecalc')} {detail.recalcReasons.map(r => $t(`costing.recalc.${r}`)).join(' · ')}</p>
    {/if}
    {#if saved?.changes && !viewing}{@render changesView(saved.changes, $t('costing.savedChanges'))}{:else if detail.changes && detail.latest && !viewing}
      {@render changesView(detail.changes, $t('costing.sinceSaved', { date: when(detail.latest.createdAt) }))}{/if}

    {#if viewing}
      <p class="viewing" data-testid="costing-viewing">{$t('costing.viewing', { date: when(viewing.createdAt), by: viewing.calculatedBy ?? '—' })}
        {#if viewing.note}<em>“{viewing.note}”</em>{/if}
        <button type="button" class="sh-link" onclick={() => viewing = null}>{$t('costing.backToCurrent')}</button></p>
    {:else}
      <p class="muted">{$t('costing.currentIsPreview')}</p>
    {/if}
    {#if shown}{@render calcView(shown)}{/if}

    <section class="sh-card sec" data-testid="costing-additional">
      <div class="sec-head"><h3>{$t('costing.additional')}</h3>
        {#if detail.canEdit && !editing}<button type="button" class="sh-btn sh-btn-sm" onclick={() => startExtra()} data-testid="extra-add">{$t('costing.extraAdd')}</button>{/if}</div>
      <p class="muted">{$t('costing.additionalHelp')}</p>
      {#if editing}
        <form class="xf" onsubmit={saveExtra} novalidate data-testid="extra-form">
          <div class="xg">
            <label><span class="sh-label">{$t('costing.extra.category')} *</span>
              <select class="sh-select" id="xc-category" bind:value={editing.category}><option value="" disabled>{$t('costing.extra.choose')}</option>
                {#each EXTRA_CATEGORIES as c (c)}<option value={c}>{$t(`costing.extraCat.${c}`)}</option>{/each}</select>
              {#if problems.category}<span class="err" role="alert">{problems.category}</span>{/if}</label>
            <label class="wide"><span class="sh-label">{$t('costing.extra.description')} *</span>
              <input class="sh-input" id="xc-description" bind:value={editing.description} maxlength="160" />
              {#if problems.description}<span class="err" role="alert">{problems.description}</span>{/if}</label>
            <label><span class="sh-label">{$t('cost.amount')} *</span>
              <input class="sh-input" id="xc-amount" type="number" min="0" step="any" bind:value={editing.amount} />
              {#if problems.amount}<span class="err" role="alert">{problems.amount}</span>{/if}</label>
            <label><span class="sh-label">{$t('cost.currency')} *</span>
              <input class="sh-input mono" id="xc-currency" bind:value={editing.currency} maxlength="3" oninput={() => editing && (editing.currency = editing.currency.toUpperCase())} />
              {#if problems.currency}<span class="err" role="alert">{problems.currency}</span>{/if}</label>
            <label><span class="sh-label">{$t('costing.extra.basis')}</span>
              <select class="sh-select" id="xc-basis" bind:value={editing.basis}>{#each EXTRA_BASES as b (b)}<option value={b}>{$t(`costing.extraBasis.${b}`)}</option>{/each}</select></label>
            <label><span class="sh-label">{$t('costing.extra.status')}</span>
              <select class="sh-select" id="xc-status" bind:value={editing.status}>{#each EXTRA_STATUSES as s (s)}<option value={s}>{$t(`costing.extraStatus.${s}`)}</option>{/each}</select></label>
            <label><span class="sh-label">{$t('cost.effectiveFrom')} *</span>
              <input class="sh-input" id="xc-effectiveFrom" type="date" bind:value={editing.effectiveFrom} />
              {#if problems.effectiveFrom}<span class="err" role="alert">{problems.effectiveFrom}</span>{/if}</label>
            <label class="wide"><span class="sh-label">{$t('cost.notes')}</span>
              <textarea class="sh-input" id="xc-notes" rows="2" bind:value={editing.notes} maxlength="2000"></textarea>
              {#if problems.notes}<span class="err" role="alert">{problems.notes}</span>{/if}</label>
            {#if editing.line}<label class="wide"><span class="sh-label">{$t('cost.reason')}</span><input class="sh-input" id="xc-reason" bind:value={editing.reason} maxlength="500" /></label>{/if}
          </div>
          {#if extraError}<p class="sh-alert" role="alert">{extraError}</p>{/if}
          <div class="xf-foot">
            <button type="button" class="sh-btn sh-btn-sm" onclick={() => editing = null} disabled={busy}>{$t('cat.cancel')}</button>
            <button type="submit" class="sh-btn sh-btn-sm sh-btn-primary" disabled={busy}>{$t('costing.extraSave')}</button>
          </div>
        </form>
      {/if}
      {#if detail.extras.length}
        <table class="table" data-testid="extra-lines">
          <thead><tr><th>{$t('costing.extra.category')}</th><th>{$t('costing.extra.description')}</th><th class="r">{$t('cost.amount')}</th>
            <th>{$t('costing.extra.basis')}</th><th>{$t('costing.extra.status')}</th><th>{$t('cost.effectiveFrom')}</th><th></th></tr></thead>
          <tbody>
            {#each detail.extras as x (x.id)}
              <tr><td>{$t(`costing.extraCat.${x.category}`)}</td><td>{x.description}{#if x.notes}<small>{x.notes}</small>{/if}</td>
                <td class="r nowrap">{money(x.amount, x.currency)}</td><td>{$t(`costing.extraBasis.${x.basis}`)}</td>
                <td>{@render lineBadge(x.status === 'actual' ? 'verified' : 'estimated')}</td>
                <td class="nowrap">{date(x.effectiveFrom)}<small>{x.changedBy ?? ''}</small></td>
                <td class="nowrap">{#if detail.canEdit}<button type="button" class="sh-link" onclick={() => startExtra(x)}>{$t('costing.extraEdit')}</button>
                  <button type="button" class="sh-link" onclick={() => removeExtra(x)}>{$t('costing.extraRemove')}</button>{/if}</td></tr>
            {/each}
          </tbody>
        </table>
      {:else if !editing}<p class="muted" data-testid="extra-none">{$t('costing.extraNone')}</p>{/if}
      {#if detail.extraHistory.length}
        <details class="hist"><summary>{$t('costing.extraHistory', { count: detail.extraHistory.length })}</summary>
          <ol>{#each detail.extraHistory as x (x.id)}<li>{date(x.effectiveFrom)} · {x.description} · {x.removed ? $t('costing.removed') : money(x.amount, x.currency)}
            {#if x.reason} · {x.reason}{/if} <span class="muted">· {when(x.createdAt)}{x.changedBy ? ` · ${x.changedBy}` : ''}</span></li>{/each}</ol></details>
      {/if}
    </section>

    <section class="sh-card sec" data-testid="costing-snapshots">
      <h3>{$t('costing.snapshots')}</h3>
      <p class="muted">{$t('costing.snapshotsHelp')}</p>
      {#if detail.snapshots.length}
        <table class="table">
          <thead><tr><th>{$t('costing.calculatedAt')}</th><th>{$t('costing.revision')}</th><th>{$t('costing.bom')}</th><th>{$t('costing.date')}</th>
            <th>{$t('costing.status')}</th><th class="r">{$t('costing.total')}</th><th></th></tr></thead>
          <tbody>
            {#each detail.snapshots as s (s.id)}
              <tr class:sel={viewing?.id === s.id} data-snapshot={s.id}><td class="nowrap">{when(s.createdAt)}<small>{s.calculatedBy ?? ''}{s.note ? ` · ${s.note}` : ''}</small></td>
                <td>{s.productRevision}</td><td>{s.bomRevision}</td><td class="nowrap">{date(s.costingDate)}</td><td>{@render badge(s.status)}</td>
                <td class="r nowrap">{totalParts(s).map(p => money(p.amount, p.currency)).join(' + ') || '—'}</td>
                <td><button type="button" class="sh-link" onclick={() => view(s.id)}>{$t('costing.view')}</button></td></tr>
            {/each}
          </tbody>
        </table>
      {:else}<p class="muted">{$t('costing.noSnapshots')}</p>{/if}
    </section>
  {/if}
</div>

<style>
  .bom-problems { margin: 0 0 10px 22px; padding: 0; font-size: 13px; color: var(--danger, #b42318); }
  .pc { display: flex; flex-direction: column; gap: 12px; }
  .pc-head { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .pc-head h2 { margin: 0; font-size: 18px; font-weight: 650; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .muted { color: var(--sh-muted); font-size: 12.5px; margin: 0; }
  .live { min-height: 1.2em; margin: 0; font-size: 13px; color: #4a5f26; }
  .controls { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; padding: 12px; }
  .controls label { display: flex; flex-direction: column; gap: 4px; }
  .controls .grow { flex: 1 1 200px; }
  .help { margin-top: -4px; }
  .recalc { margin: 0; padding: 8px 12px; border-radius: 8px; background: #fff4d6; color: #7a5300; font-size: 13px; }
  .viewing { margin: 0; padding: 8px 12px; border-radius: 8px; background: #eef3fb; font-size: 13px; display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  .chg { border: 1px solid var(--sh-line); border-radius: 10px; padding: 10px 12px; background: #fcfbf8; font-size: 13px; }
  .chg h4 { margin: 0 0 4px; font-size: 13px; }
  .chg ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 2px; }
  .ov { padding: 14px; display: flex; flex-direction: column; gap: 8px; }
  .ov-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .ov-grid div { display: flex; flex-direction: column; gap: 2px; }
  .k { font-size: 11.5px; color: var(--sh-muted); text-transform: uppercase; letter-spacing: .05em; }
  .v { font-weight: 600; }
  .s { font-size: 12px; color: var(--sh-muted); }
  .warn { color: #9f2a1c; font-weight: 600; }
  .note { margin: 0; font-size: 12.5px; color: var(--sh-ink-2); display: flex; gap: 6px; align-items: center; }
  .totals { display: flex; gap: 16px; flex-wrap: wrap; }
  .tt { border-collapse: collapse; font-size: 13px; min-width: 260px; }
  .tt caption { text-align: left; font-weight: 650; font-size: 12.5px; padding-bottom: 4px; }
  .tt th { text-align: left; font-weight: 500; color: var(--sh-ink-2); padding: 3px 12px 3px 0; }
  .tt td { text-align: right; padding: 3px 0; white-space: nowrap; }
  .tt .sub th, .tt .sub td { border-top: 1px solid var(--sh-line); font-weight: 600; }
  .tt .grand th, .tt .grand td { border-top: 2px solid var(--sh-ink); font-weight: 700; font-size: 14px; }
  .sec { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
  .sec h3 { margin: 0; font-size: 14px; font-weight: 650; }
  .sec-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 8px 10px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 6px 10px; border-bottom: 1px solid var(--sh-line); vertical-align: top; }
  .table td small { display: block; color: var(--sh-muted); font-size: 11.5px; }
  .table tr.missing td { background: #fff8f7; }
  .table tr.excluded td { color: var(--sh-muted); }
  .table tr.sel td { background: #eef3fb; }
  .r { text-align: right !important; }
  .nowrap { white-space: nowrap; }
  .mono { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
  .fix { display: block; font-size: 12px; margin-top: 2px; }
  .cg-badge, .lb { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
  .cg-complete, .lb-verified { background: #e6f0d9; color: #3d5a1c; }
  .cg-indicative, .lb-estimated { background: #fff4d6; color: #7a5300; }
  .cg-incomplete, .lb-missing { background: #fdecea; color: #9f2a1c; }
  .cg-mixed_currency { background: #e8e4f6; color: #45367a; }
  .lb-excluded { background: #eeece7; color: #5c5a55; }
  .xf { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--sh-line); border-radius: 10px; background: #fcfbf8; }
  .xg { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  .xg label { display: flex; flex-direction: column; gap: 4px; }
  .xg .wide { grid-column: span 2; }
  .err { font-size: 12px; color: #b42318; }
  .xf-foot { display: flex; gap: 8px; justify-content: flex-end; }
  .hist { font-size: 12.5px; }
  .hist summary { cursor: pointer; font-weight: 600; }
  .hist ol { margin: 6px 0; padding-left: 18px; }
  @media (max-width: 760px) { .xg { grid-template-columns: 1fr 1fr; } }
</style>
