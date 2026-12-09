"""Floor-plan image -> wall geometry (pixels). Step 1 of plan import.

Clean architectural plans draw walls as thick solid black bands; furniture, door arcs and window
glazing are thin lines. So: threshold dark pixels, keep only thick strokes (morphological opening),
split them into horizontal and vertical bands, turn each band into a centreline segment with a
thickness, join segments at corners/T-junctions, and bridge gaps between collinear segments
(doors, windows, passages) so rooms close. Returns plain data; no AI involved.
"""
from dataclasses import dataclass, field

import numpy as np
from PIL import Image
from scipy import ndimage as ndi


@dataclass
class Seg:
    horizontal: bool
    c: float          # centreline coordinate (y for horizontal, x for vertical)
    a: float          # start along the segment (x for horizontal, y for vertical), a < b
    b: float
    t: float          # thickness in px
    gaps: list = field(default_factory=list)   # (a, b) spans bridged across openings


WORK_SIDE = 1024   # every threshold below is in pixels at this size


def load_gray(path: str, keep_lines=False):
    """Grey image normalised so its longer side is WORK_SIDE px (thresholds are tuned for that), ink dark
    on light paper. CAD exports are often light or coloured lines on a black background (AutoCAD model
    space): those are flipped, so any line colour reads as ink. Transparent PNGs go on white.
    keep_lines: shrink a large image by keeping the darkest ink of each block, so 1 px CAD lines stay
    lines instead of fading to light grey (the line-drawing reading uses it)."""
    img = Image.open(path)
    if img.mode in ('RGBA', 'LA', 'P', 'PA'):
        img = img.convert('RGBA')
        paper = Image.new('RGBA', img.size, (255, 255, 255, 255))
        paper.alpha_composite(img)
        img = paper
    rgb = np.asarray(img.convert('RGB')).astype(np.float32)
    if np.median(rgb.mean(axis=2)) < 110:                  # dark background: lines of any colour are ink
        grey = 255 - rgb.max(axis=2)
    else:
        grey = np.asarray(img.convert('L')).astype(np.float32)
    H0, W0 = grey.shape
    k = WORK_SIDE / max(H0, W0)
    if abs(k - 1) <= 0.02:
        return grey
    H, W = round(H0 * k), round(W0 * k)
    if keep_lines and k < 1:
        ys = (np.arange(H) / k).astype(int); xs = (np.arange(W) / k).astype(int)
        return np.minimum.reduceat(np.minimum.reduceat(grey, ys, axis=0), xs, axis=1)
    return np.asarray(Image.fromarray(grey.astype(np.uint8)).resize((W, H), Image.LANCZOS)).astype(np.float32)


def wall_mask(path: str, dark=90, min_thick=7):
    im = load_gray(path)
    dark_px = im < dark
    walls = ndi.binary_opening(dark_px, structure=np.ones((min_thick, min_thick)))
    return im, dark_px, walls


def _straight_lines(ink, horizontal: bool, min_len: int):
    """Long horizontal or vertical strokes as (centre, start, end, thickness)."""
    k = np.ones((1, min_len)) if horizontal else np.ones((min_len, 1))
    lab, _ = ndi.label(ndi.binary_opening(ink, structure=k))
    out = []
    for ys, xs in ndi.find_objects(lab):
        if horizontal:
            out.append([(ys.start + ys.stop - 1) / 2, xs.start, xs.stop - 1, ys.stop - ys.start])
        else:
            out.append([(xs.start + xs.stop - 1) / 2, ys.start, ys.stop - 1, xs.stop - xs.start])
    return out


