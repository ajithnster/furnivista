<script lang="ts">
  /** One manufacturing bill of materials (Phase 7): its summary, validation (blocking errors, warnings, notes, each
   *  linked to the Parts Library component it is about), the counted lines as a hierarchy or a flat table (filtered
   *  and sorted), the objects listed but not counted, the cost estimate kept apart, and its exports. Shows a BOM as it
   *  was generated: a kept one is never regenerated here. */
  import { base } from '$app/paths';
  import { t, type TranslationKey } from '$lib/i18n';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { bomDiff, bomReady, bomTotals, groupPath, type Bom, type BomIssue, type BomLine } from '$lib/workstation/manufacturingBom';
  import { bomCsv, bomPdf, bomXlsx, download, exportName } from '$lib/workstation/bomExport';
  import { formatRupees as formatInr } from '$lib/workstation/workstationItem';

  let { bom, previous = null, image = null }: { bom: Bom; previous?: Bom | null; image?: string | null } = $props();

  const say = (k: string, v?: Record<string, string | number>) => $t(k as TranslationKey, v);

  let view = $state<'tree' | 'table'>('tree'), query = $state(''), group = $state(''), issuesOnly = $state(false);
  let sortKey = $state<'no' | 'sku' | 'name' | 'category' | 'qty' | 'size' | 'material' | 'finish'>('no'), sortUp = $state(true);
  let exporting = $state(''), exportError = $state('');

  const s = $derived(bom.summary);
  const totals = $derived(bomTotals(bom));
  const issues = $derived([...bom.validation.errors, ...bom.validation.warnings, ...bom.validation.notes]);
  const lineIssues = $derived.by(() => {
    const m = new Map<string, BomIssue[]>();
    for (const i of issues) if (i.line) m.set(i.line, [...(m.get(i.line) ?? []), i]);
    return m;
  });
  const worst = (id: string) => { const l = lineIssues.get(id) ?? []; return l.some(i => i.level === 'error') ? 'error' : l.some(i => i.level === 'warning') ? 'warning' : ''; };
  const inGroup = (l: BomLine) => !group || l.group === group || bom.groups.find(g => g.id === l.group)?.parent === group;
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const list = bom.lines.filter(l => inGroup(l) && (!issuesOnly || worst(l.id))
      && (!q || [l.name, l.sku, l.component, l.category, l.material, l.finish, l.sizeText].some(v => v?.toLowerCase().includes(q))));
    const val = (l: BomLine): string | number => sortKey === 'qty' ? l.qty : sortKey === 'no' ? l.no
      : sortKey === 'size' ? (l.size ? l.size.l * 1e8 + l.size.d * 1e4 + l.size.h : -1) : (l[sortKey] ?? '').toString().toLowerCase();
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.no - b.no) * (sortUp ? 1 : -1); });
  });
  const roots = $derived(bom.groups.filter(g => !g.parent));
  const childrenOf = (id: string) => bom.groups.filter(g => g.parent === id);
  const linesOf = (id: string) => shown.filter(l => l.group === id);
  const groupHas = (id: string): boolean => linesOf(id).length > 0 || childrenOf(id).some(c => groupHas(c.id));
  const groupQty = (id: string): number => linesOf(id).reduce((n, l) => n + l.qty, 0) + childrenOf(id).reduce((n, c) => n + groupQty(c.id), 0);
  function sortBy(k: typeof sortKey) { if (sortKey === k) sortUp = !sortUp; else { sortKey = k; sortUp = true; } }
  const diff = $derived(previous ? bomDiff(previous, bom) : null);
  const partLink = (id: string) => `${base}/parts?id=${encodeURIComponent(id)}`;
  const when = (ms: number) => new Date(ms).toLocaleString();

  async function exportAs(kind: 'csv' | 'xlsx' | 'pdf') {
    exporting = kind; exportError = '';
    try {
      if (kind === 'csv') download(bomCsv(bom, say), exportName(bom, 'csv'), 'text/csv;charset=utf-8');
      else if (kind === 'xlsx') download(await bomXlsx(bom, say) as BlobPart, exportName(bom, 'xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else download(await bomPdf(bom, say, image), exportName(bom, 'pdf'), 'application/pdf');
    } catch (e) { exportError = e instanceof Error ? e.message : String(e); }
    finally { exporting = ''; }
  }
</script>

{#snippet issueList(list: BomIssue[], level: 'error' | 'warning' | 'note')}
  {#if list.length}
    <ul class="issues {level}" data-testid="bom-{level}s">
      {#each list as i, n (n)}
        <li><span class="dot" aria-hidden="true"></span><span>{i.message}</span>
          {#if i.component}<a class="sh-link" href={partLink(i.component)} data-testid="bom-issue-link">{$t('bom.openComponent')}</a>{/if}</li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet row(l: BomLine)}
  <tr class:warn={worst(l.id) === 'warning'} class:err={worst(l.id) === 'error'} data-testid="bom-line" data-line={l.id}>
    <td class="num">{l.no}</td>
    <td class="mono">{#if l.sku}{l.sku}{:else}<span class="missing">{$t('bom.noSku')}</span>{/if}</td>
    <td><span class="nm">{l.name}</span>
      {#if l.component}<a class="code sh-link" href={partLink(l.component)}>{l.component}{l.version ? ` · v${l.version}` : ''}</a>{/if}
      {#each l.notes as note, n (n)}<small>{note}</small>{/each}
      {#each lineIssues.get(l.id) ?? [] as i, n (n)}<small class="li-{i.level}">{i.message}</small>{/each}</td>
    <td>{l.category}</td>
    <td class="num qty" data-testid="bom-qty">{l.qty}</td>
    <td>{$t(`bom.uom.${l.uom}` as TranslationKey)}</td>
    <td class="mono">{l.sizeText || '—'}</td>
    <td>{l.material ?? '—'}</td>
    <td>{#if l.finishColour}<span class="chip" style:background={l.finishColour}></span>{/if}{l.finish ?? '—'}</td>
    {#if view === 'table'}<td>{groupPath(bom, l.group)}</td>{/if}
  </tr>
{/snippet}

<section class="bom" data-testid="bom-view">
  <div class="sh-card head">
    <div>
      <h3>{$t('bom.title')} {#if bom.revision}<span class="rev">{$t('bom.revisionN', { revision: bom.revision })}</span>{/if}
        {#if bom.status}<span class="badge b-{bom.status}" data-testid="bom-status">{$t(`bom.status.${bom.status}` as TranslationKey)}</span>{:else}<span class="badge b-preview">{$t('bom.preview')}</span>{/if}</h3>
      <p class="meta">{s.name} · <span class="mono">{s.configId}</span> · {$t('configs.rev', { revision: s.revision })} ({$t(`config.status.${s.status}` as TranslationKey)})
        · {$t('bom.generated', { when: when(bom.generatedAt) })}</p>
    </div>
    <div class="exports" role="group" aria-label={$t('bom.export')}>
      <button type="button" class="sh-btn sh-btn-sm" data-testid="bom-export-xlsx" disabled={!!exporting} onclick={() => exportAs('xlsx')}><Icon name="download" size={15} />Excel</button>
      <button type="button" class="sh-btn sh-btn-sm" data-testid="bom-export-csv" disabled={!!exporting} onclick={() => exportAs('csv')}><Icon name="download" size={15} />CSV</button>
      <button type="button" class="sh-btn sh-btn-sm" data-testid="bom-export-pdf" disabled={!!exporting} onclick={() => exportAs('pdf')}><Icon name="download" size={15} />{$t('bom.pdfSpec')}</button>
    </div>
  </div>
  {#if exportError}<p class="sh-alert" role="alert">{exportError}</p>{/if}

  <div class="facts">
    <div class="sh-card fact"><span>{$t('bom.f.overall')}</span><b data-testid="bom-overall">{s.overall.w} × {s.overall.d} × {s.overall.h} mm</b></div>
    <div class="sh-card fact"><span>{$t('bom.f.layout')}</span><b>{$t('bom.sides', { sides: s.sides, seats: s.seats })}</b></div>
    <div class="sh-card fact"><span>{$t('bom.f.lines')}</span><b data-testid="bom-line-count">{totals.lines}</b></div>
    <div class="sh-card fact"><span>{$t('bom.f.pieces')}</span><b data-testid="bom-piece-count">{totals.pieces}</b></div>
    <div class="sh-card fact" class:bad={!bomReady(bom)}><span>{$t('bom.f.validation')}</span>
      <b data-testid="bom-validation">{bomReady(bom) ? $t('bom.ready') : $t('bom.blocked', { count: bom.validation.errors.length })}{bom.validation.warnings.length ? ` · ${$t('bom.warningsN', { count: bom.validation.warnings.length })}` : ''}</b></div>
  </div>

  {#if s.finishes.length || s.customer || s.family}
    <div class="sh-card extra">
      {#if s.familyName}<span><b>{$t('bom.f.family')}</b> {s.familyName}</span>{/if}
      <span><b>{$t('config.use')}</b> {s.use === 'customer' ? $t('config.customerDesign') : $t('config.useStandard')}{s.customer ? ` · ${s.customer}` : ''}{s.project ? ` · ${s.project}` : ''}</span>
      {#if s.finishes.length}<span><b>{$t('bom.f.finishes')}</b> {s.finishes.map(f => `${f.part}: ${f.finish}`).join(' · ')}</span>{/if}
    </div>
  {/if}

  {#if issues.length}
    <div class="sh-card validation" aria-label={$t('bom.f.validation')}>
      {@render issueList(bom.validation.errors, 'error')}
      {#if bom.validation.warnings.length > 6}
        <details><summary>{$t('bom.warningsN', { count: bom.validation.warnings.length })}</summary>{@render issueList(bom.validation.warnings, 'warning')}</details>
      {:else}{@render issueList(bom.validation.warnings, 'warning')}{/if}
      {#if bom.validation.notes.length}
        <details><summary>{$t('bom.notesN', { count: bom.validation.notes.length })}</summary>{@render issueList(bom.validation.notes, 'note')}</details>
      {/if}
    </div>
  {/if}

  {#if diff}
    <div class="sh-card diff" data-testid="bom-diff">
      <b>{$t('bom.changesSince', { revision: previous?.revision ?? '' })}</b>
      {#if !diff.added.length && !diff.removed.length && !diff.changed.length}<span class="muted">{$t('bom.noChanges')}</span>{/if}
      {#each diff.added as l (l.id)}<span class="add">+ {l.qty} × {l.name} {l.sizeText}</span>{/each}
      {#each diff.removed as l (l.id)}<span class="rm">− {l.qty} × {l.name} {l.sizeText}</span>{/each}
      {#each diff.changed as c (c.line.id)}<span class="chg">{c.line.name} {c.line.sizeText}: {c.from} → {c.to}</span>{/each}
    </div>
  {/if}

  <div class="sh-card tools">
    <div class="tabs" role="tablist" aria-label={$t('bom.view')}>
      <button type="button" role="tab" aria-selected={view === 'tree'} class:on={view === 'tree'} onclick={() => view = 'tree'} data-testid="bom-view-tree">{$t('bom.hierarchy')}</button>
      <button type="button" role="tab" aria-selected={view === 'table'} class:on={view === 'table'} onclick={() => view = 'table'} data-testid="bom-view-table">{$t('bom.table')}</button>
    </div>
    <input type="search" class="sh-input q" bind:value={query} placeholder={$t('bom.filter')} aria-label={$t('bom.filter')} data-testid="bom-filter" />
    <select class="sh-select narrow" bind:value={group} aria-label={$t('bom.col.group')}>
      <option value="">{$t('bom.allGroups')}</option>
      {#each roots as g (g.id)}<option value={g.id}>{g.name}</option>{#each childrenOf(g.id) as c (c.id)}<option value={c.id}>— {c.name}</option>{/each}{/each}
    </select>
    <label class="check"><input type="checkbox" bind:checked={issuesOnly} />{$t('bom.withIssues')}</label>
  </div>

  <div class="sh-card table-wrap">
    <table class="table" data-testid="bom-table">
      <thead><tr>
        {#each [['no', '#'], ['sku', $t('bom.col.sku')], ['name', $t('bom.col.name')], ['category', $t('bom.col.category')], ['qty', $t('bom.col.qty')]] as [k, label] (k)}
          <th class:num={k === 'no' || k === 'qty'} aria-sort={sortKey === k ? (sortUp ? 'ascending' : 'descending') : 'none'}><button type="button" class="sort" onclick={() => sortBy(k as typeof sortKey)}>{label}{sortKey === k ? (sortUp ? ' ↑' : ' ↓') : ''}</button></th>
        {/each}
        <th>{$t('bom.col.uom')}</th>
        {#each [['size', $t('bom.col.size')], ['material', $t('bom.col.material')], ['finish', $t('bom.col.finish')]] as [k, label] (k)}
          <th><button type="button" class="sort" onclick={() => sortBy(k as typeof sortKey)}>{label}{sortKey === k ? (sortUp ? ' ↑' : ' ↓') : ''}</button></th>
        {/each}
        {#if view === 'table'}<th>{$t('bom.col.parent')}</th>{/if}
      </tr></thead>
      <tbody>
        {#if view === 'table'}
          {#each shown as l (l.id)}{@render row(l)}{/each}
        {:else}
          {#each roots as g (g.id)}
            {#if groupHas(g.id)}
              <tr class="grp" data-testid="bom-group"><td colspan="9">{g.name} <span class="muted">· {$t('bom.groupQty', { count: groupQty(g.id) })}</span></td></tr>
              {#each linesOf(g.id) as l (l.id)}{@render row(l)}{/each}
              {#each childrenOf(g.id) as c (c.id)}
                {#if groupHas(c.id)}
                  <tr class="grp sub" data-testid="bom-group"><td colspan="9">{c.name} <span class="muted">· {$t('bom.groupQty', { count: groupQty(c.id) })}</span></td></tr>
                  {#each linesOf(c.id) as l (l.id)}{@render row(l)}{/each}
                {/if}
              {/each}
            {/if}
          {/each}
        {/if}
        {#if !shown.length}<tr><td colspan="9" class="muted">{$t('bom.noneMatch')}</td></tr>{/if}
      </tbody>
    </table>
  </div>

  {#if bom.excluded.length}
    <details class="sh-card excluded" data-testid="bom-excluded">
      <summary>{$t('bom.excludedN', { count: bom.excluded.length })}</summary>
      <p class="muted">{$t('bom.excludedHelp')}</p>
      <ul>{#each bom.excluded as l (l.id)}<li>{l.name} {l.sizeText ? `· ${l.sizeText}` : ''} <span class="muted">({$t(`bom.role.${l.role}` as TranslationKey)}{l.qty ? `, ${l.qty}` : ''})</span></li>{/each}</ul>
    </details>
  {/if}

  <details class="sh-card cost" data-testid="bom-cost">
    <summary>{$t('bom.costTitle')}</summary>
    <p class="muted">{$t('bom.costHelp')}</p>
    <dl>
      <dt>{$t('bom.cost.parts')}</dt><dd>{formatInr(bom.cost.estimate.parts)}</dd>
      <dt>{$t('bom.cost.packing')}</dt><dd>{formatInr(bom.cost.estimate.packing)}</dd>
      <dt>{$t('bom.cost.overhead')}</dt><dd>{formatInr(bom.cost.estimate.overhead)}</dd>
      <dt>{$t('bom.cost.cost')}</dt><dd>{formatInr(bom.cost.estimate.cost)}</dd>
      {#if bom.cost.estimate.pedestals}<dt>{$t('bom.cost.pedestals')}</dt><dd>{formatInr(bom.cost.estimate.pedestals)}</dd>{/if}
      <dt><b>{$t('bom.cost.total')}</b></dt><dd><b data-testid="bom-cost-total">{formatInr(bom.cost.estimate.total)}</b></dd>
    </dl>
    {#if bom.cost.uncosted.length}<p class="muted">{$t('bom.cost.uncosted', { names: bom.cost.uncosted.join(', ') })}</p>{/if}
  </details>
</section>

<style>
  .bom { display: flex; flex-direction: column; gap: 12px; }
  .head { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: center; padding: 12px 16px; }
  .head h3 { margin: 0; font-size: 16px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .rev { color: var(--sh-muted); font-weight: 600; }
  .meta { margin: 4px 0 0; font-size: 12.5px; color: var(--sh-muted); }
  .exports { display: flex; gap: 6px; flex-wrap: wrap; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 650; background: #efede7; color: var(--sh-ink-2); }
  .b-final { background: #e5efd9; color: #3f5a1c; }
  .b-superseded { background: #ecebe8; color: #6e6a60; }
  .b-preview { background: #e8eef8; color: #2d4b7a; }
  .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .fact { padding: 10px 14px; display: flex; flex-direction: column; gap: 2px; }
  .fact span { font-size: 12px; color: var(--sh-muted); }
  .fact b { font-size: 14.5px; }
  .fact.bad b { color: var(--sh-danger); }
  .extra { padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 6px 22px; font-size: 13px; }
  .extra b { color: var(--sh-muted); font-weight: 600; margin-right: 4px; }
  .validation { padding: 10px 14px; display: flex; flex-direction: column; gap: 6px; }
  .issues { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
  .issues li { display: flex; gap: 8px; align-items: baseline; }
  .issues .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; transform: translateY(-1px); }
  .issues.error .dot { background: var(--sh-danger); } .issues.error { color: #8a2a1d; }
  .issues.warning .dot { background: #d49a1a; }
  .issues.note .dot { background: #b9b4a8; } .issues.note { color: var(--sh-muted); }
  .issues a { font-size: 12px; white-space: nowrap; }
  .validation summary { cursor: pointer; font-size: 12.5px; color: var(--sh-muted); }
  .diff { padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; }
  .diff .add { color: #3f5a1c; } .diff .rm { color: #8a2a1d; } .diff .chg { color: #8a5a00; }
  .tools { display: flex; gap: 10px; padding: 8px 12px; flex-wrap: wrap; align-items: center; }
  .tabs { display: flex; gap: 2px; }
  .tabs button { height: 32px; padding: 0 12px; border: 0; border-radius: 7px; background: none; font: 500 13px inherit; color: var(--sh-muted); cursor: pointer; }
  .tabs button.on { background: #efede7; color: var(--sh-ink); font-weight: 600; }
  .q { flex: 1 1 200px; }
  .narrow { width: auto; min-width: 150px; }
  .check { display: flex; gap: 6px; align-items: center; font-size: 13px; white-space: nowrap; }
  .table-wrap { overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--sh-muted); padding: 8px 10px; border-bottom: 1px solid var(--sh-line); white-space: nowrap; }
  .table td { padding: 6px 10px; border-bottom: 1px solid var(--sh-line); vertical-align: top; }
  .sort { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; }
  .num { text-align: right; }
  .qty { font-weight: 700; }
  .grp td { background: #f6f4ef; font-weight: 650; font-size: 12.5px; }
  .grp.sub td { background: #faf9f6; padding-left: 26px; }
  tr.warn td:first-child { box-shadow: inset 3px 0 #d49a1a; }
  tr.err td:first-child { box-shadow: inset 3px 0 var(--sh-danger); }
  .nm { font-weight: 600; display: block; }
  .code { font: 500 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; display: block; }
  td small { display: block; color: var(--sh-muted); font-size: 11.5px; }
  small.li-error { color: var(--sh-danger); } small.li-warning { color: #8a5a00; }
  .mono { font: 500 12px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .missing { color: var(--sh-danger); font-family: inherit; }
  .chip { display: inline-block; width: 11px; height: 11px; border-radius: 50%; border: 1px solid rgb(0 0 0 / .15); margin-right: 5px; vertical-align: -1px; }
  .muted { color: var(--sh-muted); font-size: 12.5px; font-weight: 400; }
  .excluded, .cost { padding: 10px 14px; font-size: 13px; }
  .excluded summary, .cost summary { cursor: pointer; font-weight: 600; }
  .excluded ul { margin: 6px 0 0; padding-left: 18px; }
  .cost dl { display: grid; grid-template-columns: max-content max-content; gap: 3px 24px; margin: 8px 0; }
  .cost dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
</style>
