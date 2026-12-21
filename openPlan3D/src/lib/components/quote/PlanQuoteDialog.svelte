<script lang="ts">
  /** Phase 8: a quote from everything in the office plan that is a product. The server prices each line (legacy
   *  store products, workstations at their saved designer price, Furniture Library products); a product without a
   *  price is "price on request" and is never counted in the subtotal; archived or deleted products are listed as
   *  unavailable. Confirming keeps the quote as it is (a snapshot: later price changes do not alter it). Saved quotes
   *  open read-only, as confirmed. */
  import { t, locale, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import '$lib/components/shell/shell.css';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { currentProject } from '$lib/stores/project';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { formatMoney } from '$lib/catalog/catalogueQuery';
  import { imageSrc } from '$lib/catalog/furnitureCatalogue';
  import { drawWorkstationPlan } from '$lib/workstation/workstationPlan';
  import { workstationColors, workstationSize } from '$lib/workstation/workstationItem';
  import type { WorkstationBuild } from '$lib/models/types';
  import {
    collectPlanQuote, createPlanQuote, getPlanQuote, listPlanQuotes, previewPlanQuote, quoteSections,
    type PlanQuote, type PlanQuoteSummary, type QuoteEntry, type QuoteLine, type QuotePricing,
  } from '$lib/services/planQuote';
  import { downloadPlanQuotePdf } from '$lib/services/planQuotePdf';
  import { loadCatalog } from '$lib/workstation/workstationCatalog';

  let { onclose }: { onclose: () => void } = $props();

  let tab = $state<'plan' | 'saved'>('plan');
  let entries = $state<QuoteEntry[]>([]);
  let pricing = $state<QuotePricing | null>(null);
  let loading = $state(true);
  let failed = $state('');
  /** The quote confirmed here, or a saved one opened from the list: shown as kept (read-only). */
  let shown = $state<PlanQuote | null>(null);
  let contact = $state({ name: '', email: '', company: '', phone: '', notes: '' });
  let saving = $state(false);
  let formError = $state('');
  let saved = $state<PlanQuoteSummary[] | null>(null);
  let savedError = $state('');

  const say = (k: string, v?: Record<string, string | number>) => $t(k as TranslationKey, v);
  const money = (n: number, cur: string | null) => formatMoney(n, cur ?? 'INR', $locale);
  const view = $derived<QuotePricing | null>(shown ?? pricing);
  const sections = $derived(view ? quoteSections(view.lines) : null);
  const subtotalText = (s: Record<string, number>) => Object.entries(s).map(([c, n]) => money(n, c)).join(' + ');

  async function price() {
    loading = true; failed = '';
    await loadCatalog();   // workstations are laid out with the Parts Library as loaded (see collectPlanQuote)
    entries = collectPlanQuote($currentProject, id => furnitureName(id, $locale));
    if (!entries.length) { pricing = null; loading = false; return; }
    try { pricing = await previewPlanQuote(entries); }
    catch (e) { failed = (e as Error).message; }
    finally { loading = false; }
  }
  price();

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    formError = '';
    if (!contact.name.trim()) { formError = $t('planQuote.needName'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(contact.email.trim())) { formError = $t('planQuote.needEmail'); return; }
    saving = true;
    try {
      shown = await createPlanQuote(entries, contact, { id: $currentProject?.id, name: $currentProject?.name });
      saved = null;
    } catch (e) { formError = (e as Error).message; }
    finally { saving = false; }
  }

  async function openSaved() {
    tab = 'saved'; savedError = '';
    try { saved = await listPlanQuotes(); }
    catch (e) { savedError = (e as Error).message; }
  }
  async function openQuote(number: string) {
    savedError = '';
    try { shown = await getPlanQuote(number); tab = 'plan'; }
    catch (e) { savedError = (e as Error).message; }
  }
  function backToPlan() { shown = null; tab = 'plan'; price(); }

  /** SKU (a workstation: its configuration id), revision and variant, as there are. */
  const idsOf = (l: QuoteLine) => [l.sku ? `${$t(l.ref.kind === 'workstation' ? 'planQuote.config' : 'planQuote.sku')} ${l.sku}` : '',
    l.ref.kind === 'workstation' && l.ref.revision ? $t('planQuote.revision', { n: l.ref.revision }) : '', l.configuration?.variant ?? ''].filter(Boolean).join(' · ');
  const reasonKey = (l: QuoteLine) => `planQuote.reason.${l.reason ?? 'no_price'}` as TranslationKey;
  const sourceKey = (l: QuoteLine) => `planQuote.source.${l.priceSource}` as TranslationKey;

  /** A line's picture: a library product's (plan asset), a store product's URL, or the workstation drawn. */
  function picture(node: HTMLElement, line: QuoteLine) {
    let alive = true;
    const show = (l: QuoteLine) => {
      node.replaceChildren();
      const img = l.image;
      if (img && 'url' in img) { const el = document.createElement('img'); el.src = img.url; el.alt = ''; el.loading = 'lazy'; node.append(el); return; }
      if (img && 'asset' in img) {
        imageSrc(img.asset).then(src => { if (!alive) return; const el = document.createElement('img'); el.src = src; el.alt = ''; node.replaceChildren(el); }).catch(() => {});
        return;
      }
      const build = l.configuration?.build as WorkstationBuild | undefined;
      if (build && typeof build.seats === 'number') {
        const canvas = document.createElement('canvas'), ratio = globalThis.devicePixelRatio || 1, cw = 64, ch = 64;
        canvas.width = cw * ratio; canvas.height = ch * ratio; node.append(canvas);
        const ctx = canvas.getContext('2d'); if (!ctx) return;
        try {
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          const size = workstationSize(build), k = Math.min((cw - 8) / size.width, (ch - 8) / (size.depth + 140));
          ctx.translate(cw / 2, ch / 2); ctx.lineWidth = 1;
          drawWorkstationPlan(ctx, build, size.width * k, size.depth * k, workstationColors(build, l.configuration?.partColors ?? {}), '#7c6a55');
        } catch { node.replaceChildren(); }
      }
    };
    show(line);
    return { update: show, destroy: () => { alive = false; } };
  }
</script>

<dialog use:modalDialog class="sh-dialog pq" aria-labelledby="pq-title" data-testid="plan-quote" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <header class="pq-head">
    <div>
      <h2 id="pq-title">{tab === 'saved' ? $t('planQuote.tabSaved') : shown ? $t('planQuote.numbered', { number: shown.number }) : $t('planQuote.title')}</h2>
      <p class="pq-sub">
        {#if tab === 'saved'}{$t('planQuote.savedSub')}
        {:else if shown}{$t('planQuote.keptOn', { date: shown.createdAt.slice(0, 10), until: shown.validUntil })}{#if shown.project?.name}{' · '}{shown.project.name}{/if}
        {:else}{$t('planQuote.subtitle', { plan: $currentProject?.name ?? '' })}{/if}
      </p>
    </div>
    <div class="pq-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'plan'} onclick={() => (shown ? backToPlan() : (tab = 'plan'))}>{$t('planQuote.tabPlan')}</button>
      <button type="button" role="tab" aria-selected={tab === 'saved'} onclick={openSaved}>{$t('planQuote.tabSaved')}</button>
    </div>
    <button type="button" class="pq-close" onclick={onclose} aria-label={$t('planQuote.close')}><Icon name="close" size={18} /></button>
  </header>

  {#if tab === 'saved'}
    <div class="pq-body">
      {#if savedError}<p class="pq-error" role="alert">{savedError}</p>
      {:else if saved === null}<p class="pq-muted">{$t('planQuote.loading')}</p>
      {:else if !saved.length}<p class="pq-muted">{$t('planQuote.noneSaved')}</p>
      {:else}
        <table class="pq-table pq-saved" data-testid="plan-quote-saved">
          <thead><tr><th>{$t('planQuote.colQuote')}</th><th>{$t('planQuote.colDate')}</th><th>{$t('planQuote.colCustomer')}</th><th>{$t('planQuote.colPlan')}</th><th class="r">{$t('planQuote.colItems')}</th><th class="r">{$t('planQuote.colSubtotal')}</th><th>{$t('planQuote.colStatus')}</th></tr></thead>
          <tbody>
            {#each saved as q (q.number)}
              <tr>
                <td><button type="button" class="pq-link" onclick={() => openQuote(q.number)}>{q.number}</button></td>
                <td>{q.createdAt.slice(0, 10)}</td><td>{q.customer}{#if q.company}<span class="pq-muted">{' · '}{q.company}</span>{/if}</td>
                <td>{q.project?.name ?? ''}</td><td class="r">{q.items}</td>
                <td class="r">{Object.keys(q.subtotals).length ? subtotalText(q.subtotals) : '—'}</td>
                <td>{q.status === 'awaiting_pricing' ? $t('planQuote.statusAwaiting', { n: q.counts.price_on_request }) : $t('planQuote.statusPriced')}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  {:else if loading}
    <div class="pq-body"><p class="pq-muted">{$t('planQuote.pricing')}</p></div>
  {:else if failed}
    <div class="pq-body"><p class="pq-error" role="alert">{failed}</p><button type="button" class="sh-btn sh-btn-sm" onclick={price}>{$t('planQuote.retry')}</button></div>
  {:else if !view}
    <div class="pq-body"><p class="pq-muted" data-testid="plan-quote-empty">{$t('planQuote.emptyPlan')}</p></div>
  {:else if sections}
    <div class="pq-body pq-grid">
      <div class="pq-lines">
        {#if !view.lines.length}<p class="pq-muted" data-testid="plan-quote-noproducts">{$t('planQuote.noProducts')}</p>{/if}
        {#each [['priced', 'planQuote.sectionPriced'], ['price_on_request', 'planQuote.sectionRequest'], ['unavailable', 'planQuote.sectionUnavailable']] as const as [status, title] (status)}
          {#if sections[status].length}
            <section class="pq-section pq-{status}" data-testid="plan-quote-{status}">
              <h3>{$t(title)} <span class="pq-count">{sections[status].length}</span></h3>
              {#if status === 'price_on_request'}<p class="pq-note">{$t('planQuote.requestNote')}</p>{/if}
              <table class="pq-table">
                <thead><tr><th class="pq-pic-col"><span class="pq-sr">{$t('planQuote.colPicture')}</span></th><th>{$t('planQuote.colItem')}</th><th class="r">{$t('planQuote.colQty')}</th><th class="r">{$t('planQuote.colUnit')}</th><th class="r">{$t('planQuote.colTotal')}</th></tr></thead>
                <tbody>
                  {#each sections[status] as line (line.key)}
                    <tr data-testid="plan-quote-line" data-sku={line.sku ?? ''} data-status={line.status}>
                      <td><div class="pq-pic" use:picture={line}></div></td>
                      <td>
                        <div class="pq-name">{line.name}</div>
                        {#if idsOf(line)}<div class="pq-ids">{idsOf(line)}</div>{/if}
                        {#if line.description}<div class="pq-desc">{line.description}</div>{/if}
                        {#if line.status === 'priced'}<div class="pq-src">{$t(sourceKey(line))}{#if line.priceAsOf}{' · '}{$t('planQuote.asOf', { date: line.priceAsOf })}{/if}</div>
                        {:else}<div class="pq-reason">{$t(reasonKey(line))}</div>{/if}
                      </td>
                      <td class="r">{line.qty}</td>
                      {#if line.status === 'priced' && line.unitPrice !== null && line.lineTotal !== null}
                        <td class="r">{money(line.unitPrice, line.currency)}</td><td class="r pq-total">{money(line.lineTotal, line.currency)}</td>
                      {:else}
                        <td class="r" colspan="2"><span class="pq-badge pq-badge-{line.status}">{line.status === 'price_on_request' ? $t('planQuote.priceOnRequest') : $t('planQuote.unavailable')}</span></td>
                      {/if}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </section>
          {/if}
        {/each}
        {#if view.notQuoted.length}
          <details class="pq-notquoted" data-testid="plan-quote-notquoted">
            <summary>{$t('planQuote.notQuoted', { n: view.notQuoted.reduce((s, x) => s + x.qty, 0) })}</summary>
            <p class="pq-note">{$t('planQuote.notQuotedNote')}</p>
            <ul>{#each view.notQuoted as x (x.name)}<li>{x.name} × {x.qty}</li>{/each}</ul>
          </details>
        {/if}
      </div>

      <aside class="pq-side">
        <div class="pq-sum" data-testid="plan-quote-summary">
          <div class="pq-sum-row"><span>{$t('planQuote.subtotal')}</span><b data-testid="plan-quote-subtotal">{Object.keys(view.subtotals).length ? subtotalText(view.subtotals) : '—'}</b></div>
          <p class="pq-note">{$t('planQuote.subtotalNote', { priced: view.counts.priced })}</p>
          {#if view.counts.price_on_request}<p class="pq-await" data-testid="plan-quote-awaiting">{$t('planQuote.awaiting', { n: view.counts.price_on_request })}</p>{/if}
          {#if view.counts.unavailable}<p class="pq-note">{$t('planQuote.unavailableNote', { n: view.counts.unavailable })}</p>{/if}
          <p class="pq-note">{$t('planQuote.terms')}{#if view.legacyPriceNote}{' '}{$t('planQuote.legacyNote', { note: view.legacyPriceNote })}{/if}</p>
        </div>
        {#if shown}
          <div class="pq-done" data-testid="plan-quote-done">
            <p class="pq-number">{shown.number}</p>
            <p class="pq-note">{$t('planQuote.preparedFor', { name: shown.contact.name })}{#if shown.contact.company}{' · '}{shown.contact.company}{/if}</p>
            <p class="pq-note">{$t('planQuote.snapshotNote')}</p>
            <button type="button" class="sh-btn sh-btn-primary" onclick={() => downloadPlanQuotePdf(shown!, say, $locale)}><Icon name="download" size={15} />{$t('planQuote.download')}</button>
            <button type="button" class="sh-btn sh-btn-sm" onclick={backToPlan}>{$t('planQuote.newQuote')}</button>
          </div>
        {:else if view.lines.length}
          <form class="pq-form" onsubmit={confirm} novalidate>
            <label>{$t('planQuote.customer')}<input bind:value={contact.name} maxlength="100" autocomplete="name" required /></label>
            <label>{$t('planQuote.email')}<input bind:value={contact.email} type="email" maxlength="254" autocomplete="email" required /></label>
            <label>{$t('planQuote.company')}<input bind:value={contact.company} maxlength="120" autocomplete="organization" /></label>
            <label>{$t('planQuote.phone')}<input bind:value={contact.phone} type="tel" maxlength="30" autocomplete="tel" /></label>
            <label>{$t('planQuote.notes')}<textarea bind:value={contact.notes} rows="3" maxlength="1000"></textarea></label>
            {#if formError}<p class="pq-error" role="alert">{formError}</p>{/if}
            <button type="submit" class="sh-btn sh-btn-primary" disabled={saving}>{saving ? $t('planQuote.saving') : $t('planQuote.confirm')}</button>
            <p class="pq-note">{$t('planQuote.confirmNote')}</p>
          </form>
        {/if}
      </aside>
    </div>
  {/if}
</dialog>

<style>
  /* The shell's button colours (defined on .sh-root, which the editor is not inside). */
  .pq { --sh-primary: #252925; --sh-primary-hover: #343a35; --sh-accent: #657c3e; }
  .pq { width: min(1080px, calc(100vw - 24px)); max-height: calc(100vh - 32px); display: flex; flex-direction: column; }
  .pq[open] { display: flex; }
  .pq-head { display: flex; align-items: flex-start; gap: 16px; padding: 18px 20px 12px; border-bottom: 1px solid #e6e3dc; }
  .pq-head > div:first-child { flex: 1; min-width: 0; }
  .pq-head h2 { margin: 0; font-size: 19px; }
  .pq-sub { margin: 2px 0 0; color: #6b6f69; font-size: 13px; }
  .pq-tabs { display: flex; gap: 4px; background: #f1efe9; padding: 3px; border-radius: 9px; }
  .pq-tabs button { border: 0; background: none; padding: 6px 12px; border-radius: 7px; font: inherit; font-size: 13px; cursor: pointer; color: #4a4f49; }
  .pq-tabs button[aria-selected='true'] { background: #fff; color: #1d201d; font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, .08); }
  .pq-close { border: 0; background: none; cursor: pointer; padding: 4px; color: #4a4f49; }
  .pq-body { padding: 16px 20px 20px; overflow: auto; }
  .pq-grid { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 20px; align-items: start; }
  @media (max-width: 860px) { .pq-grid { grid-template-columns: 1fr; } }
  .pq-section { margin-bottom: 18px; }
  .pq-section h3 { font-size: 14px; margin: 0 0 6px; display: flex; align-items: center; gap: 8px; }
  .pq-count { font-size: 11.5px; background: #f1efe9; border-radius: 10px; padding: 1px 8px; color: #4a4f49; font-weight: 600; }
  .pq-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .pq-table th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #6b6f69; padding: 6px 8px; border-bottom: 1px solid #e6e3dc; font-weight: 600; }
  .pq-table td { padding: 8px; border-bottom: 1px solid #efece6; vertical-align: top; }
  .pq-table .r { text-align: right; white-space: nowrap; }
  .pq-pic-col { width: 76px; }
  .pq-pic { width: 64px; height: 64px; border-radius: 8px; background: #f4f2ed; display: grid; place-items: center; overflow: hidden; }
  .pq-pic :global(img) { width: 100%; height: 100%; object-fit: contain; }
  .pq-name { font-weight: 600; }
  .pq-ids, .pq-src { color: #6b6f69; font-size: 12px; }
  .pq-desc { font-size: 12px; color: #4a4f49; margin-top: 2px; }
  .pq-reason { font-size: 12px; color: #8a5a12; margin-top: 2px; }
  .pq-unavailable .pq-reason { color: #a4372b; }
  .pq-total { font-weight: 600; }
  .pq-badge { display: inline-block; font-size: 11.5px; font-weight: 600; border-radius: 10px; padding: 2px 9px; }
  .pq-badge-price_on_request { background: #fdf1dc; color: #8a5a12; }
  .pq-badge-unavailable { background: #fbe6e3; color: #a4372b; }
  .pq-note { color: #6b6f69; font-size: 12px; margin: 4px 0; }
  .pq-muted { color: #6b6f69; }
  .pq-error { color: #a4372b; font-size: 13px; }
  .pq-await { background: #fdf1dc; color: #8a5a12; border-radius: 8px; padding: 6px 9px; font-size: 12.5px; margin: 8px 0; }
  .pq-side { position: sticky; top: 0; display: flex; flex-direction: column; gap: 14px; }
  .pq-sum { border: 1px solid #e6e3dc; border-radius: 12px; padding: 12px 14px; }
  .pq-sum-row { display: flex; justify-content: space-between; gap: 8px; font-size: 15px; }
  .pq-form { display: flex; flex-direction: column; gap: 8px; }
  .pq-form label { display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; color: #4a4f49; }
  .pq-form input, .pq-form textarea { font: inherit; border: 1px solid #d9d5cc; border-radius: 8px; padding: 7px 9px; }
  .pq-done { border: 1px solid #cfe3d6; background: #f3faf5; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
  .pq-number { font-size: 20px; font-weight: 700; letter-spacing: .02em; margin: 0; }
  .pq-notquoted { font-size: 12.5px; color: #4a4f49; border-top: 1px solid #efece6; padding-top: 8px; }
  .pq-notquoted ul { margin: 4px 0 0; padding-left: 18px; }
  .pq-link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; color: inherit; }
  .pq-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
