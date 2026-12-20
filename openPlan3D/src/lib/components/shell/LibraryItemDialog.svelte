<script module lang="ts">
  import type { FurnitureDef } from '$lib/utils/furnitureCatalog';
  import type { WorkstationProduct } from '$lib/workstation/workstationLibrary';
  import type { AiWorkstation } from '$lib/workstation/aiWorkstations';

  /** What a Furniture Library card stands for. */
  export type LibraryItem =
    | { kind: 'catalog'; def: FurnitureDef }
    | { kind: 'workstation'; product: WorkstationProduct }
    | { kind: 'ai'; product: AiWorkstation };
</script>

<script lang="ts">
  /** A library piece, larger, with its specification: size, finishes and price where the piece has them.
   *  The picture is the product photo when there is one, else the piece drawn at 640 px. */
  import { base } from '$app/paths';
  import { t, locale, type TranslationKey } from '$lib/i18n';
  import { modalDialog } from '$lib/utils/modalDialog';
  import Icon from './Icon.svelte';
  import { furnitureName } from '$lib/i18n/furnitureNames';
  import { getModelFile } from '$lib/utils/furnitureModelFiles';
  import { productPhoto } from '$lib/utils/productPhotos';
  import { loadShopProducts, shopProducts, formatPrice } from '$lib/services/shopQuote';
  import { productFinishes } from '$lib/utils/productFinishes';
  import { workstationProductThumbnail } from '$lib/workstation/workstationLibrary';
  import { aiWorkstationThumbnail } from '$lib/workstation/aiWorkstations';
  import { clusterCosting, finishSummary, formatRupees, workstationSize } from '$lib/workstation/workstationItem';

  let { item, onclose }: { item: LibraryItem; onclose: () => void } = $props();

  const PREVIEW = 640;
  let picture = $state<string | null>(null);
  let drawing = $state(true);

  $effect(() => {
    const current = item;
    picture = null; drawing = true;
    let gone = false;
    const done = (src: string | null) => { if (!gone) { picture = src; drawing = false; } };
    if (current.kind === 'catalog') {
      loadShopProducts();
      const photo = productPhoto(current.def.id), file = getModelFile(current.def.id);
      if (photo) done(photo);
      else if (!file) done(null);
      else void import('$lib/utils/furnitureThumbnails').then(m => m.generatePreview(file, PREVIEW)).then(done, () => done(null));
    } else if (current.kind === 'workstation') {
      void workstationProductThumbnail(current.product, PREVIEW).then(done, () => done(null));
    } else {
      void aiWorkstationThumbnail(current.product, PREVIEW).then(done, () => done(null));
    }
    return () => { gone = true; };
  });

  const KIND: Record<LibraryItem['kind'] | 'product', TranslationKey> = {
    product: 'shell.item.kindProduct', catalog: 'shell.item.kindFurniture', workstation: 'shell.item.kindWorkstation', ai: 'shell.item.kindAi',
  };
  const kindLabel = $derived(KIND[item.kind === 'catalog' && item.def.product ? 'product' : item.kind]);
  const name = $derived(item.kind === 'catalog' ? furnitureName(item.def.id, $locale) : item.kind === 'workstation' ? item.product.build.name : item.product.name);
  const cm = (w: number, d: number, h?: number) => [w, d, h].filter(v => v !== undefined).map(v => Math.round(v! * 10) / 10).join(' × ') + ' cm';
  const mm = (v: number) => `${Math.round(v)} mm`;
  const yesNo = (v: boolean | undefined) => $t(v ? 'shell.item.yes' : 'shell.item.no');

  // Rockworth product: its shop entry (prices and finishes), once products.json is in.
  const shop = $derived(item.kind === 'catalog' && item.def.product ? $shopProducts[item.def.id] : undefined);
  const finishes = $derived(productFinishes(shop));
  const priceRange = $derived(shop ? (shop.priceTo > shop.priceFrom ? `${formatPrice(shop.priceFrom)} – ${formatPrice(shop.priceTo)}` : formatPrice(shop.priceFrom)) : '');

  type Row = { label: string; value: string };
  const rows = $derived.by((): Row[] => {
    if (item.kind === 'catalog') {
      const d = item.def, out: Row[] = [{ label: $t('shell.item.size'), value: cm(d.width, d.depth, d.height) }];
      if (priceRange) out.push({ label: $t('shell.item.price'), value: priceRange });
      return out;
    }
    if (item.kind === 'workstation') {
      const b = item.product.build, size = workstationSize(b);
      let price = '';
      try { price = formatRupees(clusterCosting(b).price); } catch { /* a build without prices */ }
      const out: Row[] = [
        { label: $t('workstation.seats'), value: String(b.seats) },
        { label: $t('workstation.sides'), value: $t(b.sides === 'double' ? 'workstation.double' : 'workstation.single') },
        { label: $t('shell.item.size'), value: cm(size.width, size.depth, size.height) },
      ];
      if (b.parts) out.push({ label: $t('shell.item.build'), value: $t('shell.item.layout') });
      else if (b.assembly) out.push({ label: $t('shell.item.build'), value: $t('shell.item.assembled') });
      out.push(
        { label: $t('workstation.privacy'), value: $t(b.privacy === 'glass' ? 'workstation.glass' : 'workstation.fabric') },
        { label: $t('workstation.pedestal'), value: yesNo(b.pedestal) },
        { label: $t('workstation.wireTray'), value: yesNo(b.wireTray) },
        { label: $t('workstation.flipbox'), value: yesNo(b.flipbox) },
        { label: $t('workstation.namePlate'), value: yesNo(b.namePlate) },
        { label: $t('shell.item.finishes'), value: finishSummary(b, item.product.partColors, k => $t(k)) },
      );
      if (price) out.push({ label: $t('shell.item.price'), value: price });
      return out;
    }
    const p = item.product;
    const out: Row[] = [
      { label: $t('shell.item.sizeWd'), value: `${mm(p.width_mm)} × ${mm(p.depth_mm)}` },
      { label: $t('shell.item.surface'), value: mm(p.work_surface_height_mm) },
    ];
    const added = new Date(p.added_at);
    if (!Number.isNaN(added.getTime())) out.push({ label: $t('shell.item.added'), value: added.toLocaleDateString($locale === 'en' ? 'en-GB' : $locale, { day: 'numeric', month: 'short', year: 'numeric' }) });
    return out;
  });

  const note = $derived<TranslationKey | null>(item.kind === 'catalog' ? (item.def.product ? 'shell.item.placeProduct' : 'shell.item.placeFurniture')
    : item.kind === 'workstation' ? 'shell.item.placeWorkstation' : null);
