"""Workplace plan template: Open-Plan Office, one office floor with two team areas.

    python3 tools/workplace-templates/open_plan_office.py SEATS.json OUT.json [64|40]

Two versions: 64 (every chair in the drawing) and 40 (team area A 20 + team area B 16 workstations, the
2 managers and the 2 visitor chairs at team B's manager; the middle cluster, the wellness room's seats,
the short row in team area A and the other visitor chairs are left out; walls and rooms unchanged).
The source drawing is not in the repository (it is a client's; keep it as *.private.webp, ignored).

Walls, doors and the column are traced by hand from the drawing (pixel positions in the 629x826 image;
scale from the printed widths: 12700 mm across = 437 px, 2.906 cm/px, checked against 11400 mm on the
right side). Chair positions come from the Meeting room's chair finder (pipeline/web/seats.js) run on
the drawing (SEATS.json: [{x, y}] in image px, in finder order); their directions are set below from
the layout, each workstation chair facing its own desk. Each workstation chair gets a desk in front.
Output: openPlan3D plan JSON (no ids for project/floor dates; the template gives fresh ones) plus
room-label points for the editor's room naming.
"""
import json
import sys

CM = 12700 / 437 / 10                         # cm per image px
OX, OY = 96, 77                                # image px of the plan origin (outer top-left corner)
X = lambda x: round((x - OX) * CM, 1)          # noqa: E731
Y = lambda y: round((y - OY) * CM, 1)          # noqa: E731

# Walls (image px), split wherever another wall meets them so rooms close at shared corners.
OUTER, INNER = 20, 12
WALLS = {
    "T1": ((96, 77), (386, 77), OUTER), "T2": ((386, 77), (533, 77), OUTER),
    "R1": ((533, 77), (533, 469), OUTER), "R2": ((533, 469), (533, 582), OUTER),
    "L1": ((96, 429), (96, 77), OUTER), "L2": ((96, 541), (96, 429), OUTER), "L3": ((96, 582), (96, 541), OUTER),
    "D1": ((386, 77), (386, 469), INNER),                       # team area A | team area B
    "C1": ((353, 469), (386, 469), INNER), "C2": ((386, 469), (533, 469), INNER),   # team area B / entry | lobby
    "P1": ((96, 429), (192, 429), INNER), "P2": ((192, 429), (353, 429), INNER),    # pantry, recovery tops
    "PR": ((192, 429), (192, 541), INNER),                      # pantry | recovery
    "RR1": ((353, 429), (353, 469), INNER), "RR2": ((353, 469), (353, 541), INNER),  # recovery right
    "B1": ((96, 541), (192, 541), INNER), "B2": ((192, 541), (353, 541), INNER),    # pantry, recovery bottoms
}


def along(wall, px):
    """0..1 position of image coordinate px along a wall (x for horizontal walls, y for vertical)."""
    (x0, y0), (x1, y1), _ = WALLS[wall]
    return round((px - x0) / (x1 - x0) if y0 == y1 else (px - y0) / (y1 - y0), 3)


# Doors: wall, centre (image px along it), width (px), type, hinge at wall start? (swingDirection
# "right" = hinge at the start jamb), flipSide (False = swing toward the wall's left normal (-dy, dx)).
DOORS = [
    ("C2", 408.5, 33, "single", True, True),     # entry from the lift lobby, swings up into the entry
    ("D1", 353, 28, "single", True, True),       # entry -> team areas side door
    ("D1", 397, 55, "opening", True, False),     # glazed opening (dashed in the drawing)
    ("P1", 131, 32, "single", False, False),     # pantry, swings in
    ("RR1", 449, 32, "single", True, False),     # recovery, swings in
]
COLUMNS = [(262, 327, 20)]                        # free-standing column in the team area A

# Chair directions (0 faces down, 90 left, 180 up, 270 right), by chair-finder index.
UP, DOWN, LEFT, RIGHT = 180, 0, 90, 270
FACING = {**{i: UP for i in (3, 4, 5, 6, 19, 20, 21, 22, 37, 38, 39, 23, 24, 41, 42, 54, 55, 56, 15, 51, 52, 53)},
          **{i: DOWN for i in (11, 13, 12, 14, 28, 29, 30, 31, 45, 46, 47, 48, 32, 33, 43, 44, 58, 59, 60, 7, 49, 50)},
          **{i: RIGHT for i in (0, 8, 16, 25, 35, 40, 2, 10, 18, 27, 36, 57, 61)},
          **{i: LEFT for i in (1, 9, 17, 26, 34)}}
