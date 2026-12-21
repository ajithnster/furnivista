<script lang="ts">
  /** The fields of one component cost record (Phase 8 Step 2A), shared by the component panel and the New component
   *  dialog. The draft is changed in place; problems are shown beside their fields. Amount, currency and unit are
   *  asked for only when the status has an amount (estimated or verified): a pending cost has none, and is not zero. */
  import { t } from '$lib/i18n';
  import { COST_BASES, COST_CLASSES, COST_STATUSES, COST_UNITS, sizeKey, type CostDraft, type CostField, type CostSize } from '$lib/catalog/componentCost';
  import type { Uom } from '$lib/workstation/workstationBom';

  let { draft, problems, uom, sizes, prefix, previousCurrency = null, user = null }: {
    draft: CostDraft; problems: Partial<Record<CostField, string>>; uom: Uom; sizes: CostSize[]; prefix: string;
    previousCurrency?: string | null; user?: string | null;
  } = $props();

  const amount = $derived(draft.status === 'estimated' || draft.status === 'verified');
  const mm = (cm: number) => Math.round(cm * 10);
  const sizeLabel = (s: CostSize) => `${$t(`workstation.kind.${s.kind}` as 'workstation.kind.top')} ${mm(s.w)} × ${mm(s.d)} × ${mm(s.h)} mm`;
  const currencyChanges = $derived(!!previousCurrency && amount && /^[A-Za-z]{3}$/.test(draft.currency.trim()) && draft.currency.trim().toUpperCase() !== previousCurrency);
  $effect(() => { if (!amount) draft.amount = null; });
  $effect(() => { if (draft.classification === 'non_costed') draft.status = 'not_applicable'; });
  const id = (f: string) => `${prefix}-${f}`;
</script>

