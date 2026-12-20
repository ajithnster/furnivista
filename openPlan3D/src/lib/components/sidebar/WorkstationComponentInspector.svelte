<script lang="ts">
  /** The chosen part as a component (Phase 5), in the designer's inspector: which component it is (name, SKU,
   *  part code), how it is drawn in 3D (its model and version, or the generic drawing and why), what the
   *  assembly checks say of it, and what can be done: align it to the part it attaches to, use its component's
   *  latest model, or replace it with another component from the Parts Library. Replacing lists the components
   *  that could take its place, compatible first, those without compatibility information marked not
   *  validated, incompatible ones with the reason (not offered); a choice is previewed before it is applied. */
  import { untrack, type Component as SvelteComponent } from 'svelte';
  import { t } from '$lib/i18n';
  import { base } from '$app/paths';
  import { PARTS, PIECES, componentIdentity, pieceOf, piecePrice, type FreePart, type PartKind, type Piece } from '$lib/workstation/workstationBom';
  import { alignToParent, alternativesFor, parentOf, type Alternative, type Issue } from '$lib/workstation/workstationAssembly';
  import type { PartModelStatus } from '$lib/workstation/componentModels3d';
  import { issueText as issueTextOf, partName } from '$lib/workstation/assemblyText';
  import { formatRupees } from '$lib/workstation/workstationItem';
  import { catalogVersion } from '$lib/workstation/workstationCatalog';
  import { componentById } from '$lib/catalog/componentLibrary';
  import { previewModel } from '$lib/catalog/furnitureCatalogue';
  import type { PreparedCustomModel } from '$lib/services/customModelImport';
  import ComponentThumb from '$lib/components/catalog/ComponentThumb.svelte';

  let { part, parts, status, issues, catalogue, onchange }: {
    part: FreePart; parts: FreePart[]; status?: PartModelStatus; issues: Issue[]; catalogue: boolean;
    /** The part changed (aligned, replaced, its model version updated). */
    onchange: (next: FreePart, note?: string) => void;
  } = $props();

  const mm = (cm: number) => Math.round(cm * 10);
  const nameOf = (p: Pick<FreePart, 'kind' | 'partId'>) => partName($t, p);
  const info = $derived.by(() => { void $catalogVersion; return part.partId ? PARTS[part.partId]?.info : undefined; });
  const parent = $derived(parentOf(part, parts));
  const aligned = $derived(alignToParent(part, parts));
  const alignable = $derived(!!aligned && (aligned.x !== part.x || aligned.y !== part.y || aligned.rot !== part.rot));
  const latest = $derived(info?.model ? info.modelVersion : undefined);
  // A part from an older design, not linked to a component: the component of exactly its size, whose model
  // it can be drawn with once linked (by the person, never silently).
  const match = $derived.by(() => {
    void $catalogVersion;
    if (part.partId) return undefined;
    const q = pieceOf(part).piece, id = q.part;
    const exact = Math.abs(q.w - part.w) < 1e-6 && Math.abs(q.d - part.d) < 1e-6 && Math.abs(q.h - part.h) < 1e-6;
    return exact && id && PARTS[id]?.info?.model ? id : undefined;
  });
  const matchVersion = $derived(match ? PARTS[match]?.info?.modelVersion : undefined);

  function modelText(s: PartModelStatus | undefined): string {
    if (!s) return info?.model && part.partVersion ? $t('assembly.model.loading') : $t(`assembly.model.${part.partId ? (info?.model ? 'not-pinned' : 'no-model') : 'no-component'}`);
    if (s.state === 'model') return $t('assembly.model.model', { version: s.version });
    if (s.why === 'size') return $t('assembly.model.size', { model: s.model ? `${mm(s.model.width)} × ${mm(s.model.depth)} × ${mm(s.model.height)} mm` : '' });
    if (s.why === 'version-gone') return $t('assembly.model.version-gone', { version: part.partVersion ?? '' });
    return $t(`assembly.model.${s.why}`);
  }
  const issueText = (i: Issue) => issueTextOf($t, i);

  // ---- Replace ----
  // The list is worked out again whenever the layout or catalogue changes; the pick is kept by key, and both
  // are cleared only when another part is selected.
  let replacing = $state(false), pickedKey = $state<string | null>(null);
  const keyOf = (a: Alternative) => `${a.piece.part}|${a.kind}|${a.piece.w}|${a.piece.d}|${a.piece.h}`;
  let shownFor = untrack(() => part.id);
  $effect.pre(() => { if (part.id !== shownFor) { shownFor = part.id; replacing = false; pickedKey = null; } });
  const alternatives = $derived.by(() => { void $catalogVersion; return replacing ? alternativesFor(part, parts, catalogue) : []; });
  const picked = $derived(pickedKey ? alternatives.find(a => keyOf(a) === pickedKey) ?? null : null);
  const priceOf = (kind: PartKind, piece: Piece) => piecePrice(kind, PIECES[kind].indexOf(piece));
  const sizeOf = (q: Pick<Piece, 'w' | 'd' | 'h'>) => `${mm(q.w)} × ${mm(q.d)} × ${mm(q.h)} mm`;
  function replace(a: Alternative) {
    if (a.status === 'incompatible') return;
    onchange(a.part, $t('assembly.replaced', { name: nameOf(a.part) }));
    replacing = false; pickedKey = null;
  }

  // The picked alternative's own 3D model, previewed as the Parts Library does.
  let Preview = $state<SvelteComponent<{ model: PreparedCustomModel }> | null>(null);
  let prepared = $state.raw<PreparedCustomModel | null>(null), previewBusy = $state(false), previewError = $state('');
  const pickedModel = $derived(picked ? PARTS[picked.piece.part]?.info?.model : undefined);
  $effect(() => {
    const m = pickedModel;
    prepared = null; previewError = '';
    if (!m) return;
    const controller = new AbortController();
    let mine: PreparedCustomModel | null = null;
    previewBusy = true;
    void Promise.all([previewModel(m, controller.signal), import('$lib/components/sidebar/CustomModelPreview.svelte')])
      .then(([p, c]) => { if (controller.signal.aborted) { p.dispose(); return; } mine = p; Preview = c.default as typeof Preview; prepared = p; })
      .catch(e => { if (!controller.signal.aborted) previewError = e instanceof Error ? e.message : String(e); })
      .finally(() => { if (!controller.signal.aborted) previewBusy = false; });
    return () => { controller.abort(); prepared = null; mine?.dispose(); };
  });