VISITORS = {15, 51, 52, 49, 50}                   # no desk of their own
MANAGERS = {7, 53}                                # bigger desk
EXTRA = [(352.5, 170, UP, True), (475, 302, LEFT, False)]   # missed by the finder: visitor chair, chair under the team B label
VEC = {DOWN: (0, 1), LEFT: (-1, 0), UP: (0, -1), RIGHT: (1, 0)}

LABELS = [(200, 250, "Team Area A", "office"), (470, 250, "Team Area B", "office"), (140, 470, "Pantry", "kitchen"),
          (270, 470, "Wellness Room", "other")]


# Chairs left out of the 40-seat version: finder indices, and EXTRA entries as "e<n>".
DROP_40 = {54, 55, 56, 57, 58, 59, 60, 61,          # wellness room
           23, 24, 32, 33, 41, 42, 43, 44,          # middle cluster by the column
           37, 38, 39,                              # short team-area-A row
           51, 52, 15, "e0",                        # visitor chairs (keep team B manager's two)
           "e1"}                                    # the team B chair under the label (columns stay full)
VERSIONS = {"64": set(), "40": DROP_40}


def build(seats, drop=frozenset()):
    walls = [{"id": k, "start": {"x": X(a[0]), "y": Y(a[1])}, "end": {"x": X(b[0]), "y": Y(b[1])},
              "thickness": t, "height": 280, "color": "#444444"} for k, (a, b, t) in WALLS.items()]
    doors = [{"id": f"d{i + 1}", "wallId": w, "position": along(w, c), "width": round(wd * CM), "height": 210,
              "type": ty, "swingDirection": "right" if start else "left", "flipSide": flip}
             for i, (w, c, wd, ty, start, flip) in enumerate(DOORS)]
    columns = [{"id": f"col{i + 1}", "position": {"x": X(x), "y": Y(y)}, "rotation": 0, "shape": "square",
                "diameter": round(s * CM), "height": 280, "color": "#9ca3af"} for i, (x, y, s) in enumerate(COLUMNS)]
    chairs = [(s["x"], s["y"], FACING[i], i in VISITORS, i in MANAGERS) for i, s in enumerate(seats) if i not in drop]
    chairs += [(x, y, r, vis, False) for k, (x, y, r, vis) in enumerate(EXTRA) if f"e{k}" not in drop]
    furniture = []
    for n, (x, y, rot, visitor, manager) in enumerate(chairs):
        cx, cy = X(x), Y(y)
        furniture.append({"id": f"c{n + 1}", "catalogId": "office_chair", "position": {"x": cx, "y": cy},
                          "rotation": rot, "scale": {"x": 1, "y": 1, "z": 1}})
        if visitor:
            continue
        w, d, gap = (150, 75, 62) if manager else (115, 55, 50)
        vx, vy = VEC[rot]
        # A desk's front (+y at rotation 0, where its user sits) faces the chair: turned 180° from it.
        furniture.append({"id": f"k{n + 1}", "catalogId": "desk", "position": {"x": round(cx + vx * gap, 1), "y": round(cy + vy * gap, 1)},
                          "rotation": (rot + 180) % 360, "scale": {"x": 1, "y": 1, "z": 1}, "width": w, "depth": d, "height": 75})
    floor = {"id": "ground", "name": "Office Floor", "level": 0, "elevation": 0, "walls": walls, "doors": doors, "windows": [],
             "furniture": furniture, "rooms": [], "stairs": [], "columns": columns, "guides": [], "measurements": [],
             "annotations": [], "textAnnotations": [], "groups": []}
    seats = sum(x["catalogId"] == "office_chair" for x in furniture)
    plan = {"name": "Open-Plan Office" + ("" if not drop else f" ({seats} seats)"),
            "description": "Office floor with two team areas, two manager stations, a pantry and a wellness room.",
            "activeFloorId": "ground", "floors": [floor]}
    labels = [{"x": X(x), "y": Y(y), "name": nm, "type": ty} for x, y, nm, ty in LABELS]
    return {"plan": plan, "labels": labels}


if __name__ == "__main__":
    out = build(json.load(open(sys.argv[1])), VERSIONS[sys.argv[3] if len(sys.argv) > 3 else "64"])
    json.dump(out, open(sys.argv[2], "w"), indent=1)
    f = out["plan"]["floors"][0]
    print(f"walls {len(f['walls'])}, doors {len(f['doors'])}, columns {len(f['columns'])}, "
          f"chairs {sum(x['catalogId'] == 'office_chair' for x in f['furniture'])}, desks {sum(x['catalogId'] == 'desk' for x in f['furniture'])}")
