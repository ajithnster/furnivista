<script lang="ts">
  /** The parts to lay out, made to stay manageable as the catalogue grows:
   *  - On this layout: only the parts in use, each with − / count / + (the count picks them out on the
   *    layout, also those hidden under a top);
   *  - Search: by name, size (mm), part code, SKU, manufacturer, material or finish, across every size;
   *  - Component categories (the Parts Library's) to narrow the list;
   *  - Groups that fold, with one row per part and its sizes in a list.
   *  Each row can open its component details (ⓘ). Archived components are offered only while on the layout.
   *  Drag a row onto the layout, or use +, to put one down. */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import ComponentThumb from '$lib/components/catalog/ComponentThumb.svelte';
  import { componentById, componentCategories, loadComponents } from '$lib/catalog/componentLibrary';
  import { sizeMm, sizeText as componentSize } from '$lib/catalog/componentQuery';
  import { t } from '$lib/i18n';
  import { PARTS, PART_KINDS, PIECES, piecePrice, type PartKind, type Piece } from '$lib/workstation/workstationBom';
  import { formatRupees, type WorkstationColors } from '$lib/workstation/workstationItem';
  import { newPart } from '$lib/workstation/workstationGeometry';
  import { drawPart } from '$lib/workstation/workstationPlan';
  import { DRAG_TYPE } from '$lib/workstation/workstationLayout';
  import { catalogVersion } from '$lib/workstation/workstationCatalog';

  let { colors, privacy, counts, onadd, onremove, onpick }: {
    colors: WorkstationColors; privacy: 'glass' | 'fabric';
    /** How many of each piece ("kind:piece") are laid out. */ counts: Record<string, number>;
    onadd: (kind: PartKind, piece: number) => void; onremove: (kind: PartKind, piece: number) => void; onpick: (kind: PartKind, piece: number) => void;
  } = $props();

  /** The groups parts are shown in; a kind in none goes in the last. */
  const GROUPS: { id: 'tops' | 'frame' | 'screens' | 'services' | 'storage'; kinds: PartKind[] }[] = [
    { id: 'tops', kinds: ['top'] },
    { id: 'frame', kinds: ['b1Leg', 'midLeg', 'endPanel'] },
    { id: 'screens', kinds: ['glass', 'fabric', 'modesty'] },
    { id: 'services', kinds: ['wireTray', 'flipbox', 'namePlate'] },
    { id: 'storage', kinds: ['pedestal'] },
  ];
  const grouped = new Set(GROUPS.flatMap(g => g.kinds));
  GROUPS[GROUPS.length - 1].kinds.push(...PART_KINDS.filter(k => !grouped.has(k)));

  const mm = (cm: number) => Math.round(cm * 10);
  /** A piece's size as it is specified: length × depth on the plan, or × height for panels and screens. */
  function sizeText(kind: PartKind, p: Piece) {
    switch (kind) {
      case 'top': case 'pedestal': case 'flipbox': case 'wireTray': return `${mm(p.w)} × ${mm(p.d)}`;
      case 'endPanel': return `${mm(p.d)} × ${mm(p.h)}`;
      case 'b1Leg': case 'midLeg': return `${mm(p.d)}`;
      default: return `${mm(p.w)} × ${mm(p.h)}`;
    }
  }
  const keyOf = (kind: PartKind, i: number) => `${kind}:${i}`;
  const label = (kind: PartKind) => $t(`workstation.kind.${kind}`);
  const nameOf = (kind: PartKind, i: number) => `${label(kind)} ${sizeText(kind, PIECES[kind][i])}`;
  const priceText = (kind: PartKind, i: number) => { const p = piecePrice(kind, i); return p === undefined ? '—' : formatRupees(p); };

  // ---- Components (Parts Library) ----
  onMount(() => { void loadComponents().catch(() => { /* the palette works without the library */ }); });
  const catNames = $derived(new Map($componentCategories.map(c => [c.id, c.name])));
  const topCats = $derived($componentCategories.filter(c => !c.parent).sort((a, b) => a.sort - b.sort));
  const comp = (kind: PartKind, i: number) => $componentById.get(PIECES[kind][i]?.part);
  /** Offered: not archived, or on the layout already (it stays editable there). */
  const offered = (kind: PartKind, i: number) => comp(kind, i)?.status !== 'archived' || (counts[keyOf(kind, i)] ?? 0) > 0;
  let category = $state('');
  let details = $state<string | null>(null);

  // ---- Search ----
  let query = $state('');
  /** Every piece, with the words it is found by. */
  let index = $derived.by(() => {
    void $catalogVersion;                       // again when the parts database is loaded
    return PART_KINDS.flatMap(kind => PIECES[kind].map((piece, i) => ({
      kind, i,
      words: (() => {
        const info = $componentById.get(piece.part)?.info ?? {};
        return [label(kind), kind, piece.part, PARTS[piece.part]?.name ?? '', sizeText(kind, piece), sizeText(kind, piece).replace(/ × /g, 'x'), `${mm(piece.w)}`, `${mm(piece.d)}`, `${mm(piece.h)}`,
          info.sku, info.manufacturer, info.material, info.finish, info.colour, info.category && catNames.get(info.category), info.subcategory && catNames.get(info.subcategory)]
          .filter(Boolean).join(' ').toLowerCase();
      })(),
      category: $componentById.get(piece.part)?.info.category ?? '',
    })));
  });
  let results = $derived.by(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length && !category) return [];
    return index.filter(e => (!category || e.category === category) && terms.every(term => e.words.includes(term)) && offered(e.kind, e.i));
  });

  // ---- On this layout ----
  let used = $derived.by(() => {
    void $catalogVersion;
    return PART_KINDS.flatMap(kind => PIECES[kind].map((_, i) => ({ kind, i, n: counts[keyOf(kind, i)] ?? 0 }))).filter(e => e.n > 0);
  });
  let usedTotal = $derived(used.reduce((n, e) => n + e.n, 0));
  const kindCount = (kind: PartKind) => PIECES[kind].reduce((n, _, i) => n + (counts[keyOf(kind, i)] ?? 0), 0);

  // ---- Groups ----
  let open = $state<Record<string, boolean>>({ tops: true });
  /** The size chosen for each part in the groups (index into its pieces). */
  let size = $state<Record<string, number>>({});
  /** The sizes offered for a part (archived ones left out unless on the layout). */
  const sizesOf = (kind: PartKind) => PIECES[kind].map((_, j) => j).filter(j => offered(kind, j));
  const sizeOf = (kind: PartKind) => { const list = sizesOf(kind); return list.includes(size[kind] ?? 0) ? size[kind] ?? 0 : list[0] ?? 0; };

  function dragStart(e: DragEvent, kind: PartKind, i: number) {
    e.dataTransfer?.setData(DRAG_TYPE, keyOf(kind, i)); e.dataTransfer?.setData('text/plain', keyOf(kind, i));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  }

  function thumb(canvas: HTMLCanvasElement, item: { kind: PartKind; i: number; colors: WorkstationColors }) {
    const paint = (it: typeof item) => {
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      const ratio = devicePixelRatio || 1, px = 32;
      canvas.width = px * ratio; canvas.height = px * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, px, px);
      const part = newPart(it.kind, 'thumb', 0, 0, 0, it.i);
      // Long thin parts fill the width; small ones are shown a little larger than to scale.
      const k = Math.min(27 / part.w, 27 / Math.max(part.d, 8));
      ctx.translate(px / 2, px / 2); ctx.lineWidth = 1;
      drawPart(ctx, part, k, { privacy }, it.colors, '#7c6a55');
    };
    paint(item);
    return { update: paint };
  }
