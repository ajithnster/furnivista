"""Parts and products database for the Workplace plan (medharank.com/officein/api/catalog/).

One SQLite file holds the workstation catalogue: materials, parts (with their prices in double- and
single-sided clusters, recipes and labour), the sizes each part is laid out at in the designer
("pieces"), and the finished products saved from the designer. Every change is recorded (what it was,
what it became) so any edit can be looked up and undone.

    GET    /                 {materials, parts, pieces, products}: the whole catalogue
    POST   /components       {name, kind, w, d, h, make, price?, info?}: a new component (Parts Library, Phase 5):
                             a part, the size the designer lays it out at, and its description, in one change
    POST   /parts            {parts: [{part, piece}]}: add parts (e.g. a stretched size kept as a part of
                             its own) with the size they are laid out at. An id already there with the same
                             content is fine; a different one is refused (409). 200 → the catalogue
    POST   /products         {name, build, partColors, id?}: save a finished product; the same name (any
                             case) is replaced. With the id of a product (editing it), that product is
                             updated, and renamed to name; a name another product has is refused (409).
                             200 → the product
    DELETE /products/<id>    take a product out of the catalogue
    POST   /families         {name, description?, rules}: a product family (Phase 6): related workstation
                             configurations sharing permitted sides, seats, dimension ranges (mm), presets
                             and component choices. 200 → the family
    PUT    /families/<id>    {name?, description?, rules?, version}: change it; version is the one edited (a family
                             changed elsewhere since is refused, 409). Each change makes the next version, so a
                             saved configuration can tell its family changed after it was configured
    POST   /families/<id>/(archive|restore)
    GET    /changes          the latest changes (newest first)

The furniture catalogue (the Furniture Library: products of any manufacturer, with their picture and 3D model).
Pictures and GLB models are kept in the plan assets below (sent there first; an item names them by hash).

    GET    /items                    {items, categories}: every catalogue product (archived ones too)
    POST   /items                    {item}: add a product. 409 when its SKU (or a variant's) is taken
    PUT    /items/<id>               {item, updatedAt}: change it; updatedAt is the version edited, so a product
                                     changed elsewhere since is refused (409) instead of overwritten
    POST   /items/<id>/archive       take it out of the library and the editor (plans placed with it still work)
    POST   /items/<id>/restore       bring an archived product back
    DELETE /items/<id>               delete it; refused (409) while any plan (the bin too) uses it: archive it then
    GET    /categories               [{id, name, parent, sort}]
    POST   /categories               {name, parent?}: add one (a parent makes it a subcategory)
    PUT    /categories/<id>          {name?, parent?, sort?}
    DELETE /categories/<id>          refused (409) while products or subcategories use it

Saved plans (the editor's project library, shared by everyone behind the /officein login; nginx proxies
/officein/api/projects/ to /projects/ here). Each save carries the revision it was based on, so a plan
changed elsewhere since (another tab or person) is refused (409) instead of overwritten. Large images
inside a plan (an imported drawing, model files) are kept once as assets and the plan refers to them as
"opasset:<sha256>", so autosaves send only the plan itself.

    GET    /projects                 [{id, name, updatedAt, rev}]: the library, newest first
    GET    /projects/thumbnails      {id: dataUrl}
    GET    /projects/<id>            {rev, project}; 410 for a deleted plan, 404 for an unknown one
    GET    /projects/<id>/rev        {rev, deleted}: rev null when there is no such plan
    PUT    /projects/<id>            {rev, project}: rev is the revision this save replaces (null: a new
                                     plan). 200 → {rev}
    DELETE /projects/<id>?rev=N      move a plan to the bin (kept in the database, not listed)
    PUT    /projects/<id>/thumbnail  {rev, dataUrl}: a preview, kept only if the plan is still at rev
    POST   /projects/assets/check    {hashes}: → {missing}
    POST   /projects/assets          the asset's text as the body → {hash}
    GET    /projects/assets/<hash>   the asset's text
    GET    /projects/meta            {id: {customer, type, status}}: what the dashboard shows beside each plan.
                                     Kept apart from the plan itself, so the plan's format is unchanged
    PUT    /projects/<id>/meta       {customer?, type?, status?}: set them (a field left out is kept)

The database starts from SEED_FILE (the cost sheet, exported by tools/workstation-bom/export-seed.ts).
Standard library only. Writes are checked and limited per visitor; no client addresses are stored.

Environment:
    PORT             default 8098 (bind 127.0.0.1; nginx proxies /officein/api/catalog/ here)
    CATALOG_DB       default /var/lib/officein-catalog/catalog.db
    SEED_FILE        default officein_catalog_seed.json next to this file
    WRITES_PER_IP_HOUR  default 120
    PROJECT_WRITES_PER_IP_HOUR  default 20000 (autosaves; an office may share one address)
"""
import contextlib
import hashlib
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8098"))
DB_PATH = os.environ.get("CATALOG_DB", "/var/lib/officein-catalog/catalog.db")
SEED_FILE = os.environ.get("SEED_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "officein_catalog_seed.json"))
WRITES_PER_IP_HOUR = int(os.environ.get("WRITES_PER_IP_HOUR", "120"))
PROJECT_WRITES_PER_IP_HOUR = int(os.environ.get("PROJECT_WRITES_PER_IP_HOUR", "20000"))
MAX_BODY = 512 * 1024
MAX_PROJECT = 24 * 1024 * 1024
MAX_ASSET = 60 * 1024 * 1024
HASH = re.compile(r"^[0-9a-f]{64}$")
ASSET_REF = re.compile(r'"opasset:([0-9a-f]{64})"')

PART_KINDS = {"top", "endPanel", "b1Leg", "midLeg", "glass", "fabric", "modesty", "wireTray", "pedestal", "flipbox", "namePlate"}
MAKE = {"made", "bought", "uncosted"}
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS materials (id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL, rate REAL NOT NULL);
CREATE TABLE IF NOT EXISTS parts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, size TEXT, make TEXT NOT NULL,
  recipe TEXT, labour REAL, other REAL, price_double REAL, price_single REAL,
  based_on TEXT, source TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS pieces (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part TEXT NOT NULL, kind TEXT NOT NULL, w REAL NOT NULL, d REAL NOT NULL, h REAL NOT NULL,
  UNIQUE (part, kind, w, d, h));
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, build TEXT NOT NULL, part_colors TEXT NOT NULL,
  created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, description TEXT, rules TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', version INTEGER NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
  before TEXT, after TEXT);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, updated TEXT NOT NULL,
  thumbnail TEXT, created_at REAL NOT NULL, saved_at REAL NOT NULL, deleted_at REAL);
