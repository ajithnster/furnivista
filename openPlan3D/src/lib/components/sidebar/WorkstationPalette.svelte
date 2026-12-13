<script lang="ts">
  /** The parts to lay out, made to stay manageable as the catalogue grows:
   *  - On this layout: only the parts in use, each with − / count / + (the count picks them out on the
   *    layout, also those hidden under a top);
   *  - Search: by name, size (mm) or part code, across every size of every part;
   *  - Groups that fold, with one row per part and its sizes in a list.
   *  Drag a row onto the layout, or use +, to put one down. */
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

  // ---- Search ----
  let query = $state('');
  /** Every piece, with the words it is found by. */
  let index = $derived.by(() => {
    void $catalogVersion;                       // again when the parts database is loaded
    return PART_KINDS.flatMap(kind => PIECES[kind].map((piece, i) => ({
      kind, i,
      words: [label(kind), kind, piece.part, PARTS[piece.part]?.name ?? '', sizeText(kind, piece), sizeText(kind, piece).replace(/ × /g, 'x'), `${mm(piece.w)}`, `${mm(piece.d)}`, `${mm(piece.h)}`]
        .join(' ').toLowerCase(),
    })));
  });
  let results = $derived.by(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return terms.length ? index.filter(e => terms.every(term => e.words.includes(term))) : [];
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
  const sizeOf = (kind: PartKind) => Math.min(size[kind] ?? 0, PIECES[kind].length - 1);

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

{#snippet pieceRow(kind: PartKind, i: number)}
  <li class="wpal-row" class:wpal-used={(counts[keyOf(kind, i)] ?? 0) > 0} draggable="true" ondragstart={(e) => dragStart(e, kind, i)} title={$t('workstation.dragOrClick')}>
    <canvas class="wpal-thumb" use:thumb={{ kind, i, colors }} aria-hidden="true"></canvas>
    <span class="wpal-text">
      <span class="wpal-name">{label(kind)}</span>
      <span class="wpal-size">{sizeText(kind, PIECES[kind][i])} mm · {priceText(kind, i)}</span>
    </span>
    {@render stepper(kind, i)}
  </li>
{/snippet}

{#key $catalogVersion}
<div class="wpal">
  <input class="wpal-search" type="search" bind:value={query} placeholder={$t('workstation.searchParts')} aria-label={$t('workstation.searchParts')} />

  {#if query.trim()}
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
          <span class="wpal-meta">{g.kinds.reduce((n, k) => n + PIECES[k].length, 0)}{inUse ? ` · ${$t('workstation.inUse', { count: inUse })}` : ''}</span>
        </summary>
        <ul class="wpal-list">
          {#each g.kinds as kind (kind)}
            {@const i = sizeOf(kind)}
            <li class="wpal-row" class:wpal-used={kindCount(kind) > 0} draggable="true" ondragstart={(e) => dragStart(e, kind, i)} title={$t('workstation.dragOrClick')}>
              <canvas class="wpal-thumb" use:thumb={{ kind, i, colors }} aria-hidden="true"></canvas>
              <span class="wpal-text">
                <span class="wpal-name">{label(kind)}</span>
                {#if PIECES[kind].length > 1}
                  <select class="wpal-size-pick" value={i} aria-label={$t('workstation.sizeOf', { part: label(kind) })}
                    onchange={(e) => size[kind] = Number((e.target as HTMLSelectElement).value)}>
                    {#each PIECES[kind] as piece, j}<option value={j}>{sizeText(kind, piece)} mm · {priceText(kind, j)}</option>{/each}
                  </select>
                {:else}
                  <span class="wpal-size">{sizeText(kind, PIECES[kind][0])} mm · {priceText(kind, 0)}</span>
                {/if}
              </span>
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
  .wpal-row { display: grid; grid-template-columns: 32px 1fr auto; align-items: center; gap: 0.5rem; padding: 0.2rem 0.25rem 0.2rem 0.375rem; border-radius: 9px; border: 1px solid transparent; cursor: grab; }
  .wpal-row:hover { background: #fff; border-color: var(--rw-line, #e2dccf); }
  .wpal-used { background: rgb(101 124 62 / 0.08); }
  .wpal-thumb { width: 32px; height: 32px; border-radius: 6px; background: #f3f1ec; }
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
