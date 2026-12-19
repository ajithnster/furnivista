"""Drawing job, run in a worker process. Kept free of server imports so the
worker starts quickly and does not create its own app or Claude client."""
from pathlib import Path


def draw(out_dir: str, spec: dict) -> None:
    """Rebuild from the spec and write drawing.{svg,dxf,png} (about 20-30 s)."""
    from cadkit import assembly
    from workstation import WorkstationSpec, build, make_drawing
    s = WorkstationSpec(**spec)
    make_drawing(s, assembly(build(s), "workstation"), Path(out_dir) / "drawing")
