<script lang="ts">
  /**
   * Making a walkthrough video: pick the rooms, see the route (always in through the main entrance), make the
   * video, watch it and download it. The 3D view renders the frames (`makeRenderer`); this panel plans the
   * tour, adds room names and fades, and encodes the result.
   */
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n';
  import type { Floor } from '$lib/models/types';
  import { furnitureRooms, OPEN_AREA, planTour, roomContents, roomOutline, tourPoses, DEFAULT_TOUR, type TourPlan, type TourPose } from '$lib/utils/walkthroughTour';
  import { videoWriter, type TourRenderer } from '$lib/utils/walkthroughVideo';
  import { floorAccessories } from '$lib/utils/officeAccessories';
  import { aiPieces, aiVideoService, makeRealistic, type AiPiece, type AiVideoService } from '$lib/utils/aiWalkthrough';

  let { floor, accessories = true, projectName, makeRenderer, onclose }: {
    floor: Floor; accessories?: boolean; projectName: string;
    makeRenderer: (width: number, height: number) => TourRenderer;
    onclose: () => void;
  } = $props();

  // Rooms with chairs or tables first (most seats first), then the rest in plan order.
  const contents = $derived(roomContents(floor));
  // Furniture in no room (an open office never closed into a room) is listed as one more: the open area.
  const openItems = $derived.by(() => { const owner = furnitureRooms(floor); return floor.furniture.filter(fi => owner.get(fi.id) === OPEN_AREA); });
  const rooms = $derived([
    ...floor.rooms.filter(r => !r.floorOpening && roomOutline(r, floor).length > 2).map((r, i) => ({ id: r.id, name: r.name, n: i + 1, open: false })),
    ...(contents.has(OPEN_AREA) ? [{ id: OPEN_AREA, name: $t('walkVideo.openArea'), n: 0, open: true }] : []),
  ]
    .sort((a, b) => {
      const ca = contents.get(a.id), cb = contents.get(b.id);
      return ((cb?.chairs ?? 0) + (cb?.tables ?? 0) > 0 ? 1 : 0) - ((ca?.chairs ?? 0) + (ca?.tables ?? 0) > 0 ? 1 : 0)
        || (cb?.chairs ?? 0) - (ca?.chairs ?? 0) || (cb?.tables ?? 0) - (ca?.tables ?? 0) || a.n - b.n;
    }));
  const openName = $derived($t('walkVideo.openAreaCaption'));
  const furnished = $derived(rooms.filter(r => contents.has(r.id)));
  const roomName = (r: { name: string; n: number }) => r.name?.trim() || $t('walkVideo.roomN', { n: r.n });
  const holds = (id: string) => {
    const c = contents.get(id);
    if (!c) return '';
    return [c.chairs ? $t(c.chairs === 1 ? 'walkVideo.chair' : 'walkVideo.chairs', { n: c.chairs }) : '', c.tables ? $t(c.tables === 1 ? 'walkVideo.table' : 'walkVideo.tables', { n: c.tables }) : ''].filter(Boolean).join(' · ');
  };
  // The room pointed at in the list, shown on the route map.
  let hovered = $state<string | null>(null);
  let chosen = $state<string[]>([]);
  let quality = $state<'720' | '1080'>('720');
  let pace = $state<'relaxed' | 'normal'>('relaxed');
  let names = $state(true);

  // The route, planned shortly after the choice settles (large floors take a moment).
  let plan = $state.raw<TourPlan | null>(null);
  let planning = $state(false);
  let planTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    // The added plants stand on the floor too: the walk goes round them.
    const ids = [...chosen], f = accessories ? { ...floor, furniture: [...floor.furniture, ...floorAccessories(floor)] } : floor;
    clearTimeout(planTimer);
    if (!ids.length) { plan = null; return; }
    planning = true;
    planTimer = setTimeout(() => {
      try { plan = planTour(f, ids, undefined, openName); } catch (e) { console.error('Walkthrough route', e); plan = null; }
      planning = false;
    }, 120);
  });

  const options = $derived({ ...DEFAULT_TOUR, speed: pace === 'relaxed' ? 85 : 115, lookAround: pace === 'relaxed' ? 6 : 4.5 });
  const poses = $derived(plan && plan.stops.length ? tourPoses(plan, floor, options) : []);
  const seconds = $derived(Math.round(poses.length / options.fps));

  // Making the video.
  let progress = $state<number | null>(null);
  let cancelled = false;
  let error = $state('');
  let video = $state<{ url: string; kind: 'mp4' | 'webm'; size: number; blob: Blob } | null>(null);
  let slow = $state(false);

  function clearVideo() { if (video) URL.revokeObjectURL(video.url); video = null; clearReal(); }
  onDestroy(() => { cancelled = true; aiAbort?.abort(); clearTimeout(planTimer); clearVideo(); });

  // The realistic (AI) version, made by the server from the plain MP4.
  let service = $state<AiVideoService | null>(null);
  aiVideoService().then(s => { service = s?.enabled ? s : null; });
  let aiPlan = $state<{ pieces: number; seconds: number; cost: number } | null>(null);
  $effect(() => {
    const v = video, svc = service;
    aiPlan = null;
    if (!v || v.kind !== 'mp4' || !svc) return;
    v.blob.arrayBuffer().then(buf => {
      if (video !== v) return;
      try {
        const pieces = aiPieces(new Uint8Array(buf), svc.maxSeconds), seconds = pieces.reduce((n, p) => n + p.billed, 0);
        aiPlan = { pieces: pieces.length, seconds, cost: seconds * svc.pricePerSecond };
      } catch (e) { console.error('Realistic video pieces', e); }
    });
  });
  let aiPieceStates = $state<AiPiece[] | null>(null);
  let aiAbort: AbortController | null = null;
  let aiError = $state('');
  let real = $state<{ url: string; size: number; cost: number } | null>(null);
  function clearReal() { if (real) URL.revokeObjectURL(real.url); real = null; }
  const aiLeft = $derived(service ? Math.max(0, service.dailyLimit - service.spentToday) : 0);

  async function makeReal() {
    if (!video || !aiPlan) return;
    clearReal(); aiError = '';
    aiAbort = new AbortController();
    try {
      const bytes = new Uint8Array(await video.blob.arrayBuffer());
      const { blob, cost } = await makeRealistic(bytes, p => { aiPieceStates = p; }, aiAbort.signal);
      real = { url: URL.createObjectURL(blob), size: blob.size, cost };
    } catch (e) {
      if ((e as Error).name !== 'AbortError') { console.error('Realistic video', e); aiError = (e as Error).message || $t('walkVideo.aiFailed'); }
    } finally {
      aiPieceStates = null; aiAbort = null;
      aiVideoService().then(s => { service = s?.enabled ? s : null; });
    }
  }
  const pieceLabel = (st: string) => st === 'completed' ? $t('walkVideo.pieceDone') : st === 'sending' ? $t('walkVideo.pieceSending') : $t('walkVideo.pieceMaking');
  const dollars = (n: number) => `$${n.toFixed(2)}`;

  async function make() {
    if (!poses.length) return;
    clearVideo(); error = ''; cancelled = false; progress = 0;
    const [width, height] = quality === '1080' ? [1920, 1080] : [1280, 720];
    let renderer: TourRenderer | null = null, writer = null;
    try {
      writer = await videoWriter(width, height, options.fps);
      if (!writer) { error = $t('walkVideo.unsupported'); return; }
      slow = writer.kind === 'webm';
      renderer = makeRenderer(width, height);
      const out = document.createElement('canvas');
      out.width = width; out.height = height;
      const ctx = out.getContext('2d')!;
      for (let i = 0; i < poses.length; i++) {
        if (cancelled) { writer.cancel(); return; }
        const p = poses[i];
        renderer.render(p);
        ctx.drawImage(renderer.canvas, 0, 0, width, height);
        if (names && p.caption && p.captionAlpha > 0) caption(ctx, p.caption, p.captionAlpha, width, height);
        if (p.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${p.fade})`; ctx.fillRect(0, 0, width, height); }
        await writer.add(out, i);
        progress = (i + 1) / poses.length;
        // Let the page breathe every few frames.
        if (i % 3 === 0) await new Promise(r => setTimeout(r, 0));
      }
      const blob = await writer.finish();
      video = { url: URL.createObjectURL(blob), kind: writer.kind, size: blob.size, blob };
    } catch (e) {
      console.error('Walkthrough video', e);
      writer?.cancel();
      error = $t('walkVideo.failed');
    } finally {
      renderer?.dispose();
      progress = null;
    }
  }

  function caption(ctx: CanvasRenderingContext2D, text: string, alpha: number, w: number, h: number) {
    const size = Math.round(h * 0.04), padX = size * 0.8, padY = size * 0.5;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const tw = ctx.measureText(text).width, x = Math.round(w * 0.04), y = Math.round(h * 0.92);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y - size - padY, tw + padX * 2, size + padY * 2, size * 0.35);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x + padX, y - size * 0.12);
    ctx.restore();
  }

  const fileName = $derived(`${(projectName || 'plan').replace(/[\\/:*?"<>|]+/g, ' ').trim()} walkthrough.${video?.kind ?? 'mp4'}`);
  const mb = (n: number) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);
  const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  // The route preview.
  let mapCanvas = $state<HTMLCanvasElement | null>(null);
  $effect(() => {
    const c = mapCanvas, p = plan, ids = new Set(chosen), f = floor;
    if (!c) return;
    const lit = hovered;
    const ctx = c.getContext('2d')!, W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    for (const w of f.walls) { grow(w.start.x, w.start.y); grow(w.end.x, w.end.y); }
    if (p?.entrance) grow(p.entrance.outside.x, p.entrance.outside.y);
    if (!Number.isFinite(x0)) return;
    const k = Math.min((W - 16) / (x1 - x0 || 1), (H - 16) / (y1 - y0 || 1));
    const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
    const X = (x: number) => ox + (x - x0) * k, Y = (y: number) => oy + (y - y0) * k;
    for (const r of rooms) {
      if (!ids.has(r.id) && r.id !== lit && !contents.has(r.id)) continue;
      if (r.open) continue;
      const poly = roomOutline(f.rooms.find(x => x.id === r.id)!, f);
      ctx.beginPath(); poly.forEach((q, i) => i ? ctx.lineTo(X(q.x), Y(q.y)) : ctx.moveTo(X(q.x), Y(q.y))); ctx.closePath();
      // Chosen rooms blue; rooms with furniture faintly green; the room pointed at in the list, amber.
      ctx.fillStyle = r.id === lit ? 'rgba(245,158,11,0.55)' : ids.has(r.id) ? 'rgba(59,130,246,0.32)' : 'rgba(34,197,94,0.14)'; ctx.fill();
    }
    // The open area's furniture, as dots in the same colours.
    if (contents.has(OPEN_AREA)) {
      ctx.fillStyle = lit === OPEN_AREA ? 'rgba(245,158,11,0.95)' : ids.has(OPEN_AREA) ? 'rgba(96,165,250,0.9)' : 'rgba(34,197,94,0.6)';
      for (const fi of openItems) { ctx.beginPath(); ctx.arc(X(fi.position.x), Y(fi.position.y), lit === OPEN_AREA ? 3.5 : 2.5, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (const w of f.walls) { ctx.beginPath(); ctx.moveTo(X(w.start.x), Y(w.start.y)); ctx.lineTo(X(w.end.x), Y(w.end.y)); ctx.stroke(); }
    if (p && p.path.length > 1) {
      // Walked legs dashed; no line for a cut (a fade into a room with no way in).
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 3.5; ctx.setLineDash([10, 8]);
      ctx.beginPath();
      let from = 0;
      p.stopIndex.forEach((to, n) => {
        if (!p.stops[n]?.cut) for (let i = from; i <= to; i++) { const q = p.path[i]; if (i === from) ctx.moveTo(X(q.x), Y(q.y)); else ctx.lineTo(X(q.x), Y(q.y)); }
        from = to;
      });
      ctx.stroke();
      ctx.setLineDash([]);
      p.stops.forEach((s, i) => {
        ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(X(s.at.x), Y(s.at.y), 12, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#111'; ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), X(s.at.x), Y(s.at.y) + 0.5);
      });
    }
    if (p?.entrance) {
      ctx.fillStyle = '#22c55e'; ctx.beginPath(); ctx.arc(X(p.path[0].x), Y(p.path[0].y), 9, 0, Math.PI * 2); ctx.fill();
    }
  });

  function toggle(id: string) { chosen = chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id]; }
</script>

<div class="absolute top-16 right-4 z-50 w-[300px] max-h-[calc(100%-5rem)] overflow-y-auto rounded-lg bg-gray-900/95 p-3 text-xs text-white shadow-xl backdrop-blur-sm space-y-3"
  role="dialog" aria-label={$t('walkVideo.title')}>
  <div class="flex items-center justify-between">
    <span class="text-sm font-semibold">{$t('walkVideo.title')}</span>
    <button type="button" class="rounded px-1.5 text-base leading-none text-white/70 hover:bg-white/10 hover:text-white" onclick={onclose} aria-label={$t('walkVideo.close')}>×</button>
  </div>
  <p class="text-white/60">{$t('walkVideo.help')}</p>

  {#if !rooms.length}
    <p class="rounded bg-white/5 p-2 text-white/70">{$t('walkVideo.noRooms')}</p>
  {:else}
    <div class="space-y-1">
      <div class="flex items-center justify-between">
        <span class="text-[10px] uppercase tracking-wide text-white/60">{$t('walkVideo.rooms')}</span>
        <span class="flex gap-1">
          {#if furnished.length && furnished.length < rooms.length}
            <button type="button" class="rounded px-1.5 py-0.5 hover:bg-white/10" title={$t('walkVideo.furnishedHelp')} onclick={() => { chosen = furnished.map(r => r.id); }} disabled={progress !== null}>{$t('walkVideo.furnished')}</button>
          {/if}
          <button type="button" class="rounded px-1.5 py-0.5 hover:bg-white/10" onclick={() => { chosen = rooms.map(r => r.id); }} disabled={progress !== null}>{$t('walkVideo.all')}</button>
          <button type="button" class="rounded px-1.5 py-0.5 hover:bg-white/10" onclick={() => { chosen = []; }} disabled={progress !== null}>{$t('walkVideo.none')}</button>
        </span>
      </div>
      <ul class="max-h-52 overflow-y-auto rounded bg-white/5 p-1" onmouseleave={() => { hovered = null; }}>
        {#each rooms as r (r.id)}
          <li onmouseenter={() => { hovered = r.id; }}>
            <label class="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-white/10">
              <input type="checkbox" checked={chosen.includes(r.id)} onchange={() => toggle(r.id)} disabled={progress !== null} onfocus={() => { hovered = r.id; }} class="accent-blue-500" />
              <span class="min-w-0">
                <span class="block truncate">{roomName(r)}</span>
                {#if contents.has(r.id)}<span class="block truncate text-[10px] text-emerald-300/90">{holds(r.id)}</span>{/if}
              </span>
              {#if plan}{@const n = plan.stops.findIndex(s => s.roomId === r.id)}{#if n >= 0}<span class="ml-auto rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-black">{n + 1}</span>{/if}{/if}
            </label>
          </li>
        {/each}
      </ul>
    </div>

    <canvas bind:this={mapCanvas} width="552" height="340" class="w-full rounded bg-black/40" aria-label={$t('walkVideo.route')}></canvas>
    <p class="text-[10px] text-white/50">{$t('walkVideo.mapKey')}</p>
    {#if chosen.length}
      {#if planning}
        <p class="text-white/60">{$t('walkVideo.planning')}</p>
      {:else if plan}
        <p class="text-white/70">
          {plan.entrance ? $t('walkVideo.fromEntrance') : $t('walkVideo.noEntrance')}
          {#if poses.length}· {$t('walkVideo.length', { time: time(seconds) })}{/if}
        </p>
        {#if plan.stops.some(st => st.cut)}
          <p class="text-white/60">{$t('walkVideo.cuts', { rooms: plan.stops.filter(st => st.cut).map(st => st.name || '?').join(', ') })}</p>
        {/if}
        {#if plan.unreachable.length}
          <p class="text-amber-300">{$t('walkVideo.unreachable', { rooms: plan.unreachable.map(u => u.name || '?').join(', ') })}</p>
        {/if}
      {/if}
    {:else}
      <p class="text-white/60">{$t('walkVideo.pickRooms')}</p>
    {/if}

    <div class="grid grid-cols-2 gap-2">
      <label class="space-y-0.5">
        <span class="block text-white/60">{$t('walkVideo.quality')}</span>
        <select bind:value={quality} disabled={progress !== null} class="w-full rounded bg-white/10 px-1.5 py-1">
          <option value="720">720p</option>
          <option value="1080">1080p</option>
        </select>
      </label>
      <label class="space-y-0.5">
        <span class="block text-white/60">{$t('walkVideo.pace')}</span>
        <select bind:value={pace} disabled={progress !== null} class="w-full rounded bg-white/10 px-1.5 py-1">
          <option value="relaxed">{$t('walkVideo.relaxed')}</option>
          <option value="normal">{$t('walkVideo.normal')}</option>
        </select>
      </label>
    </div>
    <label class="flex items-center gap-2">
      <input type="checkbox" bind:checked={names} disabled={progress !== null} class="accent-blue-500" />
      {$t('walkVideo.showNames')}
    </label>

    {#if progress !== null}
      <div class="space-y-1">
        <div class="h-2 overflow-hidden rounded bg-white/10"><div class="h-full bg-blue-500 transition-[width]" style="width:{Math.round(progress * 100)}%"></div></div>
        <div class="flex items-center justify-between text-white/70">
          <span>{$t('walkVideo.making', { percent: Math.round(progress * 100) })}{#if slow} · {$t('walkVideo.realTime')}{/if}</span>
          <button type="button" class="rounded px-2 py-0.5 hover:bg-white/10" onclick={() => { cancelled = true; }}>{$t('walkVideo.cancel')}</button>
        </div>
      </div>
    {:else}
      <button type="button" class="w-full rounded bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        onclick={make} disabled={!poses.length || planning || aiPieceStates !== null}>{video ? $t('walkVideo.makeAgain') : $t('walkVideo.make')}</button>
    {/if}
    {#if error}<p class="text-red-300" role="alert">{error}</p>{/if}

    {#if video}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video src={video.url} controls class="w-full rounded bg-black"></video>
      <a href={video.url} download={fileName} class="block w-full rounded bg-white px-3 py-2 text-center font-semibold text-gray-900 hover:bg-gray-200">
        {$t('walkVideo.download', { size: mb(video.size), kind: video.kind.toUpperCase() })}
      </a>

      {#if service && video.kind === 'mp4'}
        <div class="space-y-2 rounded border border-white/10 bg-white/5 p-2">
          <div class="font-semibold">{$t('walkVideo.aiTitle')}</div>
          <p class="text-white/60">{$t('walkVideo.aiHelp')}</p>
          {#if aiPieceStates}
            <ul class="space-y-0.5">
              {#each aiPieceStates as piece, i}
                <li class="flex justify-between"><span>{$t('walkVideo.piece', { n: i + 1, count: aiPieceStates.length, seconds: piece.seconds })}</span><span class={piece.status === 'completed' ? 'text-emerald-300' : 'text-white/60'}>{pieceLabel(piece.status)}</span></li>
              {/each}
            </ul>
            <p class="text-white/60">{$t('walkVideo.aiWait')}</p>
          {:else if aiPlan}
            {#if aiPlan.cost > aiLeft}
              <p class="text-amber-300">{$t('walkVideo.aiLimit', { limit: dollars(service.dailyLimit) })}</p>
            {:else}
              <button type="button" class="w-full rounded bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500" onclick={makeReal}>
                {real ? $t('walkVideo.aiMakeAgain', { cost: dollars(aiPlan.cost) }) : $t('walkVideo.aiMake', { cost: dollars(aiPlan.cost) })}
              </button>
              <p class="text-white/50">{$t('walkVideo.aiCost', { pieces: aiPlan.pieces, seconds: aiPlan.seconds, left: dollars(aiLeft) })}</p>
            {/if}
          {/if}
          {#if aiError}<p class="text-red-300" role="alert">{aiError}</p>{/if}
          {#if real}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video src={real.url} controls class="w-full rounded bg-black"></video>
            <a href={real.url} download={fileName.replace(/ walkthrough\.mp4$/, ' walkthrough (realistic).mp4')} class="block w-full rounded bg-white px-3 py-2 text-center font-semibold text-gray-900 hover:bg-gray-200">
              {$t('walkVideo.aiDownload', { size: mb(real.size), cost: dollars(real.cost) })}
            </a>
          {/if}
        </div>
      {/if}
    {/if}
  {/if}
</div>
