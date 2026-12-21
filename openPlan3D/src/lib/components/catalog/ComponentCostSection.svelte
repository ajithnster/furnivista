<script lang="ts">
  /** The Costing section of a component in the Parts Library (Phase 8 Step 2A): the cost that applies today (for the
   *  whole component, or for each of its sizes), any cost that applies from a later date, every earlier record, and a
   *  form to record a new one. A record is never changed: an update is a new record, and the old one stays in the
   *  history. Internal: nothing here reaches the designer, a BOM, a quote or a customer page. */
  import { t, locale } from '$lib/i18n';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import { checkCost, costAccess, costBody, costDraft, costsToday, loadComponentCosts, saveComponentCost, sizeKey,
    type ComponentCosts, type CostDraft, type CostField, type CostRecord, type CostSize } from '$lib/catalog/componentCost';
  import type { Component } from '$lib/catalog/componentQuery';
  import { bomUom } from '$lib/workstation/workstationBom';
  import CostFields from './CostFields.svelte';

  let { component, sizes, onsaved }: { component: Component; sizes: CostSize[]; onsaved: (message: string) => void } = $props();

  let costs = $state<ComponentCosts | null>(null), loadError = $state(''), editing = $state(false), busy = $state(false), error = $state('');
  let draft = $state<CostDraft>(costDraft(''));
  let problems = $state<Partial<Record<CostField, string>>>({});
  const uom = $derived(bomUom(component.id));   // as a BOM counts it (hardware: per set)

  $effect(() => {
    const id = component.id;
    costs = null; loadError = ''; editing = false; error = '';
    let live = true;
    loadComponentCosts(id).then(c => { if (live) costs = c; }).catch(e => { if (live) loadError = e instanceof Error ? e.message : String(e); });
    return () => { live = false; };
  });

  const money = (r: CostRecord) => r.amount === null ? '' : formatMoney(r.amount, r.currency ?? 'INR', $locale);
  const sizeLabel = (s: CostSize) => `${$t(`workstation.kind.${s.kind}` as 'workstation.kind.top')} ${Math.round(s.w * 10)} × ${Math.round(s.d * 10)} × ${Math.round(s.h * 10)} mm`;
  const date = (d: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const when = (s: number) => new Date(s * 1000).toLocaleString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const amountLine = (r: CostRecord) => r.amount === null ? '' :
    `${money(r)} ${$t('cost.per', { unit: $t(`bom.uom.${r.unit ?? 'pcs'}`) })}${r.perBomUnit ? ` · ${r.perBomUnit} ${$t(`bom.uom.${r.unit ?? 'pcs'}`)} / ${$t(`bom.uom.${uom}`)}` : ''}`;
  const previousLine = (r: CostRecord) => {
    const p = r.previous;
    if (!p) return '';
    const value = p.amount === null ? $t(`cost.status.${p.status}`) : `${formatMoney(p.amount, p.currency ?? 'INR', $locale)} (${$t(`cost.status.${p.status}`)})`;
    return $t('cost.was', { value });
  };

  /** The latest record for the size the form is about: what a new record replaces (and whose currency it changes). */
  function latestFor(key: string): CostRecord | null {
    return costs?.history.filter(r => sizeKey(r.size) === key).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.id - a.id)[0] ?? null;
  }
  const previous = $derived(costs ? latestFor(draft.basis === 'size' ? draft.size : '') : null);

  function start(from?: CostRecord | null) {
    const base = from ?? costs?.current[0] ?? null;
    draft = costDraft($costsToday || costs?.today || '', base, uom);
    if (draft.basis === 'size' && !draft.size && sizes.length === 1) draft.size = sizeKey(sizes[0]);
    problems = {}; error = ''; editing = true;
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (draft.basis === 'size' && !draft.size && sizes.length === 1) draft.size = sizeKey(sizes[0]);
    problems = checkCost(draft, { uom, today: costs?.today ?? $costsToday, previousCurrency: previous?.currency ?? null, signedIn: !!$costAccess.user });
    if (Object.keys(problems).length) { error = $t('parts.fixFields'); document.getElementById(`cc-${Object.keys(problems)[0]}`)?.focus(); return; }
    busy = true; error = '';
    try {
      costs = await saveComponentCost(component.id, costBody(draft, sizes, previous?.id ?? null));
      editing = false;
      onsaved($t('cost.saved', { name: component.name }));
    } catch (err) { error = err instanceof Error ? err.message : String(err); }
    finally { busy = false; }
  }
