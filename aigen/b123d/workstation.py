"""Parametric industrial workstation: steel leg frame with a rectangular top
(410i-style frame, rev B geometry), plus optional standard fixtures:
rear glass screen, under-top drawers, lower shelf, monitor arms, castors.

`WorkstationSpec` is the contract between the chatbot and the CAD code: every
field must be set and valid before `build()` is called.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from build123d import Axis, Box, Cylinder, Polygon, Pos, Rot, extrude, fillet

from cadkit import (Part, check_assembly, drawing, export_all, gusset, hex_head,
                    rhs_x, rhs_y, rhs_z)
from colors import describe, normalize, to_rgb

TopMaterial = Literal["laminate", "oak", "beech", "walnut", "stainless_steel", "esd_laminate"]
GlassScreen = Literal["none", "rear"]
GlassFinish = Literal["clear", "frosted", "tinted"]
Drawers = Literal["none", "left", "right", "centre", "left_and_right"]
LowerShelf = Literal["none", "yes"]
Pedestal = Literal["none", "left", "right", "left_and_right"]
MonitorArms = Literal["none", "single", "dual"]
Feet = Literal["floor_plates", "castors"]

# Colours of the non-laminate top materials (laminate takes a chosen colour).
TOP_MATERIALS = {
    "oak": (0.84, 0.68, 0.47),
    "beech": (0.87, 0.74, 0.56),
    "walnut": (0.42, 0.29, 0.20),
    "stainless_steel": (0.76, 0.77, 0.78),
    "esd_laminate": (0.60, 0.68, 0.74),
}

# Fixed engineering choices (not asked in chat).
FR, FR_T = 40, 2          # top frame SHS 40x40x2
RA, RB, RT = 60, 40, 3    # legs / beams RHS 60x40x3
BP_T = 8                  # base / end plate thickness
LOW_Z = 200               # underside of lower stretchers / lower rear beam
CASTOR_H = 110            # floor to underside of the leg plate with castors
SHELF_T = 20              # lower shelf thickness
PED_CLEAR = 15            # floor clearance under a pedestal (levelling glides)
KNEE_MIN = 500            # clear knee space left between pedestals / leg frames
POLE_H = 450              # monitor pole height


@dataclass(frozen=True)
class WorkstationSpec:
    width_mm: float = 1800
    depth_mm: float = 750
    work_surface_height_mm: float = 915
    top_thickness_mm: float = 25
    top_material: TopMaterial = "laminate"
    top_color: str | None = "light grey"      # laminate colour; only with top_material == "laminate"
    frame_color: str = "graphite"             # powder-coat colour: RAL code, hex or name
    # fixtures
    glass_screen: GlassScreen = "none"
    glass_height_mm: float | None = None      # top of glass above the work surface
    glass_width_mm: float | None = None
    glass_thickness_mm: float | None = None
    glass_finish: GlassFinish | None = None
    glass_color: str | None = None            # only with glass_finish == "tinted"
    drawers: Drawers = "none"
    drawer_width_mm: float | None = None
    drawer_height_mm: float | None = None
    lower_shelf: LowerShelf = "none"
    monitor_arms: MonitorArms = "none"
    feet: Feet = "floor_plates"
    pedestal: Pedestal = "none"               # floor-standing drawer pedestal(s) under the top
    pedestal_width_mm: float | None = None
    pedestal_drawers: int | None = None
    # optional per-part finishes (None = the default noted)
    drawer_color: str | None = None           # default: frame colour
    shelf_material: TopMaterial | None = None # default: same as the top
    shelf_color: str | None = None            # laminate shelf colour; default: top colour
    monitor_arm_color: str | None = None      # default: aluminium
    pedestal_color: str | None = None         # default: frame colour


# Allowed ranges, shared with the chat layer so the model and the CAD agree.
LIMITS = {
    "width_mm": (1000, 2400),
    "depth_mm": (600, 1000),
    "work_surface_height_mm": (700, 1100),
    "top_thickness_mm": (18, 40),
    "glass_height_mm": (100, 800),
    "glass_width_mm": (300, 2400),
    "glass_thickness_mm": (6, 12),
    "drawer_width_mm": (300, 600),
    "drawer_height_mm": (100, 250),
    "pedestal_width_mm": (300, 600),
    "pedestal_drawers": (2, 5),
}
INTEGER_FIELDS = {"pedestal_drawers"}

# Fixture fields that become required when their fixture is chosen.
DEPENDENT = {
    "top_material": ({"laminate"}, ["top_color"]),
    "glass_screen": ({"rear"}, ["glass_height_mm", "glass_width_mm", "glass_thickness_mm", "glass_finish"]),
    "glass_finish": ({"tinted"}, ["glass_color"]),
    "drawers": ({"left", "right", "centre", "left_and_right"}, ["drawer_width_mm", "drawer_height_mm"]),
    "pedestal": ({"left", "right", "left_and_right"}, ["pedestal_width_mm", "pedestal_drawers"]),
}
# Optional finishes that apply only when their fixture is present (never required).
OPTIONAL = {
    "drawers": ({"left", "right", "centre", "left_and_right"}, ["drawer_color"]),
    "lower_shelf": ({"yes"}, ["shelf_material", "shelf_color"]),
    "monitor_arms": ({"single", "dual"}, ["monitor_arm_color"]),
    "pedestal": ({"left", "right", "left_and_right"}, ["pedestal_color"]),
}
COLOR_FIELDS = ["top_color", "frame_color", "glass_color", "drawer_color", "shelf_color", "monitor_arm_color",
                "pedestal_color"]
MATERIAL_FIELDS = ["top_material", "shelf_material"]


def drawer_limits(width_mm: float, work_surface_height_mm: float, top_thickness_mm: float, drawers: str):
    """Largest drawer width and height that fit this frame."""
    leg_h = work_surface_height_mm - top_thickness_mm - FR
    x_in = (width_mm / 2 - 60) - RB / 2 - 60          # clear of the leg frames
    max_w = x_in - 20 if drawers == "left_and_right" else 2 * x_in
    max_h = (leg_h - RA) - (LOW_Z + RA + SHELF_T + 60)  # clear of the lower shelf
    return max_w, max_h


def _x_spans(width_mm, drawers, drawer_w, pedestal, pedestal_w):
    """x intervals taken by under-top drawers and by pedestals."""
    lx = width_mm / 2 - 60
    x_in, p_in = lx - RB / 2 - 60, lx - RB / 2 - 25   # pedestal clears the leg base gussets
    dr = {"left": [(-x_in, -x_in + drawer_w)], "right": [(x_in - drawer_w, x_in)],
          "centre": [(-drawer_w / 2, drawer_w / 2)],
          "left_and_right": [(-x_in, -x_in + drawer_w), (x_in - drawer_w, x_in)]}.get(drawers, [])
    pd = {"left": [(-p_in, -p_in + pedestal_w)], "right": [(p_in - pedestal_w, p_in)],
          "left_and_right": [(-p_in, -p_in + pedestal_w), (p_in - pedestal_w, p_in)]}.get(pedestal, [])
    return dr, pd, 2 * p_in


def validate(s: WorkstationSpec) -> list[str]:
    """Return a list of human-readable problems; empty means buildable."""
    errs = []
    for f, (lo, hi) in LIMITS.items():
        v = getattr(s, f)
        if v is None:
            continue
        unit = " mm" if f.endswith("_mm") else ""
        if not lo <= v <= hi:
            errs.append(f"{f}={v:g} is outside {lo}-{hi}{unit}")
        elif f in INTEGER_FIELDS and v != int(v):
            errs.append(f"{f}={v:g} must be a whole number")
    for f in MATERIAL_FIELDS:
        v = getattr(s, f)
        if v is not None and v != "laminate" and v not in TOP_MATERIALS:
            errs.append(f"{f} must be laminate or one of {list(TOP_MATERIALS)}")
    for f in COLOR_FIELDS:
        v = getattr(s, f)
        if v is not None and normalize(v) is None:
            errs.append(f"{f}={v!r} is not a known colour (use a RAL code, a hex code or a listed name)")
    if s.work_surface_height_mm - s.top_thickness_mm - FR < LOW_Z + RA + 300:
        errs.append("work surface too low for the leg frame")
    for sel, (on, deps) in DEPENDENT.items():
        if getattr(s, sel) in on:
            errs += [f"{d} is required when {sel}={getattr(s, sel)}" for d in deps if getattr(s, d) is None]
    if s.glass_screen == "rear" and s.glass_width_mm and s.glass_width_mm > s.width_mm:
        errs.append(f"glass_width_mm={s.glass_width_mm:g} is wider than the table ({s.width_mm:g})")
    if s.drawers != "none" and s.drawer_width_mm and s.drawer_height_mm:
        max_w, max_h = drawer_limits(s.width_mm, s.work_surface_height_mm, s.top_thickness_mm, s.drawers)
        if s.drawer_width_mm > max_w:
            errs.append(f"drawer_width_mm={s.drawer_width_mm:g} does not fit: at most {max_w:g} mm for "
                        f"drawers={s.drawers} on a {s.width_mm:g} wide table")
        if s.drawer_height_mm > max_h:
            errs.append(f"drawer_height_mm={s.drawer_height_mm:g} does not fit: at most {max_h:g} mm "
                        f"at this work surface height")
    if s.pedestal != "none" and s.pedestal_width_mm:
        if s.lower_shelf == "yes":
            errs.append("a floor-standing pedestal and a lower shelf use the same space: choose one of them")
        dr, pd, inner = _x_spans(s.width_mm, s.drawers, s.drawer_width_mm or 0, s.pedestal, s.pedestal_width_mm)
        knee = inner - sum(b - a for a, b in pd)
        if knee < KNEE_MIN:
            most = (inner - KNEE_MIN) / len(pd)
            lo = LIMITS["pedestal_width_mm"][0]
            if most < lo:
                need = s.width_mm + (lo * len(pd) - (inner - KNEE_MIN))
                errs.append(f"a {s.width_mm:g} wide table is too narrow for pedestal={s.pedestal} with {KNEE_MIN} mm "
                            f"knee space: it needs a table at least {need:g} wide"
                            + (", or a single pedestal" if len(pd) > 1 else ""))
            else:
                errs.append(f"pedestal_width_mm={s.pedestal_width_mm:g} leaves too little knee space "
                            f"(at least {KNEE_MIN} needed): at most {most:g} mm for pedestal={s.pedestal} "
                            f"on a {s.width_mm:g} wide table")
        if any(a1 < b2 - 10 and a2 < b1 - 10 for a1, b1 in dr for a2, b2 in pd):
            errs.append(f"the under-top drawers ({s.drawers}) clash with the pedestal ({s.pedestal}): "
                        "put them on different sides")
    return errs


def cyl_x(r, h):
    return Rot(0, 90, 0) * Cylinder(r, h)


def build(s: WorkstationSpec) -> list[Part]:
    errs = validate(s)
    if errs:
        raise ValueError("; ".join(errs))
    W, D, TOP_T = s.width_mm, s.depth_mm, s.top_thickness_mm
    top_mat = to_rgb(s.top_color) if s.top_material == "laminate" else TOP_MATERIALS[s.top_material]
    steel = to_rgb(s.frame_color)

    LEG_H = s.work_surface_height_mm - TOP_T - FR
    Z_FR, Z_TOP = LEG_H, LEG_H + FR
    Z_SURF = s.work_surface_height_mm
    LX, LY = W / 2 - 60, D / 2 - 50          # leg centres
    FY, FX = D / 2 - 40, W / 2 - 40          # frame rail centres
    BY = 150                                 # upper beam y offset
    BX = LX - RB / 2 - BP_T                  # beam half length
    ZB, ZL = LEG_H - RA / 2, LOW_Z + RA / 2  # upper / lower member centre z
    Z0 = CASTOR_H if s.feet == "castors" else 0   # underside of the leg plates

    parts: list[Part] = []
    add = lambda name, shape, mat: parts.append(Part(name, shape, mat))

    # ---------------- top assembly
    top = Pos(0, 0, Z_TOP + TOP_T / 2) * Box(W, D, TOP_T)
    add("top_panel", fillet(top.edges().filter_by(Axis.Z), 5), top_mat)
    zr = Z_FR + FR / 2
    rail_x = rhs_x(2 * FX + FR, FR, FR, FR_T)
    n_holes = max(3, int(W // 300) - 1)
    pitch = (2 * FX - 200) / (n_holes - 1)
    for i in range(n_holes):
        rail_x -= Pos(-FX + 100 + i * pitch, 0, FR / 2 - 2) * Cylinder(3, 10)
    add("top_frame_front", Pos(0, -FY, zr) * rail_x, steel)
    add("top_frame_rear", Pos(0, FY, zr) * rail_x, steel)
    rail_y = rhs_y(2 * (FY - FR / 2), FR, FR, FR_T)
    for y in (-(D / 2 - 175), 0, D / 2 - 175):
        rail_y -= Pos(0, y, FR / 2 - 2) * Cylinder(3, 10)
    cross_x = round(W / 4)
    for name, x in (("side_left", -FX), ("side_right", FX), ("cross_left", -cross_x), ("cross_right", cross_x)):
        add(f"top_frame_{name}", Pos(x, 0, zr) * rail_y, steel)
    cb = Pos(0, 0, -4) * extrude(Polygon((0, 0), (0, 80), (-80, 0), align=None), amount=4)
    cb -= Pos(-27, 27, -2) * Cylinder(3, 20)
    cx, cy = FX - FR / 2, FY - FR / 2
    for i, (x, y, rz) in enumerate([(cx, -cy, 0), (cx, cy, 90), (-cx, cy, 180), (-cx, -cy, 270)], 1):
        add(f"top_corner_bracket_{i}", Pos(x, y, Z_TOP) * Rot(0, 0, rz) * cb, steel)

    # ---------------- end leg frames
    lp = [(-LX, -LY), (-LX, LY), (LX, -LY), (LX, LY)]
    up = rhs_z(RB, RA, LEG_H - BP_T - Z0, RT)
    plate = Pos(0, 0, BP_T / 2) * Box(80, 100, BP_T)
    for dx in (-28, 28):
        for dy in (-40, 40):
            plate -= Pos(dx, dy, BP_T / 2) * Cylinder(5, 20)
    for i, (x, y) in enumerate(lp, 1):
        add(f"leg_upright_{i}", Pos(x, y, Z0 + BP_T) * up, steel)
        add(f"leg_base_plate_{i}", Pos(x, y, Z0) * plate, steel)
    rail = rhs_y(2 * (LY - RA / 2), RB, RA, RT)
    for side, x in (("left", -LX), ("right", LX)):
        add(f"leg_top_rail_{side}", Pos(x, 0, ZB) * rail, steel)
        add(f"leg_lower_stretcher_{side}", Pos(x, 0, ZL) * rail, steel)
    lg1 = gusset([(0, 0), (20, 0), (0, 60)], 6)
    go, gi = LX + RB / 2, LX - RB / 2
    base_g = [(go, LY, 0), (go, -LY, 0), (-go, LY, 180), (-go, -LY, 180),
              (gi, LY, 180), (gi, -LY, 180), (-gi, LY, 0), (-gi, -LY, 0)]
    for i, (x, y, rz) in enumerate(base_g, 1):
        add(f"leg_base_gusset_{i}", Pos(x, y, Z0 + BP_T) * Rot(0, 0, rz) * lg1, steel)
    ry = LY - RA / 2
    lg2 = gusset([(0, 0), (80, 0), (0, -80)], 6)
    lg3 = gusset([(0, 0), (60, 0), (0, 60)], 6)
    for i, (x, y, rz) in enumerate([(LX, ry, -90), (-LX, ry, -90), (LX, -ry, 90), (-LX, -ry, 90)], 1):
        add(f"leg_top_gusset_{i}", Pos(x, y, LEG_H - RA) * Rot(0, 0, rz) * lg2, steel)
        add(f"leg_stretcher_gusset_{i}", Pos(x, y, LOW_Z + RA) * Rot(0, 0, rz) * lg3, steel)

    # ---------------- beams
    beam = rhs_x(2 * BX, RB, RA, RT)
    add("upper_beam_front", Pos(0, -BY, ZB) * beam, steel)
    add("upper_beam_rear", Pos(0, BY, ZB) * beam, steel)
    add("lower_rear_beam", Pos(0, LY, ZL) * beam, steel)
    ep = Box(BP_T, 100, RA)
    for dy in (-35, 35):
        ep -= Pos(0, dy, 0) * cyl_x(5, 20)
    ends = [(-1, -BY, ZB), (-1, BY, ZB), (1, -BY, ZB), (1, BY, ZB), (-1, LY, ZL), (1, LY, ZL)]
    for i, (sg, y, z) in enumerate(ends, 1):
        add(f"beam_end_plate_{i}", Pos(sg * (BX + BP_T / 2), y, z) * ep, steel)

    # ---------------- fasteners (zinc-plated)
    k = 0
    for (x, y) in lp:
        for dx in (-28, 28):
            for dy in (-40, 40):
                k += 1
                add(f"leg_plate_bolt_M10_{k}", Pos(x + dx, y + dy, Z0 + BP_T) * hex_head(17, 6), "zinc")
    k = 0
    for (sg, y, z) in ends:
        for dy in (-35, 35):
            k += 1
            add(f"beam_bolt_M10_{k}", Pos(sg * BX, y + dy, z) * hex_head(17, 6, "-x" if sg > 0 else "x"), "zinc")

    # ================= fixtures =================
    # ---------------- castors (swivel castor under each leg plate)
    if s.feet == "castors":
        WR, WW = 40, 32                       # wheel radius, width
        cheek = Box(6, 60, Z0 - 25)
        fork_top = Box(WW, 60, 12)
        for i, (x, y) in enumerate(lp, 1):
            add(f"castor_wheel_{i}", Pos(x, y, WR) * cyl_x(WR, WW), "rubber")
            for sgn in (-1, 1):
                add(f"castor_cheek_{i}_{'a' if sgn < 0 else 'b'}",
                    Pos(x + sgn * (WW / 2 + 3), y, 25 + (Z0 - 25) / 2) * cheek, "zinc")
            add(f"castor_swivel_{i}", Pos(x, y, Z0 - 6) * fork_top, "zinc")

    # ---------------- lower shelf (rests on the side stretchers, between the uprights)
    if s.lower_shelf == "yes":
        sm = s.shelf_material or s.top_material
        if sm == "laminate":
            shelf_rgb = to_rgb(s.shelf_color or (s.top_color if s.top_material == "laminate" else "light grey"))
        else:
            shelf_rgb = TOP_MATERIALS[sm]
        add("lower_shelf", Pos(0, 0, LOW_Z + RA + SHELF_T / 2) * Box(2 * (LX - 4), 2 * (LY - RA / 2), SHELF_T), shelf_rgb)

    # ---------------- drawers (sheet-steel housing hung from the two upper beams)
    if s.drawers != "none":
        dw, dh, t = s.drawer_width_mm, s.drawer_height_mm, 1.5
        drawer_rgb = to_rgb(s.drawer_color) if s.drawer_color else steel
        x_in = LX - RB / 2 - 60
        centres = {"left": [-(x_in - dw / 2)], "right": [x_in - dw / 2], "centre": [0],
                   "left_and_right": [-(x_in - dw / 2), x_in - dw / 2]}[s.drawers]
        d = D - 100
        y_front = -(D / 2 - 30)
        yc = y_front + d / 2
        z_top = LEG_H - RA                   # underside of the upper beams
        zc = z_top - dh / 2
        housing = Box(dw, d, dh) - Pos(0, -(t + 1) / 2, 0) * Box(dw - 2 * t, d - t + 1, dh - 2 * t)
        tw, td, th = dw - 2 * t - 4, d - t - 10, dh - 2 * t - 15
        tray = Box(tw, td, th) - Pos(0, 0, 1.2) * Box(tw - 2.4, td - 2.4, th)
        z_bot = z_top - dh
        fh = (LEG_H - 5) - z_bot
        for i, xc in enumerate(centres, 1):
            add(f"drawer_housing_{i}", Pos(xc, yc, zc) * housing, drawer_rgb)
            add(f"drawer_tray_{i}", Pos(xc, y_front + td / 2, z_bot + t + th / 2) * tray, drawer_rgb)
            add(f"drawer_front_{i}", Pos(xc, y_front - 9, z_bot + fh / 2) * Box(dw, 18, fh), drawer_rgb)
            add(f"drawer_handle_{i}", Pos(xc, y_front - 18 - 10, z_bot + fh * 0.7) * Box(min(200, dw - 100), 20, 20),
                "aluminium")

    # ---------------- floor-standing pedestal(s): steel carcass on glides, top bolted under the upper beams
    if s.pedestal != "none":
        pw, n, t = s.pedestal_width_mm, int(s.pedestal_drawers), 1.5
        ped_rgb = to_rgb(s.pedestal_color) if s.pedestal_color else steel
        _, spans, _ = _x_spans(W, "none", 0, s.pedestal, pw)
        y_front = -(D / 2 - 30)
        y_back = LY - RB / 2 - 5                 # clear of the lower rear beam
        pd = y_back - y_front
        z0, z1 = PED_CLEAR, LEG_H - RA           # floor clearance .. underside of the upper beams
        ph = z1 - z0
        carcass = Box(pw, pd, ph) - Pos(0, -(t + 1) / 2, 0) * Box(pw - 2 * t, pd - t + 1, ph - 2 * t)
        gap = 3
        fh = (ph - gap * (n - 1)) / n
        for i, (a, b) in enumerate(spans, 1):
            xc = (a + b) / 2
            add(f"pedestal_{i}_carcass", Pos(xc, y_front + pd / 2, z0 + ph / 2) * carcass, ped_rgb)
            for j in range(n):
                zb = z0 + j * (fh + gap)
                add(f"pedestal_{i}_drawer_front_{j + 1}", Pos(xc, y_front - 9, zb + fh / 2) * Box(pw, 18, fh), ped_rgb)
                add(f"pedestal_{i}_handle_{j + 1}",
                    Pos(xc, y_front - 18 - 10, zb + fh - min(30, fh / 4)) * Box(min(250, pw - 120), 20, 15), "aluminium")
            if s.feet == "floor_plates":
                for k, (dx, dy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)], 1):
                    add(f"pedestal_{i}_glide_{k}",
                        Pos(xc + dx * (pw / 2 - 30), y_front + pd / 2 + dy * (pd / 2 - 30), z0 / 2) * Cylinder(14, z0),
                        "rubber")

    # ---------------- rear glass screen (in clamps on the top's rear edge)
    if s.glass_screen == "rear":
        gw, gt, gh = s.glass_width_mm, s.glass_thickness_mm, s.glass_height_mm
        cd = gt + 12                          # clamp depth
        yc = D / 2 - 10 - cd / 2
        clamp = Pos(0, 0, 20) * Box(50, cd, 40) - Pos(0, 0, 25) * Box(52, gt, 40)
        xs = [-(gw / 2 - 100), gw / 2 - 100] + ([0] if gw >= 1200 else [])
        if gw < 300:
            xs = [0]
        for i, x in enumerate(xs, 1):
            add(f"glass_clamp_{i}", Pos(x, yc, Z_SURF) * clamp, "aluminium")
        glass_rgb = to_rgb(s.glass_color) if s.glass_finish == "tinted" else f"glass_{s.glass_finish}"
        # The viewer reads the finish from the part name to set transparency.
        add(f"glass_screen_{s.glass_finish}", Pos(0, yc, Z_SURF + 5 + (gh - 5) / 2) * Box(gw, gt, gh - 5), glass_rgb)

    # ---------------- monitor arms (pole on a desk plate, in front of any screen)
    if s.monitor_arms != "none":
        ym = D / 2 - (110 if s.glass_screen == "rear" else 90)
        arm = to_rgb(s.monitor_arm_color) if s.monitor_arm_color else "aluminium"
        zp = Z_SURF + 10 + POLE_H
        add("monitor_base_plate", Pos(0, ym, Z_SURF + 5) * Box(120, 120, 10), arm)
        add("monitor_pole", Pos(0, ym, Z_SURF + 10 + POLE_H / 2) * Cylinder(20, POLE_H), arm)
        add("monitor_collar", Pos(0, ym, zp + 20) * Box(50, 50, 40), arm)
        if s.monitor_arms == "single":
            add("monitor_arm", Pos(0, ym - 25 - 150, zp + 20) * Box(30, 300, 30), arm)
            add("monitor_vesa_plate", Pos(0, ym - 325 - 4, zp + 20) * Box(100, 8, 100), arm)
        else:
            for sgn, nm in ((-1, "left"), (1, "right")):
                add(f"monitor_arm_{nm}", Pos(sgn * (25 + 130), ym, zp + 20) * Box(260, 30, 30), arm)
                add(f"monitor_vesa_plate_{nm}", Pos(sgn * 235, ym - 19, zp + 20) * Box(100, 8, 100), arm)
    return parts


def top_text(material: str, color: str | None) -> str:
    if material == "laminate":
        return f"{describe(color)} laminate"
    return material.replace("_", " ")


def fixtures_text(s: WorkstationSpec) -> list[str]:
    out = []
    if s.glass_screen == "rear":
        if s.glass_finish == "tinted":
            c = describe(s.glass_color)
            fin = c[:-5] + " tinted" if c.endswith(" tint") else c + " tinted"
        else:
            fin = s.glass_finish
        out.append(f"{fin} glass screen {s.glass_width_mm:g} wide, {s.glass_height_mm:g} high, "
                   f"{s.glass_thickness_mm:g} mm")
    if s.drawers != "none":
        n = 2 if s.drawers == "left_and_right" else 1
        col = f", {describe(s.drawer_color)}" if s.drawer_color else ""
        out.append(f"{n} drawer{'s' if n > 1 else ''} ({s.drawers.replace('_', ' ')}) "
                   f"{s.drawer_width_mm:g} x {s.drawer_height_mm:g}{col}")
    if s.lower_shelf == "yes":
        if s.shelf_material or s.shelf_color:
            sm = s.shelf_material or s.top_material
            out.append(f"lower shelf ({top_text(sm, s.shelf_color or s.top_color or 'light grey')})")
        else:
            out.append("lower shelf")
    if s.pedestal != "none":
        n = 2 if s.pedestal == "left_and_right" else 1
        col = f", {describe(s.pedestal_color)}" if s.pedestal_color else ""
        out.append(f"{n} floor pedestal{'s' if n > 1 else ''} ({s.pedestal.replace('_', ' ')}) "
                   f"{s.pedestal_width_mm:g} wide, {int(s.pedestal_drawers)} drawers{col}")
    if s.monitor_arms != "none":
        col = f" ({describe(s.monitor_arm_color)})" if s.monitor_arm_color else ""
        out.append(f"{s.monitor_arms} monitor arm{'s' if s.monitor_arms == 'dual' else ''}{col}")
    if s.feet == "castors":
        out.append("castors")
    return out


def summary(s: WorkstationSpec) -> str:
    base = (f"{s.width_mm:g} x {s.depth_mm:g} top, work surface {s.work_surface_height_mm:g}, "
            f"{s.top_thickness_mm:g} thick {top_text(s.top_material, s.top_color)}, "
            f"{describe(s.frame_color)} frame")
    fx = fixtures_text(s)
    return base + ("; " + ", ".join(fx) if fx else "")


def build_and_export(s: WorkstationSpec, out: Path, label="workstation") -> dict:
    """Build, check and export STEP + GLB (about 1 s). Returns a report dict."""
    out.mkdir(parents=True, exist_ok=True)
    parts = build(s)
    rep = check_assembly(parts)
    comp = export_all(parts, label, out)
    bb = comp.bounding_box()
    return {
        "parts": len(parts),
        "contacts": rep["contacts"],
        "components": rep["components"],
        "invalid": rep["invalid"],
        "overlaps": [list(o) for o in rep["overlaps"]],
        "floating": rep["floating"],
        "bbox_mm": [round(bb.size.X, 1), round(bb.size.Y, 1), round(bb.size.Z, 1)],
        "ok": not (rep["invalid"] or rep["overlaps"] or rep["floating"]) and rep["components"] == 1,
        "_comp": comp,
    }


def make_drawing(s: WorkstationSpec, comp, out_base: Path, title="INDUSTRIAL WORKSTATION"):
    """Dimensioned first-angle drawing (SVG + DXF + PNG)."""
    W, D = s.width_mm, s.depth_mm
    LEG_H = s.work_surface_height_mm - s.top_thickness_mm - FR
    Z_SURF = s.work_surface_height_mm
    Z_MAX = comp.bounding_box().max.Z
    LX = W / 2 - 60
    y0 = -D / 2
    dims = [
        ("front", (-W / 2, y0, Z_MAX), (W / 2, y0, Z_MAX), -150, None),
        ("front", (W / 2, y0, 0), (W / 2, y0, Z_SURF), 120, None),
        ("front", (-W / 2, y0, 0), (-W / 2, y0, LEG_H), -120, None),
        ("right", (0, -D / 2, 0), (0, D / 2, 0), 120, None),
        ("top", (-LX, -D / 2, 0), (LX, -D / 2, 0), 120, None),
    ]
    if Z_MAX > Z_SURF + 1:
        dims.append(("front", (W / 2, y0, 0), (W / 2, y0, Z_MAX), 200, None))
    if s.glass_screen == "rear":
        dims.append(("right", (0, D / 2, Z_SURF), (0, D / 2, Z_SURF + s.glass_height_mm), 120, None))
    legs = "Legs: 60x40x3 RHS uprights + plates 100x80 (4x M10)" + (" on swivel castors" if s.feet == "castors" else "")
    notes = [
        f"Top: {W:g} x {D:g} x {s.top_thickness_mm:g} {top_text(s.top_material, s.top_color)}, R5 corners, on 40x40x2 SHS frame",
        legs + "; top rails and lower stretchers",
        "Beams: 2x upper + 1x lower rear 60x40x3 RHS, 8 mm bolted end plates",
    ]
    fx = fixtures_text(s)
    if fx:
        notes.append("Fixtures: " + "; ".join(fx))
    notes.append(f"Finish: {describe(s.frame_color)} powder coat; fasteners zinc-plated")
    drawing(comp, out_base, title, dims, notes)
