"""Shared helpers for the build123d models: steel sections, assembly checks,
preview renders, STEP/GLB export and dimensioned 2D drawings (SVG + DXF)."""
from __future__ import annotations

import itertools
from collections import defaultdict
from pathlib import Path

import numpy as np
from build123d import (
    Box, Color, ColorIndex, Compound, Cylinder, Draft, ExportDXF, ExportSVG, ExtensionLine,
    LineType, Location, Plane, Polygon, Pos, Rot, Text, Unit, extrude,
    export_gltf, export_step,
)

# ---------------------------------------------------------------- materials
MATERIALS = {
    "oak": (0.84, 0.68, 0.47),
    "laminate": (0.84, 0.85, 0.84),
    "steel_light": (0.74, 0.75, 0.76),
    "graphite": (0.34, 0.35, 0.37),
    "dark": (0.18, 0.18, 0.19),
    "zinc": (0.80, 0.82, 0.84),
    "glass_clear": (0.72, 0.86, 0.90),
    "glass_frosted": (0.88, 0.92, 0.94),
    "aluminium": (0.78, 0.79, 0.81),
    "rubber": (0.13, 0.13, 0.14),
}


def rgb(material) -> tuple:
    """A part's colour: a MATERIALS key or an (r, g, b) tuple in 0-1."""
    return tuple(material) if isinstance(material, (tuple, list)) else MATERIALS[material]


class Part:
    """A named, coloured solid in the assembly."""

    def __init__(self, name: str, shape, material: str):
        self.name, self.shape, self.material = name, shape, material


# ---------------------------------------------------------------- sections
def rhs_x(length, w, h, t):
    """Rectangular hollow section along X (width w in Y, height h in Z), centred."""
    return Box(length, w, h) - Box(length + 2, w - 2 * t, h - 2 * t)


def rhs_y(length, w, h, t):
    """Rectangular hollow section along Y (width w in X, height h in Z), centred."""
    return Box(w, length, h) - Box(w - 2 * t, length + 2, h - 2 * t)


def rhs_z(wx, wy, length, t):
    """Rectangular hollow section along Z, bottom at z=0."""
    outer = Pos(0, 0, length / 2) * Box(wx, wy, length)
    return outer - Pos(0, 0, length / 2) * Box(wx - 2 * t, wy - 2 * t, length + 2)


def gusset(pts_xz, t):
    """Flat plate in the XZ plane from (x, z) points, thickness t centred on y=0."""
    return extrude(Plane.XZ * Polygon(*pts_xz, align=None), amount=t / 2, both=True)


def hex_head(across_flats, height, axis="z"):
    """Hex bolt head; base at origin, pointing +axis."""
    r = across_flats / np.sqrt(3)
    head = extrude(Polygon(*[(r * np.cos(a), r * np.sin(a)) for a in np.radians(range(0, 360, 60))], align=None), amount=height)
    if axis == "y":
        return Rot(-90, 0, 0) * head
    if axis == "-y":
        return Rot(90, 0, 0) * head
    if axis == "x":
        return Rot(0, 90, 0) * head
    if axis == "-x":
        return Rot(0, -90, 0) * head
    return head


def hole_z(d, depth=200):
    return Cylinder(d / 2, depth)