def line_wall_candidates(im: np.ndarray, min_len=30, min_sep=3, max_sep=64, solid=6):
    """Walls drawn as two thin parallel lines (CAD drawings, often hatched between them): every pair of
    long parallel horizontal/vertical lines close together, as a candidate wall segment, and the
    thicknesses the drawing uses most. Returns (candidates, thicknesses) with candidates as
    (separation, clear, Seg); clear = no other long line runs between the two faces. Thicknesses are
    the commonest separations of clear pairs (weighted by length), most used first."""
    bg = float(np.percentile(im, 75))
    ink = im < min(200.0, bg - 50)
    cands = []
    for horizontal in (True, False):
        lines = _straight_lines(ink, horizontal, min_len)
        for i, (c, a, b, t) in enumerate(lines):
            for j, (c2, a2, b2, t2) in enumerate(lines):
                sep = c2 - c
                if not (min_sep <= sep <= max_sep):
                    continue
                lo, hi = max(a, a2), min(b, b2)
                if hi - lo < max(min_len * 0.6, 0.3 * min(b - a, b2 - a2)):
                    continue
                clear = not any(c < c3 < c2 and min(hi, b3) - max(lo, a3) > 0.5 * (hi - lo)
                                for k, (c3, a3, b3, t3) in enumerate(lines) if k not in (i, j))
                top, bottom = c - t / 2, c2 + t2 / 2
                cands.append((sep, clear, Seg(horizontal, (top + bottom) / 2, lo, hi, bottom - top)))
        cands += [(t, True, Seg(horizontal, c, a, b, t)) for c, a, b, t in lines if t >= solid and b - a > t * 3]
    hist = np.zeros(max_sep + 2)
    for sep, clear, sg in cands:
        if clear:
            hist[min(len(hist) - 1, int(round(sep)))] += sg.b - sg.a
    smooth = np.convolve(hist, [1, 1, 1], mode='same')      # length within +-1 px
    peaks = [k for k in range(min_sep, len(smooth) - 1)
             if smooth[k] > 0 and smooth[k] >= smooth[k - 1] and smooth[k] >= smooth[k + 1] and smooth[k] >= 0.05 * smooth.max()]
    return cands, sorted(peaks, key=lambda k: -smooth[k])


def line_wall_segments(cands, main_t):
    """Wall segments for one wall thickness: pairs at that thickness joined up into one network (corners,
    T-junctions, in line across door and window gaps); they may have lines between their faces (window
    frames drawn along the wall). Thinner clear pairs (partitions) join only where they end on a wall
    at a right angle, so window glazing, lying along a wall, does not. Furniture beside a wall (a
    sofa, its back cushion, a cabinet, desk rows) and dimension lines stay out."""
    near = lambda sep, k: abs(sep - k) <= max(1.5, 0.25 * k)
    main = wall_network([sg for sep, clear, sg in cands if near(sep, main_t) and sg.b - sg.a >= 2 * sep])
    thin = [sg for sep, clear, sg in cands if clear and sep < main_t and not near(sep, main_t) and sg.b - sg.a >= 3 * sep]
    while True:
        joined = [sg for sg in thin if any(o.horizontal != sg.horizontal and _end_on(sg, o) for o in main)]
        if not joined:
            return main
        main += joined
        thin = [sg for sg in thin if sg not in joined]


def _end_on(s: Seg, o: Seg, tol=4.0):
    return any(_contains(o, getattr(s, e), s.c, s.horizontal, pad=tol) for e in ('a', 'b'))


def wall_network(segs, tol=4.0, max_gap=160):
    """The main wall network: segments joined end-to-wall (corners, T-junctions) or continuing in line
    across a door or window gap, grouped; the group with the most wall length is kept."""
    n = len(segs)
    parent = list(range(n))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]; i = parent[i]
        return i
    for i in range(n):
        for j in range(i + 1, n):
            s, o = segs[i], segs[j]
            if s.horizontal == o.horizontal:
                joined = abs(s.c - o.c) <= max(s.t, o.t) / 2 + 2 and max(s.a, o.a) - min(s.b, o.b) <= max_gap
            else:
                joined = _end_on(s, o, tol) or _end_on(o, s, tol)
            if joined:
                parent[root(i)] = root(j)
    length = {}
    for i, sg in enumerate(segs):
        length[root(i)] = length.get(root(i), 0) + sg.b - sg.a
    if not length:
        return []
    best = max(length, key=length.get)
    return [sg for i, sg in enumerate(segs) if root(i) == best]


def bands(walls: np.ndarray, horizontal: bool, min_len=24):
    k = np.ones((1, min_len)) if horizontal else np.ones((min_len, 1))
    m = ndi.binary_opening(walls, structure=k)
    lab, n = ndi.label(m)
    segs = []
    for sl in ndi.find_objects(lab):
        ys, xs = sl
        if horizontal:
            t = ys.stop - ys.start
            segs.append(Seg(True, (ys.start + ys.stop - 1) / 2, xs.start, xs.stop - 1, t))
        else:
            t = xs.stop - xs.start
            segs.append(Seg(False, (xs.start + xs.stop - 1) / 2, ys.start, ys.stop - 1, t))
    # a band whose thickness exceeds its length is a corner block of the other orientation
    return [s for s in segs if (s.b - s.a) > s.t * 0.9]


