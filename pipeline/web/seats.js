/* Chair symbols in a floor plan image (CAD-style line drawing, light-on-dark or dark-on-light).
 *
 *   const m = SeatFinder.analyse(rgba, w, h);        // rgba: ImageData.data of the plan
 *   const sym = SeatFinder.pick(m, x, y);            // the symbol under/near a drop point, or null
 *   const seats = SeatFinder.match(m, sym);          // every symbol that looks the same (incl. this one)
 *   // seats: [{ cx, cy, w, h, rot }] in plan pixels; w = across the chair, h = front to back;
 *   // rot = degrees clockwise from "facing down" (0 down, 90 left, 180 up, 270 right).
 *
 * How: pixels that differ from the background colour are "ink" (grown by a pixel so strokes close).
 * Chairs in plans usually touch the table, so the ink of a chair is not on its own; but its seat is
 * an outline, so the empty area inside it is. That area is the template ("region"): every other
 * empty area of the same size and shape, at any quarter turn, is a candidate. Candidates are then
 * compared with the template on the ink around them (seat, arms, back and whatever the chair
 * touches), at each quarter turn; the best turn gives the chair's direction relative to the
 * template. Symbols with no closed outline fall back to matching free-standing ink pieces ("piece").
 *
 * Direction: chairs around a table face its middle, so when the seats point different ways the
 * one overall direction that makes them face the middle of the group wins. When they all point the
 * same way (rows), a chair faces away from its heavier side (the back has more lines).
 */
