"""Write a self-contained demo page (images inlined, so it works from file://)."""
import base64
import json
import os
from pathlib import Path

from .config import ROOMS

HERE = Path(__file__).parent

# Per room: name, furniture categories offered, and a starting layout. Positions are fractions
# of the stage: cx = centre x, floor = where the piece meets the floor, w = object width.
ROOM_SETUP = {
    "living-room": {"name": "Living room", "cats": ["sofa", "chair", "coffee-table"], "start": [
        {"cat": "sofa", "cx": .64, "floor": .87, "w": .50},
        {"cat": "coffee-table", "cx": .47, "floor": .985, "w": .34},
        {"cat": "chair", "cx": .19, "floor": .92, "w": .22},
        {"cat": "chair", "nth": 1, "cx": .87, "floor": .985, "w": .20, "flip": True}]},
    "bedroom": {"name": "Bedroom", "cats": ["bed", "chair"], "start": [
        {"cat": "bed", "cx": .36, "floor": .9, "w": .52},
        {"cat": "chair", "cx": .84, "floor": .93, "w": .2, "flip": True}]},
    "dining": {"name": "Dining room", "cats": ["dining-table", "dining-chair"], "start": [
        # Chair photos face the camera, so chairs go behind the table and at its ends (turned in).
        {"cat": "dining-table", "cx": .5, "floor": .9, "w": .46},
        {"cat": "dining-chair", "cx": .41, "floor": .79, "w": .115},
        {"cat": "dining-chair", "cx": .59, "floor": .79, "w": .115, "flip": True},
        {"cat": "dining-chair", "cx": .22, "floor": .87, "w": .13, "turn": 20},
        {"cat": "dining-chair", "cx": .78, "floor": .87, "w": .13, "flip": True, "turn": -20}]},
}


def _data_uri(path: Path) -> str:
    mime = {"webp": "image/webp", "png": "image/png", "jpg": "image/jpeg"}[path.suffix[1:]]
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def _rooms(out_root: Path) -> list[dict]:
    rooms = []
    for rid, setup in ROOM_SETUP.items():
        room = ROOMS[rid]
        if not room.image.exists():
            continue
        d = out_root / "rooms" / rid
        entry = {"id": rid, **setup, "floors": [{"id": "original", "name": "Original", "tintable": False,
                                                  "src": _data_uri(room.image)}],
                 "wallShading": None, "floorShading": None}
        if (d / "room.json").exists():
            meta = json.loads((d / "room.json").read_text())
            entry["wallShading"] = _data_uri(d / meta["wallShading"])
            entry["floorShading"] = _data_uri(d / meta["floorShading"])
            entry["floors"] = [{"id": f["id"], "name": f["name"], "tintable": f["tintable"],
                                "src": _data_uri(d / f["image"])} for f in meta["floors"]]
        rooms.append(entry)
    return rooms


# Meeting room tab: a sample floor plan shown until the visitor uploads their own, and a sample room
# photo (an empty meeting room, AI-generated, with its floor corners) for the Room photo view.
MEETING_SAMPLE = HERE.parent / "rooms" / "meeting-room" / "sample-plan.jpg"
MEETING_PHOTO = HERE.parent / "rooms" / "meeting-room" / "photo.json"


# Sites built from this page. officein (medharank.com/officein): the office showroom, the plan editor
# only for now (meeting: False hides the Meeting room tab; set it True to bring the tab back). showroomin: the home showroom with the Living/Bedroom/Dining room tabs.
# Choose with SHOWROOM_SITE (default officein).
SITES = {
    # Office showroom: real office chairs (Rockworth) instead of the home lounge chairs.
    "officein": {"rooms": False, "planName": "Workplace plan", "meeting": False, "hide": ["emma-chair", "wallace-chair"],
                 "categories": ["chair", "dining-chair", "dining-table"],      # what the Meeting room offers
                 # Header above the plan editor (Workplace plan tab): brand and product name.
                 "brand": {"name": "Rockworth", "product": "Workspace Planner"}},
    # The Meeting room page the OfficeIn planner shows inside its shell (meeting.html?embed=1, next to the
    # office page): chair filling on a plan and the room photo composer, with the office chairs.
    "officein-meeting": {"rooms": False, "planName": "Workplace plan", "meeting": True, "hide": ["emma-chair", "wallace-chair"],
                         "categories": ["chair", "dining-chair", "dining-table"], "out": "meeting.html"},
    "showroomin": {"rooms": True, "planName": "House plan"},
}


def _plan_only_start(html: str, site: dict) -> str:
    """A site that is only the plan editor (no room tabs, no Meeting room) opens on it as written: the
    page's script, at the end of a page of several MB, would otherwise show the room composer until it
    runs. Plan mode, the brand header and its texts are set in the markup, and the editor's frame starts
    loading at once."""
    if site.get("rooms") or site.get("meeting") is not False:
        return html
    from html import escape
    brand = site.get("brand")
    html = html.replace("<body>", f'<body class="plan{" brand" if brand else ""}">', 1)
    html = html.replace('<iframe id="planFrame" ', '<iframe id="planFrame" src="plan/" ', 1)
    # No tab bars (a lone tab is left out): hidden from the start, so the header does not shift up later.
    html = html.replace('<div class="tabs" id="roomTabs"></div>', '<div class="tabs" id="roomTabs" hidden></div>', 1)
    html = html.replace('<div class="tabs meetviews" id="meetViews"></div>', '<div class="tabs meetviews" id="meetViews" hidden></div>', 1)
    html = html.replace('<span class="planNameLc">house plan</span>', f'<span class="planNameLc">{escape(site["planName"].lower())}</span>')
    if brand:
        html = html.replace('<span id="brandName"></span>', f'<span id="brandName">{escape(brand["name"])}</span>', 1)
        html = html.replace('<span class="planhead-title" id="brandProduct"></span>',
                            f'<span class="planhead-title" id="brandProduct">{escape(brand["product"])}</span>', 1)
        html = html.replace("<title>Room Composer</title>", f"<title>{escape(brand['name'])} {escape(brand['product'])}</title>", 1)
    return html