def merge_collinear(segs, max_gap_px):
    """Join collinear segments; gaps up to max_gap_px are bridged and remembered as openings."""
    segs = sorted(segs, key=lambda s: (s.horizontal, s.a))
    out = []
    for s in segs:
        for o in out:
            if o.horizontal != s.horizontal or abs(o.c - s.c) > max(o.t, s.t) * 0.5 + 2:
                continue
            if s.a <= o.b + 2 and s.b >= o.a - 2:        # overlapping / touching
                pass
            else:                                        # an opening between them
                gap = (o.b, s.a) if s.a > o.b else (s.b, o.a)
                if gap[1] - gap[0] > max_gap_px:
                    continue
                o.gaps.append(gap)
            # keep the thicker piece's centreline; take the union of spans and openings
            if s.t > o.t: o.c, o.t = s.c, s.t
            o.a, o.b = min(o.a, s.a), max(o.b, s.b)
            o.gaps.extend(s.gaps)
            break
        else:
            out.append(Seg(s.horizontal, s.c, s.a, s.b, s.t, list(s.gaps)))
    return out


def snap_ends(segs, tol_px):
    """Move segment ends onto perpendicular centrelines (corners and T-junctions)."""
    for s in segs:
        for end in ('a', 'b'):
            v = getattr(s, end)
            best = None
            for o in segs:
                if o.horizontal == s.horizontal:
                    continue
                # o's centreline must be within reach of this end, and s's centreline within o's span
                d = abs(o.c - v)
                if d <= o.t / 2 + tol_px and o.a - o.t / 2 - tol_px <= s.c <= o.b + o.t / 2 + tol_px:
                    if best is None or d < best[0]:
                        best = (d, o)
            if best:
                o = best[1]
                setattr(s, end, o.c)
                # extend the perpendicular wall too if s lands just past its end (L-corner)
                if s.c < o.a: o.a = s.c
                if s.c > o.b: o.b = s.c
    return segs


def _contains(o: Seg, along: float, across: float, horizontal: bool, pad=1.0):
    """Is the plan point (along, across) - in s's frame - inside wall o's rectangle?"""
    x, y = (along, across) if horizontal else (across, along)
    h = o.t / 2 + pad
    if o.horizontal:
        return o.a - h <= x <= o.b + h and o.c - h <= y <= o.c + h
    return o.a - h <= y <= o.b + h and o.c - h <= x <= o.c + h


def _connected(s: Seg, end: str, segs, tol=3.0):
    v = getattr(s, end)
    for o in segs:
        if o is s: continue
        if _contains(o, v + (tol if end == 'b' else -tol), s.c, s.horizontal, pad=0):
            return o
    return None


def bridge_dangling(segs, max_gap_px):
    """Doorways usually sit between a wall END and another wall: march from each free end along
    its centreline; if a wall is hit within max_gap_px, extend to it and record the opening.
    If the hit is the end of a short stub (a door jamb), keep marching past it."""
    for _ in range(3):
        changed = False
        for s in segs:
            for end in ('a', 'b'):
                if _connected(s, end, segs):
                    continue
                step = 1 if end == 'b' else -1
                start = getattr(s, end)
                d = 3
                while d < max_gap_px:
                    p = start + step * d
                    hit = next((o for o in segs if o is not s and _contains(o, p, s.c, s.horizontal, pad=0)), None)
                    if hit is None:
                        d += 1; continue
                    new_end = hit.c if hit.horizontal != s.horizontal else (hit.a if end == 'b' else hit.b)
                    gap = (start, p) if end == 'b' else (p, start)
                    if gap[1] - gap[0] > 2: s.gaps.append((min(gap), max(gap)))
                    setattr(s, end, new_end)
                    changed = True
                    # Hit the END of a short perpendicular stub (a door jamb)? The wall line carries on
                    # past it to the next wall: keep marching from the far face of the jamb.
                    if hit.horizontal != s.horizontal and (abs(s.c - hit.a) <= hit.t or abs(s.c - hit.b) <= hit.t):
                        start = hit.c + step * (hit.t / 2 + 1); d = 1
                        rest = next((o for o in segs if o is not s and o is not hit and any(
                            _contains(o, start + step * k, s.c, s.horizontal, pad=0) for k in range(1, int(max_gap_px)))), None)
                        if rest is not None:
                            continue
                    break
        if not changed:
            break
    return segs