</script>

<dialog use:modalDialog class="sh-dialog li" aria-labelledby="li-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <button type="button" class="li-close" onclick={onclose} aria-label={$t('shell.item.close')}><Icon name="close" size={18} /></button>
  <div class="li-body">
    <div class="li-pic" aria-busy={drawing}>
      {#if picture}<img src={picture} alt={name} />
      {:else if drawing}<span class="li-wait"><Icon name={item.kind === 'catalog' ? 'chair' : item.kind === 'ai' ? 'sparkles' : 'workstation'} size={44} />{$t('shell.item.loading')}</span>
      {:else}<span class="li-wait"><Icon name="image" size={40} />{$t('shell.item.noPicture')}</span>{/if}
    </div>
    <div class="li-info">
      <p class="li-kind">{$t(kindLabel)}</p>
      <h2 id="li-title">{name}</h2>
      {#if item.kind === 'ai' && item.product.summary}<p class="li-summary">{item.product.summary}</p>{/if}
      <h3 class="li-head">{$t('shell.item.details')}</h3>
      <dl class="li-specs">
        {#each rows as r (r.label)}<div><dt>{r.label}</dt><dd>{r.value}</dd></div>{/each}
      </dl>
      {#if finishes.length > 1 || (finishes.length === 1 && shop?.options?.length)}
        <h3 class="li-head">{$t('shell.item.finishes')}</h3>
        <ul class="li-finishes">
          {#each finishes as f (f.value)}
            <li><span class="sw" style:background={f.swatch}></span><span class="fn">{f.value}</span><span class="fp">{formatPrice(f.price)}</span></li>
          {/each}
        </ul>
      {/if}
      {#if note}<p class="li-note"><Icon name="info" size={15} />{$t(note)}</p>{/if}
      <div class="li-actions">
        {#if shop?.url}<a class="sh-btn sh-btn-sm" href={shop.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={15} />{$t('shell.item.shop')}</a>{/if}
        {#if item.kind === 'workstation'}<a class="sh-btn sh-btn-sm" href="{base}/designer"><Icon name="workstation" size={15} />{$t('shell.item.openDesigner')}</a>{/if}
      </div>
    </div>
  </div>
</dialog>

<style>
  .li { width: min(880px, calc(100vw - 24px)); position: relative; }
  .li-close { position: absolute; top: 10px; right: 10px; width: 34px; height: 34px; border-radius: 8px; border: 0; background: transparent;
    color: var(--sh-ink-2); display: grid; place-items: center; cursor: pointer; z-index: 1; }
  .li-close:hover { background: #efece5; }
  .li-close:focus-visible { outline: 2px solid var(--sh-accent); outline-offset: 2px; }
  .li-body { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 24px; padding: 22px; }
  .li-pic { aspect-ratio: 1; border-radius: 12px; background: #f4f2ed; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .li-pic img { width: 100%; height: 100%; object-fit: contain; padding: 18px; box-sizing: border-box; }
  .li-wait { display: flex; flex-direction: column; align-items: center; gap: 10px; color: #a39d8e; font-size: 13px; }
  .li-info { min-width: 0; padding-top: 6px; padding-right: 26px; }
  .li-kind { margin: 0 0 4px; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--sh-accent); }
  .li-info h2 { margin: 0 0 8px; font-size: 21px; font-weight: 650; line-height: 1.25; }
  .li-summary { margin: 0 0 12px; font-size: 14px; line-height: 1.5; color: var(--sh-ink-2); }
  .li-head { margin: 16px 0 6px; font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--sh-muted); }
  .li-specs { margin: 0; display: grid; }
  .li-specs div { display: grid; grid-template-columns: minmax(110px, 40%) 1fr; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--sh-line); font-size: 13.5px; }
  .li-specs dt { color: var(--sh-muted); }
  .li-specs dd { margin: 0; font-weight: 550; word-break: break-word; }
  .li-finishes { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .li-finishes li { display: flex; align-items: center; gap: 10px; font-size: 13.5px; }
  .sw { width: 18px; height: 18px; border-radius: 50%; border: 1px solid rgba(0,0,0,.15); flex: none; }
  .fn { flex: 1; }
  .fp { font-weight: 550; }
  .li-note { display: flex; gap: 8px; align-items: flex-start; margin: 16px 0 0; font-size: 13px; line-height: 1.45; color: var(--sh-ink-2); }
  .li-note :global(svg) { flex: none; margin-top: 2px; }
  .li-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  .li-actions:empty { display: none; }
  @media (max-width: 720px) {
    .li-body { grid-template-columns: 1fr; gap: 14px; padding: 16px; }
    .li-pic { max-height: 46vh; aspect-ratio: auto; height: min(46vh, calc(100vw - 56px)); }
    .li-info { padding-right: 0; }
  }
</style>