CREATE TABLE IF NOT EXISTS project_meta (
  id TEXT PRIMARY KEY, customer TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '',
  updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS project_assets (hash TEXT PRIMARY KEY, data TEXT NOT NULL, size INTEGER NOT NULL, created_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, parent TEXT, sort INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_items (
  id TEXT PRIMARY KEY, sku_key TEXT NOT NULL UNIQUE, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
  created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_skus (sku_key TEXT PRIMARY KEY, item TEXT NOT NULL);
"""

# The categories a new catalogue starts with (editable data: renamed, added to or removed in the library).
# Component (part) categories offered on a new catalogue: data, renamed or removed in the Parts Library.
COMPONENT_CATEGORIES = [
    ("Structural components", ["Metal frames", "Legs", "Supporting panels", "Brackets", "Connectors"]),
    ("Work surfaces", ["Tabletops", "Side extensions", "Return tables", "Countertops"]),
    ("Screens and partitions", ["Glass screens", "Fabric screens", "Acoustic panels", "Privacy panels"]),
    ("Storage", ["Pedestals", "Drawer units", "Cabinets", "Shelves"]),
    ("Accessories", ["Cable trays", "Cable ducts", "Power modules", "Monitor arms"]),
]
# The suggested category of a part by the kind of piece the workstation designer lays it out as.
KIND_CATEGORY = {"top": ("Work surfaces", "Tabletops"), "b1Leg": ("Structural components", "Legs"), "midLeg": ("Structural components", "Legs"),
                 "endPanel": ("Structural components", "Supporting panels"), "glass": ("Screens and partitions", "Glass screens"),
                 "fabric": ("Screens and partitions", "Fabric screens"), "modesty": ("Screens and partitions", "Privacy panels"),
                 "wireTray": ("Accessories", "Cable trays"), "flipbox": ("Accessories", "Power modules"), "namePlate": ("Accessories", None),
                 "pedestal": ("Storage", "Pedestals")}

DEFAULT_CATEGORIES = ["Workstations", "Office desks", "Executive desks", "Meeting tables", "Conference tables", "Office chairs",
                      "Visitor chairs", "Sofas and lounge furniture", "Storage cabinets", "Pedestals", "Partitions and screens",
                      "Accessories"]

_lock = threading.Lock()


@contextlib.contextmanager
def connect():
    """A connection for one request: committed if all went well, rolled back if not, then closed."""
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA journal_mode=WAL")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def init():
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    with _lock, connect() as db:
        db.executescript(SCHEMA)
        migrate(db)
        if db.execute("SELECT COUNT(*) FROM parts").fetchone()[0] == 0 and os.path.exists(SEED_FILE):
            with open(SEED_FILE, encoding="utf-8") as f:
                seed = json.load(f)
            for m in seed["materials"]:
                db.execute("INSERT OR REPLACE INTO materials VALUES (?,?,?,?)", (m["id"], m["name"], m["unit"], m["rate"]))
            for p in seed["parts"]:
                insert_part(db, check_part(p, known_materials(db)), "sheet")
            for piece in seed["pieces"]:
                db.execute("INSERT OR IGNORE INTO pieces (part, kind, w, d, h) VALUES (?,?,?,?,?)",
                           (piece["part"], piece["kind"], piece["w"], piece["d"], piece["h"]))
            record(db, "seed", "catalog", os.path.basename(SEED_FILE), None, {"parts": len(seed["parts"]), "pieces": len(seed["pieces"])})
        seeded = db.execute("SELECT 1 FROM changes WHERE action = 'seed' AND entity = 'categories'").fetchone()
        if not seeded and db.execute("SELECT COUNT(*) FROM catalog_categories").fetchone()[0] == 0:
            now = time.time()
            for i, name in enumerate(DEFAULT_CATEGORIES):
                db.execute("INSERT INTO catalog_categories (id, name, parent, sort, created_at, updated_at, scope) VALUES (?,?,?,?,?,?,?)",
                           (f"cat-{secrets.token_hex(5)}", name, None, i, now, now, "product"))
            record(db, "seed", "categories", "default", None, {"names": DEFAULT_CATEGORIES})
        seed_component_categories(db)
        seed_pedestal_component(db)
        seed_b1_family(db)


def migrate(db):
    """Columns added after the first release (Phase 4: parts as components; categories for products or components)."""
    cols = {r[1] for r in db.execute("PRAGMA table_info(parts)")}
    if "info" not in cols:
        db.execute("ALTER TABLE parts ADD COLUMN info TEXT")
    if "status" not in cols:
        db.execute("ALTER TABLE parts ADD COLUMN status TEXT NOT NULL DEFAULT 'active'")
    if "scope" not in {r[1] for r in db.execute("PRAGMA table_info(catalog_categories)")}:
        db.execute("ALTER TABLE catalog_categories ADD COLUMN scope TEXT NOT NULL DEFAULT 'product'")


def kind_category(db, kinds):
    """The suggested component category and subcategory ids for a part laid out as one of these piece kinds,
    found by the suggested names (None where they were renamed or removed)."""
    for kind in kinds:
        if kind not in KIND_CATEGORY:
            continue
        top_name, sub_name = KIND_CATEGORY[kind]
        top = db.execute("SELECT id FROM catalog_categories WHERE scope = 'component' AND parent IS NULL AND lower(name) = ?",
                         (top_name.lower(),)).fetchone()
        if not top:
            return None, None
        sub = db.execute("SELECT id FROM catalog_categories WHERE scope = 'component' AND parent = ? AND lower(name) = ?",
                         (top["id"], sub_name.lower())).fetchone() if sub_name else None
        return top["id"], sub["id"] if sub else None
    return None, None


def seed_component_categories(db):
    """Once: the suggested component categories (editable data), and a category for each part already in the
    catalogue, suggested by the kind of piece it is laid out as (its base part's for a stretched size)."""
    if db.execute("SELECT 1 FROM changes WHERE action = 'seed' AND entity = 'component-categories'").fetchone():
        return
    now = time.time()
    if not db.execute("SELECT 1 FROM catalog_categories WHERE scope = 'component'").fetchone():
        for i, (name, subs) in enumerate(COMPONENT_CATEGORIES):
            cid = f"cat-{secrets.token_hex(5)}"
            db.execute("INSERT INTO catalog_categories (id, name, parent, sort, created_at, updated_at, scope) VALUES (?,?,?,?,?,?,?)",
                       (cid, name, None, i, now, now, "component"))
            for j, sub in enumerate(subs):
                db.execute("INSERT INTO catalog_categories (id, name, parent, sort, created_at, updated_at, scope) VALUES (?,?,?,?,?,?,?)",
                           (f"cat-{secrets.token_hex(5)}", sub, cid, j, now, now, "component"))
    placed = 0
    for r in db.execute("SELECT id, based_on, info FROM parts").fetchall():
        info = json.loads(r["info"]) if r["info"] else {}
        if info.get("category"):
            continue
        kinds = [k[0] for k in db.execute("SELECT kind FROM pieces WHERE part IN (?, ?) ORDER BY id", (r["id"], r["based_on"] or r["id"]))]
        top, sub = kind_category(db, kinds)
        if top:
            info.update(category=top, subcategory=sub)
            db.execute("UPDATE parts SET info = ? WHERE id = ?", (json.dumps(info), r["id"]))
            placed += 1
    record(db, "seed", "component-categories", "default", None, {"categories": [c[0] for c in COMPONENT_CATEGORIES], "partsPlaced": placed})


# The mobile pedestal as a component (Phase 5). The cost sheet prices it as a product of its own (the Pedestal
# sheet), so it is not costed as a part: the row only gives it an identity, a category and a place for its details.
PEDESTAL_PART = {"id": "pedestal", "name": "Mobile pedestal, 2 drawer", "size": "450 × 450 × 650", "kind": "uncosted",
                 "recipe": None, "labour": None, "other": None, "priceDouble": None, "priceSingle": None, "basedOn": None}


def seed_pedestal_component(db):
    """Once, on a catalogue with parts: the pedestal part row its piece already names, in Storage › Pedestals."""
    if db.execute("SELECT 1 FROM changes WHERE action = 'seed' AND entity = 'pedestal-component'").fetchone():
        return
    if not db.execute("SELECT 1 FROM parts").fetchone():
        return
    added = False
    if not db.execute("SELECT 1 FROM parts WHERE id = 'pedestal'").fetchone():
        top, sub = kind_category(db, ["pedestal"])
        info = {"description": "Priced as a product of its own (the cost sheet's Pedestal sheet), one per seat where chosen."}
        if top:
            info.update(category=top, subcategory=sub) if sub else info.update(category=top)
        insert_part(db, PEDESTAL_PART, "component-seed", info)
        added = True
    db.execute("INSERT OR IGNORE INTO pieces (part, kind, w, d, h) VALUES ('pedestal', 'pedestal', 45, 45, 65)")
    record(db, "seed", "pedestal-component", "pedestal", None, {"added": added})


B1_FAMILY = {
    "name": "B1 linear workstation",
    "description": "The cost sheet's B1 leg workstation: tabletop sizes it can be made at, and its usual sizes.",
    "rules": {
        "sides": ["double", "single"],
        "seats": {"double": [2, 4, 6, 8, 10, 12, 14, 16], "single": [1, 2, 3, 4, 5, 6, 7, 8]},
        "width": {"min": 900, "max": 1800, "step": 100}, "depth": {"min": 600, "max": 800, "step": 50},
        "height": {"min": 720, "max": 760, "step": 10}, "screenHeight": {"min": 300, "max": 450, "step": 50},
        "presets": [
            {"id": "1200x600", "name": "1200 × 600", "width": 1200, "depth": 600},
            {"id": "1400x700", "name": "1400 × 700", "width": 1400, "depth": 700},
            {"id": "1600x750", "name": "1600 × 750", "width": 1600, "depth": 750},
        ],
    },
}


def seed_b1_family(db):
    """Once, on a catalogue with parts: a family for the cost sheet's own B1 build (editable like any other)."""
    if db.execute("SELECT 1 FROM changes WHERE action = 'seed' AND entity = 'families'").fetchone():
        return
    if not db.execute("SELECT 1 FROM parts").fetchone():
        return
    added = None
    if not db.execute("SELECT 1 FROM families WHERE name_key = ?", (B1_FAMILY["name"].lower(),)).fetchone():
        added = f"fam-{secrets.token_hex(5)}"
        now = time.time()
        db.execute("INSERT INTO families VALUES (?,?,?,?,?,?,?,?,?)", (added, B1_FAMILY["name"], B1_FAMILY["name"].lower(),
                   B1_FAMILY["description"], json.dumps(B1_FAMILY["rules"]), "active", 1, now, now))
    record(db, "seed", "families", added or "", None, {"added": added})


def known_materials(db):
    return {r[0] for r in db.execute("SELECT id FROM materials")}


def record(db, action, entity, entity_id, before, after):
    db.execute("INSERT INTO changes (at, action, entity, entity_id, before, after) VALUES (?,?,?,?,?,?)",
               (time.time(), action, entity, entity_id,
                None if before is None else json.dumps(before), None if after is None else json.dumps(after)))


# ---- Checking what is sent ----

def number(v, lo, hi, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not lo <= v <= hi:
        raise ValueError(f"{what} must be a number from {lo} to {hi}.")
    return float(v)


def text(v, what, most=120, optional=False):
    if v is None and optional:
        return None
    if not isinstance(v, str) or not v.strip() or len(v) > most:
        raise ValueError(f"{what} must be text of at most {most} characters.")
    return v.strip()


def check_part(p, materials):
    if not isinstance(p, dict):
        raise ValueError("A part must be an object.")
    pid = p.get("id")
    if not isinstance(pid, str) or not ID.match(pid):
        raise ValueError("A part id is letters, digits, '.', '_' or '-' (at most 80).")
    make = p.get("kind")
    if make not in MAKE:
        raise ValueError(f"{pid}: kind must be made, bought or uncosted.")
    recipe = p.get("recipe")
    if recipe is not None:
        if not isinstance(recipe, list) or len(recipe) > 40:
            raise ValueError(f"{pid}: recipe must be a list.")
        clean = []
        for line in recipe:
            if not isinstance(line, dict) or line.get("material") not in materials:
                raise ValueError(f"{pid}: recipe names an unknown material.")
            item = {"material": line["material"], "qty": number(line.get("qty"), 0, 100000, f"{pid}: recipe qty")}
            if line.get("rate") is not None:
                item["rate"] = number(line["rate"], 0, 1e7, f"{pid}: recipe rate")
            clean.append(item)
        recipe = clean
    out = {"id": pid, "name": text(p.get("name"), f"{pid}: name"), "size": text(p.get("size"), f"{pid}: size", 60, True),
           "kind": make, "recipe": recipe}
    for key in ("labour", "other"):
        out[key] = None if p.get(key) is None else number(p[key], 0, 1e7, f"{pid}: {key}")
    for key in ("priceDouble", "priceSingle"):
        out[key] = None if p.get(key) is None else number(p[key], 0, 1e8, f"{pid}: {key}")
    out["basedOn"] = None if p.get("basedOn") is None else text(p["basedOn"], f"{pid}: basedOn", 80)
    return out


def check_piece(piece, part_id):
    if not isinstance(piece, dict) or piece.get("kind") not in PART_KINDS or piece.get("part") != part_id:
        raise ValueError(f"{part_id}: its size must name the part and a part kind.")
    return {"part": part_id, "kind": piece["kind"], **{k: number(piece.get(k), 0.1, 2000, f"{part_id}: {k}") for k in ("w", "d", "h")}}


def insert_part(db, p, source, info=None):
    now = time.time()
    db.execute("INSERT INTO parts (id, name, size, make, recipe, labour, other, price_double, price_single, based_on, source,"
               " created_at, updated_at, info, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (p["id"], p["name"], p["size"], p["kind"], None if p["recipe"] is None else json.dumps(p["recipe"]),
                p["labour"], p["other"], p["priceDouble"], p["priceSingle"], p["basedOn"], source, now, now,
                None if info is None else json.dumps(info), "active"))


def part_row(r):
    out = {"id": r["id"], "name": r["name"], "kind": r["make"], "priceDouble": r["price_double"], "priceSingle": r["price_single"]}
    if r["size"] is not None:
        out["size"] = r["size"]
    if r["recipe"] is not None:
        out["recipe"] = json.loads(r["recipe"])
    for key, col in (("labour", "labour"), ("other", "other"), ("basedOn", "based_on")):
        if r[col] is not None:
            out[key] = r[col]
    out["source"] = r["source"]
    out["info"] = json.loads(r["info"]) if r["info"] else {}
    out["status"] = r["status"]
    out["createdAt"], out["updatedAt"] = r["created_at"], r["updated_at"]
    return out


def product_row(r):
    return {"id": r["id"], "build": {**json.loads(r["build"]), "name": r["name"]}, "partColors": json.loads(r["part_colors"]),
            "updatedAt": r["updated_at"]}


def catalog(db):
    return {
        "materials": [dict(r) for r in db.execute("SELECT id, name, unit, rate FROM materials ORDER BY id")],
        "parts": [part_row(r) for r in db.execute("SELECT * FROM parts ORDER BY created_at, rowid")],
        "pieces": [{"part": r["part"], "kind": r["kind"], "w": r["w"], "d": r["d"], "h": r["h"]}
                   for r in db.execute("SELECT * FROM pieces ORDER BY id")],
        "products": [product_row(r) for r in db.execute("SELECT * FROM products ORDER BY created_at, rowid")],
        "families": [family_row(r) for r in db.execute("SELECT * FROM families ORDER BY created_at, rowid")],
    }


def add_parts(body):
    items = body.get("parts") if isinstance(body, dict) else None
    if not isinstance(items, list) or not 0 < len(items) <= 50:
        raise ValueError("Send 1 to 50 parts.")
    with _lock, connect() as db:
        materials = known_materials(db)
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("Each entry is {part, piece}.")
            p = check_part(item.get("part"), materials)
            piece = check_piece(item.get("piece"), p["id"]) if item.get("piece") is not None else None
            old = db.execute("SELECT * FROM parts WHERE id = ?", (p["id"],)).fetchone()
            if old:
                was = part_row(old)
                same = all(was.get(k) == p.get(k) for k in ("name", "size", "kind", "priceDouble", "priceSingle"))
                if not same:
                    raise Conflict(f"A different part {p['id']} is already in the catalogue.")
            else:
                base = db.execute("SELECT info FROM parts WHERE id = ?", (p["basedOn"],)).fetchone() if p["basedOn"] else None
                base_info = json.loads(base["info"]) if base and base["info"] else {}
                top, sub = (base_info.get("category"), base_info.get("subcategory")) if base_info.get("category") else \
                    kind_category(db, [piece["kind"]] if piece else [])
                insert_part(db, p, "designer", {"category": top, "subcategory": sub} if top else None)
                record(db, "add", "part", p["id"], None, p)
            if piece:
                cur = db.execute("INSERT OR IGNORE INTO pieces (part, kind, w, d, h) VALUES (?,?,?,?,?)",
                                 (piece["part"], piece["kind"], piece["w"], piece["d"], piece["h"]))
                if cur.rowcount:
                    record(db, "add", "piece", p["id"], None, piece)
        return catalog(db)


def check_build(build):
    if not isinstance(build, dict) or build.get("sides") not in ("double", "single") or not isinstance(build.get("seats"), int):
        raise ValueError("The product's build is not a workstation build.")
    if build.get("privacy") not in ("glass", "fabric") or any(not isinstance(build.get(k), bool) for k in ("pedestal", "wireTray", "flipbox", "namePlate")):
        raise ValueError("The product's build needs privacy and its pedestal, wireTray, flipbox and namePlate options.")
    parts = build.get("parts")
    if parts is not None and (not isinstance(parts, list) or len(parts) > 400):
        raise ValueError("A build has at most 400 parts.")
    check_build_params(build)
    if len(json.dumps(build)) > 200 * 1024:
        raise ValueError("The build is too large.")
    return {k: v for k, v in build.items() if k != "name"}


BUILD_DIMS = {"seatW": (30, 240), "seatD": (30, 120), "height": (40, 130), "screenH": (0, 100)}


def check_build_params(build):
    """Phase 6: a build's parameters (cm), component choices and configuration record, where it has them."""
    dims = build.get("dims")
    if dims is not None:
        if not isinstance(dims, dict) or any(k not in (*BUILD_DIMS, "pedestal") for k in dims):
            raise ValueError("A build's dimensions are seatW, seatD, height, screenH and pedestal.")
        for k, (lo, hi) in BUILD_DIMS.items():
            if dims.get(k) is not None:
                number(dims[k], lo, hi, f"The build's {k}")
        if dims.get("pedestal") not in (None, "right", "left"):
            raise ValueError("A pedestal stands right or left.")
    comps = build.get("components")
    if comps is not None and (not isinstance(comps, dict) or any(k not in PART_KINDS or not isinstance(v, str) or len(v) > 80 for k, v in comps.items())):
        raise ValueError("A build's components are a part code for a kind of part.")
    cfg = build.get("config")
    if cfg is not None:
        if not isinstance(cfg, dict) or not isinstance(cfg.get("id"), str) or not 0 < len(cfg["id"]) <= 60:
            raise ValueError("A configuration has an id.")
        for k in ("family", "preset", "basedOn", "customer"):
            if cfg.get(k) is not None and (not isinstance(cfg[k], str) or len(cfg[k]) > 80):
                raise ValueError(f"A configuration's {k} is text.")
        if cfg.get("familyVersion") is not None and (isinstance(cfg["familyVersion"], bool) or not isinstance(cfg["familyVersion"], int)):
            raise ValueError("A configuration's family version is a whole number.")
        if cfg.get("use") not in (None, "standard", "customer"):
            raise ValueError("A configuration is a standard product or a customer's design.")
        snap = cfg.get("snapshot")
        if snap is not None and (not isinstance(snap, dict) or not isinstance(snap.get("of"), str) or len(snap["of"]) > 20000
                                 or not isinstance(snap.get("parts"), list) or len(snap["parts"]) > 400
                                 or not all(isinstance(p, dict) and p.get("kind") in PART_KINDS for p in snap["parts"])):
            raise ValueError("A configuration's snapshot is its parts as saved.")
        priced = cfg.get("priced")
        if priced is not None and (not isinstance(priced, dict) or any(isinstance(priced.get(k), bool) or not isinstance(priced.get(k), (int, float)) for k in ("price", "at"))):
            raise ValueError("A configuration's saved price is a price and when.")


# ---- Product families (Phase 6) ----

def family_row(r):
    return {"id": r["id"], "name": r["name"], "description": r["description"] or "", "rules": json.loads(r["rules"]),
            "status": r["status"], "version": r["version"], "updatedAt": r["updated_at"]}


# The same as any workstation can be (workstationParams HARD_LIMITS, mm): a family narrows them.
FAMILY_RANGES = {"width": (600, 2400), "depth": (450, 1200), "height": (600, 1250), "screenHeight": (0, 1000)}


def check_family_rules(db, rules):
    if not isinstance(rules, dict):
        raise ValueError("A family's rules are sides, seats, ranges, presets and components.")
    out = {}
    if rules.get("sides") is not None:
        sides = rules["sides"]
        if not isinstance(sides, list) or not sides or any(x not in ("double", "single") for x in sides):
            raise ValueError("A family's sides are double, single or both.")
        out["sides"] = sorted(set(sides), key=["double", "single"].index)
    if rules.get("seats") is not None:
        seats = rules["seats"]
        if not isinstance(seats, dict) or any(k not in ("double", "single") for k in seats):
            raise ValueError("A family's seats are listed for double and single.")
        out["seats"] = {}
        for k, v in seats.items():
            if not isinstance(v, list) or not v or len(v) > 40 or any(isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= 40 for n in v):
                raise ValueError("Seats are whole numbers from 1 to 40.")
            if k == "double" and any(n % 2 for n in v):
                raise ValueError("A double-sided workstation has an even number of seats.")
            out["seats"][k] = sorted(set(v))
    for key, (lo, hi) in FAMILY_RANGES.items():
        r = rules.get(key)
        if r is None:
            continue
        if not isinstance(r, dict):
            raise ValueError(f"The {key} range is a minimum and maximum (mm).")
        a, b = number(r.get("min"), lo, hi, f"The {key} minimum (mm)"), number(r.get("max"), lo, hi, f"The {key} maximum (mm)")
        if a > b:
            raise ValueError(f"The {key} minimum is more than its maximum.")
        out[key] = {"min": round(a), "max": round(b)}
        if r.get("step") not in (None, "", 0):
            out[key]["step"] = round(number(r["step"], 1, 1000, f"The {key} step (mm)"))
    presets = rules.get("presets")
    if presets is not None:
        if not isinstance(presets, list) or len(presets) > 20:
            raise ValueError("A family has at most 20 presets.")
        out["presets"], ids = [], set()
        for p in presets:
            if not isinstance(p, dict):
                raise ValueError("A preset is a name, width and depth (mm).")
            pid = text(p.get("id"), "A preset's id", 40)
            if pid in ids:
                raise ValueError("Each preset has its own id.")
            ids.add(pid)
            q = {"id": pid, "name": text(p.get("name"), "A preset's name", 60)}
            for key, src in (("width", "width"), ("depth", "depth"), ("height", "height"), ("screenHeight", "screenHeight")):
                if p.get(key) in (None, "") and key in ("height", "screenHeight"):
                    continue
                lo, hi = FAMILY_RANGES[src]
                q[key] = round(number(p.get(key), lo, hi, f"A preset's {key} (mm)"))
                rng = out.get(src)
                if rng and not rng["min"] <= q[key] <= rng["max"]:
                    raise ValueError(f"The preset {q['name']} is outside the family's {key} range.")
            out["presets"].append(q)
    comps = rules.get("components")
    if comps is not None:
        if not isinstance(comps, dict) or any(k not in PART_KINDS for k in comps):
            raise ValueError("A family's components are a part code for a kind of part.")
        known = {r[0] for r in db.execute("SELECT id FROM parts")}
        out["components"] = {}
        for k, v in comps.items():
            if v in (None, ""):
                continue
            if v not in known:
                raise ValueError(f"No component {v} in the Parts Library.")
            out["components"][k] = v
    return out


def add_family(body):
    if not isinstance(body, dict):
        raise ValueError("Send {name, description?, rules}.")
    name = text(body.get("name"), "The family's name", 80)
    desc = text(body.get("description"), "The description", 400, optional=True) if body.get("description") else None
    now = time.time()
    with _lock, connect() as db:
        rules = check_family_rules(db, body.get("rules") or {})
        if db.execute("SELECT 1 FROM families WHERE name_key = ?", (name.lower(),)).fetchone():
            raise Conflict(f"Another family is already called {name}.")
        fid = f"fam-{secrets.token_hex(5)}"
        db.execute("INSERT INTO families VALUES (?,?,?,?,?,?,?,?,?)", (fid, name, name.lower(), desc, json.dumps(rules), "active", 1, now, now))
        row = family_row(db.execute("SELECT * FROM families WHERE id = ?", (fid,)).fetchone())
        record(db, "add", "family", fid, None, row)
        return row


def update_family(fid, body):
    if not isinstance(body, dict) or isinstance(body.get("version"), bool) or not isinstance(body.get("version"), int):
        raise ValueError("Send {name?, description?, rules?, version}.")
    with _lock, connect() as db:
        old = db.execute("SELECT * FROM families WHERE id = ?", (fid,)).fetchone()
        if not old:
            raise NotFound("No such family.")
        if old["version"] != body["version"]:
            raise Conflict(f"The family {old['name']} was changed elsewhere since; open it again.")
        name = text(body["name"], "The family's name", 80) if "name" in body else old["name"]
        clash = db.execute("SELECT id FROM families WHERE name_key = ? AND id != ?", (name.lower(), fid)).fetchone()
        if clash:
            raise Conflict(f"Another family is already called {name}.")
        desc = (text(body["description"], "The description", 400) if body["description"] else None) if "description" in body else old["description"]
        rules = check_family_rules(db, body["rules"]) if "rules" in body else json.loads(old["rules"])
        db.execute("UPDATE families SET name = ?, name_key = ?, description = ?, rules = ?, version = ?, updated_at = ? WHERE id = ?",
                   (name, name.lower(), desc, json.dumps(rules), old["version"] + 1, time.time(), fid))
        row = family_row(db.execute("SELECT * FROM families WHERE id = ?", (fid,)).fetchone())
        record(db, "update", "family", fid, family_row(old), row)
        return row


def set_family_status(fid, status):
    with _lock, connect() as db:
        old = db.execute("SELECT * FROM families WHERE id = ?", (fid,)).fetchone()
        if not old:
            raise NotFound("No such family.")
        db.execute("UPDATE families SET status = ?, version = ?, updated_at = ? WHERE id = ?", (status, old["version"] + 1, time.time(), fid))
        row = family_row(db.execute("SELECT * FROM families WHERE id = ?", (fid,)).fetchone())
        record(db, "archive" if status == "archived" else "restore", "family", fid, family_row(old), row)
        return row


def save_product(body):
    if not isinstance(body, dict):
        raise ValueError("Send {name, build, partColors}.")
    name = text(body.get("name"), "The product's name", 80)
    build = check_build(body.get("build"))
    colors = body.get("partColors") or {}
    if not isinstance(colors, dict) or len(colors) > 20 or not all(isinstance(k, str) and isinstance(v, str) and len(v) <= 20 for k, v in colors.items()):
        raise ValueError("Part colours must be names and colours.")
    pid_given = body.get("id")
    if pid_given is not None and not isinstance(pid_given, str):
        raise ValueError("A product's id is text.")
    now = time.time()
    with _lock, connect() as db:
        named = db.execute("SELECT * FROM products WHERE name_key = ?", (name.lower(),)).fetchone()
        # Editing a product (its id given): that one is updated, renamed too; a name another product has is refused.
        by_id = db.execute("SELECT * FROM products WHERE id = ?", (pid_given,)).fetchone() if pid_given else None
        if by_id and named and named["id"] != by_id["id"]:
            raise Conflict(f"Another product is already called {named['name']}.")
        old = by_id or named
        if old:
            db.execute("UPDATE products SET name = ?, name_key = ?, build = ?, part_colors = ?, updated_at = ? WHERE id = ?",
                       (name, name.lower(), json.dumps(build), json.dumps(colors), now, old["id"]))
            pid, before = old["id"], product_row(old)
        else:
            pid, before = f"wsp-{secrets.token_hex(6)}", None
            db.execute("INSERT INTO products VALUES (?,?,?,?,?,?,?)", (pid, name, name.lower(), json.dumps(build), json.dumps(colors), now, now))
        row = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        record(db, "update" if old else "add", "product", pid, before, product_row(row))
        return product_row(row)


def delete_product(pid):
    with _lock, connect() as db:
        old = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not old:
            raise NotFound("No such product.")
        db.execute("DELETE FROM products WHERE id = ?", (pid,))
        record(db, "delete", "product", pid, product_row(old), None)


def changes(limit=200):
    with connect() as db:
        return [{"at": r["at"], "action": r["action"], "entity": r["entity"], "id": r["entity_id"],
                 "before": None if r["before"] is None else json.loads(r["before"]),
                 "after": None if r["after"] is None else json.loads(r["after"])}
                for r in db.execute("SELECT * FROM changes ORDER BY id DESC LIMIT ?", (limit,))]


# ---- Saved plans ----

def project_id(pid):
    if not isinstance(pid, str) or not ID.match(pid):
        raise NotFound("No such plan.")
    return pid


def base_rev(v):
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, int) or v < 0:
        raise ValueError("rev must be the revision number the change is based on.")
    return v


def list_projects():
    with connect() as db:
        return [{"id": r["id"], "name": r["name"], "updatedAt": r["updated"], "rev": r["rev"]}
                for r in db.execute("SELECT id, name, updated, rev FROM projects WHERE deleted_at IS NULL ORDER BY saved_at DESC")]


def thumbnails():
    with connect() as db:
        return {r["id"]: r["thumbnail"] for r in db.execute(
            "SELECT id, thumbnail FROM projects WHERE deleted_at IS NULL AND thumbnail IS NOT NULL")}


def get_project(pid):
    with connect() as db:
        r = db.execute("SELECT data, rev, deleted_at FROM projects WHERE id = ?", (pid,)).fetchone()
    if not r:
        raise NotFound("No such plan.")
    if r["deleted_at"] is not None:
        raise Gone("This plan was deleted.")
    return r["rev"], r["data"]


def project_rev(pid):
    with connect() as db:
        r = db.execute("SELECT rev, deleted_at FROM projects WHERE id = ?", (pid,)).fetchone()
    if not r:
        return {"rev": None, "deleted": False}
    return {"rev": None if r["deleted_at"] is not None else r["rev"], "deleted": r["deleted_at"] is not None}


def save_project(pid, body):
    if not isinstance(body, dict) or not isinstance(body.get("project"), dict):
        raise ValueError("Send {rev, project}.")
    rev, project = base_rev(body.get("rev")), body["project"]
    if project.get("id") != pid:
        raise ValueError("The plan's id does not match its address.")
    name = project.get("name")
    name = name.strip()[:200] if isinstance(name, str) and name.strip() else "Untitled Project"
    updated = project.get("updatedAt")
    if not isinstance(updated, str) or len(updated) > 40:
        updated = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    data = json.dumps(project, separators=(",", ":"))
    refs = set(ASSET_REF.findall(data))
    now = time.time()
    with _lock, connect() as db:
        if refs:
            have = {r[0] for r in db.execute(f"SELECT hash FROM project_assets WHERE hash IN ({','.join('?' * len(refs))})", tuple(refs))}
            if refs - have:
                raise ValueError("The plan refers to images that were not uploaded. Try saving again.")
        old = db.execute("SELECT rev, deleted_at FROM projects WHERE id = ?", (pid,)).fetchone()
        current = None if old is None or old["deleted_at"] is not None else old["rev"]
        if old is not None and old["deleted_at"] is not None or current != rev:
            raise Conflict("This plan was changed or deleted elsewhere (another tab or person) since you opened it.")
        if old is None:
            db.execute("INSERT INTO projects (id, name, data, rev, updated, created_at, saved_at) VALUES (?,?,?,?,?,?,?)",
                       (pid, name, data, 1, updated, now, now))
            record(db, "add", "project", pid, None, {"name": name})
            return {"rev": 1}
        db.execute("UPDATE projects SET name = ?, data = ?, rev = ?, updated = ?, saved_at = ? WHERE id = ?",
                   (name, data, rev + 1, updated, now, pid))
        return {"rev": rev + 1}


def delete_project(pid, rev):
    with _lock, connect() as db:
        old = db.execute("SELECT name, rev, deleted_at FROM projects WHERE id = ?", (pid,)).fetchone()
        if not old or old["deleted_at"] is not None:
            raise NotFound("No such plan.")
        if rev is not None and old["rev"] != rev:
            raise Conflict("This plan was changed elsewhere (another tab or person); reload the list before deleting it.")
        db.execute("UPDATE projects SET deleted_at = ? WHERE id = ?", (time.time(), pid))
        record(db, "delete", "project", pid, {"name": old["name"], "rev": old["rev"]}, None)


PROJECT_TYPES = {"", "open_plan", "executive_office", "meeting_room", "conference_room", "collaborative", "other"}
PROJECT_STATUSES = {"", "draft", "in_progress", "in_review", "completed"}


def list_meta():
    with connect() as db:
        return {r["id"]: {"customer": r["customer"], "type": r["type"], "status": r["status"]} for r in db.execute(
            "SELECT m.id, m.customer, m.type, m.status FROM project_meta m JOIN projects p ON p.id = m.id "
            "WHERE p.deleted_at IS NULL")}


def save_meta(pid, body):
    if not isinstance(body, dict):
        raise ValueError("Send {customer, type, status}.")
    new = {}
    if "customer" in body:
        c = body["customer"]
        if not isinstance(c, str) or len(c.strip()) > 120:
            raise ValueError("customer is text of at most 120 characters.")
        new["customer"] = " ".join(c.split())
    if "type" in body:
        if body["type"] not in PROJECT_TYPES:
            raise ValueError(f"type must be one of {sorted(PROJECT_TYPES - {''})} or empty.")
        new["type"] = body["type"]
    if "status" in body:
        if body["status"] not in PROJECT_STATUSES:
            raise ValueError(f"status must be one of {sorted(PROJECT_STATUSES - {''})} or empty.")
        new["status"] = body["status"]
    with _lock, connect() as db:
        old = db.execute("SELECT customer, type, status FROM project_meta WHERE id = ?", (pid,)).fetchone()
        cur = dict(old) if old else {"customer": "", "type": "", "status": ""}
        cur.update(new)
        db.execute("INSERT INTO project_meta (id, customer, type, status, updated_at) VALUES (?,?,?,?,?) "
                   "ON CONFLICT(id) DO UPDATE SET customer = excluded.customer, type = excluded.type, "
                   "status = excluded.status, updated_at = excluded.updated_at",
                   (pid, cur["customer"], cur["type"], cur["status"], time.time()))
    return cur


def save_thumbnail(pid, body):
    if not isinstance(body, dict):
        raise ValueError("Send {rev, dataUrl}.")
    rev, url = base_rev(body.get("rev")), body.get("dataUrl")
    if not isinstance(url, str) or not url.startswith("data:image/") or len(url) > 400 * 1024:
        raise ValueError("A preview is an image data URL of at most 400 KB.")
    with _lock, connect() as db:
        db.execute("UPDATE projects SET thumbnail = ? WHERE id = ? AND rev = ? AND deleted_at IS NULL", (url, pid, rev))


# ---- The furniture catalogue ----

SKU = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._/#-]{0,47}$")
UNITS = {"mm": 0.1, "cm": 1.0, "m": 100.0, "in": 2.54}   # → cm
ITEM_ID = re.compile(r"^cp-[0-9a-f]{12}$")
CAT_ID = re.compile(r"^cat-[0-9a-f]{10}$")
VARIANT_ID = re.compile(r"^v-[0-9a-f]{8}$")
CURRENCY = re.compile(r"^[A-Z]{3}$")
SWATCH = re.compile(r"^#[0-9a-fA-F]{6}$")
SHOP_URL = re.compile(r"^https?://[^\s]{3,500}$")
MAX_PRICE = 1_000_000_000


def prices(body, what):
    """A price and a list price (both optional, in the product's currency); the list price is not below the price.
    what: "" for the product, "Variant 2: " for a variant (messages then start with it)."""
    def say(msg):
        return f"{what}{msg}" if what else msg[0].upper() + msg[1:]
    out = {}
    for key, label in (("price", "the price"), ("listPrice", "the list price")):
        v = body.get(key)
        out[key] = None if v is None else number(v, 0, MAX_PRICE, say(label))
    if out["price"] is not None and out["listPrice"] is not None and out["listPrice"] < out["price"]:
        raise ValueError(say("the list price must not be below the price."))
    return out


MAX_VARIANTS = 50


def sku(v, what):
    if not isinstance(v, str) or not SKU.match(v.strip()):
        raise ValueError(f"{what} must be 1 to 48 letters, digits, spaces or . _ / # - (starting with a letter or digit).")
    return v.strip()


def asset_hash(db, v, what):
    if v is None:
        return None
    if not isinstance(v, str) or not HASH.match(v):
        raise ValueError(f"{what} is not an uploaded file.")
    if not db.execute("SELECT 1 FROM project_assets WHERE hash = ?", (v,)).fetchone():
        raise ValueError(f"{what} has not been uploaded. Upload it again.")
    return v


def check_model(db, m, what):
    if m is None:
        return None
    if not isinstance(m, dict):
        raise ValueError(f"{what} must describe an uploaded GLB.")
    filename = text(m.get("filename"), f"{what}: file name", 256)
    if not filename.lower().endswith(".glb"):
        raise ValueError(f"{what} must be a GLB file.")
    out = {"hash": asset_hash(db, m.get("hash"), what), "filename": filename,
           "bytes": int(number(m.get("bytes"), 20, 16 * 1024 * 1024, f"{what}: size in bytes"))}
    for k in ("width", "depth", "height"):   # the model's own size in cm, as measured when it was checked
        if m.get(k) is not None:
            out[k] = number(m[k], 0.01, 100000, f"{what}: {k}")
    return out


def optional_text(body, key, what, most=80):
    v = body.get(key)
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    return text(v, what, most)


def size(body, key, what, required):
    v = body.get(key)
    if v is None and not required:
        return None
    if v is None:
        raise ValueError(f"{what} is required.")
    return number(v, 0.001, 100000, what)


def check_item(db, body):
    if not isinstance(body, dict):
        raise ValueError("Send {item}.")
    out = {"name": text(body.get("name"), "The product name", 120), "sku": sku(body.get("sku"), "The SKU / product code")}
    cats = {r["id"]: r["parent"] for r in db.execute("SELECT id, parent FROM catalog_categories WHERE scope = 'product'")}
    cat = body.get("category")
    if cat not in cats or cats[cat] is not None:
        raise ValueError("Choose a category.")
    out["category"] = cat
    sub = body.get("subcategory") or None
    if sub is not None and (sub not in cats or cats[sub] != cat):
        raise ValueError("The subcategory must belong to the category.")
    out["subcategory"] = sub
    for key, what, most in (("brand", "The manufacturer / brand", 80), ("type", "The product type", 60), ("material", "The material", 80),
                            ("finish", "The finish", 80), ("colour", "The colour", 80)):
        out[key] = optional_text(body, key, what, most)
    out["description"] = optional_text(body, "description", "The description", 4000)
    symbol = body.get("symbol") or None   # the editor's furniture type drawn for it on the plan (e.g. office_chair)
    if symbol is not None and (not isinstance(symbol, str) or not ID.match(symbol)):
        raise ValueError("The plan symbol is not a furniture type.")
    out["symbol"] = symbol
    unit = body.get("unit", "cm")
    if unit not in UNITS:
        raise ValueError("The unit must be mm, cm, m or in.")
    out["unit"] = unit
    for key, what in (("width", "Width"), ("depth", "Depth"), ("height", "Height")):
        out[key] = size(body, key, what, True)
    w = body.get("weight")
    out["weight"] = None if w is None else number(w, 0, 100000, "Weight (kg)")
    swatch = body.get("swatch") or None
    if swatch is not None and (not isinstance(swatch, str) or not SWATCH.match(swatch)):
        raise ValueError("The swatch must be a colour such as #838383.")
    out["swatch"] = swatch
    out.update(prices(body, ""))
    currency = body.get("currency") or None
    if currency is not None and (not isinstance(currency, str) or not CURRENCY.match(currency)):
        raise ValueError("The currency must be a three-letter code, such as INR.")
    out["currency"] = currency
    url = body.get("url") or None
    if url is not None and (not isinstance(url, str) or not SHOP_URL.match(url)):
        raise ValueError("The shop link must be a web address starting with https:// (at most 500 characters).")
    out["url"] = url
    out["image"] = asset_hash(db, body.get("image"), "The product image")
    out["model"] = check_model(db, body.get("model"), "The 3D model")
    variants = body.get("variants") or []
    if not isinstance(variants, list) or len(variants) > MAX_VARIANTS:
        raise ValueError(f"A product has at most {MAX_VARIANTS} variants.")
    seen_ids, out["variants"] = set(), []
    for i, v in enumerate(variants, 1):
        if not isinstance(v, dict):
            raise ValueError(f"Variant {i} must be an object.")
        vid = v.get("id")
        if not isinstance(vid, str) or not VARIANT_ID.match(vid) or vid in seen_ids:
            vid = f"v-{secrets.token_hex(4)}"
        seen_ids.add(vid)
        variant = {"id": vid, "name": text(v.get("name"), f"Variant {i}: name", 80), "sku": sku(v.get("sku"), f"Variant {i}: SKU")}
        for key in ("colour", "finish", "material", "upholstery"):
            variant[key] = optional_text(v, key, f"Variant {i}: {key}")
        for key in ("width", "depth", "height"):
            variant[key] = size(v, key, f"Variant {i}: {key}", False)
        swatch = v.get("swatch") or None
        if swatch is not None and (not isinstance(swatch, str) or not SWATCH.match(swatch)):
            raise ValueError(f"Variant {i}: the swatch must be a colour such as #838383.")
        variant["swatch"] = swatch
        variant.update(prices(v, f"Variant {i}: "))
        variant["image"] = asset_hash(db, v.get("image"), f"Variant {i}: image")
        variant["model"] = check_model(db, v.get("model"), f"Variant {i}: 3D model")
        out["variants"].append(variant)
    if out["currency"] is None and (any(out[k] is not None for k in ("price", "listPrice"))
                                    or any(v[k] is not None for v in out["variants"] for k in ("price", "listPrice"))):
        raise ValueError("Choose the currency of the prices.")
    keys = [out["sku"].lower()] + [v["sku"].lower() for v in out["variants"]]
    if len(set(keys)) != len(keys):
        raise ValueError("Each variant needs its own SKU, different from the product's.")
    return out


def item_row(r):
    return {**json.loads(r["data"]), "id": r["id"], "status": r["status"], "createdAt": r["created_at"], "updatedAt": r["updated_at"]}


# ---- Components: the parts of the workstation designer, described for the Parts Library ----
# A part (a cost-sheet line the designer lays out) is a component. Its id, name, cost and sizes stay as they are;
# the library adds what describes it (`info`) and whether it is offered (`status`). Nothing here deletes a part:
# saved designs and products refer to parts by kind and size, and an archived part keeps resolving for them.

COMPONENT_TEXT = {"manufacturer": ("The manufacturer", 80), "description": ("The description", 2000),
                  "material": ("The material", 80), "finish": ("The finish", 80), "colour": ("The colour", 60)}
COMPONENT_UNITS = ("mm", "cm", "m", "in")
# Phase 5: how a component's 3D model may be sized in an assembly, and how the component attaches.
MODEL_FITS = ("fixed", "uniform", "stretch")
CONNECTIONS = ("bolt", "clamp", "bracket", "cutout", "clip", "freestanding")
MOUNTINGS = ("floor", "on-frame", "top-edge", "under-top", "in-top", "on-screen")
MODEL_HISTORY = 10
RESIZES = ("parametric", "scale", "variants")
FINISH_GROUPS = ("wood", "solid", "metal", "glass", "fabric")


def existing_part(db, pid):
    if not isinstance(pid, str) or not 0 < len(pid) <= 80:
        raise NotFound("No such component.")
    r = db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone()
    if not r:
        raise NotFound("No such component.")
    return r


def check_component(db, pid, body, old_info):
    """The library's description of a part. The model is versioned: a new upload makes the next version and keeps
    the earlier ones in modelHistory, so a design can name the version it was made with."""
    if not isinstance(body, dict):
        raise ValueError("Send {info, updatedAt}.")
    out = {}
    if body.get("sku") not in (None, ""):
        out["sku"] = sku(body["sku"], "The SKU")
        clash = next((r["id"] for r in db.execute("SELECT id, info FROM parts WHERE id != ? AND info IS NOT NULL", (pid,))
                      if (json.loads(r["info"]).get("sku") or "").lower() == out["sku"].lower()), None)
        if clash:
            raise Conflict(f"Another component ({clash}) already has the SKU {out['sku']}.")
    for key, (what, most) in COMPONENT_TEXT.items():
        v = optional_text(body, key, what, most)
        if v is not None:
            out[key] = v
    cats = {r["id"]: r["parent"] for r in db.execute("SELECT id, parent FROM catalog_categories WHERE scope = 'component'")}
    cat, sub = body.get("category") or None, body.get("subcategory") or None
    if cat is not None and (cat not in cats or cats[cat] is not None):
        raise ValueError("Choose a component category.")
    if sub is not None and (cat is None or cats.get(sub) != cat):
        raise ValueError("The subcategory must belong to the category.")
    if cat:
        out["category"] = cat
    if sub:
        out["subcategory"] = sub
    unit = body.get("unit") or "cm"
    if unit not in COMPONENT_UNITS:
        raise ValueError("The unit is mm, cm, m or in.")
    dims = body.get("dimensions")
    if dims is not None:
        if not isinstance(dims, dict):
            raise ValueError("The dimensions are a length, width and height.")
        d = {k: number(dims[k], 0.01, 100000, f"The {name}") for k, name in (("l", "length"), ("w", "width"), ("h", "height"))
             if dims.get(k) not in (None, "")}
        if d:
            out["dimensions"], out["unit"] = d, unit
    for key, what, hi in (("weight", "The weight (kg)", 100000), ("unitPrice", "The unit price", MAX_PRICE)):
        if body.get(key) not in (None, ""):
            out[key] = number(body[key], 0, hi, what)
    if "unitPrice" in out:
        cur = body.get("currency")
        if not isinstance(cur, str) or not CURRENCY.match(cur):
            raise ValueError("Choose the currency of the unit price.")
        out["currency"] = cur
    image = asset_hash(db, body.get("image") or None, "The picture")
    if image:
        out["image"] = image
    # Assembly (Phase 5): how its model is sized, a turn for a model drawn facing another way, how it attaches.
    if body.get("modelFit") not in (None, ""):
        if body["modelFit"] not in MODEL_FITS:
            raise ValueError("The model sizing is fixed, uniform or stretch.")
        out["modelFit"] = body["modelFit"]
    if body.get("modelTurn") not in (None, "", 0):
        if body["modelTurn"] not in (90, 180, 270):
            raise ValueError("The model turn is 0, 90, 180 or 270 degrees.")
        out["modelTurn"] = body["modelTurn"]
    if body.get("connection") not in (None, ""):
        if body["connection"] not in CONNECTIONS:
            raise ValueError("Choose how the component connects.")
        out["connection"] = body["connection"]
    if body.get("mounting") not in (None, ""):
        if body["mounting"] not in MOUNTINGS:
            raise ValueError("Choose where the component mounts.")
        out["mounting"] = body["mounting"]
    fits = body.get("fitsWith")
    if fits not in (None, []):
        if not isinstance(fits, list) or len(fits) > 50 or not all(isinstance(f, str) for f in fits):
            raise ValueError("Compatible components are a list of up to 50 part codes.")
        known = {r[0] for r in db.execute("SELECT id FROM parts")}
        unknown = [f for f in fits if f not in known or f == pid]
        if unknown:
            raise ValueError(f"Compatible components must be other components ({unknown[0]} is not).")
        out["fitsWith"] = sorted(set(fits))
    # Parametric workstations (Phase 6): how it meets another size, and which of its model's materials take a finish.
    if body.get("resize") not in (None, ""):
        if body["resize"] not in RESIZES:
            raise ValueError("A component resizes parametrically, by scaling or by variants.")
        out["resize"] = body["resize"]
    rng = body.get("scaleRange")
    if rng not in (None, []):
        if not isinstance(rng, list) or len(rng) != 2:
            raise ValueError("The scaling range is a least and a most ratio.")
        lo, hi = number(rng[0], 0.1, 1, "The least scale"), number(rng[1], 1, 10, "The most scale")
        out["scaleRange"] = [lo, hi]
    slots = body.get("finishSlots")
    if slots not in (None, []):
        if not isinstance(slots, list) or len(slots) > 12:
            raise ValueError("A component has at most 12 finishable materials.")
        out["finishSlots"] = []
        for f in slots:
            if not isinstance(f, dict) or f.get("group") not in FINISH_GROUPS:
                raise ValueError("A finishable material is a material name of its model and a finish group.")
            out["finishSlots"].append({"material": text(f.get("material"), "A material name", 80), "group": f["group"]})
    # The model: kept, replaced (next version, the old one into the history) or removed (history kept).
    model = check_model(db, body.get("model"), "The 3D model")
    old_model, version = old_info.get("model"), old_info.get("modelVersion") or 0
    history = list(old_info.get("modelHistory") or [])
    if model and (not old_model or model["hash"] != old_model["hash"]):
        if old_model:
            history = (history + [{**old_model, "version": version, "replacedAt": time.time()}])[-MODEL_HISTORY:]
        version += 1
    elif model and old_model:
        model = {**old_model, **model}
    if model:
        out["model"], out["modelVersion"] = model, version
    elif old_model:
        history = (history + [{**old_model, "version": version, "replacedAt": time.time()}])[-MODEL_HISTORY:]
        out["modelVersion"] = version
    elif version:
        out["modelVersion"] = version
    if history:
        out["modelHistory"] = history
    if len(json.dumps(out)) > 32 * 1024:
        raise ValueError("The description is too large.")
    return out


def update_component(pid, body):
    """Change a part's name and its library description (not its cost or sizes, which the cost sheet owns)."""
    if not isinstance(body, dict):
        raise ValueError("Send {info, updatedAt}.")
    with _lock, connect() as db:
        old = existing_part(db, pid)
        if body.get("updatedAt") != old["updated_at"]:
            raise Conflict("This component was changed elsewhere since you opened it. Reload it and make your change again.")
        name = text(body.get("name"), "The component name", 120) if body.get("name") is not None else old["name"]
        info = check_component(db, pid, body.get("info"), json.loads(old["info"]) if old["info"] else {})
        now = max(time.time(), old["updated_at"] + 0.001)
        db.execute("UPDATE parts SET name = ?, info = ?, updated_at = ? WHERE id = ?", (name, json.dumps(info), now, pid))
        row = part_row(db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone())
        record(db, "update", "component", pid, part_row(old), row)
        return row


def component_id(db, name):
    """A part code from a name: lower-case words joined (tabletop-oak-1400), unique among parts."""
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "component"
    pid, n = base, 1
    while db.execute("SELECT 1 FROM parts WHERE id = ?", (pid,)).fetchone():
        n += 1
        pid = f"{base}-{n}"
    return pid


def add_component(body):
    """A new component: the part (bought in at a price, or not costed), the standard size the designer lays it out
    at (a piece of a part kind) and its library description, in one change. Cost-sheet (made) parts and their
    recipes stay with the sheet."""
    if not isinstance(body, dict):
        raise ValueError("Send {name, kind, w, d, h, make, price?, info?}.")
    name = text(body.get("name"), "The component name", 120)
    kind = body.get("kind")
    if kind not in PART_KINDS:
        raise ValueError("Choose what the designer lays the component out as.")
    make = body.get("make") or "bought"
    if make not in ("bought", "uncosted"):
        raise ValueError("A new component is bought in or not costed separately.")
    price = None
    if make == "bought":
        price = number(body.get("price"), 0, 1e8, "The price") if body.get("price") not in (None, "") else None
        if price is None:
            raise ValueError("Give the price of a bought-in component.")
    dims = {k: number(body.get(k), 0.1, 2000, f"The {label} (cm)") for k, label in (("w", "length"), ("d", "depth"), ("h", "height"))}
    mm = lambda v: f"{round(v * 10):g}"
    with _lock, connect() as db:
        pid = component_id(db, name)
        info = check_component(db, pid, body.get("info") or {}, {})
        if not info.get("category"):
            top, sub = kind_category(db, [kind])
            if top:
                info["category"] = top
                if sub:
                    info["subcategory"] = sub
        part = {"id": pid, "name": name, "size": f"{mm(dims['w'])} × {mm(dims['d'])} × {mm(dims['h'])}", "kind": make, "recipe": None,
                "labour": None, "other": None, "priceDouble": price, "priceSingle": price, "basedOn": None}
        insert_part(db, part, "library", info)
        db.execute("INSERT OR IGNORE INTO pieces (part, kind, w, d, h) VALUES (?,?,?,?,?)", (pid, kind, dims["w"], dims["d"], dims["h"]))
        row = part_row(db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone())
        record(db, "add", "component", pid, None, {**row, "piece": {"kind": kind, **dims}})
        out = catalog(db)
        out["added"] = pid
        return out


def set_component_status(pid, status):
    """Archive (no longer offered for new designs; saved ones keep it) or restore a component."""
    with _lock, connect() as db:
        old = existing_part(db, pid)
        db.execute("UPDATE parts SET status = ?, updated_at = ? WHERE id = ?", (status, max(time.time(), old["updated_at"] + 0.001), pid))
        row = part_row(db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone())
        record(db, "archive" if status == "archived" else "restore", "component", pid, part_row(old), row)
        return row


def category_row(r):
    return {"id": r["id"], "name": r["name"], "parent": r["parent"], "sort": r["sort"]}


SCOPES = ("product", "component")


def list_categories(db, scope="product"):
    """Product categories (the Furniture Library's) or component categories (the Parts Library's)."""
    return [category_row(r) for r in db.execute("SELECT * FROM catalog_categories WHERE scope = ? ORDER BY sort, name", (scope,))]


def list_items():
    with connect() as db:
        return {"items": [item_row(r) for r in db.execute("SELECT * FROM catalog_items ORDER BY created_at, rowid")],
                "categories": list_categories(db)}


def claim_skus(db, item_id, item):
    """Reserve the product's SKU and its variants' (case ignored) for item_id; a code another product has is refused."""
    keys = [item["sku"]] + [v["sku"] for v in item["variants"]]
    for code in keys:
        other = db.execute("SELECT item FROM catalog_skus WHERE sku_key = ?", (code.lower(),)).fetchone()
        if other and other["item"] != item_id:
            name = db.execute("SELECT data FROM catalog_items WHERE id = ?", (other["item"],)).fetchone()
            owner = json.loads(name["data"])["name"] if name else "another product"
            raise Conflict(f"The SKU {code} is already used by {owner}.")
    db.execute("DELETE FROM catalog_skus WHERE item = ?", (item_id,))
    db.executemany("INSERT INTO catalog_skus VALUES (?,?)", [(code.lower(), item_id) for code in keys])


def add_item(body):
    with _lock, connect() as db:
        item = check_item(db, body.get("item") if isinstance(body, dict) else None)
        iid, now = f"cp-{secrets.token_hex(6)}", time.time()
        claim_skus(db, iid, item)
        db.execute("INSERT INTO catalog_items VALUES (?,?,?,?,?,?)", (iid, item["sku"].lower(), json.dumps(item), "active", now, now))
        row = item_row(db.execute("SELECT * FROM catalog_items WHERE id = ?", (iid,)).fetchone())
        record(db, "add", "item", iid, None, row)
        return row


def existing_item(db, iid):
    if not isinstance(iid, str) or not ITEM_ID.match(iid):
        raise NotFound("No such product.")
    r = db.execute("SELECT * FROM catalog_items WHERE id = ?", (iid,)).fetchone()
    if not r:
        raise NotFound("No such product.")
    return r


def update_item(iid, body):
    if not isinstance(body, dict):
        raise ValueError("Send {item, updatedAt}.")
    with _lock, connect() as db:
        old = existing_item(db, iid)
        if body.get("updatedAt") != old["updated_at"]:
            raise Conflict("This product was changed elsewhere since you opened it. Reload it and make your change again.")
        item = check_item(db, body.get("item"))
        claim_skus(db, iid, item)
        now = max(time.time(), old["updated_at"] + 0.001)
        db.execute("UPDATE catalog_items SET sku_key = ?, data = ?, updated_at = ? WHERE id = ?", (item["sku"].lower(), json.dumps(item), now, iid))
        row = item_row(db.execute("SELECT * FROM catalog_items WHERE id = ?", (iid,)).fetchone())
        record(db, "update", "item", iid, item_row(old), row)
        return row


def set_item_status(iid, status):
    with _lock, connect() as db:
        old = existing_item(db, iid)
        db.execute("UPDATE catalog_items SET status = ?, updated_at = ? WHERE id = ?", (status, max(time.time(), old["updated_at"] + 0.001), iid))
        row = item_row(db.execute("SELECT * FROM catalog_items WHERE id = ?", (iid,)).fetchone())
        record(db, "archive" if status == "archived" else "restore", "item", iid, item_row(old), row)
        return row


def plans_using(db, iid):
    """How many saved plans (those in the bin too, which can be restored) have this product placed or imported."""
    return db.execute("SELECT COUNT(*) FROM projects WHERE instr(data, ?) > 0", (f'"{iid}"',)).fetchone()[0]


def delete_item(iid):
    with _lock, connect() as db:
        old = existing_item(db, iid)
        n = plans_using(db, iid)
        if n:
            raise Conflict(f"{n} saved plan{'s use' if n != 1 else ' uses'} this product, so it cannot be deleted. Archive it instead.")
        db.execute("DELETE FROM catalog_items WHERE id = ?", (iid,))
        db.execute("DELETE FROM catalog_skus WHERE item = ?", (iid,))
        record(db, "delete", "item", iid, item_row(old), None)


def check_category(db, body, cid=None):
    if not isinstance(body, dict):
        raise ValueError("Send {name, parent?}.")
    old = db.execute("SELECT * FROM catalog_categories WHERE id = ?", (cid,)).fetchone() if cid else None
    scope = old["scope"] if old else body.get("scope", "product")
    if scope not in SCOPES:
        raise ValueError("A category is for products or components.")
    name = text(body.get("name"), "The category name", 60) if "name" in body or not old else old["name"]
    parent = (body.get("parent") or None) if "parent" in body or not old else old["parent"]
    if parent is not None:
        p = db.execute("SELECT parent FROM catalog_categories WHERE id = ? AND scope = ?", (parent, scope)).fetchone()
        if not p or p["parent"] is not None or parent == cid:
            raise ValueError("A subcategory belongs to a top-level category.")
        if cid and db.execute("SELECT 1 FROM catalog_categories WHERE parent = ?", (cid,)).fetchone():
            raise ValueError("A category with subcategories cannot become a subcategory.")
    clash = db.execute("SELECT id FROM catalog_categories WHERE lower(name) = ? AND parent IS ? AND id IS NOT ? AND scope = ?",
                       (name.lower(), parent, cid, scope)).fetchone()
    if clash:
        raise Conflict(f"There is already a category called {name} there.")
    sort = body.get("sort", old["sort"] if old else None)
    if sort is None:
        sort = (db.execute("SELECT MAX(sort) FROM catalog_categories WHERE scope = ?", (scope,)).fetchone()[0] or 0) + 1
    return name, parent, int(number(sort, -100000, 100000, "The order")), scope


def add_category(body):
    with _lock, connect() as db:
        name, parent, sort, scope = check_category(db, body)
        cid, now = f"cat-{secrets.token_hex(5)}", time.time()
        db.execute("INSERT INTO catalog_categories (id, name, parent, sort, created_at, updated_at, scope) VALUES (?,?,?,?,?,?,?)",
                   (cid, name, parent, sort, now, now, scope))
        row = category_row(db.execute("SELECT * FROM catalog_categories WHERE id = ?", (cid,)).fetchone())
        record(db, "add", "category", cid, None, row)
        return list_categories(db, scope)


def existing_category(db, cid):
    if not isinstance(cid, str) or not CAT_ID.match(cid):
        raise NotFound("No such category.")
    r = db.execute("SELECT * FROM catalog_categories WHERE id = ?", (cid,)).fetchone()
    if not r:
        raise NotFound("No such category.")
    return r


def category_users(db, cid):
    """Products (or, for a component category, parts) filed under it."""
    if db.execute("SELECT scope FROM catalog_categories WHERE id = ?", (cid,)).fetchone()["scope"] == "component":
        rows = [json.loads(r["info"]) for r in db.execute("SELECT info FROM parts WHERE info IS NOT NULL")]
    else:
        rows = [json.loads(r["data"]) for r in db.execute("SELECT data FROM catalog_items")]
    return sum(1 for d in rows if cid in (d.get("category"), d.get("subcategory")))


def update_category(cid, body):
    with _lock, connect() as db:
        old = existing_category(db, cid)
        name, parent, sort, scope = check_category(db, body, cid)
        what = "Components" if scope == "component" else "Products"
        if parent != old["parent"] and category_users(db, cid):
            raise Conflict(f"{what} use this category; move them to another before changing where it sits.")
        db.execute("UPDATE catalog_categories SET name = ?, parent = ?, sort = ?, updated_at = ? WHERE id = ?", (name, parent, sort, time.time(), cid))
        record(db, "update", "category", cid, category_row(old), category_row(db.execute("SELECT * FROM catalog_categories WHERE id = ?", (cid,)).fetchone()))
        return list_categories(db, scope)


def delete_category(cid):
    with _lock, connect() as db:
        old = existing_category(db, cid)
        if db.execute("SELECT 1 FROM catalog_categories WHERE parent = ?", (cid,)).fetchone():
            raise Conflict("Delete or move its subcategories first.")
        n = category_users(db, cid)
        if n:
            what = "component" if old["scope"] == "component" else "product"
            raise Conflict(f"{n} {what}{'s are' if n != 1 else ' is'} in this category; move {'them' if n != 1 else 'it'} to another first.")
        db.execute("DELETE FROM catalog_categories WHERE id = ?", (cid,))
        record(db, "delete", "category", cid, category_row(old), None)
        return list_categories(db, old["scope"])


def missing_assets(body):
    hashes = body.get("hashes") if isinstance(body, dict) else None
    if not isinstance(hashes, list) or len(hashes) > 500 or not all(isinstance(h, str) and HASH.match(h) for h in hashes):
        raise ValueError("Send {hashes: [sha256 hex]}.")
    if not hashes:
        return {"missing": []}
    with connect() as db:
        have = {r[0] for r in db.execute(f"SELECT hash FROM project_assets WHERE hash IN ({','.join('?' * len(hashes))})", tuple(hashes))}
    return {"missing": [h for h in hashes if h not in have]}


def add_asset(raw):
    try:
        data = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("An asset is text (a data URL).") from None
    digest = hashlib.sha256(raw).hexdigest()
    with _lock, connect() as db:
        db.execute("INSERT OR IGNORE INTO project_assets VALUES (?,?,?,?)", (digest, data, len(raw), time.time()))
    return {"hash": digest}


def get_asset(digest):
    with connect() as db:
        r = db.execute("SELECT data FROM project_assets WHERE hash = ?", (digest,)).fetchone()
    if not r:
        raise NotFound("No such asset.")
    return r["data"]


class Gone(Exception):
    pass


class Conflict(Exception):
    pass


class NotFound(Exception):
    pass


_writes = {}
_writes_lock = threading.Lock()


def write_slot(ip, limit=None):
    now = time.time()
    with _writes_lock:
        recent = [t for t in _writes.get(ip, []) if now - t < 3600]
        if len(recent) >= (limit or WRITES_PER_IP_HOUR):
            _writes[ip] = recent
            return False
        recent.append(now)
        _writes[ip] = recent
        return True


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def error(self, code, message):
        self.send(code, {"error": message})

    def send_text(self, code, text, cache=False):
        data = text.encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "private, max-age=31536000, immutable" if cache else "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.partition("?")[0].rstrip("/")
        if path.startswith("/projects"):
            return self.projects_get(path)
        if path == "":
            with connect() as db:
                return self.send(200, catalog(db))
        if path == "/changes":
            return self.send(200, changes())
        if path == "/items":
            return self.send(200, list_items())
        if path == "/categories":
            scope = "component" if re.search(r"(?:^|&)scope=component(?:&|$)", self.path.partition("?")[2]) else "product"
            with connect() as db:
                return self.send(200, list_categories(db, scope))
        return self.error(404, "not found")

    def write(self, fn, limit=None):
        ip = self.headers.get("X-Real-IP") or self.client_address[0]
        if not write_slot(ip, limit):
            return self.error(429, "Too many changes from here; please try again later.")
        try:
            return fn()
        except Conflict as e:
            return self.error(409, str(e))
        except NotFound as e:
            return self.error(404, str(e))
        except Gone as e:
            return self.error(410, str(e))
        except ValueError as e:
            return self.error(400, str(e))

    def raw_body(self, most):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= most:
            raise ValueError(f"Send a body of at most {most // 1024 // 1024 or 1} MB.")
        return self.rfile.read(n)

    def body(self, most=MAX_BODY):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= most:
            raise ValueError(f"Send a JSON body of at most {most // 1024} KB.")
        try:
            return json.loads(self.rfile.read(n))
        except ValueError:
            raise ValueError("The body is not JSON.") from None

    def projects_get(self, path):
        try:
            if path == "/projects":
                return self.send(200, list_projects())
            if path == "/projects/thumbnails":
                return self.send(200, thumbnails())
            if path == "/projects/meta":
                return self.send(200, list_meta())
            m = re.match(r"^/projects/assets/([0-9a-f]{64})$", path)
            if m:
                return self.send_text(200, get_asset(m.group(1)), cache=True)
            m = re.match(r"^/projects/([^/]+)/rev$", path)
            if m:
                return self.send(200, project_rev(project_id(m.group(1))))
            m = re.match(r"^/projects/([^/]+)$", path)
            if m:
                rev, data = get_project(project_id(m.group(1)))
                out = ('{"rev":%d,"project":%s}' % (rev, data)).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(out)))
                self.end_headers()
                return self.wfile.write(out)
        except NotFound as e:
            return self.error(404, str(e))
        except Gone as e:
            return self.error(410, str(e))
        return self.error(404, "not found")

    def do_PUT(self):
        path = self.path.partition("?")[0].rstrip("/")
        m = re.match(r"^/items/([^/]+)$", path)
        if m:
            return self.write(lambda: self.send(200, update_item(m.group(1), self.body())))
        m = re.match(r"^/parts/([^/]+)$", path)
        if m:
            pid = urllib.parse.unquote(m.group(1))
            return self.write(lambda: self.send(200, update_component(pid, self.body())))
        m = re.match(r"^/categories/([^/]+)$", path)
        if m:
            return self.write(lambda: self.send(200, update_category(m.group(1), self.body())))
        m = re.match(r"^/families/([A-Za-z0-9-]{1,40})$", path)
        if m:
            return self.write(lambda: self.send(200, update_family(m.group(1), self.body())))
        m = re.match(r"^/projects/([^/]+)/meta$", path)
        if m:
            return self.write(lambda: self.send(200, save_meta(project_id(m.group(1)), self.body())), PROJECT_WRITES_PER_IP_HOUR)
        m = re.match(r"^/projects/([^/]+)/thumbnail$", path)
        if m:
            return self.write(lambda: (save_thumbnail(project_id(m.group(1)), self.body(512 * 1024)), self.send(200, {"ok": True}))[1],
                              PROJECT_WRITES_PER_IP_HOUR)
        m = re.match(r"^/projects/([^/]+)$", path)
        if m:
            return self.write(lambda: self.send(200, save_project(project_id(m.group(1)), self.body(MAX_PROJECT))), PROJECT_WRITES_PER_IP_HOUR)
        return self.error(404, "not found")

    def do_POST(self):
        path = self.path.partition("?")[0].rstrip("/")
        if path == "/projects/assets/check":
            return self.write(lambda: self.send(200, missing_assets(self.body())), PROJECT_WRITES_PER_IP_HOUR)
        if path == "/projects/assets":
            return self.write(lambda: self.send(200, add_asset(self.raw_body(MAX_ASSET))), PROJECT_WRITES_PER_IP_HOUR)
        if path == "/parts":
            return self.write(lambda: self.send(200, add_parts(self.body())))
        if path == "/components":
            return self.write(lambda: self.send(200, add_component(self.body())))
        if path == "/products":
            return self.write(lambda: self.send(200, save_product(self.body())))
        if path == "/families":
            return self.write(lambda: self.send(200, add_family(self.body())))
        m = re.match(r"^/families/([A-Za-z0-9-]{1,40})/(archive|restore)$", path)
        if m:
            return self.write(lambda: self.send(200, set_family_status(m.group(1), "archived" if m.group(2) == "archive" else "active")))
        if path == "/items":
            return self.write(lambda: self.send(200, add_item(self.body())))
        m = re.match(r"^/items/([^/]+)/(archive|restore)$", path)
        if m:
            return self.write(lambda: self.send(200, set_item_status(m.group(1), "archived" if m.group(2) == "archive" else "active")))
        m = re.match(r"^/parts/([^/]+)/(archive|restore)$", path)
        if m:
            pid = urllib.parse.unquote(m.group(1))
            return self.write(lambda: self.send(200, set_component_status(pid, "archived" if m.group(2) == "archive" else "active")))
        if path == "/categories":
            return self.write(lambda: self.send(200, add_category(self.body())))
        return self.error(404, "not found")

    def do_DELETE(self):
        path, _, query = self.path.partition("?")
        path = path.rstrip("/")
        m = re.match(r"^/projects/([^/]+)$", path)
        if m:
            q = re.search(r"(?:^|&)rev=(\d+)", query)
            return self.write(lambda: (delete_project(project_id(m.group(1)), int(q.group(1)) if q else None),
                                       self.send(200, {"deleted": m.group(1)}))[1], PROJECT_WRITES_PER_IP_HOUR)
        m = re.match(r"^/items/([^/]+)$", path)
        if m:
            return self.write(lambda: (delete_item(m.group(1)), self.send(200, {"deleted": m.group(1)}))[1])
        m = re.match(r"^/categories/([^/]+)$", path)
        if m:
            return self.write(lambda: self.send(200, delete_category(m.group(1))))
        m = re.match(r"^/products/([A-Za-z0-9-]{1,40})$", path)
        if not m:
            return self.error(404, "not found")
        return self.write(lambda: (delete_product(m.group(1)), self.send(200, {"deleted": m.group(1)}))[1])

    def log_message(self, fmt, *args):  # no per-request access log (no client addresses in the journal)
        pass

    def log_error(self, fmt, *args):
        import sys
        print("officein-catalog: " + (fmt % args), file=sys.stderr, flush=True)


if __name__ == "__main__":
    init()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