# ---------------------------------------------------------------- checks
def check_assembly(parts: list[Part], tol=0.01):
    """Validity, pairwise interference and contact-graph connectivity."""
    report = {"invalid": [], "overlaps": [], "components": 0, "contacts": 0}
    for p in parts:
        if not p.shape.is_valid:
            report["invalid"].append(p.name)
    boxes = [p.shape.bounding_box() for p in parts]
    adj = defaultdict(set)
    for (i, a), (j, b) in itertools.combinations(enumerate(parts), 2):
        ba, bb = boxes[i], boxes[j]
        if (ba.min.X > bb.max.X + tol or bb.min.X > ba.max.X + tol or
                ba.min.Y > bb.max.Y + tol or bb.min.Y > ba.max.Y + tol or
                ba.min.Z > bb.max.Z + tol or bb.min.Z > ba.max.Z + tol):
            continue
        if a.shape.distance_to(b.shape) <= tol:
            adj[i].add(j)
            adj[j].add(i)
            report["contacts"] += 1
            common = a.shape & b.shape
            vol = sum(s.volume for s in common.solids()) if common else 0.0
            if vol > 1.0:  # mm^3
                report["overlaps"].append((a.name, b.name, round(vol, 1)))
    seen, comps = set(), 0
    for start in range(len(parts)):
        if start in seen:
            continue
        comps += 1
        stack = [start]
        seen.add(start)
        while stack:
            n = stack.pop()
            for m in adj[n] - seen:
                seen.add(m)
                stack.append(m)
    report["components"] = comps
    report["floating"] = [parts[i].name for i in range(len(parts)) if not adj[i]]
    return report


# ---------------------------------------------------------------- export
def assembly(parts: list[Part], label: str) -> Compound:
    children = []
    for p in parts:
        s = p.shape
        s.label = p.name
        s.color = Color(*rgb(p.material))
        children.append(s)
    return Compound(children=children, label=label)


def export_all(parts: list[Part], label: str, out: Path):
    comp = assembly(parts, label)
    export_step(comp, out / f"{label}.step")
    export_gltf(comp, out / f"{label}.glb", binary=True, linear_deflection=0.5, angular_deflection=0.3)
    return comp


# ---------------------------------------------------------------- preview render
def _camera(view):
    cams = {"iso": ((1.0, -1.8, 1.0), (0, 0, 1)), "front": ((0, -1, 0), (0, 0, 1)),
            "right": ((1, 0, 0), (0, 0, 1)), "top": ((0, 0, 1), (0, 1, 0))}
    c, hint = cams[view]
    c = np.array(c, float) / np.linalg.norm(c)
    f = -c
    r = np.cross(f, hint)
    r /= np.linalg.norm(r)
    u = np.cross(r, f)
    return c, f, r, u


def _subdivide(tri, max_edge):
    out = [tri]
    done = []
    while out:
        t = out.pop()
        e = [np.linalg.norm(t[1] - t[0]), np.linalg.norm(t[2] - t[1]), np.linalg.norm(t[0] - t[2])]
        k = int(np.argmax(e))
        if e[k] <= max_edge:
            done.append(t)
            continue
        a, b, c = t[k], t[(k + 1) % 3], t[(k + 2) % 3]
        m = (a + b) / 2
        out += [np.array([a, m, c]), np.array([m, b, c])]
    return done


