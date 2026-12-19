"""410i-style industrial workstation (rev B frame, no tower): the reference configuration.
Geometry lives in workstation.py, shared with the chat app.
Run:  .venv/bin/python ws410i.py
"""
from pathlib import Path

from cadkit import render
from workstation import WorkstationSpec, build, build_and_export, make_drawing

SPEC = WorkstationSpec(
    width_mm=1800, depth_mm=750, work_surface_height_mm=915, top_thickness_mm=25,
    top_material="laminate", top_color="light grey", frame_color="graphite",
)
OUT = Path(__file__).resolve().parent.parent / "out" / "ws410i"

if __name__ == "__main__":
    rep = build_and_export(SPEC, OUT, label="ws410i")
    comp = rep.pop("_comp")
    print({k: rep[k] for k in ("parts", "contacts", "components", "invalid", "overlaps", "floating", "bbox_mm", "ok")})
    parts = build(SPEC)
    render(parts, OUT / "ws410i_iso.png", "iso")
    render([p for p in parts if p.name != "top_panel"], OUT / "ws410i_iso_frame_visible.png", "iso",
           title="Tabletop hidden to show the frame")
    for v in ("front", "right", "top"):
        render(parts, OUT / f"ws410i_{v}.png", v, size=1100, title=v.upper())
    make_drawing(SPEC, comp, OUT / "ws410i_drawing", title="410i-STYLE WORKSTATION")
    print("written:", sorted(p.name for p in OUT.iterdir()))
