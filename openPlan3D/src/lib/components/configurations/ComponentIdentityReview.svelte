<script lang="ts">
  /** Step 2B.1: review each laid-out part's Parts Library component and choose it explicitly. Nothing is pre-selected:
   *  a part's size equal to a component's is shown, never taken as its identity. Saving changes only identities (the
   *  parts' places, sizes and quantities stay), refuses a change that would alter a priced configuration's designer
   *  price, and keeps the revision as it was (a draft is first submitted, not approved; the review becomes the next
   *  revision, a draft). */
  import { t } from '$lib/i18n';
  import { saveIdentities } from '$lib/workstation/workstationCatalog';
  import { applyIdentity, identityRows } from '$lib/workstation/componentIdentity';
  import { clusterCosting, PARTS, type FreePart, type WorkstationConfig } from '$lib/workstation/workstationBom';
  import type { WorkstationProduct } from '$lib/workstation/workstationLibrary';

  let { product, who = '' }: { product: WorkstationProduct; who?: string } = $props();

  const parts = $derived(((product.build as WorkstationConfig).parts ?? []) as FreePart[]);
  const rows = $derived(identityRows(parts));
  let choices = $state<Record<string, string>>({});
  let busy = $state(false), error = $state(''), message = $state('');
  $effect(() => { void product.id; void product.revision; choices = {}; });

  const counts = $derived({ confirmed: rows.filter(r => r.state === 'confirmed').length, unconfirmed: rows.filter(r => r.state === 'unconfirmed').length,
    unlinked: rows.filter(r => r.state === 'unlinked').length });
  const chosen = $derived(Object.entries(choices).filter(([, v]) => v));
  const mm = (v: number) => Math.round(v * 10);
  const size = (p: FreePart) => `${mm(p.w)} × ${mm(p.d)} × ${mm(p.h)}`;
  const archived = $derived(product.status === 'archived');
  const priced = $derived((product.build as WorkstationConfig).config?.priced?.price ?? null);

  async function save() {
    error = ''; message = '';
    if (!chosen.length) return;
    try {
      const next = applyIdentity(parts, Object.fromEntries(chosen));
      const build = { ...product.build, parts: next } as WorkstationConfig;
      // A priced configuration keeps its designer price: an identity that changes it is a design change for the designer.
      if (priced !== null) {
        const before = Math.round(clusterCosting(product.build as WorkstationConfig).price), after = Math.round(clusterCosting(build).price);
        if (before !== after) { error = $t('identity.priceChanges', { from: before, to: after }); return; }
      }
      const status = product.status ?? 'draft';
      if (!confirm($t(status === 'draft' ? 'identity.confirmDraft' : 'identity.confirmFrozen', { revision: product.revision ?? 1, next: (product.revision ?? 1) + 1, count: chosen.length }))) return;
      busy = true;
      const count = chosen.length;
      const saved = await saveIdentities(product as never, build as never, who.trim() || undefined);
      choices = {};
      message = $t('identity.saved', { count, revision: saved.revision ?? '' });
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>

<section class="sh-card ident" aria-labelledby="cd-ident" data-testid="identity-review">
  <h3 id="cd-ident">{$t('identity.title')}</h3>
  <p class="muted small">{$t('identity.intro')}</p>
  <p class="small" data-testid="identity-counts">{$t('identity.counts', counts)}</p>
  {#if archived}<p class="note-warn small">{$t('identity.archived')}</p>{/if}
  <div class="scroll">
    <table class="table" data-testid="identity-table">
      <thead><tr><th>{$t('identity.part')}</th><th>{$t('identity.kind')}</th><th>{$t('identity.size')}</th><th>{$t('identity.now')}</th><th>{$t('identity.choose')}</th></tr></thead>
      <tbody>
        {#each rows as r (r.part.id)}
          {@const sel = r.candidates.find(c => c.id === (choices[r.part.id] || ''))}
          <tr data-part={r.part.id} data-state={r.state}>
            <td class="mono">{r.part.id}</td>
            <td>{$t(`workstation.kind.${r.part.kind}` as never)}</td>
            <td class="mono">{size(r.part)}<small class="muted"> ({r.part.x}, {r.part.y}) · {r.part.rot}°</small></td>
            <td>
              {#if r.state === 'unlinked'}<span class="badge b-no">{$t('identity.state.unlinked')}</span>
              {:else}
                <span class="badge {r.state === 'confirmed' ? 'b-ok' : 'b-warn'}">{$t(`identity.state.${r.state}`)}</span>
                <span class="mono">{r.part.partId}</span>{#if PARTS[r.part.partId!]?.info?.sku}<small class="mono"> · {PARTS[r.part.partId!].info!.sku}</small>{/if}
                {#if r.offSize}<small class="warn"> · {$t('identity.offSize')}</small>{/if}
              {/if}
            </td>
            <td>
              <select class="sh-select" aria-label={$t('identity.chooseFor', { part: r.part.id })} disabled={archived || busy} bind:value={choices[r.part.id]} data-testid="identity-select">
                <option value="">{r.state === 'confirmed' ? $t('identity.keep') : $t('identity.notChosen')}</option>
                {#each r.candidates as c (c.id)}
                  <option value={c.id}>{c.id} · {c.name} · {c.sizes.map(s => `${s.w}×${s.d}×${s.h}`).join(', ')}{c.sameSize ? ` · ${$t('identity.sameSize')}` : ''}{c.dimensionStatus === 'pending' ? ` · ${$t('identity.dimPending')}` : ''}</option>
                {/each}
              </select>
              {#if sel}
                <p class="cand small" data-testid="identity-candidate">
                  <span class="mono">{sel.sku ?? $t('identity.noSku')}</span>{#if sel.officialSku}<span class="mono"> · {sel.officialSku}</span>{/if}
                  · {sel.modelVersion !== null ? $t('identity.model', { version: sel.modelVersion, file: sel.modelFile ?? '' }) : $t('identity.noModel')}
                  · {sel.sameSize ? $t('identity.sizeSame') : $t('identity.sizeDiffers')}
                  {#if sel.dimensionStatus === 'pending'}· <span class="warn">{$t('identity.dimPending')}</span>{/if}
                </p>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div class="act">
    <button type="button" class="sh-btn sh-btn-sm sh-btn-primary" data-testid="identity-save" disabled={archived || busy || !chosen.length} onclick={save}>
      {$t('identity.save', { count: chosen.length })}</button>
    <span class="muted small">{(product.status ?? 'draft') === 'draft' ? $t('identity.howDraft', { revision: product.revision ?? 1 }) : $t('identity.howFrozen')}</span>
  </div>
  {#if error}<p class="sh-alert" role="alert" data-testid="identity-error">{error}</p>{/if}
  {#if message}<p class="ok small" role="status" data-testid="identity-saved">{message}</p>{/if}
</section>

<style>
  .ident h3 { margin: 0 0 4px; font-size: 15px; }
  .small { font-size: 12px; }
  .muted { color: var(--text-muted, #667085); }
  .scroll { overflow-x: auto; margin-top: 8px; }
  .table td { vertical-align: top; font-size: 13px; }
  .table select { max-width: 380px; font-size: 12px; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 9px; font-size: 11px; margin-right: 4px; }
  .b-ok { background: #ecfdf3; color: #067647; }
  .b-warn { background: #fffaeb; color: #b54708; }
  .b-no { background: #fef3f2; color: #b42318; }
  .warn { color: #b54708; }
  .cand { margin: 4px 0 0; }
  .act { display: flex; gap: 10px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
  .ok { color: #067647; }
  .note-warn { color: #b54708; }
</style>