</script>

{#snippet badge(status: string)}<span class="cs-badge cs-{status}" data-cost-status={status}>{$t(`cost.status.${status}` as 'cost.status.pending')}</span>{/snippet}

{#snippet recordView(r: CostRecord)}
  <div class="cs-rec" data-testid="cost-current">
    <div class="cs-rec-top">
      <span class="cs-for">{r.size ? sizeLabel(r.size) : $t('cost.wholeComponent')}</span>
      {@render badge(r.status)}
    </div>
    {#if r.amount !== null}<p class="cs-amount" data-testid="cost-amount">{amountLine(r)}</p>{/if}
    <dl class="cs-dl">
      <div><dt>{$t('cost.classification')}</dt><dd>{$t(`cost.class.${r.classification}`)}</dd></div>
      {#if r.basis}<div><dt>{$t('cost.basis')}</dt><dd>{$t(`cost.basis.${r.basis}`)}</dd></div>{/if}
      {#if r.supplier || r.supplierSku}<div><dt>{$t('cost.supplier')}</dt><dd>{[r.supplier, r.supplierSku].filter(Boolean).join(' · ')}</dd></div>{/if}
      <div><dt>{$t('cost.effectiveFrom')}</dt><dd>{date(r.effectiveFrom)}{#if r.effectiveUntil} · {$t('cost.until', { date: date(r.effectiveUntil) })}{/if}</dd></div>
      {#if r.status === 'verified'}<div><dt>{$t('cost.verifiedBy')}</dt><dd>{r.verifiedBy} · {date(r.verifiedAt)}</dd></div>{/if}
      {#if r.notes}<div><dt>{$t('cost.notes')}</dt><dd class="cs-notes">{r.notes}</dd></div>{/if}
    </dl>
  </div>
{/snippet}

<section class="cp-sec cs" aria-labelledby="cs-title" data-testid="cost-section">
  <div class="cs-head">
    <h3 id="cs-title">{$t('cost.title')}</h3>
    {#if costs && !editing && $costAccess.canEdit}
      <button type="button" class="sh-btn sh-btn-sm" onclick={() => start()} data-testid="cost-edit">{costs.history.length ? $t('cost.update') : $t('cost.record')}</button>
    {/if}
  </div>
  <p class="cs-muted">{$t('cost.help')}</p>
  {#if loadError}<p class="sh-alert" role="alert">{$t('cost.loadFailed', { reason: loadError })}</p>
  {:else if !costs}<p class="cs-muted">…</p>
  {:else if editing}
    <form class="cs-form" onsubmit={save} novalidate data-testid="cost-form">
      <CostFields {draft} {problems} {uom} {sizes} prefix="cc" previousCurrency={previous?.currency ?? null} user={$costAccess.user} />
      {#if previous}
        <label class="cs-label"><span class="sh-label">{$t('cost.reason')}</span>
          <input class="sh-input" id="cc-reason" bind:value={draft.reason} maxlength="500" /></label>
      {/if}
      <p class="cs-muted">{$t('cost.designerPriceNote')}</p>
      {#if error}<p class="sh-alert" role="alert">{error}</p>{/if}
      <div class="cs-foot">
        <button type="button" class="sh-btn sh-btn-sm" onclick={() => editing = false} disabled={busy}>{$t('cat.cancel')}</button>
        <button type="submit" class="sh-btn sh-btn-sm sh-btn-primary" disabled={busy}>{$t('cost.save')}</button>
      </div>
    </form>
  {:else}
    {#if costs.current.length}
      {#each costs.current as r (r.id)}{@render recordView(r)}{/each}
      {#if costs.summary.costStatus === 'pending' && costs.current.some(r => r.status !== 'pending')}
        <p class="cs-missing" data-testid="cost-sizes-missing">{@render badge('pending')} {$t('cost.sizesMissing')} {sizes.filter(s => !costs!.current.some(r => sizeKey(r.size) === sizeKey(s))).map(sizeLabel).join(', ')}</p>
      {/if}
    {:else}
      <p class="cs-missing" data-testid="cost-none">{@render badge('pending')} {$t('cost.none')}</p>
    {/if}
    {#each costs.scheduled as r (r.id)}
      <p class="cs-muted" data-testid="cost-scheduled">{$t('cost.scheduledFrom', { date: date(r.effectiveFrom) })}: {r.amount === null ? $t(`cost.status.${r.status}`) : amountLine(r)}</p>
    {/each}
    {#if costs.history.length}
      <details class="cs-hist" data-testid="cost-history">
        <summary>{$t('cost.history', { count: costs.history.length })}</summary>
        <ol>
          {#each costs.history as r (r.id)}
            <li data-testid="cost-history-row">
              <span class="cs-h-main">{date(r.effectiveFrom)}{r.size ? ` · ${sizeLabel(r.size)}` : ''} · {@render badge(r.status)} {r.amount === null ? '' : amountLine(r)}</span>
              <span class="cs-muted">{$t(`cost.class.${r.classification}`)}{r.previous ? ` · ${previousLine(r)}` : ''}{r.reason ? ` · ${r.reason}` : ''}</span>
              <span class="cs-muted">{when(r.createdAt)}{r.changedBy ? ` · ${$t('cost.changedBy')} ${r.changedBy}` : ''}</span>
            </li>
          {/each}
        </ol>
        <p class="cs-muted">{$t('cost.historyHelp')}</p>
      </details>
    {/if}
  {/if}
</section>

<style>
  .cs-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .cs-head h3 { margin: 4px 0; font-size: 13px; font-weight: 650; }
  .cs-muted { margin: 0; font-size: 12.5px; color: var(--sh-muted); line-height: 1.45; }
  .cs-rec { border: 1px solid var(--sh-line); border-radius: 10px; padding: 10px 12px; margin-top: 8px; }
  .cs-rec-top { display: flex; justify-content: space-between; gap: 8px; align-items: center; font-size: 12.5px; color: var(--sh-ink-2); }
  .cs-amount { margin: 6px 0 4px; font-size: 16px; font-weight: 650; }
  .cs-dl { margin: 4px 0 0; display: grid; gap: 2px; font-size: 12.5px; }
  .cs-dl div { display: grid; grid-template-columns: 110px 1fr; gap: 8px; }
  .cs-dl dt { color: var(--sh-muted); }
  .cs-dl dd { margin: 0; overflow-wrap: anywhere; }
  .cs-notes { white-space: pre-line; }
  .cs-missing { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0 0; font-size: 13px; color: var(--sh-ink-2); }
  .cs-badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
  .cs-pending { background: #fdecea; color: #9f2a1c; }
  .cs-estimated { background: #fff4d6; color: #7a5300; }
  .cs-verified { background: #e6f0d9; color: #3d5a1c; }
  .cs-not_applicable { background: #eeece7; color: #5c5a55; }
  .cs-form { display: flex; flex-direction: column; gap: 10px; margin-top: 8px; padding: 12px; border: 1px solid var(--sh-line); border-radius: 10px; background: #fcfbf8; }
  .cs-label { display: flex; flex-direction: column; gap: 4px; }
  .cs-foot { display: flex; gap: 8px; justify-content: flex-end; }
  .cs-hist { margin-top: 10px; font-size: 12.5px; }
  .cs-hist summary { cursor: pointer; font-weight: 600; }
  .cs-hist ol { list-style: none; margin: 6px 0; padding: 0; }
  .cs-hist li { display: flex; flex-direction: column; gap: 1px; padding: 6px 0; border-bottom: 1px dashed var(--sh-line); }
  .cs-h-main { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
</style>