{#snippet err(f: CostField)}{#if problems[f]}<span class="cf-err" id="{id(f)}-err" role="alert">{problems[f]}</span>{/if}{/snippet}

<div class="cf" data-testid="cost-fields">
  <div class="cf-grid">
    <label><span class="sh-label">{$t('cost.classification')} *</span>
      <select class="sh-select" id={id('classification')} bind:value={draft.classification} aria-invalid={!!problems.classification}>
        <option value="" disabled>{$t('cost.class.unclassified')}</option>
        {#each COST_CLASSES as c (c)}<option value={c}>{$t(`cost.class.${c}`)}</option>{/each}
      </select>{@render err('classification')}</label>
    <label><span class="sh-label">{$t('cost.status')} *</span>
      <select class="sh-select" id={id('status')} bind:value={draft.status} aria-invalid={!!problems.status}>
        {#each COST_STATUSES as s (s)}<option value={s} disabled={draft.classification === 'non_costed' && s !== 'not_applicable'}>{$t(`cost.status.${s}`)}</option>{/each}
      </select>{@render err('status')}</label>
    <label><span class="sh-label">{$t('cost.basis')}{amount ? ' *' : ''}</span>
      <select class="sh-select" id={id('basis')} bind:value={draft.basis} aria-invalid={!!problems.basis}>
        <option value="">—</option>
        {#each COST_BASES as b (b)}<option value={b}>{$t(`cost.basis.${b}`)}</option>{/each}
      </select>{@render err('basis')}</label>
    {#if amount && draft.basis === 'size'}
      <label><span class="sh-label">{$t('cost.size')} *</span>
        <select class="sh-select" id={id('size')} bind:value={draft.size} aria-invalid={!!problems.size}>
          <option value="" disabled>{$t('cost.chooseSize')}</option>
          {#each sizes as s (sizeKey(s))}<option value={sizeKey(s)}>{sizeLabel(s)}</option>{/each}
        </select>{@render err('size')}</label>
    {/if}
  </div>
  {#if amount}
    <div class="cf-grid cf-money">
      <label><span class="sh-label">{$t('cost.amount')} *</span>
        <input class="sh-input" id={id('amount')} type="number" min="0" step="any" bind:value={draft.amount} aria-invalid={!!problems.amount} />{@render err('amount')}</label>
      <label><span class="sh-label">{$t('cost.currency')} *</span>
        <input class="sh-input mono" id={id('currency')} bind:value={draft.currency} maxlength="3" placeholder="INR" oninput={() => draft.currency = draft.currency.toUpperCase()} aria-invalid={!!problems.currency} />{@render err('currency')}</label>
      <label><span class="sh-label">{$t('cost.unit')} *</span>
        <select class="sh-select" id={id('unit')} bind:value={draft.unit} aria-invalid={!!problems.unit}>
          {#each COST_UNITS as u (u)}<option value={u}>{$t('cost.per', { unit: $t(`bom.uom.${u}`) })}</option>{/each}
        </select>{@render err('unit')}</label>
    </div>
    {#if draft.unit && draft.unit !== uom}
      <label><span class="sh-label">{$t('cost.perBomUnit', { unit: $t(`bom.uom.${draft.unit}`), uom: $t(`bom.uom.${uom}`) })} *</span>
        <input class="sh-input" id={id('perBomUnit')} type="number" min="0" step="any" bind:value={draft.perBomUnit} aria-invalid={!!problems.perBomUnit} />
        <span class="cf-help">{$t('cost.perBomUnitHelp', { unit: $t(`bom.uom.${draft.unit}`), uom: $t(`bom.uom.${uom}`) })}</span>{@render err('perBomUnit')}</label>
    {/if}
    {#if currencyChanges}
      <label class="cf-check"><input type="checkbox" id={id('currencyChange')} bind:checked={draft.currencyChange} />
        {$t('cost.currencyChange', { from: previousCurrency ?? '', to: draft.currency.trim().toUpperCase() })}</label>{@render err('currencyChange')}
    {/if}
    <div class="cf-grid">
      <label><span class="sh-label">{$t('cost.supplier')}</span><input class="sh-input" id={id('supplier')} bind:value={draft.supplier} maxlength="120" /></label>
      <label><span class="sh-label">{$t('cost.supplierSku')}</span><input class="sh-input mono" id={id('supplierSku')} bind:value={draft.supplierSku} maxlength="60" /></label>
    </div>
  {/if}
  <div class="cf-grid">
    <label><span class="sh-label">{$t('cost.effectiveFrom')} *</span>
      <input class="sh-input" id={id('effectiveFrom')} type="date" bind:value={draft.effectiveFrom} aria-invalid={!!problems.effectiveFrom} />{@render err('effectiveFrom')}</label>
    <label><span class="sh-label">{$t('cost.effectiveUntil')}</span>
      <input class="sh-input" id={id('effectiveUntil')} type="date" bind:value={draft.effectiveUntil} aria-invalid={!!problems.effectiveUntil} />{@render err('effectiveUntil')}</label>
  </div>
  {#if draft.status === 'verified'}
    <div class="cf-grid">
      <label><span class="sh-label">{$t('cost.verifiedAt')} *</span>
        <input class="sh-input" id={id('verifiedAt')} type="date" bind:value={draft.verifiedAt} aria-invalid={!!problems.verifiedAt} />{@render err('verifiedAt')}</label>
      <label><span class="sh-label">{$t('cost.verifiedBy')} *</span>
        {#if user}<input class="sh-input" id={id('verifiedBy')} value={user} readonly aria-describedby="{id('verifiedBy')}-help" /><span class="cf-help" id="{id('verifiedBy')}-help">{$t('cost.verifiedBySignedIn')}</span>
        {:else}<input class="sh-input" id={id('verifiedBy')} bind:value={draft.verifiedBy} maxlength="80" aria-invalid={!!problems.verifiedBy} />{/if}{@render err('verifiedBy')}</label>
    </div>
  {/if}
  <label><span class="sh-label">{$t('cost.notes')}{amount && draft.amount === 0 ? ' *' : ''}</span>
    <textarea class="sh-input" id={id('notes')} rows="2" bind:value={draft.notes} maxlength="2000" aria-invalid={!!problems.notes}></textarea>{@render err('notes')}</label>
</div>

<style>
  .cf { display: flex; flex-direction: column; gap: 10px; }
  .cf label { display: flex; flex-direction: column; gap: 4px; }
  .cf-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .cf-money { grid-template-columns: 1.3fr .7fr 1fr; }
  .cf-check { flex-direction: row !important; align-items: flex-start; gap: 8px !important; font-size: 13px; }
  .cf-help { font-size: 12px; color: var(--sh-muted); }
  .cf-err { font-size: 12px; color: var(--sh-danger, #b42318); }
  .mono { font: 500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
  @media (max-width: 520px) { .cf-grid, .cf-money { grid-template-columns: 1fr; } }
</style>