(function (root) {
  const G = 24;                                     // comparison grid size

  function components(mask, w, h, want, diag) {      // connected pixels where mask === want
    const n = w * h, label = new Int32Array(n).fill(-1), comps = [], stack = new Int32Array(n);
    for (let s = 0; s < n; s++) {
      if (mask[s] !== want || label[s] >= 0) continue;
      const id = comps.length, c = { id, x0: w, y0: h, x1: -1, y1: -1, n: 0 };
      let sp = 0; stack[sp++] = s; label[s] = id;
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p - x) / w;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) { if (!diag && dx && dy) continue; const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx; if (mask[q] === want && label[q] < 0) { label[q] = id; stack[sp++] = q; } } }
      }
      comps.push(c);
    }
    return { label, comps };
  }

  function analyse(rgba, w, h) {
    const n = w * h, L = new Uint8Array(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const l = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
      L[i] = l; hist[l]++;
    }
    let acc = 0, bg = 0;                            // background = median brightness (most of a plan is empty)
    for (; bg < 255; bg++) { acc += hist[bg]; if (acc >= n / 2) break; }
    const ink = new Uint8Array(n);
    for (let i = 0; i < n; i++) ink[i] = Math.abs(L[i] - bg) > 55 ? 1 : 0;
    const grown = new Uint8Array(n);                // 3x3 growth joins anti-aliased / broken strokes
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!ink[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < w) grown[yy * w + xx] = 1; } }
    }
    const pieces = components(grown, w, h, 1, true), holes = components(grown, w, h, 0, false);
    const blue = new Uint8Array(n);                 // glazing: CAD plans draw windows in blue/cyan
    for (let i = 0; i < n; i++) { const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]; blue[i] = b > r + 60 && b > g + 10 ? 1 : 0; }
    return { w, h, ink, blue, pieceLabel: pieces.label, pieces: pieces.comps, holeLabel: holes.label, holes: holes.comps };
  }

  const bw = c => c.x1 - c.x0 + 1, bh = c => c.y1 - c.y0 + 1;
  const dist = (c, x, y) => Math.hypot(Math.max(c.x0 - x, 0, x - c.x1), Math.max(c.y0 - y, 0, y - c.y1));
  // Small enough to be (part of) a piece of furniture, big enough not to be noise or text.
  function small(m, c, maxArea = 0.03) {
    const lim = Math.max(m.w, m.h);
    return bw(c) * bh(c) < maxArea * m.w * m.h && Math.max(bw(c), bh(c)) < 0.25 * lim && Math.min(bw(c), bh(c)) >= Math.max(6, lim * 0.008);
  }

  // ---- grids: a box of the plan drawn onto G×G cells (fraction of "on" pixels per cell) ----
  function grid(m, box, on) {
    const out = new Float32Array(G * G), cnt = new Float32Array(G * G), W = box.x1 - box.x0 + 1, H = box.y1 - box.y0 + 1;
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
      const k = Math.min(G - 1, ((y - box.y0) * G / H) | 0) * G + Math.min(G - 1, ((x - box.x0) * G / W) | 0);
      cnt[k]++; if (x >= 0 && y >= 0 && x < m.w && y < m.h && on(y * m.w + x)) out[k]++;
    }
    for (let k = 0; k < G * G; k++) out[k] = cnt[k] ? out[k] / cnt[k] : 0;
    return blur(out);
  }
  function blur(a) {                                // small blur: tolerate strokes a cell off
    const o = new Float32Array(G * G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx; if (yy < 0 || yy >= G || xx < 0 || xx >= G) continue;
        const wt = dx || dy ? 1 : 2; s += a[yy * G + xx] * wt; n += wt;
      }
      o[y * G + x] = s / n;
    }
    return o;
  }
  function turned(a, k, mirror) {                   // optional left-right mirror, then k quarter turns clockwise
    let cur = a;
    if (mirror) { cur = new Float32Array(G * G); for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) cur[y * G + x] = a[y * G + G - 1 - x]; }
    for (let t = 0; t < k; t++) {
      const o = new Float32Array(G * G);
      for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) o[x * G + (G - 1 - y)] = cur[y * G + x];
      cur = o;
    }
    return cur;
  }
  function similarity(a, b) {                       // normalised correlation, -1..1
    let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < a.length; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
  }
  function heavySide(t) {                           // faces away from the side with more ink
    let sx = 0, sy = 0, s = 0;
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const v = t[y * G + x]; sx += v * (x - (G - 1) / 2); sy += v * (y - (G - 1) / 2); s += v; }
    if (!s) return 0;
    if (Math.abs(sy) >= Math.abs(sx)) return sy < 0 ? 0 : 180;
    return sx < 0 ? 270 : 90;
  }
  const VEC = { 0: [0, 1], 90: [-1, 0], 180: [0, -1], 270: [1, 0] };
  const norm = r => ((r % 360) + 360) % 360;

  // The area around an empty seat that belongs to the chair: arms and back sit outside the seat.
  const around = (c, f = 0.32) => { const e = Math.round(f * Math.max(bw(c), bh(c)));
    return { x0: c.x0 - e, y0: c.y0 - e, x1: c.x1 + e, y1: c.y1 + e }; };

  function pick(m, x, y) {
    x = Math.round(x); y = Math.round(y);
    const pad = Math.max(4, Math.min(m.w, m.h) * 0.012);
    // 1) an empty seat inside an outline (the usual case: chairs drawn as outlines)
    const near = m.holes.filter(c => small(m, c, 0.02) && dist(c, x, y) <= pad && c.n > 0.35 * bw(c) * bh(c));
    if (near.length) {
      const inside = near.filter(c => m.holeLabel[y * m.w + x] === c.id)[0];
      const biggest = near.reduce((a, b) => (b.n > a.n ? b : a));
      const c = inside && inside.n >= 0.35 * biggest.n ? inside : biggest;   // dropped on an armrest: take the seat
      const win = around(c);
      return { kind: "region", c, shape: grid(m, c, p => m.holeLabel[p] === c.id), ink: grid(m, win, p => m.ink[p]) };
    }
    // 2) a free-standing piece of ink (closest, then smallest)
    let best = null, bd = Infinity;
    for (const c of m.pieces) {
      if (!small(m, c)) continue;
      const d = dist(c, x, y); if (d > pad) continue;
      const s = d * 1e6 + bw(c) * bh(c); if (s < bd) { bd = s; best = c; }
    }
    return best && { kind: "piece", c: best, ink: grid(m, best, p => m.pieceLabel[p] === best.id && m.ink[p]) };
  }

  const VARIANTS = [0, 1, 2, 3].flatMap(k => [{ k, mir: false }, { k, mir: true }]);
  function match(m, sym) {
    const T = sym.c, TW = bw(T), TH = bh(T), found = [];
    const pool = sym.kind === "region" ? m.holes : m.pieces;
    for (const c of pool) {
      if (!small(m, c, sym.kind === "region" ? 0.02 : 0.03)) continue;
      const W = bw(c), H = bh(c);
      if (sym.kind === "region" ? (c.n < T.n * 0.7 || c.n > T.n * 1.4) : (Math.max(W, H) < Math.max(TW, TH) * 0.75 || Math.max(W, H) > Math.max(TW, TH) * 1.33)) continue;
      const shape = sym.kind === "region" ? grid(m, c, p => m.holeLabel[p] === c.id) : null;
      const ink = sym.kind === "region" ? grid(m, around(c), p => m.ink[p]) : grid(m, c, p => m.pieceLabel[p] === c.id && m.ink[p]);
      let best = { s: -1 };
      for (const v of VARIANTS) {
        const w2 = v.k % 2 ? H : W, h2 = v.k % 2 ? W : H, ar = (w2 / h2) / (TW / TH);
        if (ar < 0.8 || ar > 1.25) continue;
        const si = similarity(turned(ink, v.k, v.mir), sym.ink);
        const s = shape ? 0.4 * similarity(turned(shape, v.k, v.mir), sym.shape) + 0.6 * si : si;
        if (s > best.s) best = { s, ...v };
      }
      if (best.s < (sym.kind === "region" ? 0.55 : 0.6)) continue;
      // mirror(candidate) turned k times = template → its direction is the template's turned back k
      // times, then mirrored (left and right swap).
      let rel = norm(-90 * best.k); const mir = best.mir;
      found.push({ c, rel, mir, score: best.s });
    }
    if (!found.length) return [];
    // Direction of the template itself.
    const dirOf = (f, base) => { let r = norm(base + f.rel); if (f.mir && r % 180) r = norm(r + 180); return r; };
    const centre = (f) => [(f.c.x0 + f.c.x1 + 1) / 2, (f.c.y0 + f.c.y1 + 1) / 2];
    const gx = found.reduce((s, f) => s + centre(f)[0], 0) / found.length, gy = found.reduce((s, f) => s + centre(f)[1], 0) / found.length;
    let base = heavySide(sym.ink);
    if (new Set(found.map(f => dirOf(f, 0))).size > 1) {        // around a table: face the middle
      let bestSum = -Infinity;
      for (const b of [0, 90, 180, 270]) {
        let sum = 0;
        for (const f of found) { const [x, y] = centre(f), d = Math.hypot(gx - x, gy - y) || 1, v = VEC[dirOf(f, b)];
          sum += (v[0] * (gx - x) + v[1] * (gy - y)) / d; }
        if (sum > bestSum) { bestSum = sum; base = b; }
      }
    }
    return found.map(f => {
      const rot = dirOf(f, base), [x, y] = centre(f), side = rot % 180 !== 0;
      let across = side ? bh(f.c) : bw(f.c), depth = side ? bw(f.c) : bh(f.c), cx = x, cy = y;
      if (sym.kind === "region") {                  // seat → whole chair: arms either side, back behind
        across *= 1.4; depth *= 1.3; const v = VEC[rot]; cx -= v[0] * depth * 0.06; cy -= v[1] * depth * 0.06;
      }
      return { cx, cy, w: across, h: depth, rot, score: +f.score.toFixed(3) };
    }).sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  }

  // The room: the largest empty area that does not reach the image edge (inside the walls).
  function room(m) {
    let best = null;
    for (const c of m.holes) {
      if (c.x0 === 0 || c.y0 === 0 || c.x1 === m.w - 1 || c.y1 === m.h - 1) continue;
      if (!best || c.n > best.n) best = c;
    }
    return best && best.n > 0.08 * m.w * m.h ? { x0: best.x0, y0: best.y0, x1: best.x1 + 1, y1: best.y1 + 1 } : null;
  }
  // Tables: closed, mostly empty outlines inside the room, bigger than a chair (box in plan pixels).
  function tables(m, rm, seats = []) {
    if (!rm) return [];
    const ra = (rm.x1 - rm.x0) * (rm.y1 - rm.y0), seatA = seats.length ? Math.min(...seats.map(s => s.w * s.h)) : ra * 0.004;
    return m.holes.filter(c => {
      const a = bw(c) * bh(c);
      return c.x0 > rm.x0 && c.y0 > rm.y0 && c.x1 < rm.x1 && c.y1 < rm.y1 && a > seatA * 2.5 && a < ra * 0.5
        && c.n > 0.6 * a && Math.min(bw(c), bh(c)) > Math.max(8, 0.03 * Math.min(rm.x1 - rm.x0, rm.y1 - rm.y0));
    }).sort((a, b) => b.n - a.n).slice(0, 4).map(c => ({ x0: c.x0 - 1, y0: c.y0 - 1, x1: c.x1 + 2, y1: c.y1 + 2 }));
  }

  // Doors and windows in the room's walls. Just outside each edge of the room box lies the wall band
  // (hatching, lines). A stretch of that band with almost no ink is a doorway; a stretch with blue
  // lines is a window. The door's hinge is the end with the door leaf (a line from the jamb into the
  // room). Returns [{ side: "top"|"right"|"bottom"|"left", a, b (along the side, plan px; a < b),
  // kind: "door"|"window", hinge: "a"|"b" }]. minLen/maxLen: opening width limits in plan px.
  function openings(m, rm, minLen, maxLen) {
    if (!rm) return [];
    const at = (x, y) => (x >= 0 && y >= 0 && x < m.w && y < m.h ? y * m.w + x : -1);
    const sides = [
      { side: "top", from: rm.x0, to: rm.x1, pt: (p, d) => [p, rm.y0 - 1 - d], inward: (p, d) => [p, rm.y0 + d] },
      { side: "bottom", from: rm.x0, to: rm.x1, pt: (p, d) => [p, rm.y1 + d], inward: (p, d) => [p, rm.y1 - 1 - d] },
      { side: "left", from: rm.y0, to: rm.y1, pt: (p, d) => [rm.x0 - 1 - d, p], inward: (p, d) => [rm.x0 + d, p] },
      { side: "right", from: rm.y0, to: rm.y1, pt: (p, d) => [rm.x1 + d, p], inward: (p, d) => [rm.x1 - 1 - d, p] }];
    // Wall thickness: how far out the ink reaches (median over the sides), with a floor.
    const reach = [];
    for (const s of sides) for (let k = 1; k < 20; k++) {
      const p = Math.round(s.from + (s.to - s.from) * k / 20); let last = 0, gap = 0;
      for (let d = 0; d < Math.min(m.w, m.h) * 0.06 && gap < 6; d++) { const i = at(...s.pt(p, d)); if (i >= 0 && m.ink[i]) { last = d; gap = 0; } else gap++; }
      reach.push(last);
    }
    reach.sort((a, b) => a - b);
    const T = Math.max(5, reach[reach.length >> 1]), out = [];
    for (const s of sides) {
      const len = s.to - s.from, inkD = new Float32Array(len), blueD = new Float32Array(len);
      for (let q = 0; q < len; q++) {
        let ink = 0, bl = 0, n = 0;
        for (let d = 2; d < T; d++) for (const dp of [-1, 0, 1]) { const i = at(...s.pt(s.from + q + dp, d)); if (i < 0) continue; n++; ink += m.ink[i]; bl += m.blue[i]; }
        inkD[q] = n ? ink / n : 1; blueD[q] = n ? bl / n : 0;
      }
      const runs = (test, kind) => {
        for (let q = 0; q < len;) {
          if (!test(q)) { q++; continue; }
          let e = q; while (e < len && test(e)) e++;
          if (e - q >= minLen && e - q <= maxLen) out.push({ side: s.side, a: s.from + q, b: s.from + e, kind });
          q = e;
        }
      };
      runs(q => inkD[q] < 0.08, "door");
      runs(q => blueD[q] > 0.04, "window");
    }
    // Hinge: the end with the leaf, a straight line from the jamb reaching about a door width into the
    // room. Measured half to nearly a full width in, where the swing arc has already curved away from
    // the other end (near the wall the arc runs alongside the free jamb and would look like a leaf).
    for (const o of out) if (o.kind === "door") {
      const s = sides.find(x => x.side === o.side), L = o.b - o.a, leaf = end => {
        let ink = 0;
        for (let d = Math.round(L * 0.5); d < L * 0.95; d++) for (let dp = -8; dp <= 8; dp++) {
          const i = at(...s.inward(end === "a" ? o.a + dp : o.b - 1 + dp, d)); if (i >= 0) ink += m.ink[i];
        }
        return ink;
      };
      o.hinge = leaf("a") >= leaf("b") ? "a" : "b";
    }
    return out;
  }

  root.SeatFinder = { analyse, pick, match, room, tables, openings };
})(typeof window !== "undefined" ? window : globalThis);