def geometry(path: str, max_gap_px=200, tol_px=8, door_gap_px=120, min_opening_px=15):
    """Wall segments of the plan. Walls drawn as solid bands are read first; if they enclose no room,
    the plan is read as a line drawing (CAD export: walls as pairs of thin lines). Returns
    (image, ink mask, wall mask, segments, mode) with mode 'solid' or 'lines'."""
    im, dark_px, walls = wall_mask(path)
    segs = _segments(bands(walls, True) + bands(walls, False), max_gap_px, tol_px, door_gap_px, min_opening_px)
    mode = 'solid'
    if len(segs) < 3 or not regions(im.shape, segs)[1]:
        # A line drawing (CAD export)? Try the wall thicknesses it uses most; keep the reading whose
        # walls enclose the most floor (dimension lines and furniture enclose none).
        line_im = load_gray(path, keep_lines=True)
        cands, thicknesses = line_wall_candidates(line_im)
        best = None
        for main_t in thicknesses[:5]:
            # Single rooms drawn large have doorways wider than a whole-house plan's: bridge farther.
            found = _segments(line_wall_segments(cands, main_t), max_gap_px, tol_px, max(door_gap_px, 180), min_opening_px)
            if len(found) < 3:
                continue
            area = sum(r['area_px'] for r in regions(line_im.shape, found)[1])
            if area and (best is None or area > best[0]):
                best = (area, found)
        if best:
            im, segs, mode = line_im, best[1], 'lines'
            walls = raster(im.shape, segs, bridge=False)
            dark_px = im < min(200.0, float(np.percentile(im, 75)) - 50)
    return im, dark_px, walls, segs, mode


def _segments(segs, max_gap_px, tol_px, door_gap_px, min_opening_px):
    segs = merge_collinear(segs, max_gap_px)
    segs = snap_ends(segs, tol_px)
    segs = merge_collinear(segs, 0)            # ends that now touch
    segs = bridge_dangling(segs, door_gap_px)
    segs = merge_collinear(segs, 0)
    segs = snap_ends(segs, tol_px)             # walls extended by bridging may now reach a corner
    segs = merge_collinear(segs, 0)
    # Slivers where a partition meets a wall are not openings: real doorways are much wider.
    for sg in segs:
        sg.gaps = sorted({(round(g0, 1), round(g1, 1)) for g0, g1 in sg.gaps if g1 - g0 >= max(min_opening_px, 2.5 * sg.t)})
    return segs


def raster(shape, segs, bridge=True):
    """Wall mask from segments (gaps optionally closed), for finding rooms."""
    m = np.zeros(shape, bool)
    for s in segs:
        h = max(2, int(round(s.t / 2)))
        a, b = int(round(s.a)) - h, int(round(s.b)) + h
        c0, c1 = int(round(s.c)) - h, int(round(s.c)) + h
        if s.horizontal: m[max(0, c0):c1 + 1, max(0, a):b + 1] = True
        else: m[max(0, a):b + 1, max(0, c0):c1 + 1] = True
        if not bridge:
            for g0, g1 in s.gaps:
                g0, g1 = int(round(g0)) + 1, int(round(g1)) - 1
                if s.horizontal: m[max(0, c0):c1 + 1, g0:g1 + 1] = False
                else: m[g0:g1 + 1, max(0, c0):c1 + 1] = False
    return m


def regions(shape, segs, min_area_px=600):
    """Enclosed free-space regions inside the bridged walls (outside excluded)."""
    m = raster(shape, segs, bridge=True)
    lab, n = ndi.label(~m)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))
    out = []
    for i, sl in enumerate(ndi.find_objects(lab), start=1):
        if i in border or sl is None:
            continue
        area = int((lab[sl] == i).sum())
        if area < min_area_px:
            continue
        ys, xs = np.nonzero(lab == i)
        out.append({'label': i, 'area_px': area, 'cx': float(xs.mean()), 'cy': float(ys.mean()),
                    'x0': int(xs.min()), 'x1': int(xs.max()), 'y0': int(ys.min()), 'y1': int(ys.max())})
    return lab, out


