"""Synthetic AutoCAD-style floor-plan exports with known geometry, for the plan-import tests.

One floor, 12000 x 8000 mm inside, 230 mm outer walls (hatched) and a 115 mm partition at x = 7000 with
a 900 mm door: an open office (7000 x 8000) and a meeting room (4885 x 8000). Two windows in the top
wall, the entrance door in the bottom wall, furniture (desks, chairs, a meeting table, a sofa against
the left wall, a cabinet against the bottom wall), chained dimensions in millimetres and room names.

    draw(path, px_per_mm=0.25, dark=False, jpeg=None, filled=False)

dark: AutoCAD model-space look (black background, white walls, coloured furniture and dimensions).
filled: walls as solid black bands (a presentation plan, the importer's original kind), no hatching.
"""
from PIL import Image, ImageDraw, ImageFont

EXT, PART = 230, 115
W, D = 12000, 8000
PARTITION_X = 7000
ROOMS_MM = [(7000, 8000), (W - PARTITION_X - PART, 8000)]      # inside sizes, largest first
WINDOWS = [(1500, 3500), (8000, 10500)]
DOORS = [(2000, 3000), (1000, 1900)]                           # entrance (x), partition door (y)
MARGIN = 2000


def draw(path, px_per_mm=0.25, dark=False, jpeg=None, filled=False):
    size = (int((W + 2 * EXT + 2 * MARGIN) * px_per_mm), int((D + 2 * EXT + 2 * MARGIN) * px_per_mm))
    im = Image.new('RGB', size, (0, 0, 0) if dark else (255, 255, 255))
    d = ImageDraw.Draw(im)
    wall_c = (255, 255, 255) if dark else (0, 0, 0)
    furn_c = (0, 255, 255) if dark else (60, 60, 60)
    dim_c = (0, 255, 0) if dark else (0, 0, 0)
    hatch_c = (255, 0, 0) if dark else (120, 120, 120)
    lw = max(1, round(px_per_mm * 12))
    thin = max(1, lw // 2)

    def P(x, y):
        return ((x + EXT + MARGIN) * px_per_mm, (y + EXT + MARGIN) * px_per_mm)

    def line(x0, y0, x1, y1, c, w=lw):
        d.line([P(x0, y0), P(x1, y1)], fill=c, width=w)

    def rect(x0, y0, x1, y1, c):
        d.rectangle([P(x0, y0), P(x1, y1)], outline=c, width=lw)

    def hwall(y_in, x0, x1, t, outward):
        y_out = y_in + t * outward
        if filled:
            d.rectangle([P(x0, min(y_in, y_out)), P(x1, max(y_in, y_out))], fill=wall_c)
            return
        line(x0, y_in, x1, y_in, wall_c); line(x0, y_out, x1, y_out, wall_c)
        for x in range(int(x0), int(x1), 150):
            line(x, min(y_in, y_out), min(x + t, x1), max(y_in, y_out), hatch_c, thin)

    def vwall(x_in, y0, y1, t, outward):
        x_out = x_in + t * outward
        if filled:
            d.rectangle([P(min(x_in, x_out), y0), P(max(x_in, x_out), y1)], fill=wall_c)
            return
        line(x_in, y0, x_in, y1, wall_c); line(x_out, y0, x_out, y1, wall_c)
        for y in range(int(y0), int(y1), 150):
            line(min(x_in, x_out), y, max(x_in, x_out), min(y + t, y1), hatch_c, thin)

    # Outer walls; the top one has two windows (jambs and three glazing lines), the bottom one the entrance.
    xs = [-EXT, *[v for w_ in WINDOWS for v in w_], W + EXT]
    for a, b in zip(xs[::2], xs[1::2]):
        hwall(0, a, b, EXT, -1)
    for a, b in WINDOWS:
        for f in (0.2, 0.5, 0.8):
            line(a, -EXT * f, b, -EXT * f, wall_c, thin)
        line(a, 0, a, -EXT, wall_c); line(b, 0, b, -EXT, wall_c)
    (e0, e1), (p0, p1) = DOORS
    hwall(D, -EXT, e0, EXT, 1); hwall(D, e1, W + EXT, EXT, 1)
    line(e0, D, e0, D + EXT, wall_c); line(e1, D, e1, D + EXT, wall_c)
    d.arc([P(e0 - (e1 - e0), D - (e1 - e0)), P(e0 + (e1 - e0), D + (e1 - e0))], 270, 360, fill=furn_c, width=thin)
    line(e0, D, e0, D - (e1 - e0), furn_c, thin)
    vwall(0, -EXT, D + EXT, EXT, -1); vwall(W, -EXT, D + EXT, EXT, 1)
    # Partition with its door.
    x0 = PARTITION_X
    for a, b in ((0, p0), (p1, D)):
        if filled:
            vwall(x0, a, b, PART, 1)
            continue
        line(x0, a, x0, b, wall_c); line(x0 + PART, a, x0 + PART, b, wall_c)
    line(x0, p0, x0 + PART, p0, wall_c); line(x0, p1, x0 + PART, p1, wall_c)
    r = p1 - p0
    d.arc([P(x0 + PART - r, p0 - r), P(x0 + PART + r, p0 + r)], 0, 90, fill=furn_c, width=thin)
    line(x0 + PART, p0, x0 + PART + r, p0, furn_c, thin)
    # Furniture.
    mx = x0 + PART + (W - x0 - PART) / 2
    rect(mx - 1800, D / 2 - 600, mx + 1800, D / 2 + 600, furn_c)
    for i in range(5):
        cx = mx - 1400 + i * 700
        rect(cx - 250, D / 2 - 1250, cx + 250, D / 2 - 700, furn_c)
        rect(cx - 250, D / 2 + 700, cx + 250, D / 2 + 1250, furn_c)
    for row in range(2):
        for col in range(3):
            dx, dy = 1700 + col * 1600, 2200 + row * 2200
            rect(dx, dy, dx + 1400, dy + 700, furn_c)
            rect(dx + 450, dy + 750, dx + 950, dy + 1250, furn_c)
    rect(50, 3000, 900, 5400, furn_c); rect(50, 3000, 250, 5400, furn_c)        # sofa and its back
    rect(4000, D - 600, 6500, D - 20, furn_c); line(4000, D - 300, 6500, D - 300, furn_c)
    # Chained dimensions (mm) above, overall depth on the left; room names.
    try:
        font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', max(10, int(250 * px_per_mm)))
    except OSError:
        font = ImageFont.load_default()
    yd = -EXT - 800
    stops = [0, x0, x0 + PART, W]
    line(0, yd, W, yd, dim_c, thin)
    for x in stops:
        line(x, yd - 150, x, -EXT - 100, dim_c, thin)
        line(x - 80, yd + 80, x + 80, yd - 80, dim_c, lw)
    for a, b in zip(stops, stops[1:]):
        d.text(P((a + b) / 2, yd - 120), str(b - a), fill=dim_c, font=font, anchor='mb')
    xd = -EXT - 800
    line(xd, 0, xd, D, dim_c, thin)
    for y in (0, D):
        line(xd - 150, y, -EXT - 100, y, dim_c, thin)
        line(xd - 80, y + 80, xd + 80, y - 80, dim_c, lw)
    d.text(P(xd - 150, D / 2), str(D), fill=dim_c, font=font, anchor='rm')
    d.text(P(3500, 1200), 'OPEN OFFICE', fill=dim_c, font=font, anchor='mm')
    d.text(P(mx, 1200), 'MEETING ROOM', fill=dim_c, font=font, anchor='mm')
    if jpeg:
        im.save(path, quality=jpeg)
    else:
        im.save(path)
    return im.size
