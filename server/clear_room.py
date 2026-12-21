"""Image API for the showroom page (Gemini image editing, server-side key).

    POST /clear-room   body: JPEG/PNG/WebP bytes (the page downsizes to ≤1536 px first)
                       200 → PNG bytes of the same room with the furniture removed
    POST /render?style=…&lighting=…&mood=…
                       body: PNG/JPEG of a House plan 3D view
                       200 → photorealistic image of the same view. The prompt is built only from
                       the fixed option lists below (no free text), so this is not a general
                       image generator.
    POST /plan-import  body: JPEG/PNG/WebP image of a floor plan; ?px_per_cm= its exact scale (DWG / DXF layouts)
                       200 → {"project": OpenPlan3D project JSON, "labels": [...], "scaleFrom": "...", "originPx": [x, y]}
                       (walls/doors/windows by image processing, labels and scale via one Gemini call;
                       runs plan_import_worker.py in its own venv, PLAN_IMPORT_PYTHON)
    Errors: 400 bad option · 413 too large · 415 not an image · 422 not a readable plan · 429 limit
    reached · 502 model failed. These image endpoints share the per-visitor and daily limits.

    POST /quote        JSON {items: [{productId, variantId, qty}], contact: {name, email, phone, notes}, source}
                       200 → the saved quote (number, lines with server-side prices, total). Prices and ids
                       are checked against PRODUCTS_FILE, never taken from the request. Own limit:
                       QUOTES_PER_IP_HOUR per visitor. Saved as QUOTES_DIR/<number>.json.
    POST /replace-furniture  JSON {photo, chair, table?} (base64 images): a meeting room photo with its
                       furniture → 200 the same photo with every chair (and the table) replaced by the
                       chosen ones, where the originals were. Fixed prompt; same limits.
    POST /blend        body: JPEG/PNG of the room composer's stage (a room photo with showroom pieces
                       placed in it). 200 → the same picture made photorealistic (shadows, light,
                       colour matched to the room); fixed prompt, same limits as the image endpoints.
    GET  /quotes       list of saved quotes (newest first)  } nginx protects these with a password
    GET  /quotes/<n>   one saved quote                       }

    POST /cad-convert  body: an AutoCAD DWG file (furniture for the plan editor's "My 3D models")
                       200 → the same drawing as ASCII DXF (text/plain), converted by LibreDWG's dwg2dxf
                       (DWG2DXF, a separate program on the server). The editor reads the DXF in the browser.
                       Own limit: CAD_PER_IP_HOUR per visitor. 413 too large · 415 not a DWG · 422 not readable.

    /handoff…          phone → desktop room photo hand-off (QR code); see room_handoff.py.

Standard library only (like the other services on this server). Photos sent for AI editing are
processed in memory and never written to disk; only per-IP request counts are kept, for rate
limiting. Room photos sent from a phone are kept in HANDOFF_DIR until their session expires.

Environment:
    GEMINI_API_KEY   required
    PORT             default 8092 (bind 127.0.0.1; nginx proxies /showroom/api/ here)
    PER_IP_HOUR      default 5     requests per visitor per hour
    PER_DAY          default 100   requests per day for everyone combined (cost cap)
    STATE_FILE       default /var/lib/showroom-api/usage.json
    GEMINI_MODEL     default gemini-2.5-flash-image
    GEMINI_REPLACE_MODEL  default gemini-3-pro-image   (re-furnish only)
    HANDOFF_DIR      default <STATE_FILE dir>/handoff   phone photos, deleted when the session expires
    HANDOFF_TTL      default 1200  seconds a QR code / phone session lives
    HANDOFF_PER_IP_HOUR  default 30  QR codes per visitor (IP) per hour
"""
import base64
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API_KEY = os.environ.get("GEMINI_API_KEY", "")
PORT = int(os.environ.get("PORT", "8092"))
PER_IP_HOUR = int(os.environ.get("PER_IP_HOUR", "5"))
PER_DAY = int(os.environ.get("PER_DAY", "100"))
STATE_FILE = os.environ.get("STATE_FILE", "/var/lib/showroom-api/usage.json")
MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash-image")
# Re-furnish swaps many chairs plus the table, matching two reference pictures: the flash model often
# returned the photo unchanged (tested 2026-12-01 on a 16-chair room); Nano Banana Pro did all of it.
REPLACE_MODEL = os.environ.get("GEMINI_REPLACE_MODEL", "gemini-3-pro-image")
MAX_BYTES = 5 * 1024 * 1024
PLAN_PYTHON = os.environ.get("PLAN_IMPORT_PYTHON", "/opt/showroom-api/venv/bin/python")
PRODUCTS_FILE = os.environ.get("PRODUCTS_FILE", "/var/www/showroom/products.json")
QUOTES_DIR = os.environ.get("QUOTES_DIR", "/var/lib/showroom-api/quotes")
QUOTES_PER_IP_HOUR = int(os.environ.get("QUOTES_PER_IP_HOUR", "10"))
EMAIL_RE = __import__("re").compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$")
PLAN_WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "plan_import_worker.py")
HANDOFF_DIR = os.environ.get("HANDOFF_DIR", os.path.join(os.path.dirname(STATE_FILE), "handoff"))
HANDOFF_TTL = int(os.environ.get("HANDOFF_TTL", "1200"))
HANDOFF_PER_IP_HOUR = int(os.environ.get("HANDOFF_PER_IP_HOUR", "30"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import room_handoff  # noqa: E402  (deployed next to this file)

# "View in your room": the customer's room photo with the showroom piece already placed in it by the
# room composer. The piece's design must not change (it is the product being sold), only how it sits
# in the photo.
BLEND_PROMPT = """\
This is a photograph of a real room into which a piece of furniture has been placed digitally. \
Make the whole image look like a single real photograph taken with the same camera. Add natural \
contact shadows where the furniture meets the floor and soft shadows that match the room's light \
direction; match the furniture's brightness, white balance, colour temperature, grain and sharpness \
to the photo; fix any cut-out edges or halos.
Keep the furniture exactly as it is: the same design, shape, proportions, legs, cushions, colour, \
fabric and pattern, at the same position and size in the picture. Keep the room exactly as it is: \
same camera position, framing and perspective, walls, floor, windows, doors and every other object. \
Do not add, remove, move or restyle anything, and do not crop or zoom."""

# Meeting room: the visitor's own photo (with its furniture) re-furnished with the chosen chair (and
# table). Fixed text; the only choice is whether a table image is included.
REPLACE_PROMPT = """\
Image 1 is a photograph of a room with a table and chairs. Image 2 is a catalogue photo of a \
chair{table_intro}.
Replace every chair in image 1 with the chair from image 2. This means every seat of any kind and \
colour: office chairs, armchairs, executive chairs and stools alike, even where two different kinds \
stand side by side. Keep exactly the same number of chairs: \
one new chair for each original chair, each exactly where the original was: same position, same \
direction it faces, same distance from the table, at the size this chair would really have in that \
spot. The new chairs must have exactly the design, shape, proportions, colour, upholstery and legs of \
the chair in image 2, seen from the right angle for where each one stands. The chairs in image 1 \
are a different model: in the result, every chair must look like the chair in image 2 (its back, \
seat, frame and legs), not like the chairs in image 1. No part of an original chair may \
remain.{table_rule}
Keep everything else exactly as it is in image 1: walls, floor, ceiling, windows, doors, lights and \
any other objects, the camera position, framing and perspective, and the lighting. Do not add \
anything that is not in image 1: no screens, plants, art, lamps or other decoration. Add natural \
contact shadows. This is an edit of image 1, not a new picture: do not crop, zoom or move the camera."""
REPLACE_TABLE_INTRO = ", and image 3 is a picture of a table"
REPLACE_TABLE_RULE = (" Replace the table in image 1 with the table from image 3: same place, length, width "
                      "and orientation as the original table, with exactly the top shape, top colour and "
                      "base of the table in image 3. The table in image 1 has a different top and base: "
                      "remove it completely, including all of its legs and base, so that the only legs "
                      "under the new table are the ones shown in image 3.")
REPLACE_MAX_BYTES = 4 * 1024 * 1024                 # all images together, after decoding


def replace_prompt(with_table: bool) -> str:
    return REPLACE_PROMPT.format(table_intro=REPLACE_TABLE_INTRO if with_table else "",
                                 table_rule=REPLACE_TABLE_RULE if with_table else "")


PROMPT = """\
This is a photograph of a room. Remove all furniture and movable objects from it: sofas, \
chairs, tables, beds, cabinets, shelving units, rugs, lamps, plants, cushions, wall art, \
TVs, decorations and clutter. Fill in the floor and walls that were hidden behind them so \
they continue naturally, with the same materials, pattern, colour and lighting.
This is an edit of the given photo, not a new picture. Every pixel that was not covered by \
furniture must stay identical: same camera position, framing and perspective, same walls, \
ceiling, floor material, curtains, radiators, built-in fixtures, light switches and the view \
outside. Windows and doors must keep exactly the same shape, size, position and number of \
panes; where furniture hid part of a window, continue that window as it was. Do not add \
anything, do not restyle or re-light the room, and do not crop or zoom. Return the full \
photograph of the empty room."""

# Photorealistic render of a House plan 3D view (same options as openPlan3D's AI Render).
RENDER_STYLES = ['photorealistic', 'architectural visualization', 'interior design magazine', 'minimalist',
                 'scandinavian', 'industrial', 'mid-century modern', 'luxury']
RENDER_LIGHTING = ['natural daylight', 'warm afternoon', 'golden hour', 'soft ambient', 'dramatic shadows',
                   'bright and airy', 'moody evening', 'studio lighting']
RENDER_MOODS = ['warm and inviting', 'clean and modern', 'cozy', 'elegant', 'rustic charm', 'sophisticated',
                'relaxed', 'vibrant']


def render_prompt(style: str, lighting: str, mood: str) -> str:
    # The client's interior-visualization brief (shared with the walkthrough video in officein_aivideo.py), with the
    # chosen style, lighting and mood, and the camera kept as it is in the view.
    return (
        "Transform this 3D view into an exceptionally realistic, premium-quality interior visualization.\n"
        f"Style: {style}. Lighting: {lighting}. Mood: {mood}.\n"
        "1. STRICT DESIGN PRESERVATION (HIGHEST PRIORITY). Treat the supplied 3D view as the absolute source of truth. "
        "Preserve the original architectural layout and spatial arrangement. Maintain all furniture in its exact original "
        "position, orientation, proportions and dimensions. Preserve the original furniture design, construction, shapes and "
        "structural details. Do not redesign, replace, simplify, distort or reinterpret any furniture. Retain all existing "
        "components, including tables, workstations, chairs, storage units, partitions, cabinets, shelves and accessories. "
        "Preserve the exact number of furniture items and components. Maintain the original door, window, wall, ceiling and "
        "flooring positions. Do not add, remove or relocate any elements that affect the design or functionality.\n"
        "2. REALISTIC MATERIALS AND TEXTURES. Enhance the existing materials with physically realistic textures: natural wood "
        "grain and laminate finishes; realistic MDF, plywood and particle board surfaces; accurate metal finishes, including "
        "powder-coated steel and aluminium; realistic glass transparency and reflections; detailed fabric, leather, mesh and "
        "upholstery textures; natural surface imperfections and subtle material variations. Retain the original material "
        "colours and specifications wherever provided. Never change the material type of any component.\n"
        f"3. PROFESSIONAL LIGHTING, in the chosen lighting ({lighting}): realistic window illumination; soft ambient and "
        "indirect lighting; physically accurate shadows and ambient occlusion; balanced ceiling and task lighting; realistic "
        "highlights and reflections; natural exposure without excessive brightness or darkness.\n"
        "4. PREMIUM INTERIOR PRESENTATION. Improve the visual appeal of the surrounding environment while respecting the "
        "original design: enhance wall, ceiling and flooring finishes; improve glass partitions and reflective surfaces; add "
        "realistic environmental depth and visual detailing; use tasteful decorative elements only in genuinely unused areas, "
        "without obstructing furniture or changing the layout; maintain a sophisticated, professional and contemporary "
        "interior aesthetic.\n"
        "5. RENDERING QUALITY. Physically based rendering, realistic global illumination, ray-traced reflections, detailed "
        "textures, natural shadows and professional architectural visualization techniques. Avoid artificial-looking "
        "surfaces, exaggerated reflections, oversaturated colours, plastic-looking furniture and unrealistic lighting.\n"
        "6. CAMERA. Keep the exact camera position, angle, framing and field of view of this view; do not crop or zoom. "
        "Natural perspective and realistic proportions, clear visibility of furniture details, appropriate depth, contrast "
        "and exposure; a high-resolution, sharp and detailed image.\n"
        "7. FINAL OUTPUT. A premium, photorealistic interior visualization that looks like a photograph of a completed, "
        "professionally executed interior project, suitable for client presentations, marketing materials and commercial "
        "proposals.\n"
        "ABSOLUTE PRIORITY: preserve the original design, furniture geometry, dimensions, quantity, materials and spatial "
        "arrangement. Improve ONLY visual quality, material realism, lighting, textures and presentation. DO NOT INVENT A NEW "
        "DESIGN. DO NOT CHANGE THE ORIGINAL FURNITURE. MAKE THE EXISTING DESIGN LOOK REAL.")


# Officein (requests that nginx marks X-Site: officein): the Rockworth office visualization brief (as the
# walkthrough video in officein_aivideo.py), with the chosen style, lighting and mood and the camera kept.
OFFICE_RENDER_BRIEF = (
    'The supplied 3D scene contains three distinct sources of truth:\n'
    '1. CLIENT LAYOUT: the original AutoCAD-derived office layout determines spatial arrangement, walls, columns, '
    'doors and furniture positions.\n'
    '2. ROCKWORTH PRODUCT LIBRARY: the actual 3D chair models determine the appearance and construction of the '
    'chairs.\n'
    '3. WORKSTATION DESIGNER: the assembled 3D workstation models determine the appearance, materials and '
    'construction of the desks and their components.\n'
    'ABSOLUTE DESIGN PRESERVATION. Treat the supplied 3D scene as the authoritative representation of the '
    'project. Do not redesign, replace, reinterpret or regenerate any existing furniture. Preserve: the original '
    'office layout and architectural geometry; exact furniture positions and orientations; the actual Rockworth '
    'chair models and their individual design characteristics; the actual workstation assemblies and component '
    'configurations; tabletop dimensions, frame structures and glass screen arrangements; pedestals, castors, '
    'legs and supporting structures; original furniture quantities, proportions and dimensions; all existing '
    'architectural elements. Do not substitute generic furniture for actual product models. Do not modify product '
    'geometry or invent missing components.\n'
    'MATERIAL REALISM. Enhance the existing product materials without changing their specifications: realistic '
    'laminate and wood grain; detailed grey powder-coated metal frames; accurate glass transparency and '
    'reflections; realistic upholstery, mesh and chair materials; natural shadows beneath furniture; accurate '
    'surface finishes and edge details.\n'
    'ARCHITECTURAL ENHANCEMENT. Improve the overall office environment using natural daylight, professional '
    'ceiling lighting, realistic global illumination, physically accurate reflections, ambient occlusion and '
    'contact shadows, high-quality flooring and wall textures, subtle architectural detailing, and balanced '
    'colour temperature and exposure. Any environmental enhancements must not obstruct, hide or alter existing '
    'furniture.\n'
    'VISUAL PRESENTATION. Keep the exact camera position, angle, framing and field of view of this view; do not '
    'crop or zoom. Realistic perspective and depth, clear visibility of the actual furniture products, natural '
    'lighting and shadows, high-resolution textures, physically based rendering, photorealistic material '
    'response, cinematic but realistic presentation quality.\n'
    'FINAL OBJECTIVE. Make the supplied office project look like a photograph of a completed, professionally '
    'executed corporate office, comparable to premium architectural visualization used by international furniture '
    'manufacturers and commercial interior design firms.\n'
    'CRITICAL INSTRUCTION: the original client layout, the actual Rockworth chair models and the actual '
    'Workstation Designer products must remain unchanged. Improve the rendering and presentation, not the '
    'underlying products or design.'
)


def office_render_prompt(style: str, lighting: str, mood: str) -> str:
    return ("Transform the supplied 3D office scene into a premium, photorealistic corporate interior visualization.\n"
            f"Style: {style}. Lighting: {lighting}. Mood: {mood}.\n" + OFFICE_RENDER_BRIEF)


ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]

lock = threading.Lock()


def load_state() -> dict:
    try:
        with open(STATE_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"day": "", "day_count": 0, "ips": {}}


def save_state(state: dict) -> None:
    os.makedirs(os.path.dirname(STATE_FILE), exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(state, f)
    os.replace(tmp, STATE_FILE)


def take_slot(ip: str) -> str | None:
    """Reserve one request for this IP. Returns an error message if a limit is reached."""
    now = time.time()
    today = time.strftime("%Y-%m-%d", time.gmtime(now))
    with lock:
        st = load_state()
        if st.get("day") != today:
            st["day"], st["day_count"] = today, 0
        ips = {k: [t for t in v if now - t < 3600] for k, v in st.get("ips", {}).items()}
        ips = {k: v for k, v in ips.items() if v}
        if st["day_count"] >= PER_DAY:
            return "Today's limit for AI pictures has been reached. Please try again tomorrow."
        if len(ips.get(ip, [])) >= PER_IP_HOUR:
            wait = max(1, round((3600 - (now - min(ips[ip]))) / 60))
            return (f"You've used the {PER_IP_HOUR} AI pictures allowed per hour (removing furniture, AI pictures "
                    f"and re-furnishing share them). Please try again in {wait} minute{'s' if wait != 1 else ''}.")
        ips.setdefault(ip, []).append(now)
        st["ips"], st["day_count"] = ips, st["day_count"] + 1
        save_state(st)
    return None


def image_type(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def nearest_aspect(w: int, h: int) -> str:
    r = w / h
    return min(ASPECTS, key=lambda a: abs(int(a.split(":")[0]) / int(a.split(":")[1]) - r))


def gemini_edit(prompt: str, data: bytes, mime: str, w: int, h: int, extra: tuple = (), model: str = "") -> bytes:
    """Edit `data` (the photo, image 1); `extra` = further (bytes, mime) reference images (image 2, 3…)."""
    images = [(data, mime), *extra]
    body = {
        "contents": [{"parts": [
            {"text": prompt},
            *({"inline_data": {"mime_type": m, "data": base64.b64encode(d).decode()}} for d, m in images),
        ]}],
        "generationConfig": {
            "responseModalities": ["IMAGE"],
            "imageConfig": {"aspectRatio": nearest_aspect(w, h)} if w and h else {},
        },
    }
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model or MODEL}:generateContent",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": API_KEY},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.load(r)
    for cand in resp.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            inline = part.get("inline_data") or part.get("inlineData")
            if inline and inline.get("data"):
                return base64.b64decode(inline["data"])
    raise RuntimeError("model returned no image: " + json.dumps(resp)[:300])


quote_lock = threading.Lock()
quote_hits: dict = {}
DWG2DXF = os.environ.get("DWG2DXF", "dwg2dxf")
CAD_PER_IP_HOUR = int(os.environ.get("CAD_PER_IP_HOUR", "30"))
CAD_MAX_BYTES = 30 * 1024 * 1024                   # DWG upload, as the editor allows (nginx: 31m on /cad-convert)
CAD_MAX_DXF = 150 * 1024 * 1024                    # converted drawing, bytes
cad_hits: dict = {}


def cad_slot(ip: str) -> bool:
    now = time.time()
    with quote_lock:
        hits = [t for t in cad_hits.get(ip, []) if now - t < 3600]
        if len(hits) >= CAD_PER_IP_HOUR:
            cad_hits[ip] = hits
            return False
        cad_hits[ip] = hits + [now]
        return True


def is_dwg(data: bytes) -> bool:
    """DWG files start with their version, AC1012 (R13) … AC1032 (2018+)."""
    return len(data) > 128 and data[:4] == b"AC10" and data[4:6].isdigit()


def dwg_to_dxf(data: bytes) -> bytes:
    """The DWG as ASCII DXF. Raises ValueError (not readable) or TimeoutError."""
    import subprocess, tempfile
    with tempfile.TemporaryDirectory(prefix="cad-") as work:
        src, out = os.path.join(work, "in.dwg"), os.path.join(work, "out.dxf")
        with open(src, "wb") as f:
            f.write(data)
        try:
            done = subprocess.run([DWG2DXF, "-y", "-o", out, src], capture_output=True, timeout=120, cwd=work)
        except subprocess.TimeoutExpired as e:
            raise TimeoutError from e
        # dwg2dxf reports recoverable problems with a non-zero code but still writes the drawing.
        if not os.path.exists(out) or os.path.getsize(out) < 64:
            raise ValueError(done.stderr.decode(errors="replace")[-300:])
        if os.path.getsize(out) > CAD_MAX_DXF:
            raise OverflowError
        with open(out, "rb") as f:
            dxf = f.read()
        if SOLID_ENTITY.search(dxf):
            try:
                dxf = add_solid_boxes(dxf, solid_outlines(src, work))
            except Exception as e:                      # the drawing still goes out, as dwg2dxf wrote it
                print("cad-convert: solid outlines skipped:", repr(e)[:200], flush=True)
        return dxf


DWGREAD = os.environ.get("DWGREAD", "dwgread")
SOLID_ENTITY = re.compile(rb"\n\s*0\r?\n(3DSOLID|REGION|BODY)\r?\n")
CAD_MAX_JSON = 600 * 1024 * 1024


def solid_outlines(src: str, work: str) -> dict:
    """AutoCAD 2013+ keeps a 3D solid's shape as binary ACIS, which dwg2dxf leaves out; but the DWG also holds
    each solid's wireframe (its edges as points), which dwgread decodes. Per solid handle: the box round those
    points in the block's own coordinates, or, for a solid without a wireframe, the one point AutoCAD keeps
    (near its middle). The editor places them through the blocks, as it does lines."""
    import subprocess
    out = os.path.join(work, "solids.json")
    subprocess.run([DWGREAD, "-O", "JSON", "-o", out, src], capture_output=True, timeout=120, cwd=work)
    if not os.path.exists(out) or os.path.getsize(out) > CAD_MAX_JSON:
        return {}
    with open(out, "rb") as f:
        objs = json.loads(f.read().decode("utf-8", errors="replace")).get("OBJECTS", [])
    found = {}
    for o in objs:
        if o.get("entity") not in ("3DSOLID", "REGION", "BODY"):
            continue
        handle = o.get("handle")
        if not isinstance(handle, list) or not handle:
            continue
        pts = [p for w in o.get("wires") or [] if not w.get("transform_present")
               for p in w.get("points") or [] if isinstance(p, list) and len(p) == 3]
        if pts:
            lo = [min(p[i] for p in pts) for i in range(3)]
            hi = [max(p[i] for p in pts) for i in range(3)]
            found[handle[-1]] = "BOX " + " ".join(f"{v:.6g}" for v in lo + hi)
        elif isinstance(o.get("point"), list) and len(o["point"]) == 3:
            found[handle[-1]] = "PT " + " ".join(f"{v:.6g}" for v in o["point"])
    return found


def add_solid_boxes(dxf: bytes, outlines: dict) -> bytes:
    """Each 3D solid in the DXF gets its outline as extended data (1001 OFFICEIN / 1000 BOX x0 y0 z0 x1 y1 z1,
    or 1000 PT x y z), matched by its handle."""
    if not outlines:
        return dxf
    nl = b"\r\n" if b"\r\n" in dxf[:200] else b"\n"
    lines = dxf.split(nl)
    out, pending, solid, i = [], None, False, 0
    while i + 1 < len(lines):
        code, value = lines[i].strip(), lines[i + 1]
        if code == b"0":
            if pending:
                out += [b"1001", b"OFFICEIN", b"1000", pending.encode()]
            pending = None
            solid = value.strip() in (b"3DSOLID", b"REGION", b"BODY")
        elif code == b"5" and solid and pending is None:
            try:
                pending = outlines.get(int(value.strip(), 16))
            except ValueError:
                pending = None
        out += [lines[i], value]
        i += 2
    out += lines[i:]
    return nl.join(out)


def quote_slot(ip: str) -> bool:
    now = time.time()
    with quote_lock:
        hits = [t for t in quote_hits.get(ip, []) if now - t < 3600]
        if len(hits) >= QUOTES_PER_IP_HOUR:
            quote_hits[ip] = hits
            return False
        quote_hits[ip] = hits + [now]
        return True


FINISH_MATERIALS = {"plain": "Smooth", "linen": "Linen", "chenille": "Chenille", "boucle": "Bouclé",
                    "velvet": "Velvet", "leather": "Leather"}
_re = __import__("re")


def clean_finish(f) -> dict | None:
    """The colour/material (or photographed fabric) chosen in the room composer, validated.
    The label is built here, never taken from the request."""
    if f is None:
        return None
    if not isinstance(f, dict):
        raise ValueError("Invalid finish.")
    look = f.get("look")
    if look is not None:
        if not (isinstance(look, str) and _re.fullmatch(r"[a-z0-9-]{1,40}", look)):
            raise ValueError("Invalid finish.")
        return {"look": look, "label": "Fabric: " + " ".join(w.capitalize() for w in look.split("-") if w)}
    colour, material = f.get("colour"), f.get("material")
    if not (isinstance(colour, str) and _re.fullmatch(r"#[0-9a-fA-F]{6}", colour)) or material not in FINISH_MATERIALS:
        raise ValueError("Invalid finish.")
    return {"colour": colour.lower(), "material": material,
            "label": f"Colour {colour.upper()} · {FINISH_MATERIALS[material]}"}


def make_quote(body: dict) -> dict:
    """Validate a quote request against the product file and price it server-side."""
    import secrets
    with open(PRODUCTS_FILE) as f:
        catalog = json.load(f)
    by_id = {p["productId"]: p for p in catalog["products"]}
    items = body.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 50:
        raise ValueError("Add between 1 and 50 items.")
    lines = []
    for it in items:
        if not isinstance(it, dict):
            raise ValueError("Invalid item.")
        p = by_id.get(str(it.get("productId", "")))
        v = next((v for v in (p or {}).get("variants", []) if v["id"] == str(it.get("variantId", ""))), None)
        if p is None or v is None:
            raise ValueError("One of the items is no longer available. Please reload the page.")
        qty = it.get("qty")
        if not isinstance(qty, int) or not 1 <= qty <= 50:
            raise ValueError("Quantities must be between 1 and 50.")
        line = {"productId": p["productId"], "code": p["code"], "name": p["name"], "url": p["url"],
                "variantId": v["id"], "variant": v["title"] if v["title"] != "Default Title" else "",
                "sku": v.get("sku"), "unitPrice": v["price"], "qty": qty,
                "lineTotal": round(v["price"] * qty, 2)}
        f = it.get("finish")
        if isinstance(f, dict) and set(f) == {"option"}:
            # A real finish chosen in the Workplace / House plan (#items=…:o-<value>): one of the chosen variant's own
            # option values (so it is what is priced); the label is built here.
            if not isinstance(f["option"], str) or f["option"] not in v.get("options", []):
                raise ValueError("Invalid finish.")
            finish = {"option": f["option"], "label": "Finish: " + f["option"]}
        else:
            finish = clean_finish(f)
        if finish:
            line["finish"] = finish
        lines.append(line)
    c = body.get("contact") or {}
    name = str(c.get("name", "")).strip()[:100]
    email = str(c.get("email", "")).strip()[:254]
    phone = str(c.get("phone", "")).strip()[:30]
    notes = str(c.get("notes", "")).strip()[:1000]
    if not name:
        raise ValueError("Please enter your name.")
    if not EMAIL_RE.match(email):
        raise ValueError("Please enter a valid email address.")
    now = time.gmtime()
    number = "Q-" + time.strftime("%y%m%d", now) + "-" + secrets.token_hex(2).upper()
    quote = {
        "number": number, "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", now),
        "validUntil": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 30 * 86400)),
        "currency": catalog.get("currency", "USD"), "pricesAsOf": catalog.get("pricesAsOf"),
        "priceNote": catalog.get("priceNote"),
        "source": str(body.get("source", ""))[:20], "status": "new",
        "contact": {"name": name, "email": email, "phone": phone, "notes": notes},
        "lines": lines, "subtotal": round(sum(l["lineTotal"] for l in lines), 2),
    }
    os.makedirs(QUOTES_DIR, exist_ok=True)
    with open(os.path.join(QUOTES_DIR, number + ".json"), "x") as f:
        json.dump(quote, f, indent=1)
    return quote


