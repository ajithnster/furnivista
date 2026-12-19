"""Colour input for the workstation: RAL Classic codes, hex codes and a few names.

RAL values are the common on-screen (sRGB) approximations; a printed RAL fan
deck is the reference for the real paint.
"""
from __future__ import annotations

import re

# RAL Classic colours most used for industrial furniture: code -> (name, hex)
RAL = {
    "1003": ("signal yellow", "#F9A800"),
    "1015": ("light ivory", "#E6D2B5"),
    "1021": ("colza yellow", "#EEC900"),
    "1023": ("traffic yellow", "#F7B500"),
    "2004": ("pure orange", "#E25303"),
    "2009": ("traffic orange", "#DE5307"),
    "3000": ("flame red", "#AB2524"),
    "3003": ("ruby red", "#8D1D2C"),
    "3020": ("traffic red", "#BB1E10"),
    "4005": ("blue lilac", "#76689A"),
    "5002": ("ultramarine blue", "#00387B"),
    "5005": ("signal blue", "#005387"),
    "5010": ("gentian blue", "#004F7C"),
    "5012": ("light blue", "#0089B6"),
    "5015": ("sky blue", "#007CB0"),
    "5017": ("traffic blue", "#005B8C"),
    "6005": ("moss green", "#0F4336"),
    "6011": ("reseda green", "#587246"),
    "6018": ("yellow green", "#48A43F"),
    "6024": ("traffic green", "#008754"),
    "7016": ("anthracite grey", "#383E42"),
    "7021": ("black grey", "#2E3234"),
    "7024": ("graphite grey", "#474A50"),
    "7035": ("light grey", "#C5C7C4"),
    "7037": ("dust grey", "#7D7F7D"),
    "7040": ("window grey", "#9DA3A6"),
    "7042": ("traffic grey a", "#8F9695"),
    "9002": ("grey white", "#E7EBDA"),
    "9003": ("signal white", "#F4F8F4"),
    "9005": ("jet black", "#0A0A0D"),
    "9006": ("white aluminium", "#A5A8A6"),
    "9007": ("grey aluminium", "#8F8F8C"),
    "9010": ("pure white", "#F7F9EF"),
    "9016": ("traffic white", "#F7FBF5"),
}

# Plain names (finishes the workstation has always used, plus glass tints).
NAMED = {
    "graphite": "#575A5E",
    "light grey": "#D6D9D6",
    "black": "#2E2E30",
    "white": "#F2F3F1",
    "aluminium": "#C7C9CE",
    "grey tint": "#5E676B",
    "bronze tint": "#8A6A45",
    "blue tint": "#4F7FA6",
    "green tint": "#5E8F6E",
}
_BY_RAL_NAME = {name: code for code, (name, _) in RAL.items()}
_HEX = re.compile(r"^#?([0-9a-fA-F]{6})$")
_RALCODE = re.compile(r"^ral\s*-?\s*(\d{4})\b", re.I)


def normalize(text: str) -> str | None:
    """Canonical colour string ('RAL 5010', '#1E5AA8', 'graphite'), or None if unknown."""
    t = " ".join(str(text).strip().lower().replace("_", " ").split())
    if m := _RALCODE.match(t):
        return f"RAL {m.group(1)}" if m.group(1) in RAL else None
    if m := _HEX.match(t):
        return "#" + m.group(1).upper()
    if t in NAMED:
        return t
    if t in _BY_RAL_NAME:
        return f"RAL {_BY_RAL_NAME[t]}"
    return None


def to_rgb(color: str) -> tuple[float, float, float]:
    c = normalize(color)
    if c is None:
        raise ValueError(f"unknown colour {color!r}")
    if c.startswith("RAL "):
        h = RAL[c[4:]][1]
    elif c.startswith("#"):
        h = c
    else:
        h = NAMED[c]
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def describe(color: str) -> str:
    c = normalize(color) or color
    if c.startswith("RAL "):
        return f"{c} {RAL[c[4:]][0]}"
    return c


HELP = ("a RAL code (" + ", ".join(f"RAL {k} {v[0]}" for k, v in RAL.items()) + "), a hex code such as #1E5AA8, "
        "or a name: " + ", ".join(NAMED))