</script>

{#snippet stepper(kind: PartKind, i: number)}
  {@const n = counts[keyOf(kind, i)] ?? 0}
  <span class="wpal-step">
    <button type="button" class="wpal-btn" disabled={!n} onclick={() => onremove(kind, i)}
      aria-label={$t('workstation.removeOne', { part: nameOf(kind, i) })} title={$t('workstation.removeOne', { part: nameOf(kind, i) })}>−</button>
    <button type="button" class="wpal-count" disabled={!n} onclick={() => onpick(kind, i)}
      aria-label={$t('workstation.countOnLayout', { count: n, part: nameOf(kind, i) })} title={$t('workstation.showNext')}>{n}</button>
    <button type="button" class="wpal-btn" onclick={() => onadd(kind, i)}
      aria-label={$t('workstation.addOne', { part: nameOf(kind, i) })} title={$t('workstation.addOne', { part: nameOf(kind, i) })}>+</button>
  </span>
{/snippet}

{#snippet picture(kind: PartKind, i: number)}
  {@const c = comp(kind, i)}
  {#if c && (c.info.image || c.info.model)}<span class="wpal-thumb wpal-pic"><ComponentThumb component={c} size={32} /></span>
  {:else}<canvas class="wpal-thumb" use:thumb={{ kind, i, colors }} aria-hidden="true"></canvas>{/if}
{/snippet}

{#snippet info(kind: PartKind, i: number)}
  {@const c = comp(kind, i)}
  <button type="button" class="wpal-info" aria-expanded={details === keyOf(kind, i)} onclick={() => details = details === keyOf(kind, i) ? null : keyOf(kind, i)}
    aria-label={$t('parts.detailsOf', { part: nameOf(kind, i) })} title={$t('parts.detailsOf', { part: nameOf(kind, i) })}>i</button>
  {#if details === keyOf(kind, i)}
    <div class="wpal-details">
      <span class="wpal-tag">{$t('parts.component')}{#if c?.status === 'archived'} · {$t('cat.archived')}{/if}</span>
      <b>{c?.name ?? PARTS[PIECES[kind][i].part]?.name ?? label(kind)}</b>
      <dl>
        <dt>{$t('cat.sku')}</dt><dd class="wpal-mono">{c?.info.sku ?? '—'}</dd>
        <dt>{$t('parts.code')}</dt><dd class="wpal-mono">{PIECES[kind][i].part}</dd>
        {#if c?.info.manufacturer}<dt>{$t('parts.manufacturer')}</dt><dd>{c.info.manufacturer}</dd>{/if}
        {#if c?.info.category}<dt>{$t('cat.category')}</dt><dd>{[catNames.get(c.info.category), c.info.subcategory && catNames.get(c.info.subcategory)].filter(Boolean).join(' › ')}</dd>{/if}
        <dt>{$t('parts.layoutSize')}</dt><dd>{mm(PIECES[kind][i].w)} × {mm(PIECES[kind][i].d)} × {mm(PIECES[kind][i].h)} mm</dd>
        {#if c?.info.dimensions}<dt>{$t('parts.sizeLwh')}</dt><dd>{componentSize(sizeMm(c, []))}</dd>{/if}
        {#if c?.info.material || c?.info.finish}<dt>{$t('parts.materialFinish')}</dt><dd>{[c?.info.material, c?.info.finish, c?.info.colour].filter(Boolean).join(' · ')}</dd>{/if}
        {#if c?.info.model}<dt>3D</dt><dd>{$t('parts.modelVersionShort', { version: c.info.modelVersion ?? 1 })}</dd>{/if}
      </dl>
      <a href="{base}/parts?id={encodeURIComponent(PIECES[kind][i].part)}" target="_blank" rel="noopener">{$t('parts.openInLibrary')} ↗</a>
    </div>
  {/if}
{/snippet}

{#snippet pieceRow(kind: PartKind, i: number)}
  <li class="wpal-row" class:wpal-used={(counts[keyOf(kind, i)] ?? 0) > 0} class:wpal-archived={comp(kind, i)?.status === 'archived'} draggable="true" ondragstart={(e) => dragStart(e, kind, i)} title={$t('workstation.dragOrClick')}>
    {@render picture(kind, i)}
    <span class="wpal-text">
      <span class="wpal-name">{label(kind)}</span>
      <span class="wpal-size">{sizeText(kind, PIECES[kind][i])} mm · {priceText(kind, i)}{#if comp(kind, i)?.info.sku} · <span class="wpal-mono">{comp(kind, i)?.info.sku}</span>{/if}</span>
    </span>
    {@render info(kind, i)}
    {@render stepper(kind, i)}
  </li>
{/snippet}

{#key $catalogVersion}
<div class="wpal">
  <p class="wpal-kind" title={$t('parts.paletteHint')}><span class="wpal-tag">{$t('parts.components')}</span>{$t('parts.paletteNote')} <a href="{base}/parts" target="_blank" rel="noopener">{$t('parts.title')} ↗</a></p>
  <input class="wpal-search" type="search" bind:value={query} placeholder={$t('parts.searchPalette')} aria-label={$t('parts.searchPalette')} />
  {#if topCats.length}
    <select class="wpal-cat" bind:value={category} aria-label={$t('cat.category')}>
      <option value="">{$t('parts.allCategories')}</option>
      {#each topCats as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </select>
  {/if}

  {#if query.trim() || category}
    <span class="wpal-label">{$t('workstation.searchResults', { count: results.length })}</span>
    {#if results.length}
      <ul class="wpal-list" aria-label={$t('workstation.searchResults', { count: results.length })}>
        {#each results as r (keyOf(r.kind, r.i))}{@render pieceRow(r.kind, r.i)}{/each}
      </ul>
    {:else}
      <p class="wpal-empty">{$t('workstation.noPartsFound')}</p>
    {/if}
  {:else}
    <section aria-label={$t('workstation.onLayout', { count: usedTotal })}>
      <span class="wpal-label">{$t('workstation.onLayout', { count: usedTotal })}</span>
      {#if used.length}
        <ul class="wpal-list">
          {#each used as u (keyOf(u.kind, u.i))}{@render pieceRow(u.kind, u.i)}{/each}
        </ul>
      {:else}
        <p class="wpal-empty">{$t('workstation.nothingOnLayout')}</p>
      {/if}
    </section>

    <span class="wpal-label">{$t('workstation.allParts')}</span>
    {#each GROUPS as g (g.id)}
      {@const inUse = g.kinds.reduce((n, k) => n + kindCount(k), 0)}
      <details class="wpal-group" open={open[g.id]} ontoggle={(e) => open[g.id] = (e.currentTarget as HTMLDetailsElement).open}>
        <summary>
          <span>{$t(`workstation.group.${g.id}`)}</span>
          <span class="wpal-meta">{g.kinds.reduce((n, k) => n + sizesOf(k).length, 0)}{inUse ? ` · ${$t('workstation.inUse', { count: inUse })}` : ''}</span>
        </summary>
        <ul class="wpal-list">
          {#each g.kinds.filter(k => sizesOf(k).length) as kind (kind)}
            {@const i = sizeOf(kind)}
            {@const sizes = sizesOf(kind)}
            <li class="wpal-row" class:wpal-used={kindCount(kind) > 0} draggable="true" ondragstart={(e) => dragStart(e, kind, i)} title={$t('workstation.dragOrClick')}>
              {@render picture(kind, i)}
              <span class="wpal-text">
                <span class="wpal-name">{label(kind)}</span>
                {#if sizes.length > 1}
                  <select class="wpal-size-pick" value={i} aria-label={$t('workstation.sizeOf', { part: label(kind) })}
                    onchange={(e) => size[kind] = Number((e.target as HTMLSelectElement).value)}>
                    {#each sizes as j (j)}<option value={j}>{sizeText(kind, PIECES[kind][j])} mm · {priceText(kind, j)}{comp(kind, j)?.info.sku ? ` · ${comp(kind, j)?.info.sku}` : ''}</option>{/each}
                  </select>
                {:else}
                  <span class="wpal-size">{sizeText(kind, PIECES[kind][i])} mm · {priceText(kind, i)}{#if comp(kind, i)?.info.sku} · <span class="wpal-mono">{comp(kind, i)?.info.sku}</span>{/if}</span>
                {/if}
              </span>
              {@render info(kind, i)}
              {@render stepper(kind, i)}
            </li>
          {/each}
        </ul>
      </details>
    {/each}
  {/if}
</div>
{/key}

<style>
  .wpal { display: flex; flex-direction: column; gap: 0.375rem; }
  .wpal-search { height: 2.125rem; padding: 0 0.625rem; border-radius: 9px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.8125rem; }
  .wpal-label { display: block; margin-top: 0.25rem; font-size: 0.7rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rw-muted, #6e6a60); }
  .wpal-empty { font-size: 0.75rem; color: var(--rw-muted, #6e6a60); padding: 0.25rem 0.375rem; }
  .wpal-list { display: flex; flex-direction: column; gap: 2px; }
  .wpal-row { display: grid; grid-template-columns: 32px 1fr auto auto; align-items: center; gap: 0.5rem; padding: 0.2rem 0.25rem 0.2rem 0.375rem; border-radius: 9px; border: 1px solid transparent; cursor: grab; }
  .wpal-row:hover { background: #fff; border-color: var(--rw-line, #e2dccf); }
  .wpal-used { background: rgb(101 124 62 / 0.08); }
  .wpal-thumb { width: 32px; height: 32px; border-radius: 6px; background: #f3f1ec; }
  .wpal-pic { display: block; overflow: hidden; }
  .wpal-archived { opacity: 0.7; }
  .wpal-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .wpal-kind { display: flex; flex-wrap: wrap; gap: 0.25rem 0.375rem; align-items: center; margin: 0; font-size: 0.7rem; color: var(--rw-muted, #6e6a60); line-height: 1.4; }
  .wpal-kind a { color: inherit; text-decoration: underline; }
  .wpal-tag { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #eef0e6; color: #4a5f26; font-size: 0.65rem; font-weight: 650; letter-spacing: 0.05em; text-transform: uppercase; }
  .wpal-cat { height: 2rem; padding: 0 0.5rem; border-radius: 9px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.78rem; }
  .wpal-info { width: 1.375rem; height: 1.375rem; border-radius: 50%; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font: italic 600 0.72rem Georgia, serif; color: var(--rw-muted, #6e6a60); cursor: pointer; }
  .wpal-info:hover, .wpal-info[aria-expanded='true'] { border-color: var(--rw-charcoal, #252925); color: var(--rw-charcoal, #252925); }
  .wpal-info:focus-visible, .wpal-btn:focus-visible, .wpal-count:focus-visible { outline: 2px solid var(--rw-olive, #657c3e); outline-offset: 1px; }
  .wpal-details { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 0.25rem; margin: 0.25rem 0 0.375rem; padding: 0.5rem 0.625rem; border-radius: 8px; background: #fff; border: 1px solid var(--rw-line, #e2dccf); font-size: 0.75rem; cursor: default; }
  .wpal-details dl { display: grid; grid-template-columns: auto 1fr; gap: 0.125rem 0.625rem; margin: 0; }
  .wpal-details dt { color: var(--rw-muted, #6e6a60); }
  .wpal-details dd { margin: 0; overflow-wrap: anywhere; }
  .wpal-details a { color: var(--rw-olive, #657c3e); font-weight: 600; }
  .wpal-text { display: flex; flex-direction: column; min-width: 0; }
  .wpal-name { font-size: 0.8125rem; font-weight: 500; color: var(--rw-charcoal, #252925); }
  .wpal-size { font-size: 0.7rem; color: var(--rw-muted, #6e6a60); }
  .wpal-size-pick { max-width: 100%; height: 1.5rem; margin-top: 1px; padding: 0 0.25rem; border-radius: 6px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.7rem; color: var(--rw-charcoal, #252925); cursor: pointer; }
  .wpal-group { border-radius: 10px; border: 1px solid var(--rw-line, #e2dccf); background: var(--rw-surface, #fbf9f5); }
  .wpal-group summary { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem 0.625rem; cursor: pointer; font-size: 0.8125rem; font-weight: 500; }
  .wpal-group[open] summary { border-bottom: 1px solid var(--rw-line, #e2dccf); }
  .wpal-group .wpal-list { padding: 0.25rem; }
  .wpal-meta { font-size: 0.7rem; font-weight: 400; color: var(--rw-muted, #6e6a60); }
  .wpal-step { display: flex; align-items: center; gap: 1px; }
  .wpal-btn { width: 1.625rem; height: 1.625rem; border-radius: 7px; border: 1px solid var(--rw-line, #e2dccf); background: #fff; font-size: 0.95rem; line-height: 1; color: var(--rw-charcoal, #252925); }
  .wpal-btn:hover:not(:disabled) { border-color: var(--rw-charcoal, #252925); }
  .wpal-btn:disabled { opacity: 0.35; }
  .wpal-count { min-width: 1.5rem; height: 1.625rem; border-radius: 7px; font-size: 0.8125rem; font-weight: 600; color: var(--rw-olive, #657c3e); }
  .wpal-count:disabled { color: var(--rw-muted, #6e6a60); font-weight: 400; opacity: 0.6; }
  .wpal-count:hover:not(:disabled) { background: #fff; text-decoration: underline; }
</style>
