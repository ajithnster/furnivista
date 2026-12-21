<script lang="ts">
  /** Step 2B.1: whether this configuration is ready for a manufacturing BOM. Read-only: a BOM is generated here only to
   *  check it (not kept). Blocking errors and warnings are listed apart from approval. */
  import { t, type TranslationKey } from '$lib/i18n';
  import Icon from '$lib/components/shell/Icon.svelte';
  import { generateBom } from '$lib/workstation/manufacturingBom';
  import { bomReadiness, type Readiness, type ReadinessIssue } from '$lib/workstation/bomReadiness';
  import { componentCategories } from '$lib/catalog/componentLibrary';
  import type { WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import type { FreePart, PartKind, WorkstationConfig } from '$lib/workstation/workstationBom';
  import type { ProductFamily } from '$lib/workstation/workstationParams';

  let { product, family }: { product: WorkstationProduct; family?: ProductFamily } = $props();
  const say = (k: string, v?: Record<string, string | number>) => $t(k as TranslationKey, v);

  const result = $derived.by((): { r: Readiness } | { error: string } => {
    try {
      const bom = generateBom({ productId: product.id, name: product.build.name, revision: product.revision ?? 1, status: product.status ?? 'draft',
        build: product.build, partColors: product.partColors, createdAt: product.createdAt, updatedAt: product.updatedAt },
        { say, language: 'en', family, categories: new Map($componentCategories.map(c => [c.id, c.name])), kindName: (k: PartKind) => $t(`workstation.kind.${k}` as TranslationKey) });
      const parts = (product.build as WorkstationConfig).parts as FreePart[] | undefined;
      return { r: bomReadiness({ status: product.status ?? 'draft', revision: product.revision ?? 1, parts }, bom) };
    } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  });
  const what = (i: ReadinessIssue) => [i.parts?.length ? $t('ready.parts', { list: i.parts.join(', ') }) : '', i.components?.length ? i.components.join(', ') : '',
    i.lines?.length && !i.parts?.length && !i.components?.length ? i.lines.join(', ') : '', i.detail ?? ''].filter(Boolean).join(' · ');
</script>

<section class="sh-card ready" aria-labelledby="cd-ready" data-testid="bom-readiness">
  <h3 id="cd-ready">{$t('ready.title')}</h3>
  <p class="muted small">{$t('ready.intro')}</p>
  {#if 'error' in result}
    <p class="sh-alert" role="alert">{result.error}</p>
  {:else}
    {@const r = result.r}
    {#if r.archived}
      <p class="state" data-ready="archived"><Icon name="info" size={15} /> {$t('ready.archived')}</p>
    {:else}
      <p class="state {r.ready ? 'ok' : 'no'}" data-ready={r.ready ? 'ready' : 'blocked'}>
        <Icon name="info" size={15} />
        {r.ready ? $t('ready.ready') : $t('ready.blocked', { count: r.errors.length })}
      </p>
    {/if}
    <p class="approval" data-testid="ready-approval" data-approved={r.approval.approved}>
      {$t('ready.approval', { revision: r.approval.revision, status: $t(`config.status.${r.approval.status}` as TranslationKey) })}
      {r.approval.approved ? $t('ready.approvedNote') : $t('ready.draftNote')}
    </p>
    <p class="muted small">{r.identity === 'parts' ? $t('ready.identityParts') : $t('ready.identityRules')}</p>
    {#if r.errors.length}
      <ul class="issues err" data-testid="ready-errors">
        {#each r.errors as i, n (n)}<li data-code={i.code}><strong>{$t(`ready.code.${i.code}` as TranslationKey)}</strong> <span>{what(i)}</span></li>{/each}
      </ul>
    {/if}
    {#if r.warnings.length}
      <details class="issues-w"><summary>{$t('ready.warnings', { count: r.warnings.length })}</summary>
        <ul class="issues warn" data-testid="ready-warnings">
          {#each r.warnings as i, n (n)}<li data-code={i.code}><strong>{$t(`ready.code.${i.code}` as TranslationKey)}</strong> <span>{what(i)}</span></li>{/each}
        </ul>
      </details>
    {/if}
  {/if}
</section>

<style>
  .ready h3 { margin: 0 0 4px; font-size: 15px; }
  .state { display: flex; align-items: center; gap: 6px; font-weight: 600; margin: 8px 0 4px; }
  .state.ok { color: var(--success, #067647); }
  .state.no { color: var(--danger, #b42318); }
  .approval { margin: 0 0 4px; font-size: 13px; }
  .small { font-size: 12px; }
  .muted { color: var(--text-muted, #667085); }
  .issues { margin: 6px 0 0; padding-left: 18px; font-size: 13px; }
  .issues li { margin: 3px 0; }
  .issues.err strong { color: var(--danger, #b42318); }
  .issues span { color: var(--text-muted, #475467); word-break: break-word; }
  .issues-w summary { cursor: pointer; font-size: 13px; margin-top: 8px; }
</style>
