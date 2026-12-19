"""Industrial workbench: segmented oak top, 4 two-post support frames, floor feet.
Parametric build123d model. Run:  .venv/bin/python bench.py
"""
from pathlib import Path

from build123d import Box, Pos, Rot

from cadkit import (Part, check_assembly, drawing, export_all, gusset, hex_head,
                    render, rhs_x, rhs_y, rhs_z)

# ---------------- parameters (mm) ----------------
L = 2400          # overall length (x)
D = 750           # overall depth (y)
H = 750           # overall height
TT = 30           # tabletop thickness
NSEC = 3          # tabletop sections
RA, RB, RT = 60, 40, 3   # RHS 60 x 40 x 3
FT, FW = 10, 50   # thin dark under-frame flat bar (thickness, width)
FOOT_L = 690      # foot length across the depth
CAP = 4           # foot end-cap thickness

SEC = L / NSEC
Z_TOP = H - TT                  # 720 underside of top
Z_FF = Z_TOP - FT               # 710 underside of flat-bar frame
Z_BM = Z_FF - RA                # 650 underside of longitudinal beams
Z_FOOT = RB                     # 40 top of foot
PY = FOOT_L / 2 - RB / 2        # 325 post y centre
SX = [-(L / 2 - RA / 2), -SEC / 2, SEC / 2, L / 2 - RA / 2]   # support x centres

OUT = Path(__file__).resolve().parent.parent / "out" / "bench"


def build() -> list[Part]:
    parts: list[Part] = []
    add = lambda name, shape, mat: parts.append(Part(name, shape, mat))

    # 1. Tabletop: NSEC flush sections
    for i in range(NSEC):
        x = -L / 2 + SEC * (i + 0.5)
        add(f"top_section_{i + 1}", Pos(x, 0, Z_TOP + TT / 2) * Box(SEC, D, TT), "oak")

    # Thin dark under-frame: front/rear flats + cross flats at each end and joint
    fy = D / 2 - FW / 2
    add("under_frame_front", Pos(0, -fy, Z_FF + FT / 2) * Box(L, FW, FT), "dark")
    add("under_frame_rear", Pos(0, fy, Z_FF + FT / 2) * Box(L, FW, FT), "dark")
    cross_x = [-(L / 2 - FW / 2)] + [-L / 2 + SEC * k for k in range(1, NSEC)] + [L / 2 - FW / 2]
    for i, x in enumerate(cross_x):
        add(f"under_frame_cross_{i + 1}", Pos(x, 0, Z_FF + FT / 2) * Box(FW, D - 2 * FW, FT), "dark")

    # 4. Longitudinal beams, full length
    for side, y in (("front", -PY), ("rear", PY)):
        add(f"longitudinal_beam_{side}", Pos(0, y, Z_BM + RA / 2) * rhs_x(L, RB, RA, RT), "steel_light")

    # 2. Vertical supports (front + rear post at each location) and 3. feet
    post = rhs_z(RA, RB, Z_BM - Z_FOOT, RT)
    foot = rhs_y(FOOT_L, RA, RB, RT)
    g_foot = gusset([(0, 0), (80, 0), (0, 80)], 6)
    g_beam = gusset([(0, 0), (70, 0), (0, -70)], 6)
    head = 17  # M10 across flats
    for k, x in enumerate(SX, start=1):
        add(f"floor_foot_{k}", Pos(x, 0, RB / 2) * foot, "steel_light")
        for sgn, y in ((-1, -1), (1, 1)):
            add(f"foot_end_cap_{k}_{'front' if y < 0 else 'rear'}",
                Pos(x, y * (FOOT_L / 2 + CAP / 2), RB / 2) * Box(RA, CAP, RB), "dark")
        for side, y in (("front", -PY), ("rear", PY)):
            add(f"vertical_support_{k}_{side}", Pos(x, y, Z_FOOT) * post, "steel_light")
            # post-to-foot gusset on the inner face, standing on the foot
            inner_y = y + (RB / 2 if y < 0 else -RB / 2)
            add(f"foot_gusset_{k}_{side}",
                Pos(x, inner_y, Z_FOOT) * Rot(0, 0, 90 if y < 0 else -90) * g_foot, "dark")
            # knee gussets under the beam on the post's x faces (inner face only at the ends)
            faces = []
            if k != 1:
                faces.append((x - RA / 2, 180))
            if k != len(SX):
                faces.append((x + RA / 2, 0))
            for j, (fx, rot) in enumerate(faces):
                add(f"beam_gusset_{k}_{side}_{j + 1}", Pos(fx, y, Z_BM) * Rot(0, 0, rot) * g_beam, "dark")
            # M10 hex heads on the outer face: beam-to-post and post-to-foot
            face_y = y + (-RB / 2 if y < 0 else RB / 2)
            axis = "-y" if y < 0 else "y"
            add(f"bolt_beam_{k}_{side}", Pos(x, face_y, Z_BM + RA / 2) * hex_head(head, 6, axis), "dark")
            add(f"bolt_foot_{k}_{side}", Pos(x, face_y, Z_FOOT + 60) * hex_head(head, 6, axis), "dark")
    return parts


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    parts = build()
    rep = check_assembly(parts)
    print(f"parts={len(parts)} contacts={rep['contacts']} components={rep['components']} "
          f"invalid={rep['invalid']} overlaps={rep['overlaps']} floating={rep['floating']}")
    comp = export_all(parts, "bench", OUT)
    bb = comp.bounding_box()
    print(f"bbox size = {bb.size.X:.1f} x {bb.size.Y:.1f} x {bb.size.Z:.1f} mm, min z = {bb.min.Z:.1f}")
    render(parts, OUT / "bench_iso.png", "iso")
    for v in ("front", "right", "top"):
        render(parts, OUT / f"bench_{v}.png", v, size=1100, title=v.upper())
    # offset sign: negative = above / left of a left-to-right line, positive = below / right
    dims = [
        ("front", (-L / 2, -D / 2, H), (L / 2, -D / 2, H), -120, None),               # overall length
        ("front", (L / 2, -D / 2, 0), (L / 2, -D / 2, H), 150, None),                 # overall height
        ("front", (L / 2, -D / 2, 0), (L / 2, -D / 2, Z_FOOT), 330, None),            # foot height
        ("front", (-L / 2, -D / 2, 0), (SX[1], -D / 2, 0), 120, None),                # support spacing
        ("front", (SX[1], -D / 2, 0), (SX[2], -D / 2, 0), 120, None),
        ("front", (SX[2], -D / 2, 0), (L / 2, -D / 2, 0), 120, None),
        ("right", (0, -D / 2, H), (0, D / 2, H), -120, None),                         # depth
        ("right", (0, D / 2, Z_TOP), (0, D / 2, H), 150, None),                       # top thickness
        ("right", (0, -FOOT_L / 2, 0), (0, FOOT_L / 2, 0), 120, None),                # foot length
        ("top", (-L / 2, -D / 2, H), (-L / 2 + SEC, -D / 2, H), 120, None),           # section length
    ]
    notes = [
        "Tabletop: 3 x 800 x 750 x 30 natural light oak, flush",
        "Supports: 60x40x3 RHS posts (8), 60x40x3 RHS feet (4), 60x40x3 RHS beams (2)",
        "Under-frame: 50x10 dark flat bar; gussets 6 mm; fasteners M10 hex",
    ]
    drawing(comp, OUT / "bench_drawing", "INDUSTRIAL WORKBENCH 2400 x 750 x 750", dims, notes)
    print("written:", sorted(p.name for p in OUT.iterdir()))
