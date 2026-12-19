"""Spec state for one chat session: which fields are known, which are missing,
and what is wrong. Completeness is decided here in code, not by the model."""
from __future__ import annotations

from dataclasses import asdict
from typing import get_args

import workstation as ws
from colors import normalize, to_rgb
from workstation import COLOR_FIELDS, DEPENDENT, INTEGER_FIELDS, LIMITS, OPTIONAL, WorkstationSpec, validate

# key -> (short label for the UI, description for the model)
FIELDS = {
    "width_mm": ("Width", "Tabletop width, left to right (mm)"),
    "depth_mm": ("Depth", "Tabletop depth, front to back (mm)"),
    "work_surface_height_mm": ("Work surface height", "Floor to top of the work surface (mm)"),
    "top_thickness_mm": ("Top thickness", "Tabletop thickness (mm)"),
    "top_material": ("Top material", "Tabletop material"),
    "top_color": ("Top colour", "Laminate colour, only when top_material is laminate"),
    "frame_color": ("Frame colour", "Steel frame powder-coat colour"),
    "glass_screen": ("Glass screen", "Glass screen standing on the rear (far) edge of the top, or none"),
    "glass_height_mm": ("Glass height", "Top of the glass above the work surface (mm)"),
    "glass_width_mm": ("Glass width", "Glass screen width (mm), at most the table width"),
    "glass_thickness_mm": ("Glass thickness", "Toughened glass thickness (mm)"),
    "glass_finish": ("Glass finish", "Clear, frosted, or tinted (see-through in a colour)"),
    "glass_color": ("Glass tint", "Tint colour, only when glass_finish is tinted"),
    "drawers": ("Drawers", "Drawer(s) hung under the top, and where, or none"),
    "drawer_width_mm": ("Drawer width", "Width of each drawer (mm)"),
    "drawer_height_mm": ("Drawer height", "Height of each drawer housing (mm)"),
    "lower_shelf": ("Lower shelf", "Full-width shelf on the lower stretchers"),
    "monitor_arms": ("Monitor arms", "Pole-mounted monitor arm(s) at the rear of the top"),
    "feet": ("Feet", "Floor plates (bolt-down, levelling) or swivel castors"),
    "pedestal": ("Floor pedestal", "Floor-standing drawer pedestal(s) under the top: left, right, both, or none"),
    "pedestal_width_mm": ("Pedestal width", "Width of each pedestal (mm)"),
    "pedestal_drawers": ("Pedestal drawers", "Number of drawers in each pedestal"),
    "drawer_color": ("Drawer colour", "Optional: drawer colour if different from the frame"),
    "shelf_material": ("Shelf material", "Optional: shelf material if different from the top"),
    "shelf_color": ("Shelf colour", "Optional: laminate shelf colour if different from the top"),
    "monitor_arm_color": ("Monitor arm colour", "Optional: monitor arm colour (default aluminium)"),
    "pedestal_color": ("Pedestal colour", "Optional: pedestal colour if different from the frame"),
}
# What the UI shows for an optional finish that is not set.
OPTIONAL_DEFAULTS = {
    "drawer_color": "as frame",
    "shelf_material": "as top",
    "shelf_color": "as top",
    "monitor_arm_color": "aluminium",
    "pedestal_color": "as frame",
}
ENUMS = {
    "top_material": list(get_args(ws.TopMaterial)),
    "shelf_material": list(get_args(ws.TopMaterial)),
    "glass_screen": list(get_args(ws.GlassScreen)),
    "glass_finish": list(get_args(ws.GlassFinish)),
    "drawers": list(get_args(ws.Drawers)),
    "lower_shelf": list(get_args(ws.LowerShelf)),
    "monitor_arms": list(get_args(ws.MonitorArms)),
    "feet": list(get_args(ws.Feet)),
    "pedestal": list(get_args(ws.Pedestal)),
}
_DEP_FIELDS = {d for _, deps in DEPENDENT.values() for d in deps}
_OPT_FIELDS = {d for _, deps in OPTIONAL.values() for d in deps}


def _with_deps(f: str, values: dict) -> list[str]:
    out = [f]
    if f in DEPENDENT and values.get(f) in DEPENDENT[f][0]:
        for d in DEPENDENT[f][1]:
            out += _with_deps(d, values)          # e.g. glass_finish -> glass_color
    return out


def required_fields(values: dict) -> list[str]:
    req = []
    for f in FIELDS:
        if f not in _DEP_FIELDS and f not in _OPT_FIELDS:
            req += _with_deps(f, values)
    return req


def optional_fields(values: dict) -> list[str]:
    return [d for sel, (on, deps) in OPTIONAL.items() if values.get(sel) in on for d in deps]


def apply_patch(values: dict, patch: dict) -> list[str]:
    """Merge a patch into the session values. Valid fields are stored; invalid
    ones are rejected and reported. Returns the problems found in the patch.
    An empty string for an optional finish resets it to its default."""
    problems = []
    for k, v in patch.items():
        if k not in FIELDS or v is None:
            continue
        if k in _OPT_FIELDS and v == "":
            values.pop(k, None)
            continue
        if k in LIMITS:
            lo, hi = LIMITS[k]
            unit = " mm" if k.endswith("_mm") else ""
            if not isinstance(v, (int, float)) or not lo <= v <= hi:
                problems.append(f"{k}={v} rejected: must be {lo}-{hi}{unit}")
                continue
            if k in INTEGER_FIELDS:
                if v != int(v):
                    problems.append(f"{k}={v} rejected: must be a whole number")
                    continue
                values[k] = int(v)
            else:
                values[k] = float(v)
        elif k in ENUMS:
            if v not in ENUMS[k]:
                problems.append(f"{k}={v!r} rejected: must be one of {ENUMS[k]}")
                continue
            values[k] = v
        elif k in COLOR_FIELDS:
            c = normalize(v) if isinstance(v, str) else None
            if c is None:
                problems.append(f"{k}={v!r} rejected: not a known colour. Use a RAL code from the list, "
                                "a hex code like #1E5AA8, or a listed name")
                continue
            values[k] = c
    # Dropping a fixture or option drops its settings (twice, for nested ones like glass tint).
    for table in (DEPENDENT, OPTIONAL, DEPENDENT):
        for sel, (on, deps) in table.items():
            if sel in values and values[sel] not in on:
                for d in deps:
                    values.pop(d, None)
    return problems


def status(values: dict) -> dict:
    required = required_fields(values)
    missing = [f for f in required if f not in values]
    problems = []
    if not missing:
        problems = validate(to_spec(values))
    optional = optional_fields(values)
    return {
        "values": dict(values),
        "required": required,
        "optional": optional,
        "optional_defaults": {f: OPTIONAL_DEFAULTS[f] for f in optional},
        "swatches": {f: "#%02X%02X%02X" % tuple(round(c * 255) for c in to_rgb(values[f]))
                     for f in COLOR_FIELDS if f in values},
        "missing": missing,
        "problems": problems,
        "complete": not missing and not problems,
    }


def to_spec(values: dict) -> WorkstationSpec:
    kw = {k: values[k] for k in FIELDS if k in values}
    # Fields of the dataclass that have defaults but are not in play must be cleared.
    for f in ("top_color", "glass_color"):
        kw.setdefault(f, None)
    return WorkstationSpec(**kw)


def spec_dict(values: dict) -> dict:
    return asdict(to_spec(values))