def classify_openings(im: np.ndarray, segs, arc_ink=235, line_ink=190):
    """Read each bridged gap from the drawing itself (standard symbols):
    door = a thin quarter-circle arc of radius ~ gap width, centred on one jamb (gives hinge + swing side);
    double door = two half-width arcs centred on both jambs, same side;
    glazed (window / sliding door) = thin lines running along the wall inside the gap;
    passage = none of these. Returns {(seg_index, gap_index): {...}}."""
    H, W = im.shape
    # Thresholds follow the plan's own background (white paper ~255; textured floors darker).
    bg = float(np.percentile(im, 75))
    arc_ink, line_ink = min(arc_ink, bg - 20), min(line_ink, bg - 45)
    dark = im < line_ink                                   # glazing lines: mid grey
    near = ndi.binary_dilation(im < arc_ink, iterations=1)  # door arcs: faint 1 px lines
    def at(x, y):
        xi, yi = int(round(x)), int(round(y))
        return 0 <= xi < W and 0 <= yi < H and bool(near[yi, xi])
    def arc_score(cx, cy, r, horizontal, side, toward):
        # quarter circle from the wall direction (toward the other jamb) to the wall normal (side)
        hits = n = 0
        for k in range(4, 87, 3):
            t = np.radians(k)
            u, v = np.cos(t) * r * toward, np.sin(t) * r * side        # u along wall, v across
            x, y = (cx + u, cy + v) if horizontal else (cx + v, cy + u)
            n += 1; hits += at(x, y)
        return hits / n
    out = {}
    for si, s in enumerate(segs):
        for gi, (g0, g1) in enumerate(s.gaps):
            w = g1 - g0
            best = {'kind': 'passage', 'score': 0.0}
            arc = {'score': 0.0, 'hinge': 'a', 'side': 1}
            for hinge, cpos, toward in (('a', g0, 1), ('b', g1, -1)):
                for side in (1, -1):
                    cx, cy = (cpos, s.c) if s.horizontal else (s.c, cpos)
                    sc = max(arc_score(cx, cy, w * f, s.horizontal, side, toward) for f in (0.85, 0.92, 1.0, 1.08))
                    sc -= arc_score(cx, cy, w * 0.55, s.horizontal, side, toward)   # background, not an arc
                    if sc > arc['score']:
                        arc = {'score': sc, 'hinge': hinge, 'side': side}
                    if sc > best['score']:
                        best = {'kind': 'door', 'score': sc, 'hinge': hinge, 'side': side}
            for side in (1, -1):        # double door: two arcs of half width from both jambs
                ca = (g0, s.c) if s.horizontal else (s.c, g0)
                cb = (g1, s.c) if s.horizontal else (s.c, g1)
                sc = max((arc_score(*ca, w / 2 * f, s.horizontal, side, 1) + arc_score(*cb, w / 2 * f, s.horizontal, side, -1)) / 2
                         for f in (0.85, 0.92, 1.0, 1.08))
                sc -= (arc_score(*ca, w / 4, s.horizontal, side, 1) + arc_score(*cb, w / 4, s.horizontal, side, -1)) / 2
                if sc > best['score'] + 0.05:
                    best = {'kind': 'double_door', 'score': sc, 'side': side}
            # glazing: fraction of positions in the gap with >= 2 separate thin lines across the wall band
            glazed = 0
            for p in np.linspace(g0 + 2, g1 - 2, max(3, int(w // 3))):
                across = range(int(np.floor(s.c - s.t / 2)), int(np.ceil(s.c + s.t / 2)) + 1)   # every pixel row once
                pts = [(v, int(round(p))) if s.horizontal else (int(round(p)), v) for v in across]
                band = [bool(dark[y, x]) for y, x in pts if 0 <= y < H and 0 <= x < W]
                runs = sum(1 for i in range(1, len(band)) if band[i] and not band[i - 1]) + (1 if band and band[0] else 0)
                glazed += runs >= 2
            glazed /= max(3, int(w // 3))
            if best['score'] < 0.55:
                best = {'kind': 'glazed' if glazed > 0.6 else 'passage', 'score': max(best['score'], glazed)}
            best['glazed'] = round(glazed, 2)
            best['arc'] = arc                     # best single-leaf arc, for swing even when weak
            best['confident'] = best['kind'] in ('door', 'double_door') and best['score'] >= 0.55 or best['kind'] == 'glazed'
            out[(si, gi)] = best
    return out