</script>

<div class="wci" data-component={part.partId ?? ''}>
  <div class="wci-head">
    <span class="wci-tag">{part.partId ? $t('assembly.component') : $t('assembly.genericPart')}</span>
    <strong class="wci-name">{nameOf(part)}</strong>
    {#if part.partId}
      <span class="wci-code">{part.sku ?? info?.sku ?? '—'} · <code>{part.partId}</code></span>
    {/if}
  </div>
  <p class="wci-model" data-model-state={status?.state ?? 'pending'}>
    <span class="wci-dot" class:wci-on={status?.state === 'model'}></span>{modelText(status)}
  </p>
  {#if match && matchVersion}
    <button type="button" class="wci-link" onclick={() => onchange({ ...part, ...componentIdentity(match!) }, $t('assembly.usedVersion', { version: matchVersion! }))}>
      {$t('assembly.useVersion', { version: matchVersion })}</button>
  {:else if latest && part.partVersion !== latest}
    <button type="button" class="wci-link" onclick={() => onchange({ ...part, partVersion: latest }, $t('assembly.usedVersion', { version: latest }))}>
      {$t('assembly.useVersion', { version: latest })}</button>
  {/if}
  <p class="wci-parent">{parent ? $t('assembly.attachedTo', { parent: nameOf(parent) }) : $t('assembly.onItsOwn')}</p>
  {#if issues.length}
    <ul class="wci-issues">
      {#each issues as i (i.code)}<li class="wci-{i.level}" data-issue={i.code}>{issueText(i)}</li>{/each}
    </ul>
  {/if}
  <div class="wci-actions">
    <button type="button" class="wci-primary" aria-expanded={replacing} onclick={() => { replacing = !replacing; pickedKey = null; }}>{$t('assembly.replace')}</button>
    {#if alignable}
      <button type="button" onclick={() => aligned && onchange(aligned, $t('assembly.aligned', { parent: parent ? nameOf(parent) : '' }))}
        title={$t('assembly.alignHelp')}>{$t('assembly.align', { parent: parent ? nameOf(parent) : '' })}</button>
    {/if}
    {#if part.partId && $componentById.has(part.partId)}
      <a class="wci-lib" href="{base}/parts?id={encodeURIComponent(part.partId)}" target="_blank" rel="noopener">{$t('assembly.openLibrary')} ↗</a>
    {/if}
  </div>

  {#if replacing}
    <section class="wci-replace" aria-label={$t('assembly.replaceTitle', { name: nameOf(part) })}>
      <p class="wci-help">{$t('assembly.replaceHelp')}</p>
      {#if !alternatives.length}
        <p class="wci-help">{$t('assembly.noAlternatives')}</p>
      {/if}
      <ul class="wci-alts">
        {#each alternatives as a (keyOf(a))}
          {@const c = $componentById.get(a.piece.part)}
          {@const price = priceOf(a.kind, a.piece)}
          <li class:wci-picked={pickedKey === keyOf(a)}>
            <button type="button" class="wci-alt" data-status={a.status} data-part={a.piece.part} aria-pressed={pickedKey === keyOf(a)} onclick={() => pickedKey = pickedKey === keyOf(a) ? null : keyOf(a)}>
              <span class="wci-thumb">{#if c}<ComponentThumb component={c} piece={{ ...a.piece, kind: a.kind }} size={40} />{/if}</span>
              <span class="wci-alt-text">
                <span class="wci-alt-name">{PARTS[a.piece.part]?.name ?? a.piece.part}</span>
                <span class="wci-alt-meta">{sizeOf(a.piece)}{PARTS[a.piece.part]?.info?.sku ? ` · ${PARTS[a.piece.part]?.info?.sku}` : ''}{price !== undefined ? ` · ${formatRupees(price)}` : ''}</span>
              </span>
              <span class="wci-badge wci-badge-{a.status}">{$t(`assembly.status.${a.status}`)}</span>
            </button>
            {#if pickedKey === keyOf(a)}
              <div class="wci-pick">
                {#if a.status === 'incompatible'}
                  <ul class="wci-issues">{#each a.reasons as r (r.code + r.id)}<li class="wci-error">{issueText(r)}</li>{/each}</ul>
                {:else}
                  <p class="wci-help">{$t(a.status === 'ok' ? 'assembly.okHelp' : 'assembly.uncheckedHelp')}{a.moved ? ` ${$t('assembly.moved')}` : ''}</p>
                {/if}
                {#if PARTS[a.piece.part]?.info?.model}
                  <div class="wci-preview" data-preview>
                    {#if prepared && Preview}<Preview model={prepared} />
                    {:else if previewError}<p class="wci-error">{previewError}</p>
                    {:else if previewBusy}<p class="wci-help">{$t('assembly.model.loading')}</p>{/if}
                  </div>
                {:else}
                  <p class="wci-help">{$t('assembly.noModelPreview')}</p>
                {/if}
                <div class="wci-actions">
                  <button type="button" class="wci-primary" disabled={a.status === 'incompatible'} onclick={() => replace(a)}>{$t('assembly.replaceWith')}</button>
                  <button type="button" onclick={() => pickedKey = null}>{$t('workstation.cancel')}</button>
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .wci { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.625rem; padding-top: 0.625rem; border-top: 1px solid var(--rw-line, #e2dccf); }
  .wci-head { display: flex; flex-direction: column; gap: 1px; }
  .wci-tag { align-self: flex-start; padding: 1px 6px; border-radius: 999px; background: var(--rw-olive-soft, #eef0e4); color: #4d5f2c; font-size: 0.625rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
  .wci-name { font-size: 0.8125rem; line-height: 1.3; }
  .wci-code { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); overflow-wrap: anywhere; }
  .wci-code code { font-family: ui-monospace, monospace; }
  .wci-model, .wci-parent { display: flex; align-items: center; gap: 0.375rem; font-size: 0.75rem; color: var(--rw-muted, #6e6a60); margin: 0; }
  .wci-dot { flex: none; width: 7px; height: 7px; border-radius: 999px; background: #c9c3b6; }
  .wci-on { background: #3f8f4e; }
  .wci-link { align-self: flex-start; font-size: 0.75rem; text-decoration: underline; color: #2f5fb8; }
  .wci-issues { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem; }
  .wci-issues li { padding: 0.25rem 0.4rem; border-radius: 6px; line-height: 1.35; }
  .wci-error { background: #fdecec; color: #9b1c1c; }
  .wci-warn { background: #fdf6e3; color: #7a4f05; }
  .wci-info { background: var(--rw-ivory-deep, #efeadf); color: var(--rw-muted, #6e6a60); }
  .wci-actions { display: flex; flex-wrap: wrap; gap: 0.25rem; align-items: center; }
  .wci-actions button, .wci-lib { height: 1.875rem; padding: 0 0.5rem; border-radius: 8px; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.75rem; font-weight: 500; display: inline-flex; align-items: center; }
  .wci-actions button:hover:not(:disabled), .wci-lib:hover { border-color: var(--rw-charcoal, #252925); }
  .wci-actions button:disabled { opacity: 0.45; cursor: not-allowed; }
  .wci-lib { color: var(--rw-charcoal, #252925); text-decoration: none; }
  .wci-actions .wci-primary { background: var(--rw-charcoal, #252925); border-color: var(--rw-charcoal, #252925); color: #fff; }
  .wci-replace { display: flex; flex-direction: column; gap: 0.375rem; }
  .wci-help { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); line-height: 1.4; margin: 0; }
  .wci-alts { display: flex; flex-direction: column; gap: 0.25rem; max-height: 22rem; overflow-y: auto; }
  .wci-alts li { border: 1px solid var(--rw-line, #e2dccf); border-radius: 9px; }
  .wci-picked { border-color: var(--rw-charcoal, #252925) !important; }
  .wci-alt { display: grid; grid-template-columns: 40px 1fr auto; gap: 0.4rem; align-items: center; width: 100%; padding: 0.3rem; text-align: left; border-radius: 8px; }
  .wci-alt:hover { background: var(--rw-ivory, #f5f1e9); }
  .wci-alt[data-status='incompatible'] .wci-alt-text { opacity: 0.6; }
  .wci-thumb { width: 40px; height: 40px; border-radius: 6px; overflow: hidden; background: var(--rw-ivory-deep, #efeadf); }
  .wci-alt-text { display: flex; flex-direction: column; min-width: 0; }
  .wci-alt-name { font-size: 0.75rem; font-weight: 500; line-height: 1.25; }
  .wci-alt-meta { font-size: 0.65rem; color: var(--rw-muted, #6e6a60); }
  .wci-badge { font-size: 0.6rem; font-weight: 700; padding: 2px 5px; border-radius: 999px; white-space: nowrap; }
  .wci-badge-ok { background: #e4f3e6; color: #1f6b30; }
  .wci-badge-unchecked { background: #fdf6e3; color: #7a4f05; }
  .wci-badge-incompatible { background: #fdecec; color: #9b1c1c; }
  .wci-pick { display: flex; flex-direction: column; gap: 0.375rem; padding: 0.375rem; border-top: 1px solid var(--rw-line, #e2dccf); }
  .wci-preview { border-radius: 8px; overflow: hidden; background: var(--rw-ivory, #f5f1e9); }
  .wci-preview :global(.h-64) { height: 10rem; }
</style>