def list_quotes() -> list:
    out = []
    if os.path.isdir(QUOTES_DIR):
        for n in os.listdir(QUOTES_DIR):
            if n.endswith(".json"):
                try:
                    with open(os.path.join(QUOTES_DIR, n)) as f:
                        out.append(json.load(f))
                except (OSError, ValueError):
                    pass
    return sorted(out, key=lambda q: q.get("createdAt", ""), reverse=True)


_handoff = None
_handoff_lock = threading.Lock()


def handoff_store() -> "room_handoff.HandoffStore":
    """Created on first use, so importing this module touches no directories."""
    global _handoff
    with _handoff_lock:
        if _handoff is None:
            _handoff = room_handoff.HandoffStore(HANDOFF_DIR, PRODUCTS_FILE, clean_finish, image_type,
                                                 ttl_s=HANDOFF_TTL, max_bytes=MAX_BYTES,
                                                 create_per_ip_hour=HANDOFF_PER_IP_HOUR)
        return _handoff


class Handler(BaseHTTPRequestHandler):
    server_version = "showroom-api"

    def client_ip(self) -> str:
        return self.headers.get("X-Real-IP") or self.client_address[0]

    def read_json(self, limit: int = 16 * 1024):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= limit:
            raise room_handoff.HandoffError(413 if n else 400, "Invalid request.")
        try:
            return json.loads(self.rfile.read(n))
        except ValueError:
            raise room_handoff.HandoffError(400, "Invalid request.")

    def handoff(self, method: str, path: str, query: str) -> None:
        """/handoff, /handoff/<id>, /handoff/<id>/{product,photo,status}"""
        from urllib.parse import parse_qs
        parts = path.strip("/").split("/")
        token = self.headers.get("X-Handoff-Token", "")
        store = handoff_store()
        try:
            if len(parts) == 1 and method == "POST":
                out = store.create(self.read_json(), self.client_ip())
            elif len(parts) == 2 and method == "GET":
                since = parse_qs(query).get("since", [None])[0]
                out = store.get(parts[1], token, int(since) if since and since.isdigit() else None)
            elif len(parts) == 3 and parts[2] == "photo" and method == "GET":
                data, mime = store.photo(parts[1], token)
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                self.wfile.write(data)
                return
            elif len(parts) == 3 and parts[2] == "photo" and method == "POST":
                n = int(self.headers.get("Content-Length") or 0)
                if n > MAX_BYTES:
                    raise room_handoff.HandoffError(413, "That photo is too large.")
                data = self.rfile.read(n) if n > 0 else b""
                if len(data) < n:
                    raise room_handoff.HandoffError(400, "The upload was interrupted. Please try again.")
                out = store.upload(parts[1], token, data)
            elif len(parts) == 3 and parts[2] == "product" and method == "POST":
                out = store.set_product(parts[1], token, self.read_json())
            elif len(parts) == 3 and parts[2] == "status" and method == "POST":
                out = store.set_status(parts[1], token, self.read_json())
            else:
                raise room_handoff.HandoffError(404, "not found")
        except room_handoff.HandoffError as e:
            return self.error(e.code, e.msg)
        except OSError as e:
            self.log_error("handoff failed: %s", e)
            return self.error(502, "Something went wrong. Please try again.")
        self.send(200, json.dumps(out).encode())

    def send(self, code: int, body: bytes, ctype: str = "application/json", headers: dict | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def error(self, code: int, msg: str) -> None:
        self.send(code, json.dumps({"error": msg}).encode())

    def do_GET(self):
        path, _, query = self.path.partition("?")
        path = path.rstrip("/")
        if path == "/handoff" or path.startswith("/handoff/"):
            return self.handoff("GET", path, query)
        if path == "/health":
            return self.send(200, b'{"ok":true}')
        # Quote list for the store. nginx requires a password on /showroom/api/quotes.
        if path == "/quotes":
            return self.send(200, json.dumps(list_quotes()).encode())
        if path.startswith("/quotes/"):
            n = path.rsplit("/", 1)[1]
            if __import__("re").fullmatch(r"Q-\d{6}-[0-9A-F]{4}", n) and os.path.exists(os.path.join(QUOTES_DIR, n + ".json")):
                with open(os.path.join(QUOTES_DIR, n + ".json"), "rb") as f:
                    return self.send(200, f.read())
            return self.error(404, "Quote not found.")
        self.error(404, "not found")

    def plan_import(self, data: bytes, mime: str, px_per_cm=None):
        import subprocess, tempfile
        ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[mime]
        with tempfile.TemporaryDirectory(prefix="plan-") as work:   # deleted on exit, success or not
            src = os.path.join(work, "in" + ext)
            with open(src, "wb") as f:
                f.write(data)
            try:
                done = subprocess.run([PLAN_PYTHON, PLAN_WORKER, src, work] + ([repr(px_per_cm)] if px_per_cm else []), capture_output=True, timeout=120,
                                      env={**os.environ, "GEMINI_API_KEY": API_KEY})
            except subprocess.TimeoutExpired:
                return self.error(502, "Reading the plan took too long. Please try again.")
            if done.returncode != 0:
                err = done.stderr.decode(errors="replace")[-400:]
                self.log_error("plan-import failed: %s", err)
                if "cannot set the scale" in err or "No room" in err:
                    return self.error(422, "Couldn't find walls that enclose a room in this image. Use a floor plan with the walls drawn clearly: solid, or as double lines as in an AutoCAD export (PNG or JPG, at least 1000 px wide).")
                return self.error(502, "Couldn't convert this plan. Please try another image.")
            return self.send(200, done.stdout, "application/json")

    def cad_convert(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return self.error(400, "No drawing received.")
        if n > CAD_MAX_BYTES:
            return self.error(413, "That drawing is too large (30 MB at most). Save just the piece of furniture as its own file.")
        data = self.rfile.read(n)
        if not is_dwg(data):
            return self.error(415, "That is not an AutoCAD DWG file.")
        if not cad_slot(self.headers.get("X-Real-IP") or self.client_address[0]):
            return self.error(429, f"You can convert up to {CAD_PER_IP_HOUR} drawings per hour. Please try again later.")
        try:
            out = dwg_to_dxf(data)
        except TimeoutError:
            return self.error(502, "Converting the drawing took too long. Save it as DXF in AutoCAD and import that.")
        except OverflowError:
            return self.error(413, "That drawing is too large once converted. Save just the piece of furniture as its own file.")
        except (ValueError, OSError) as e:
            self.log_error("cad-convert failed: %s", e)
            return self.error(422, "Couldn't read this DWG file. Save it as DXF in AutoCAD (Save As → DXF) and import that.")
        # DXF is text, several times the DWG's size: gzipped it is 6–12× smaller, which is what makes a
        # large layout arrive on a slow connection (nginx does not compress proxied answers).
        if "gzip" in (self.headers.get("Accept-Encoding") or ""):
            import gzip
            return self.send(200, gzip.compress(out, 6), "text/plain; charset=utf-8", {"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
        self.send(200, out, "text/plain; charset=utf-8")

    def replace_furniture(self):
        """POST /replace-furniture  JSON {photo, chair, table?}: base64 JPEG/PNG/WebP images. The photo is
        the meeting room as photographed (with its furniture); 200 → the same photo with every chair (and
        the table, if a table image is sent) replaced. Same limits as the other image endpoints."""
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return self.error(400, "No image received.")
        if n > MAX_BYTES * 4 // 3 + 4096:
            return self.error(413, "The images are too large.")
        try:
            body = json.loads(self.rfile.read(n))
            imgs = {k: base64.b64decode(body[k], validate=True) for k in ("photo", "chair", "table")
                    if isinstance(body, dict) and isinstance(body.get(k), str) and body[k]}
        except (ValueError, TypeError):
            return self.error(400, "Invalid request.")
        if "photo" not in imgs or "chair" not in imgs:
            return self.error(400, "Send the room photo and the chair picture.")
        if sum(len(v) for v in imgs.values()) > REPLACE_MAX_BYTES:
            return self.error(413, "The images are too large.")
        mimes = {k: image_type(v) for k, v in imgs.items()}
        if not all(mimes.values()):
            return self.error(415, "Please send JPEG, PNG or WebP images.")
        msg = take_slot(self.headers.get("X-Real-IP") or self.client_address[0])
        if msg:
            return self.error(429, msg)
        table = "table" in imgs
        extra = [(imgs["chair"], mimes["chair"])] + ([(imgs["table"], mimes["table"])] if table else [])
        try:
            w = int(self.headers.get("X-Image-Width") or 0)
            h = int(self.headers.get("X-Image-Height") or 0)
            out = gemini_edit(replace_prompt(table), imgs["photo"], mimes["photo"], w, h, tuple(extra), REPLACE_MODEL)
        except urllib.error.HTTPError as e:
            self.log_error("gemini HTTP %s: %s", e.code, e.read()[:300])
            return self.error(502, "The image service is unavailable right now. Please try again.")
        except Exception as e:  # noqa: BLE001 - report any model failure as a 502
            self.log_error("replace-furniture failed: %s", e)
            return self.error(502, "Couldn't process this photo. Please try again.")
        self.send(200, out, image_type(out) or "image/png")

    def do_POST(self):
        path, _, query = self.path.partition("?")
        if path == "/handoff" or path.startswith("/handoff/"):
            return self.handoff("POST", path.rstrip("/"), query)
        if path == "/quote":
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n <= 64 * 1024:
                return self.error(413, "Quote request too large.")
            try:
                body = json.loads(self.rfile.read(n))
            except ValueError:
                return self.error(400, "Invalid quote request.")
            ip = self.headers.get("X-Real-IP") or self.client_address[0]
            if not quote_slot(ip):
                return self.error(429, f"You can request up to {QUOTES_PER_IP_HOUR} quotes per hour. Please try again later.")
            try:
                quote = make_quote(body if isinstance(body, dict) else {})
            except ValueError as e:
                return self.error(400, str(e))
            except OSError as e:
                self.log_error("quote save failed: %s", e)
                return self.error(502, "The quote could not be saved. Please try again.")
            return self.send(200, json.dumps(quote).encode())
        if path == "/replace-furniture":
            return self.replace_furniture()
        if path == "/cad-convert":
            return self.cad_convert()
        px_per_cm = None
        if path == "/plan-import":
            prompt = None
            from urllib.parse import parse_qs
            raw = parse_qs(query).get("px_per_cm", [""])[0]
            if raw:                                  # a DWG / DXF layout drawn at a known scale by the editor
                try:
                    px_per_cm = float(raw)
                except ValueError:
                    px_per_cm = -1.0
                if not 0.02 <= px_per_cm <= 20:
                    return self.error(400, "Bad scale.")
        elif path == "/clear-room":
            prompt = PROMPT
        elif path == "/blend":
            prompt = BLEND_PROMPT
        elif path == "/render":
            from urllib.parse import parse_qs
            q = {k: v[0] for k, v in parse_qs(query).items()}
            style, lighting, mood = q.get("style", "photorealistic"), q.get("lighting", "natural daylight"), q.get("mood", "warm and inviting")
            if style not in RENDER_STYLES or lighting not in RENDER_LIGHTING or mood not in RENDER_MOODS:
                return self.error(400, "Unknown style, lighting or mood.")
            office = self.headers.get("X-Site") == "officein"
            prompt = (office_render_prompt if office else render_prompt)(style, lighting, mood)
        else:
            return self.error(404, "not found")
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return self.error(400, "No image received.")
        if n > MAX_BYTES:
            return self.error(413, "That image is too large.")
        data = self.rfile.read(n)
        mime = image_type(data)
        if not mime:
            return self.error(415, "Please upload a JPEG, PNG or WebP photo.")
        ip = self.headers.get("X-Real-IP") or self.client_address[0]
        msg = take_slot(ip)
        if msg:
            return self.error(429, msg)
        if path == "/plan-import":
            return self.plan_import(data, mime, px_per_cm)
        try:
            w = int(self.headers.get("X-Image-Width") or 0)
            h = int(self.headers.get("X-Image-Height") or 0)
            out = gemini_edit(prompt, data, mime, w, h)
        except urllib.error.HTTPError as e:
            self.log_error("gemini HTTP %s: %s", e.code, e.read()[:300])
            return self.error(502, "The image service is unavailable right now. Please try again.")
        except Exception as e:  # noqa: BLE001 - report any model failure as a 502
            self.log_error("clear-room failed: %s", e)
            return self.error(502, "Couldn't process this image. Please try again.")
        self.send(200, out, image_type(out) or "image/png")

    def log_message(self, fmt, *args):  # no per-request access log (no client IPs in the journal)
        pass

    def log_error(self, fmt, *args):     # errors still go to the journal (stderr)
        import sys
        print("showroom-api: " + (fmt % args), file=sys.stderr, flush=True)


if __name__ == "__main__":
    if not API_KEY:
        raise SystemExit("GEMINI_API_KEY is not set")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