def _site() -> dict:
    name = os.environ.get("SHOWROOM_SITE", "officein")
    if name not in SITES:
        raise SystemExit(f"SHOWROOM_SITE must be one of {', '.join(SITES)}")
    return SITES[name]


def _meeting() -> dict:
    out = {"sample": _data_uri(MEETING_SAMPLE) if MEETING_SAMPLE.exists() else None, "photo": None, "photoFloor": None}
    if MEETING_PHOTO.exists():
        meta = json.loads(MEETING_PHOTO.read_text())
        out["photo"] = _data_uri(MEETING_PHOTO.parent / meta["photo"])
        out["photoFloor"] = meta["floor"]
    return out


# Colour correction for the 3D view (linear RGB multipliers on the model's base colour), so each AI
# model matches its product photo. Measured in the page's own renderer: mean colour of the lit half
# of the piece, photo ÷ 3D render, front view, two passes (2026-11-27, full-detail models in models3d/).
MODEL_TINT = {
    "nash-sofa": [0.616, 0.575, 0.534],      # model came out lighter than the leather
    "raleigh-sofa": [0.874, 0.823, 0.787],   # slightly bright and cool
    "emma-chair": [1.632, 1.63, 1.673],     # model came out too dark
    "wallace-chair": [0.697, 0.721, 1.034],  # model came out mustard; photo is cinnamon bouclé
}


# Custom colour in 3D, per piece and material: multiplier so the 3D piece's median colour equals the
# chosen colour, as in the photo recolour. Needed because each AI model's texture has a different
# share of hidden dark areas. Median (not mean) so gloss/sheen highlights don't skew it. Measured in
# the page over grey, burgundy and blue (tools: median of the middle 20% of piece pixels).
FINISH_GAIN = {
    "nash-sofa": {"plain": 0.754, "linen": 0.834, "chenille": 0.691, "boucle": 0.648, "velvet": 0.924, "leather": 0.877},
    "raleigh-sofa": {"plain": 0.721, "linen": 0.804, "chenille": 0.695, "boucle": 0.627, "velvet": 0.923, "leather": 1.025},
    "emma-chair": {"plain": 1.287, "linen": 1.335, "chenille": 1.237, "boucle": 1.021, "velvet": 1.63, "leather": 1.96},
    "wallace-chair": {"plain": 1.322, "linen": 1.296, "chenille": 1.245, "boucle": 0.998, "velvet": 1.703, "leather": 1.959},
}


def _model_url(plan_id: str | None, assets_dir: Path) -> str | None:
    """3D model for the composer's 3D view: the full-detail one if built (out/showroom/models3d/,
    deployed next to the page), else the House plan editor's lighter model (served at plan/models/)."""
    if not plan_id:
        return None
    if (assets_dir.parent / "showroom" / "models3d" / f"{plan_id}.glb").exists():
        return f"models3d/{plan_id}.glb"
    return f"plan/models/{plan_id}.glb"


def write(assets_dir: Path) -> Path:
    shop_file = assets_dir.parent / 'showroom' / 'products.json'     # from `pipeline products`
    shop = {p['handle']: p for p in json.loads(shop_file.read_text())['products']} if shop_file.exists() else {}
    products = []
    for meta_path in sorted(assets_dir.glob("*/asset.json")):
        meta = json.loads(meta_path.read_text())
        d = meta_path.parent
        looks = [{"id": k, "name": meta.get("fabrics", {}).get(k, "As photographed" if k == "original" else k),
                  "src": _data_uri(d / v["image"])} for k, v in meta["looks"].items()]
        rec = meta.get("recolor")
        products.append({
            "id": meta["id"], "name": meta.get("name", meta["id"]), "category": meta.get("category", "sofa"),
            "looks": looks,
            "code": shop.get(meta["id"], {}).get("code"), "productId": shop.get(meta["id"], {}).get("productId"),
            "priceFrom": shop.get(meta["id"], {}).get("priceFrom"),
            "model": _model_url(shop.get(meta["id"], {}).get("planId"), assets_dir),
            "planId": shop.get(meta["id"], {}).get("planId"),          # House plan editor catalogue id
            "modelTint": MODEL_TINT.get(meta["id"]),
            "finishGain": FINISH_GAIN.get(meta["id"]),
            "neutral": _data_uri(d / rec["base"]) if rec else None,
            "shading": _data_uri(d / rec["shading"]) if rec else None,
        })
    hide = set(_site().get("hide", []))
    cats = _site().get("categories")
    products = [p for p in products if p["id"] not in hide and (not cats or p["category"] in cats)]
    html = (HERE / "web/demo.html").read_text()
    html = html.replace("/*RECOLOR_JS*/", (HERE / "web/recolor.js").read_text())
    html = html.replace("/*SEATS_JS*/", (HERE / "web/seats.js").read_text())
    html = html.replace("\"__PRODUCTS__\"", json.dumps(products))
    html = html.replace("\"__ROOMS__\"", json.dumps(_rooms(assets_dir.parent)))
    html = html.replace("\"__MEETING__\"", json.dumps(_meeting()))
    html = html.replace("\"__SITE__\"", json.dumps(_site()))
    html = _plan_only_start(html, _site())
    out = assets_dir / _site().get("out", "demo.html")
    out.write_text(html)
    return out