def render(parts: list[Part], path: Path, view="iso", size=1400, title=None):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.collections import PolyCollection

    c, f, r, u = _camera(view)
    light = np.array([-0.35, -0.75, 1.0])
    light /= np.linalg.norm(light)
    polys, cols, depth = [], [], []
    span = max(max(p.shape.bounding_box().size) for p in parts)
    for p in parts:
        verts, tris = p.shape.tessellate(0.5, 0.3)
        V = np.array([[v.X, v.Y, v.Z] for v in verts])
        base = np.array(rgb(p.material))
        for t in tris:
            for tri in _subdivide(V[list(t)], span / 40):
                n = np.cross(tri[1] - tri[0], tri[2] - tri[0])
                nn = np.linalg.norm(n)
                if nn < 1e-9:
                    continue
                n /= nn
                if n @ c < -1e-6:   # back-face cull (camera at +c)
                    continue
                shade = 0.42 + 0.58 * abs(n @ light)
                polys.append(np.c_[tri @ r, tri @ u])
                cols.append(np.clip(base * shade, 0, 1))
                depth.append((tri.mean(axis=0) @ f))
    order = np.argsort(depth)[::-1]
    fig = plt.figure(figsize=(size / 100, size / 100), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    fig.patch.set_facecolor("#f4f5f7")
    ax.set_facecolor("#f4f5f7")
    pc = PolyCollection([polys[i] for i in order], facecolors=[cols[i] for i in order],
                        edgecolors=[cols[i] for i in order], linewidths=0.3)
    ax.add_collection(pc)
    allp = np.vstack(polys)
    lo, hi = allp.min(axis=0), allp.max(axis=0)
    pad = 0.06 * (hi - lo).max()
    cx, cy = (lo + hi) / 2
    half = (hi - lo).max() / 2 + pad
    ax.set_xlim(cx - half, cx + half)
    ax.set_ylim(cy - half, cy + half)
    ax.set_aspect("equal")
    ax.axis("off")
    if title:
        ax.text(0.02, 0.97, title, transform=ax.transAxes, fontsize=14, color="#333", va="top")
    fig.savefig(path, facecolor=fig.get_facecolor())
    plt.close(fig)


# ---------------------------------------------------------------- 2D drawing
def _view_edges(comp, view):
    c, f, r, u = _camera(view)
    bb = comp.bounding_box()
    centre = np.array([bb.center().X, bb.center().Y, bb.center().Z])
    origin = centre + c * 50000
    vis, hid = comp.project_to_viewport(tuple(origin), tuple(u), tuple(centre))
    return vis, hid, centre, r, u


def drawing(comp, out_base: Path, title: str, dims, notes: list[str], gap=400):
    """First-angle 3-view drawing + iso, with dimensions.
    dims: list of (view, p1_model, p2_model, offset, label|None)."""
    views = {}
    for v in ("front", "right", "top", "iso"):
        vis, hid, centre, r, u = _view_edges(comp, v)
        allpts = [p for e in vis for p in (e.start_point(), e.end_point())]
        xs = [p.X for p in allpts]
        ys = [p.Y for p in allpts]
        views[v] = dict(vis=vis, hid=hid, centre=centre, r=r, u=u,
                        bbox=(min(xs), min(ys), max(xs), max(ys)))

    def w(v):
        b = views[v]["bbox"]
        return b[2] - b[0], b[3] - b[1]

    fw, fh = w("front")
    rw, rh = w("right")
    tw, th = w("top")
    # first-angle: right-side view to the LEFT of front, plan BELOW front
    place = {"front": (0, 0), "right": (-(fw / 2 + gap + rw / 2), 0),
             "top": (0, -(fh / 2 + gap + th / 2)), "iso": (fw / 2 + gap + w("iso")[0] / 2, -(fh / 2 + gap + th / 2))}
    draft = Draft(font_size=max(fw, fh) / 45, arrow_length=max(fw, fh) / 80, line_width=1.5, decimal_precision=0, display_units=False)

    def to_sheet(v, p):
        vv = views[v]
        b = vv["bbox"]
        q = np.array(p, float) - vv["centre"]
        x, y = q @ vv["r"], q @ vv["u"]
        ox, oy = place[v]
        return (x - (b[0] + b[2]) / 2 + ox, y - (b[1] + b[3]) / 2 + oy, 0)

    def moved(v, edges):
        b = views[v]["bbox"]
        ox, oy = place[v]
        loc = Location((ox - (b[0] + b[2]) / 2, oy - (b[1] + b[3]) / 2, 0))
        return [e.moved(loc) for e in edges]

    shapes = {"visible": [], "hidden": [], "dims": [], "text": []}
    for v in views:
        shapes["visible"] += moved(v, views[v]["vis"])
        if v != "iso":
            shapes["hidden"] += moved(v, views[v]["hid"])
        b = views[v]["bbox"]
        ox, oy = place[v]
        label = {"front": "FRONT VIEW", "right": "SIDE VIEW (from right)", "top": "TOP VIEW", "iso": "ISOMETRIC"}[v]
        # Clear the furthest dimension line of this view so the label never sits on a dimension.
        dim_clear = max([abs(d[3]) for d in dims if d[0] == v], default=0) + draft.font_size * 2.5
        drop = max(draft.font_size * 4, dim_clear)
        shapes["text"].append(Pos(ox, oy - (b[3] - b[1]) / 2 - drop) * Text(label, draft.font_size * 1.3))
    for v, p1, p2, off, lab in dims:
        a, b2 = to_sheet(v, p1), to_sheet(v, p2)
        shapes["dims"].append(ExtensionLine(border=[a, b2], offset=off, draft=draft, label=lab))
    # notes / title block
    x0 = place["right"][0] - rw / 2
    y0 = place["top"][1] - th / 2 - draft.font_size * 9
    lines = [title, "Units: mm   |   First-angle projection   |   Model: build123d (Apache-2.0)"] + notes
    for i, ln in enumerate(lines):
        size = draft.font_size * (1.8 if i == 0 else 1.0)
        shapes["text"].append(Pos(x0, y0 - i * draft.font_size * 2.2) * Text(ln, size, align=None))

    svg = ExportSVG(margin=40, line_weight=0.5)
    svg.add_layer("visible", line_color="#141414", line_weight=0.35)
    svg.add_layer("hidden", line_color="#969696", line_type=LineType.HIDDEN, line_weight=0.18)
    svg.add_layer("dims", line_color="#c81e1e", fill_color="#c81e1e", line_weight=0.18)
    svg.add_layer("text", line_color="#141414", fill_color="#141414", line_weight=0.1)
    dxf = ExportDXF(unit=Unit.MM)
    dxf.add_layer("visible", color=ColorIndex.BLACK, line_weight=0.35)
    dxf.add_layer("hidden", color=ColorIndex.GRAY, line_type=LineType.HIDDEN, line_weight=0.18)
    dxf.add_layer("dims", color=ColorIndex.RED, line_weight=0.18)
    dxf.add_layer("text", color=ColorIndex.BLACK, line_weight=0.13)
    for kind, exporter in (("svg", svg), ("dxf", dxf)):
        for layer, items in shapes.items():
            exporter.add_shape(items, layer=layer)
        exporter.write(f"{out_base}.{kind}")
    _drawing_png(shapes, f"{out_base}.png")


def _drawing_png(shapes, path):
    """Rasterise the drawing layers to a PNG sheet (for quick review/sharing)."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.collections import LineCollection

    style = {"visible": ("#141414", 0.7, "solid"), "hidden": ("#a0a0a0", 0.4, (0, (4, 3))),
             "dims": ("#c81e1e", 0.5, "solid"), "text": ("#141414", 0.35, "solid")}
    segs = {k: [] for k in style}
    for layer, items in shapes.items():
        for item in items:
            for e in item.edges():
                n = 2 if e.geom_type.name == "LINE" else 24
                pts = [e.position_at(t) for t in np.linspace(0, 1, n)]
                segs[layer].append([(p.X, p.Y) for p in pts])
    allpts = np.array([p for s in segs.values() for seg in s for p in seg])
    lo, hi = allpts.min(axis=0), allpts.max(axis=0)
    wpx = 2400
    hpx = int(wpx * (hi[1] - lo[1]) / (hi[0] - lo[0]))
    fig = plt.figure(figsize=(wpx / 100, hpx / 100), dpi=100)
    ax = fig.add_axes([0.02, 0.02, 0.96, 0.96])
    for layer, (col, lw, ls) in style.items():
        ax.add_collection(LineCollection(segs[layer], colors=col, linewidths=lw, linestyles=ls))
    ax.set_xlim(lo[0], hi[0])
    ax.set_ylim(lo[1], hi[1])
    ax.set_aspect("equal")
    ax.axis("off")
    fig.savefig(path, facecolor="white")
    plt.close(fig)
