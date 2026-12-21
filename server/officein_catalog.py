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
    POST   /parts/<id>/pieces          {kind, w, d, h}: a size the component is made at (cm; Phase 7, predefined sizes)
    POST   /parts/<id>/pieces/remove   {kind, w, d, h}: take a size away (a component keeps at least one)
    POST   /families         {name, description?, rules}: a product family (Phase 6): related workstation
                             configurations sharing permitted sides, seats, dimension ranges (mm), presets
                             and component choices. 200 → the family
    PUT    /families/<id>    {name?, description?, rules?, version}: change it; version is the one edited (a family
                             changed elsewhere since is refused, 409). Each change makes the next version, so a
                             saved configuration can tell its family changed after it was configured
    POST   /families/<id>/(archive|restore)
    POST   /products/<id>/status  {status, by?, note?, revision?}: the configuration's lifecycle (Phase 7): draft →
                             submitted → approved (→ superseded by a later approved revision); submitted → draft (returned);
                             any → archived; archived → restore. Submitting keeps the revision as it is; a submitted,
                             approved or superseded configuration is changed only as its next revision (POST /products
                             with newRevision: true), so an approved one is never overwritten. 200 → the product
    GET    /products/<id>/revisions  the revisions kept (submitted, approved, superseded), with their builds
    POST   /products/<id>/clone   {name, revision?}: a copy as a new draft configuration (new id, based on the original)
    GET    /boms?product=<id>     the product's bills of materials, oldest first
    GET    /boms/<id>             one, as generated
    POST   /boms                  {product, revision, data}: keep a BOM generated from that configuration revision (never
                             changed afterwards; the next BOM revision is a new one)
    POST   /boms/<id>/final       {by?}: make it final (approved configuration revision, no blocking errors only)
    GET    /changes          the latest changes (newest first)

Quotations from a plan (Phase 8). The editor sends what is placed in the plan, by identity only (a Furniture Library
product and variant, a workstation's build, a legacy store product's catalog id and finish); every price is looked up
here, never taken from the request. A product without a price is "price on request"; an archived, deleted or
unavailable one is listed as unavailable. Neither is counted as zero. A confirmed quote keeps a snapshot of every line
(name, SKU, picture, configuration, unit price and where it came from) and is never changed afterwards, so a later
price change does not alter it.

    POST   /quotes/preview   {items}: → {lines, notQuoted, subtotals, counts} priced as of now (nothing kept)
    POST   /quotes           {items, contact: {name, email, phone?, company?, notes?}, project?: {id, name}}:
                             price and keep the quote. 200 → the quote (its number, e.g. OQ-261221-4F2A)
    GET    /quotes           the quotes kept, newest first (summaries)
    GET    /quotes/<number>  one quote, as it was confirmed

The furniture catalogue (the Furniture Library: products of any manufacturer, with their picture and 3D model).
Pictures and GLB models are kept in the plan assets below (sent there first; an item names them by hash).

    GET    /items                    {items, categories}: every catalogue product (archived ones too)
    POST   /parts/skus               {field: sku | officialSku | manufacturerSku, map: {component: code}, replace?, dryRun?}:
                                     set codes on many components at once (Step 2B.1), all or nothing, history kept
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
    LEGACY_PRODUCTS_FILE  default /var/www/officein/products.json (the store products of the original quote page)
    QUOTES_PER_IP_HOUR    default 60
    COST_EDITORS          optional: login names (comma separated) allowed to record component costs. Unset: anyone
                          behind the /officein login (nginx passes the login name as X-Remote-User)

Component costs (Phase 8 Step 2A: internal, behind the /officein login; never in GET /, a quote or a BOM). What a
component costs to buy or make is kept apart from the designer's part prices, a Furniture Library price and a quote.
Each change is a new effective-dated record; a record is never changed or deleted (the database refuses), so the cost
that applied on any date can be looked up. A component with no record is pending: never counted as zero.

    GET    /costs?classification=&status=&incomplete=1   every component with its current cost (filters optional)
    GET    /parts/<id>/costs?at=YYYY-MM-DD  {current, scheduled, history}: the cost that applies (today, or on that date)
    POST   /parts/<id>/costs     {classification, basis?, status, amount?, currency?, unit?, perBomUnit?, size?, supplier?,
                                  supplierSku?, effectiveFrom, effectiveUntil?, notes?, verifiedAt?, verifiedBy?, reason?,
                                  currencyChange?}: record a cost. 200 → as GET
    POST   /components           may carry cost: {...} (as above) to record the first cost with the new component

Product manufacturing cost (Phase 8 Step 2B: internal, behind the /officein login; never in GET /, a quote or a BOM). Worked
out here from a kept BOM, the component costs that apply on the costing date and the product's additional manufacturing
cost lines; a kept calculation (snapshot) is never changed or deleted (the database refuses).

    GET    /costing?type=&status=&recalc=1&family=   every configuration with its BOM and latest calculation
    GET    /costing/<id>?bom=&at=YYYY-MM-DD   the calculation as it would be now (not kept), the latest kept one and what
                                          differs, every kept one, the BOMs and the additional cost lines
    POST   /costing/<id>/calculate    {bom?, at?, note?}: calculate and keep a new snapshot. 200 → it, with its changes
    GET    /costing/snapshots/<id>    one kept calculation, as it was, with what changed from the one before
    POST   /costing/<id>/additional   {line?, category, description, amount, currency, basis, status, notes?, effectiveFrom,
                                       reason?, replaces?} or {line, remove: true, effectiveFrom}: an additional cost line
"""
import base64
import contextlib
import hashlib
import json
import math
import os
import re
import secrets
import sqlite3
import struct
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8098"))
DB_PATH = os.environ.get("CATALOG_DB", "/var/lib/officein-catalog/catalog.db")
SEED_FILE = os.environ.get("SEED_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "officein_catalog_seed.json"))
WRITES_PER_IP_HOUR = int(os.environ.get("WRITES_PER_IP_HOUR", "120"))
PROJECT_WRITES_PER_IP_HOUR = int(os.environ.get("PROJECT_WRITES_PER_IP_HOUR", "20000"))
LEGACY_PRODUCTS_FILE = os.environ.get("LEGACY_PRODUCTS_FILE", "/var/www/officein/products.json")
QUOTES_PER_IP_HOUR = int(os.environ.get("QUOTES_PER_IP_HOUR", "60"))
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
CREATE TABLE IF NOT EXISTS product_revisions (
  product TEXT NOT NULL, revision INTEGER NOT NULL, name TEXT NOT NULL, build TEXT NOT NULL, part_colors TEXT NOT NULL,
  status TEXT NOT NULL, created_at REAL NOT NULL, decided_at REAL, decided_by TEXT, note TEXT, PRIMARY KEY (product, revision));
CREATE TABLE IF NOT EXISTS boms (
  id TEXT PRIMARY KEY, product TEXT NOT NULL, product_revision INTEGER NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL,
  data TEXT NOT NULL, build_sha TEXT NOT NULL, created_at REAL NOT NULL, final_at REAL, final_by TEXT, UNIQUE (product, revision));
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
CREATE TABLE IF NOT EXISTS quotes (number TEXT PRIMARY KEY, created_at REAL NOT NULL, project TEXT, data TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS quotes_unchanged BEFORE UPDATE ON quotes BEGIN SELECT RAISE(ABORT, 'A quote is never changed.'); END;
CREATE TABLE IF NOT EXISTS component_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part TEXT NOT NULL, size_key TEXT NOT NULL DEFAULT '', size TEXT,
  classification TEXT NOT NULL, basis TEXT, status TEXT NOT NULL, amount REAL, currency TEXT, unit TEXT, per_bom_unit REAL,
  supplier TEXT, supplier_sku TEXT, effective_from TEXT NOT NULL, effective_until TEXT, notes TEXT,
  verified_at TEXT, verified_by TEXT, reason TEXT, changed_by TEXT, created_at REAL NOT NULL,
  replaces INTEGER, prev_amount REAL, prev_currency TEXT, prev_status TEXT);
CREATE INDEX IF NOT EXISTS component_costs_part ON component_costs (part, size_key, effective_from);
CREATE TRIGGER IF NOT EXISTS component_costs_kept BEFORE UPDATE ON component_costs BEGIN SELECT RAISE(ABORT, 'A cost record is never changed: record a new one.'); END;
CREATE TRIGGER IF NOT EXISTS component_costs_not_deleted BEFORE DELETE ON component_costs BEGIN SELECT RAISE(ABORT, 'A cost record is never deleted.'); END;
CREATE TABLE IF NOT EXISTS product_extra_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, product TEXT NOT NULL, line TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
  amount REAL NOT NULL, currency TEXT NOT NULL, basis TEXT NOT NULL, status TEXT NOT NULL, notes TEXT, effective_from TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0, reason TEXT, changed_by TEXT, created_at REAL NOT NULL, replaces INTEGER);
CREATE INDEX IF NOT EXISTS product_extra_costs_product ON product_extra_costs (product, line, effective_from);
CREATE TRIGGER IF NOT EXISTS product_extra_costs_kept BEFORE UPDATE ON product_extra_costs BEGIN SELECT RAISE(ABORT, 'An additional cost record is never changed: record a new one.'); END;
CREATE TRIGGER IF NOT EXISTS product_extra_costs_not_deleted BEFORE DELETE ON product_extra_costs BEGIN SELECT RAISE(ABORT, 'An additional cost record is never deleted.'); END;
CREATE TABLE IF NOT EXISTS product_cost_snapshots (
  id TEXT PRIMARY KEY, product TEXT NOT NULL, product_revision INTEGER NOT NULL, config_id TEXT, bom TEXT NOT NULL, bom_revision INTEGER NOT NULL,
  costing_date TEXT NOT NULL, status TEXT NOT NULL, currency TEXT, total REAL, data TEXT NOT NULL, inputs TEXT NOT NULL,
  calculated_by TEXT, note TEXT, created_at REAL NOT NULL, previous TEXT);
CREATE INDEX IF NOT EXISTS product_cost_snapshots_product ON product_cost_snapshots (product, created_at);
CREATE TRIGGER IF NOT EXISTS product_cost_snapshots_kept BEFORE UPDATE ON product_cost_snapshots BEGIN SELECT RAISE(ABORT, 'A product cost calculation is never changed: recalculate instead.'); END;
CREATE TRIGGER IF NOT EXISTS product_cost_snapshots_not_deleted BEFORE DELETE ON product_cost_snapshots BEGIN SELECT RAISE(ABORT, 'A product cost calculation is never deleted.'); END;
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
    # Phase 7: a saved configuration's lifecycle status and the revision it is at (older products: draft, revision 1).
    pcols = {r[1] for r in db.execute("PRAGMA table_info(products)")}
    if "status" not in pcols:
        db.execute("ALTER TABLE products ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'")
    if "revision" not in pcols:
        db.execute("ALTER TABLE products ADD COLUMN revision INTEGER NOT NULL DEFAULT 1")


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
    keys = r.keys()
    return {"id": r["id"], "build": {**json.loads(r["build"]), "name": r["name"]}, "partColors": json.loads(r["part_colors"]),
            "updatedAt": r["updated_at"], "createdAt": r["created_at"],
            "status": r["status"] if "status" in keys else "draft", "revision": r["revision"] if "revision" in keys else 1}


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
        for k in ("family", "preset", "basedOn", "customer", "project"):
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
            # Phase 7: a configuration submitted for review, approved or superseded is never changed in place: the change
            # becomes its next revision (a draft), and the revision as it was stays in product_revisions.
            status, revision = old["status"], old["revision"]
            if status == "archived":
                raise Conflict(f"{old['name']} is archived. Restore it before changing it.")
            if status in FROZEN:
                if body.get("newRevision") is not True:
                    raise Conflict(f"Revision {revision} of {old['name']} is {status}: save the change as revision {next_revision(db, old['id'])}.")
                status, revision = "draft", next_revision(db, old["id"])
            db.execute("UPDATE products SET name = ?, name_key = ?, build = ?, part_colors = ?, updated_at = ?, status = ?, revision = ? WHERE id = ?",
                       (name, name.lower(), json.dumps(build), json.dumps(colors), now, status, revision, old["id"]))
            pid, before = old["id"], product_row(old)
        else:
            pid, before = f"wsp-{secrets.token_hex(6)}", None
            db.execute("INSERT INTO products (id, name, name_key, build, part_colors, created_at, updated_at, status, revision) VALUES (?,?,?,?,?,?,?,?,?)",
                       (pid, name, name.lower(), json.dumps(build), json.dumps(colors), now, now, "draft", 1))
        row = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        record(db, "update" if old else "add", "product", pid, before, product_row(row))
        return product_row(row)


def delete_product(pid):
    with _lock, connect() as db:
        old = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not old:
            raise NotFound("No such product.")
        kept = db.execute("SELECT 1 FROM product_revisions WHERE product = ? AND status IN ('approved', 'superseded')", (pid,)).fetchone()
        if kept or db.execute("SELECT 1 FROM boms WHERE product = ?", (pid,)).fetchone():
            raise Conflict(f"{old['name']} has an approved revision or a bill of materials: archive it instead of deleting it.")
        db.execute("DELETE FROM product_revisions WHERE product = ?", (pid,))
        db.execute("DELETE FROM products WHERE id = ?", (pid,))
        record(db, "delete", "product", pid, product_row(old), None)


# ---- Configuration lifecycle (Phase 7) ----
#
# A saved workstation product is a configuration at a revision. Its status: draft (being worked on), submitted (for
# review), approved, superseded (a later revision was approved) or archived. Submitting keeps the revision as it is
# (product_revisions); approving marks that copy approved and any earlier approved one superseded. A submitted,
# approved or superseded configuration is never changed in place: a change is saved as its next revision (a draft).

STATUSES = ("draft", "submitted", "approved", "superseded", "archived")
FROZEN = ("submitted", "approved", "superseded")


def next_revision(db, pid):
    row = db.execute("SELECT MAX(revision) FROM product_revisions WHERE product = ?", (pid,)).fetchone()
    cur = db.execute("SELECT revision FROM products WHERE id = ?", (pid,)).fetchone()
    return max(row[0] or 0, cur[0] if cur else 0) + 1


def revision_row(r):
    return {"product": r["product"], "revision": r["revision"], "name": r["name"],
            "build": {**json.loads(r["build"]), "name": r["name"]}, "partColors": json.loads(r["part_colors"]),
            "status": r["status"], "createdAt": r["created_at"], "decidedAt": r["decided_at"],
            "decidedBy": r["decided_by"] or "", "note": r["note"] or ""}


def product_revisions(pid):
    with connect() as db:
        if not db.execute("SELECT 1 FROM products WHERE id = ?", (pid,)).fetchone():
            raise NotFound("No such product.")
        return [revision_row(r) for r in db.execute("SELECT * FROM product_revisions WHERE product = ? ORDER BY revision", (pid,))]


def set_product_status(pid, body):
    """Move a configuration through its lifecycle: {status, by?, note?, revision?}. Allowed: draft → submitted;
    submitted → approved or back to draft; approved → superseded; any → archived; archived → restored (status draft,
    or the status its revision was given)."""
    if not isinstance(body, dict) or body.get("status") not in STATUSES + ("restore",):
        raise ValueError("Send {status}: submitted, approved, draft, superseded, archived or restore.")
    want = body["status"]
    by = text(body.get("by"), "Who", 80, optional=True) if body.get("by") not in (None, "") else ""
    note = text(body.get("note"), "The note", 500, optional=True) if body.get("note") not in (None, "") else ""
    now = time.time()
    with _lock, connect() as db:
        old = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not old:
            raise NotFound("No such product.")
        status, rev = old["status"], old["revision"]
        target = body.get("revision", rev)
        if isinstance(target, bool) or not isinstance(target, int):
            raise ValueError("A revision is a whole number.")
        frozen = db.execute("SELECT * FROM product_revisions WHERE product = ? AND revision = ?", (pid, target)).fetchone()
        new_status = status

        def refuse():
            raise Conflict(f"Revision {target} of {old['name']} is {frozen['status'] if frozen and target != rev else status}: it cannot be made {want}.")

        if want == "submitted":
            if target != rev or status != "draft":
                refuse()
            db.execute("INSERT INTO product_revisions (product, revision, name, build, part_colors, status, created_at, note) VALUES (?,?,?,?,?,?,?,?)",
                       (pid, rev, old["name"], old["build"], old["part_colors"], "submitted", now, note or None))
            new_status = "submitted"
        elif want == "draft":          # returned for changes: the copy kept for review is dropped (it was never approved)
            if target != rev or status != "submitted":
                refuse()
            db.execute("DELETE FROM product_revisions WHERE product = ? AND revision = ?", (pid, rev))
            new_status = "draft"
        elif want == "approved":
            if not frozen or frozen["status"] != "submitted":
                refuse()
            db.execute("UPDATE product_revisions SET status = 'superseded' WHERE product = ? AND status = 'approved'", (pid,))
            db.execute("UPDATE product_revisions SET status = 'approved', decided_at = ?, decided_by = ?, note = COALESCE(?, note) WHERE product = ? AND revision = ?",
                       (now, by or None, note or None, pid, target))
            if target == rev:
                new_status = "approved"
            elif status == "approved":      # an earlier approved revision being the current one is now superseded
                new_status = "superseded"
        elif want == "superseded":
            if not frozen or frozen["status"] != "approved":
                refuse()
            db.execute("UPDATE product_revisions SET status = 'superseded', decided_at = ?, decided_by = ? WHERE product = ? AND revision = ?",
                       (now, by or None, pid, target))
            if target == rev:
                new_status = "superseded"
        elif want == "archived":
            if status == "archived":
                refuse()
            new_status = "archived"
        else:                           # restore
            if status != "archived":
                refuse()
            mine = db.execute("SELECT status FROM product_revisions WHERE product = ? AND revision = ?", (pid, rev)).fetchone()
            new_status = mine["status"] if mine else "draft"
        db.execute("UPDATE products SET status = ?, updated_at = ? WHERE id = ?", (new_status, max(now, old["updated_at"] + 0.001), pid))
        row = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        record(db, "status", "product", pid, {"status": status, "revision": rev},
               {"status": new_status, "revision": rev, "changed": want, "of": target, "by": by, "note": note})
        return product_row(row)


def clone_product(pid, body):
    """A copy of a configuration (its current revision, or a kept one) as a new draft at revision 1: a new configuration
    id, based on the original's. The original is not touched."""
    if not isinstance(body, dict):
        raise ValueError("Send {name, revision?, use?, customer?, project?}.")
    name = text(body.get("name"), "The copy's name", 80)
    now = time.time()
    with _lock, connect() as db:
        src = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not src:
            raise NotFound("No such product.")
        build_text, colors = src["build"], src["part_colors"]
        if body.get("revision") is not None and body["revision"] != src["revision"]:
            kept = db.execute("SELECT * FROM product_revisions WHERE product = ? AND revision = ?", (pid, body["revision"])).fetchone()
            if not kept:
                raise NotFound("No such revision.")
            build_text, colors = kept["build"], kept["part_colors"]
        if db.execute("SELECT 1 FROM products WHERE name_key = ?", (name.lower(),)).fetchone():
            raise Conflict(f"Another product is already called {name}.")
        build = json.loads(build_text)
        cfg = build.get("config") or {}
        cfg = {**cfg, "id": f"cfg-{secrets.token_hex(5)}", "basedOn": cfg.get("id") or pid}
        cfg.pop("priced", None)
        use = body.get("use")
        if use not in (None, "standard", "customer"):
            raise ValueError("A copy is for standard or customer use.")
        if use == "standard":           # publishing a customer design as a catalogue product: the customer is not carried
            cfg["use"] = "standard"
            cfg.pop("customer", None)
            cfg.pop("project", None)
        elif use == "customer":
            cfg["use"] = "customer"
            for k in ("customer", "project"):
                if body.get(k) not in (None, ""):
                    cfg[k] = text(body[k], "The " + k, 80)
        build["config"] = cfg
        check_build(build)
        new_id = f"wsp-{secrets.token_hex(6)}"
        db.execute("INSERT INTO products (id, name, name_key, build, part_colors, created_at, updated_at, status, revision) VALUES (?,?,?,?,?,?,?,?,?)",
                   (new_id, name, name.lower(), json.dumps(build), colors, now, now, "draft", 1))
        row = db.execute("SELECT * FROM products WHERE id = ?", (new_id,)).fetchone()
        record(db, "clone", "product", new_id, {"from": pid}, product_row(row))
        return product_row(row)


# ---- Manufacturing bills of materials (Phase 7) ----
#
# A BOM is generated in the browser from a saved configuration (the same code that lays it out and prices it) and
# kept here as it was generated: lines, hierarchy, validation and cost summary. It is never changed afterwards, so
# a later change in the Parts Library or the configuration does not alter it; a new BOM revision is generated
# instead. A BOM is made final only from an approved revision with no blocking errors.

BOM_STATUSES = ("draft", "final", "superseded")


def check_bom(data):
    if not isinstance(data, dict):
        raise ValueError("A BOM is {summary, lines, validation}.")
    lines = data.get("lines")
    if not isinstance(lines, list) or not 0 < len(lines) <= 2000:
        raise ValueError("A BOM has 1 to 2000 lines.")
    for ln in lines:
        if not isinstance(ln, dict) or not isinstance(ln.get("id"), str) or not isinstance(ln.get("name"), str):
            raise ValueError("Each BOM line has an id and a name.")
        q = ln.get("qty")
        if isinstance(q, bool) or not isinstance(q, (int, float)) or q < 0:
            raise ValueError(f"BOM line {ln['id']} has no quantity.")
        for k in ("sku", "component"):
            if ln.get(k) is not None and not isinstance(ln[k], str):
                raise ValueError(f"A BOM line's {k} is text.")
    v = data.get("validation")
    if not isinstance(v, dict) or not isinstance(v.get("errors"), list) or not isinstance(v.get("warnings"), list):
        raise ValueError("A BOM carries its validation: errors and warnings.")
    if not isinstance(data.get("summary"), dict):
        raise ValueError("A BOM carries its configuration summary.")
    if len(json.dumps(data)) > 480 * 1024:
        raise ValueError("The BOM is too large.")
    return data


def bom_row(r, with_data=True):
    out = {"id": r["id"], "product": r["product"], "productRevision": r["product_revision"], "revision": r["revision"],
           "status": r["status"], "buildSha": r["build_sha"], "createdAt": r["created_at"], "finalAt": r["final_at"],
           "finalBy": r["final_by"] or ""}
    if with_data:
        out["data"] = json.loads(r["data"])
    return out


def list_boms(pid):
    with connect() as db:
        return [bom_row(r) for r in db.execute("SELECT * FROM boms WHERE product = ? ORDER BY revision", (pid,))]


def get_bom(bid):
    with connect() as db:
        r = db.execute("SELECT * FROM boms WHERE id = ?", (bid,)).fetchone()
        if not r:
            raise NotFound("No such bill of materials.")
        return bom_row(r)


def add_bom(body):
    """Keep a generated BOM: {product, revision, data}. revision: the configuration revision it was generated from (the
    product's current one, or one kept in product_revisions). Its BOM revision is the product's next."""
    if not isinstance(body, dict) or not isinstance(body.get("product"), str):
        raise ValueError("Send {product, revision, data}.")
    data = check_bom(body.get("data"))
    rev = body.get("revision")
    if isinstance(rev, bool) or not isinstance(rev, int):
        raise ValueError("A BOM names the configuration revision it was generated from.")
    now = time.time()
    with _lock, connect() as db:
        prod = db.execute("SELECT * FROM products WHERE id = ?", (body["product"],)).fetchone()
        if not prod:
            raise NotFound("No such product.")
        kept = db.execute("SELECT build FROM product_revisions WHERE product = ? AND revision = ?", (prod["id"], rev)).fetchone()
        if kept:
            build_text = kept["build"]
        elif rev == prod["revision"]:
            build_text = prod["build"]
        else:
            raise NotFound("No such configuration revision.")
        n = (db.execute("SELECT MAX(revision) FROM boms WHERE product = ?", (prod["id"],)).fetchone()[0] or 0) + 1
        bid = f"bom-{secrets.token_hex(6)}"
        db.execute("INSERT INTO boms (id, product, product_revision, revision, status, data, build_sha, created_at) VALUES (?,?,?,?,?,?,?,?)",
                   (bid, prod["id"], rev, n, "draft", json.dumps(data), hashlib.sha256(build_text.encode()).hexdigest(), now))
        row = db.execute("SELECT * FROM boms WHERE id = ?", (bid,)).fetchone()
        record(db, "add", "bom", bid, None, bom_row(row, False))
        return bom_row(row)


def finalise_bom(bid, body):
    """Make a BOM final: only one generated from an approved configuration revision, with no blocking errors. An earlier
    final BOM of the product is then superseded."""
    by = text((body or {}).get("by"), "Who", 80, optional=True) if isinstance(body, dict) and body.get("by") not in (None, "") else ""
    now = time.time()
    with _lock, connect() as db:
        r = db.execute("SELECT * FROM boms WHERE id = ?", (bid,)).fetchone()
        if not r:
            raise NotFound("No such bill of materials.")
        if r["status"] != "draft":
            raise Conflict(f"BOM revision {r['revision']} is already {r['status']}.")
        data = json.loads(r["data"])
        if data["validation"]["errors"]:
            raise Conflict(f"BOM revision {r['revision']} has {len(data['validation']['errors'])} blocking problem(s): it cannot be made final.")
        approved = db.execute("SELECT 1 FROM product_revisions WHERE product = ? AND revision = ? AND status = 'approved'",
                              (r["product"], r["product_revision"])).fetchone()
        if not approved:
            raise Conflict(f"Configuration revision {r['product_revision']} is not approved: its BOM cannot be made final.")
        db.execute("UPDATE boms SET status = 'superseded' WHERE product = ? AND status = 'final'", (r["product"],))
        db.execute("UPDATE boms SET status = 'final', final_at = ?, final_by = ? WHERE id = ?", (now, by or None, bid))
        row = db.execute("SELECT * FROM boms WHERE id = ?", (bid,)).fetchone()
        record(db, "final", "bom", bid, bom_row(r, False), bom_row(row, False))
        return bom_row(row)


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
DIMENSION_STATUSES = ("verified", "pending")
# Phase 5: how a component's 3D model may be sized in an assembly, and how the component attaches.
MODEL_FITS = ("fixed", "uniform", "stretch")
CONNECTIONS = ("bolt", "clamp", "bracket", "cutout", "clip", "freestanding")
MOUNTINGS = ("floor", "on-frame", "top-edge", "under-top", "in-top", "on-screen")
MODEL_HISTORY = 10
RESIZES = ("parametric", "scale", "variants")
FINISH_GROUPS = ("wood", "solid", "metal", "glass", "fabric")
# Phase 7: what a component is in a manufacturing BOM, and the unit it is counted in.
BOM_ROLES = ("component", "visual", "process")
UOMS = ("pcs", "set", "pair", "m", "sqm", "kg")
# As the BOM code has them (workstationBom.ts BOM_DEFAULTS): how the cost sheet's own lines go into a bill of materials
# where not a physical component counted in pieces. A component's info overrides them.
BOM_DEFAULTS = {"scallopCut": {"role": "process"}, "hardware": {"uom": "set"}}


def bom_uom(pid, info):
    """The unit a bill of materials counts the component in (what a cost converts to)."""
    return (info or {}).get("uom") or BOM_DEFAULTS.get(pid, {}).get("uom") or "pcs"
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def glb_materials(db, digest):
    """The material names of an uploaded GLB (its JSON chunk), or None when it cannot be read."""
    r = db.execute("SELECT data FROM project_assets WHERE hash = ?", (digest,)).fetchone()
    if not r:
        return None
    try:
        raw = r["data"]
        raw = base64.b64decode(raw.split(",", 1)[1] if raw.startswith("data:") else raw)
        if raw[:4] != b"glTF":
            return None
        length, kind = struct.unpack_from("<II", raw, 12)
        if kind != 0x4E4F534A:
            return None
        doc = json.loads(raw[20:20 + length])
        return [m.get("name") or "" for m in doc.get("materials", [])]
    except (ValueError, struct.error, IndexError):
        return None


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
    # Step 2B.1: the internal SKU (sku) and Rockworth's official SKU (officialSku, mapped onto it when known) are both
    # unique across components, and neither may be another component's SKU of either kind. The manufacturer's or
    # supplier's own code (manufacturerSku) is kept apart and is not unique.
    others = {}
    for r in db.execute("SELECT id, info FROM parts WHERE id != ? AND info IS NOT NULL", (pid,)):
        i = json.loads(r["info"])
        for k in ("sku", "officialSku"):
            if i.get(k):
                others.setdefault(i[k].lower(), r["id"])
    for key, what in (("sku", "The SKU"), ("officialSku", "The Rockworth SKU")):
        if body.get(key) not in (None, ""):
            out[key] = sku(body[key], what)
            if out[key].lower() in others:
                raise Conflict(f"Another component ({others[out[key].lower()]}) already has the SKU {out[key]}.")
    if body.get("manufacturerSku") not in (None, ""):
        out["manufacturerSku"] = text(body["manufacturerSku"], "The manufacturer's SKU", 60)
    # Step 2B.1: whether its physical dimensions are confirmed for manufacturing (pending: kept as recorded, not used
    # as verified), with the reason.
    if body.get("dimensionStatus") not in (None, ""):
        if body["dimensionStatus"] not in DIMENSION_STATUSES:
            raise ValueError("The dimensions are verified or pending.")
        out["dimensionStatus"] = body["dimensionStatus"]
    if body.get("dimensionNote") not in (None, ""):
        out["dimensionNote"] = text(body["dimensionNote"], "The note on its dimensions", 500)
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
            slot = {"material": text(f.get("material"), "A material name", 80), "group": f["group"]}
            # Phase 7: the finishes the manufacturer offers on it (colours of that group) and the one it comes in.
            opts = f.get("options")
            if opts not in (None, []):
                if not isinstance(opts, list) or len(opts) > 24 or not all(isinstance(o, str) and HEX.match(o) for o in opts):
                    raise ValueError("A material's finishes are up to 24 colours (#rrggbb).")
                slot["options"] = sorted({o.lower() for o in opts}, key=[o.lower() for o in opts].index)
            if f.get("default") not in (None, ""):
                if not isinstance(f["default"], str) or not HEX.match(f["default"]):
                    raise ValueError("A material's default finish is a colour (#rrggbb).")
                if slot.get("options") and f["default"].lower() not in slot["options"]:
                    raise ValueError(f"The default finish of {slot['material']} must be one of its finishes.")
                slot["default"] = f["default"].lower()
            if any(o["material"].lower() == slot["material"].lower() for o in out["finishSlots"]):
                raise ValueError(f"{slot['material']} is named twice.")
            out["finishSlots"].append(slot)
    axes = body.get("scaleAxes")
    if axes not in (None, []):
        if not isinstance(axes, list) or not axes or any(a not in ("w", "d", "h") for a in axes):
            raise ValueError("The sizes it may change are length (w), depth (d) and height (h).")
        out["scaleAxes"] = [a for a in ("w", "d", "h") if a in axes]
    limits = body.get("sizeLimits")
    if limits not in (None, {}):
        if not isinstance(limits, dict) or any(k not in ("w", "d", "h") for k in limits):
            raise ValueError("Size limits are given for length (w), depth (d) and height (h).")
        out["sizeLimits"] = {}
        for k, v in limits.items():
            if not isinstance(v, list) or len(v) != 2:
                raise ValueError("A size limit is a least and a most size.")
            lo, hi = number(v[0], 0.1, 1000, "The least size (cm)"), number(v[1], 0.1, 1000, "The most size (cm)")
            if lo > hi:
                raise ValueError("A size limit's least size is above its most.")
            out["sizeLimits"][k] = [lo, hi]
    variants = body.get("variants")
    if variants not in (None, []):
        if not isinstance(variants, list) or len(variants) > 30 or not all(isinstance(v, str) for v in variants):
            raise ValueError("Variants are a list of up to 30 part codes.")
        known = {r[0] for r in db.execute("SELECT id FROM parts")}
        bad = [v for v in variants if v not in known or v == pid]
        if bad:
            raise ValueError(f"Variants must be other components ({bad[0]} is not).")
        out["variants"] = list(dict.fromkeys(variants))
    if body.get("bomRole") not in (None, ""):
        if body["bomRole"] not in BOM_ROLES:
            raise ValueError("In a bill of materials a component is a physical component, visual only or a process.")
        out["bomRole"] = body["bomRole"]
    if body.get("uom") not in (None, ""):
        if body["uom"] not in UOMS:
            raise ValueError("The unit of measure is pcs, set, pair, m, sqm or kg.")
        out["uom"] = body["uom"]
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
    # Finishable materials must be materials of its model (checked again whenever a new model version is uploaded).
    if out.get("finishSlots") and out.get("model"):
        names = glb_materials(db, out["model"]["hash"])
        if names is not None:
            have = {n.lower() for n in names}
            missing = [f["material"] for f in out["finishSlots"] if f["material"].lower() not in have]
            if missing:
                raise ValueError(f"The 3D model has no material called {missing[0]} (it has: {', '.join(n for n in names if n) or 'none named'}).")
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


SKU_FIELDS = {"sku": "internal SKU", "officialSku": "Rockworth SKU", "manufacturerSku": "manufacturer's SKU"}


def map_skus(body):
    """Step 2B.1: set one kind of SKU on many components at once ({field, map: {component: code}, replace?, dryRun?}):
    internal SKUs now, Rockworth's official ones when they are known. All or nothing; each change is recorded with the
    component as it was. A component that already has a different code keeps it unless replace is true."""
    if not isinstance(body, dict) or body.get("field") not in SKU_FIELDS or not isinstance(body.get("map"), dict):
        raise ValueError("Send {field: sku | officialSku | manufacturerSku, map: {component: code}}.")
    field, mapping, replace = body["field"], body["map"], body.get("replace") is True
    if not 0 < len(mapping) <= 500:
        raise ValueError("Map 1 to 500 components.")
    now = time.time()
    with _lock, connect() as db:
        rows = {r["id"]: r for r in db.execute("SELECT * FROM parts")}
        unknown = [k for k in mapping if k not in rows]
        if unknown:
            raise NotFound(f"No such component: {unknown[0]}.")
        codes = {}
        for pid, code in mapping.items():
            code = text(code, f"{pid}: the {SKU_FIELDS[field]}", 60) if field == "manufacturerSku" else sku(code, f"{pid}: the {SKU_FIELDS[field]}")
            codes[pid] = code
        if field != "manufacturerSku":
            lower = [c.lower() for c in codes.values()]
            twice = next((c for c in codes.values() if lower.count(c.lower()) > 1), None)
            if twice:
                raise Conflict(f"The SKU {twice} is given to more than one component.")
        out, unchanged, refused = [], [], []
        for pid, code in codes.items():
            info = json.loads(rows[pid]["info"]) if rows[pid]["info"] else {}
            have = info.get(field)
            if have == code:
                unchanged.append(pid)
            elif have and not replace:
                refused.append({"component": pid, "has": have, "given": code})
        if refused:
            raise Conflict(f"{refused[0]['component']} already has the {SKU_FIELDS[field]} {refused[0]['has']}: send replace to change it.")
        for pid, code in codes.items():
            if pid in unchanged:
                continue
            old = rows[pid]
            info = json.loads(old["info"]) if old["info"] else {}
            new_info = check_component(db, pid, {**info, field: code}, info)
            out.append({"component": pid, "from": info.get(field), "to": code})
            if body.get("dryRun") is True:
                continue
            stamp = max(now, old["updated_at"] + 0.001)
            db.execute("UPDATE parts SET info = ?, updated_at = ? WHERE id = ?", (json.dumps(new_info), stamp, pid))
            record(db, "update", "component", pid, part_row(old), part_row(db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone()))
        if body.get("dryRun") is True:
            db.rollback()
        return {"field": field, "changed": out, "unchanged": unchanged, "dryRun": body.get("dryRun") is True}


def change_piece(pid, body, remove=False):
    """Phase 7, predefined sizes: add a size a component is made at ({kind, w, d, h} cm), or take one away. A component
    keeps at least one size; saved designs keep their own parts' sizes either way. 200 → the catalogue."""
    with _lock, connect() as db:
        existing_part(db, pid)
        piece = check_piece({**(body if isinstance(body, dict) else {}), "part": pid}, pid)
        same = (pid, piece["kind"], piece["w"], piece["d"], piece["h"])
        if remove:
            if not db.execute("SELECT 1 FROM pieces WHERE part = ? AND kind = ? AND w = ? AND d = ? AND h = ?", same).fetchone():
                raise NotFound("The component has no such size.")
            if db.execute("SELECT COUNT(*) FROM pieces WHERE part = ?", (pid,)).fetchone()[0] <= 1:
                raise Conflict("A component keeps at least one size.")
            db.execute("DELETE FROM pieces WHERE part = ? AND kind = ? AND w = ? AND d = ? AND h = ?", same)
            record(db, "delete", "piece", pid, piece, None)
        else:
            kinds = {r[0] for r in db.execute("SELECT kind FROM pieces WHERE part = ?", (pid,))}
            if kinds and piece["kind"] not in kinds:
                raise ValueError(f"{pid} is laid out as {', '.join(sorted(kinds))}: a size of it is one of those.")
            cur = db.execute("INSERT OR IGNORE INTO pieces (part, kind, w, d, h) VALUES (?,?,?,?,?)", same)
            if not cur.rowcount:
                raise Conflict("The component already has this size.")
            record(db, "add", "piece", pid, None, piece)
        db.execute("UPDATE parts SET updated_at = ? WHERE id = ?", (time.time(), pid))
        return catalog(db)


def component_id(db, name):
    """A part code from a name: lower-case words joined (tabletop-oak-1400), unique among parts."""
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "component"
    pid, n = base, 1
    while db.execute("SELECT 1 FROM parts WHERE id = ?", (pid,)).fetchone():
        n += 1
        pid = f"{base}-{n}"
    return pid


def add_component(body, user=None):
    """A new component: the part (bought in at a price, or not costed), the standard size the designer lays it out
    at (a piece of a part kind) and its library description, in one change. Cost-sheet (made) parts and their
    recipes stay with the sheet. With cost: {...}, its first cost record too (Step 2A), checked as POST /parts/<id>/costs."""
    if not isinstance(body, dict):
        raise ValueError("Send {name, kind, w, d, h, make, price?, info?}.")
    if body.get("cost") is not None:
        may_edit_costs(user)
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
        raw = db.execute("SELECT * FROM parts WHERE id = ?", (pid,)).fetchone()
        row = part_row(raw)
        record(db, "add", "component", pid, None, {**row, "piece": {"kind": kind, **dims}})
        if body.get("cost") is not None:
            record_cost(db, raw, body["cost"], user)   # a refused cost refuses the component too (one transaction)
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


# ---- Component costs (Phase 8 Step 2A) ----
# What a component costs the business, kept apart from what the designer prices it at (parts.price_double/single), its
# supplier list price (info.unitPrice), a Furniture Library price and a quote: none of those is read or changed here.
# Every change is a new record, effective from a date; records are never changed or deleted (triggers refuse), and
# the record that applies on a date is the latest one effective by then. A component without one is pending: never 0.

COST_CLASSES = ("purchased", "manufactured", "custom", "assembly", "non_costed")
COST_BASES = ("fixed", "size", "quoted")
COST_STATUSES = ("pending", "estimated", "verified", "not_applicable")
COST_UNITS = UOMS
COST_TIMEZONE = os.environ.get("COST_TIMEZONE", "Asia/Kolkata")
COST_EDITORS = {u.strip() for u in os.environ.get("COST_EDITORS", "").split(",") if u.strip()}
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# ISO 4217 codes in use (no automatic conversion between them: costs in different currencies stay apart).
ISO_CURRENCIES = set("""AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD
CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG
HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK
MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD
SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV
WST XAF XCD XOF XPF YER ZAR ZMW ZWL""".split())


class Forbidden(Exception):
    pass


def cost_today():
    """Today's date where the business is (records are effective from a calendar date, not a moment)."""
    try:
        from zoneinfo import ZoneInfo
        import datetime
        return datetime.datetime.now(ZoneInfo(COST_TIMEZONE)).strftime("%Y-%m-%d")
    except Exception:   # no time zone data: the server's own date
        return time.strftime("%Y-%m-%d")


def cost_date(v, what, optional=False):
    if v in (None, "") and optional:
        return None
    import datetime
    try:
        if not isinstance(v, str) or not DATE.match(v):
            raise ValueError
        d = datetime.date.fromisoformat(v)
    except ValueError:
        raise ValueError(f"{what} must be a date (YYYY-MM-DD).") from None
    if not datetime.date(2000, 1, 1) <= d <= datetime.date(2100, 12, 31):
        raise ValueError(f"{what} must be between 2000 and 2100.")
    return v


def size_key(size):
    return "" if not size else f"{size['kind']}:{size['w']:g}x{size['d']:g}x{size['h']:g}"


def cost_row(r):
    out = {"id": r["id"], "part": r["part"], "size": json.loads(r["size"]) if r["size"] else None,
           "classification": r["classification"], "basis": r["basis"], "status": r["status"], "amount": r["amount"],
           "currency": r["currency"], "unit": r["unit"], "perBomUnit": r["per_bom_unit"], "supplier": r["supplier"],
           "supplierSku": r["supplier_sku"], "effectiveFrom": r["effective_from"], "effectiveUntil": r["effective_until"],
           "notes": r["notes"], "verifiedAt": r["verified_at"], "verifiedBy": r["verified_by"], "reason": r["reason"],
           "changedBy": r["changed_by"], "createdAt": r["created_at"], "replaces": r["replaces"]}
    if r["replaces"] is not None:
        out["previous"] = {"amount": r["prev_amount"], "currency": r["prev_currency"], "status": r["prev_status"]}
    return out


def cost_records(db, part=None):
    q, args = "SELECT * FROM component_costs", ()
    if part is not None:
        q, args = q + " WHERE part = ?", (part,)
    return [cost_row(r) for r in db.execute(q + " ORDER BY id", args)]


def applying(records, at):
    """The records that apply on a date, one per size (the component as a whole is size ""): the latest effective by
    then (a later record for the same date corrects an earlier one); none when it had expired by then."""
    best = {}
    for r in records:
        if r["effectiveFrom"] > at:
            continue
        k = size_key(r["size"])
        if k not in best or (r["effectiveFrom"], r["id"]) > (best[k]["effectiveFrom"], best[k]["id"]):
            best[k] = r
    return {k: r for k, r in best.items() if not r["effectiveUntil"] or r["effectiveUntil"] >= at}


def costs_at(db, at=None, parts=None):
    """For costing code (Step 2B): {part: {size key: record}} of the costs that apply on a date (default today).
    A part or size missing from it has no cost then (pending), which is not zero."""
    at = at or cost_today()
    by_part = {}
    for r in cost_records(db):
        if parts is None or r["part"] in parts:
            by_part.setdefault(r["part"], []).append(r)
    return {p: applying(rs, at) for p, rs in by_part.items()}


COST_RANK = {"pending": 0, "estimated": 1, "verified": 2, "not_applicable": 2}


def cost_summary(part_row_, pieces, current):
    """What the Parts Library shows for a component: its classification, the status of its cost as a whole (a
    size-based cost is as complete as its least complete size; a size without a cost is pending) and whether it
    still needs costing."""
    whole = current.get("")
    sized = [r for k, r in current.items() if k]
    info = json.loads(part_row_["info"]) if part_row_["info"] else {}
    out = {"part": part_row_["id"], "name": part_row_["name"], "sku": info.get("sku"), "category": info.get("category"),
           "subcategory": info.get("subcategory"), "partStatus": part_row_["status"], "uom": bom_uom(part_row_["id"], info),
           "current": whole, "sizes": sized}
    latest = whole or (max(sized, key=lambda r: (r["effectiveFrom"], r["id"])) if sized else None)
    out["classification"] = latest["classification"] if latest else None
    if whole and whole["basis"] != "size":
        status = whole["status"]
    elif latest:
        keys = {size_key({"kind": p["kind"], "w": p["w"], "d": p["d"], "h": p["h"]}) for p in pieces}
        statuses = [current[k]["status"] if k in current else "pending" for k in keys] or [latest["status"]]
        status = min(statuses, key=lambda s: COST_RANK[s])
    else:
        status = "pending"
    out["costStatus"] = status
    out["incomplete"] = out["classification"] is None or status in ("pending", "estimated")
    return out


def list_costs(query, user=None):
    """GET /costs: every component with its current cost; ?classification= (or unclassified), ?status=, ?incomplete=1.
    With the login name (who a verified cost will be recorded as) and whether that login may record costs."""
    params = urllib.parse.parse_qs(query)
    want_class, want_status = (params.get("classification") or [None])[0], (params.get("status") or [None])[0]
    if want_class and want_class not in COST_CLASSES + ("unclassified",):
        raise ValueError("Filter by a cost classification: " + ", ".join(COST_CLASSES + ("unclassified",)) + ".")
    if want_status and want_status not in COST_STATUSES:
        raise ValueError("Filter by a cost status: " + ", ".join(COST_STATUSES) + ".")
    with connect() as db:
        current = costs_at(db)
        pieces = {}
        for p in db.execute("SELECT * FROM pieces"):
            pieces.setdefault(p["part"], []).append(p)
        out = [cost_summary(r, pieces.get(r["id"], []), current.get(r["id"], {}))
               for r in db.execute("SELECT * FROM parts ORDER BY created_at, rowid")]
    if want_class:
        out = [c for c in out if (c["classification"] or "unclassified") == want_class]
    if want_status:
        out = [c for c in out if c["costStatus"] == want_status]
    if (params.get("incomplete") or ["0"])[0] in ("1", "true"):
        out = [c for c in out if c["incomplete"]]
    return {"today": cost_today(), "user": user, "canEdit": not COST_EDITORS or user in COST_EDITORS, "components": out}


def component_costs(pid, query=""):
    """GET /parts/<id>/costs: the costs that apply (today or ?at=), those effective later, and every record."""
    at = (urllib.parse.parse_qs(query).get("at") or [None])[0]
    today = cost_today()
    at = cost_date(at, "The date") if at else today
    with connect() as db:
        part = existing_part(db, pid)
        records = cost_records(db, pid)
        pieces = list(db.execute("SELECT * FROM pieces WHERE part = ?", (pid,)))
        current = applying(records, at)
        return {"part": pid, "at": at, "today": today, "summary": cost_summary(part, pieces, applying(records, today)),
                "current": sorted(current.values(), key=lambda r: size_key(r["size"])),
                "scheduled": [r for r in records if r["effectiveFrom"] > today],
                "history": list(reversed(records))}


def check_cost(db, part, body, user, today):
    """A cost record as sent, checked against the rules: a pending or not-applicable cost has no amount; an estimated
    or verified one has an amount, a currency and a unit (and how its unit converts to the BOM's unit when they
    differ); zero only with a note saying why; a verified cost has its verification date and who verified it."""
    if not isinstance(body, dict):
        raise ValueError("Send the cost: {classification, status, amount?, currency?, unit?, effectiveFrom, ...}.")
    info = json.loads(part["info"]) if part["info"] else {}
    out = {"part": part["id"]}
    cls = body.get("classification")
    if cls not in COST_CLASSES:
        raise ValueError("Choose how the component is procured: purchased, manufactured, custom manufactured, assembly or non-costed.")
    status = body.get("status")
    if status not in COST_STATUSES:
        raise ValueError("Choose the cost status: pending, estimated, verified or not applicable.")
    if cls == "non_costed" and status != "not_applicable":
        raise ValueError("A non-costed component has no cost of its own: its cost status is not applicable.")
    if status == "not_applicable" and cls not in ("non_costed", "assembly"):
        raise ValueError("Only a non-costed component or an assembly has no cost of its own. Use pending until the cost is known.")
    basis = body.get("basis") or None
    if basis is not None and basis not in COST_BASES:
        raise ValueError("The cost basis is fixed, size-based or manually quoted.")
    amount = body.get("amount")
    if status in ("pending", "not_applicable"):
        if amount not in (None, ""):
            raise ValueError("A pending or not-applicable cost has no amount (it is not zero): leave the amount empty.")
        amount = None
        for k in ("currency", "unit", "perBomUnit"):
            if body.get(k) not in (None, ""):
                raise ValueError("A cost without an amount has no currency or unit.")
    else:
        if amount in (None, ""):
            raise ValueError("An estimated or verified cost needs its amount.")
        if isinstance(amount, (int, float)) and not isinstance(amount, bool) and amount < 0:
            raise ValueError("A cost cannot be negative.")
        amount = number(amount, 0, MAX_PRICE, "The cost")
        if basis is None:
            raise ValueError("Choose the cost basis: fixed, size-based or manually quoted.")
    notes = optional_text(body, "notes", "The cost notes", 2000)
    if amount == 0 and not notes:
        raise ValueError("A cost of zero needs a note saying why it is zero.")
    if amount is not None:
        cur = body.get("currency")
        if not isinstance(cur, str) or cur.strip().upper() not in ISO_CURRENCIES:
            raise ValueError("Give the cost's currency as an ISO code (e.g. INR).")
        unit = body.get("unit")
        if unit not in COST_UNITS:
            raise ValueError("The cost unit is per pcs, set, pair, m, sqm or kg.")
        uom, per = bom_uom(part["id"], info), body.get("perBomUnit")
        if unit != uom:
            if per in (None, ""):
                raise ValueError(f"The component is counted in {uom} in a bill of materials and costed per {unit}: give how many {unit} make one {uom}.")
            per = number(per, 1e-6, 1e6, f"The {unit} in one {uom}")
        elif per not in (None, "", 1, 1.0):
            raise ValueError("The cost is in the BOM's own unit: there is nothing to convert.")
        else:
            per = None
        out.update(currency=cur.strip().upper(), unit=unit, per_bom_unit=per)
    else:
        out.update(currency=None, unit=None, per_bom_unit=None)
    size = body.get("size")
    if size not in (None, {}):
        if not isinstance(size, dict):
            raise ValueError("A size is {kind, w, d, h} (cm), one of the component's sizes.")
        if basis != "size":
            raise ValueError("Only a size-based cost is for one size.")
        size = {"kind": size.get("kind"), **{k: number(size.get(k), 0.1, 2000, f"The size's {k}") for k in ("w", "d", "h")}}
        if not db.execute("SELECT 1 FROM pieces WHERE part = ? AND kind = ? AND w = ? AND d = ? AND h = ?",
                          (part["id"], size["kind"], size["w"], size["d"], size["h"])).fetchone():
            raise ValueError("The size must be one of the component's predefined sizes.")
    else:
        size = None
        if basis == "size" and amount is not None:
            raise ValueError("A size-based cost is for one of the component's predefined sizes: choose the size.")
    frm = cost_date(body.get("effectiveFrom"), "The effective date")
    until = cost_date(body.get("effectiveUntil"), "The expiry date", optional=True)
    if until and until < frm:
        raise ValueError("The expiry date is before the effective date.")
    verified_at = verified_by = None
    if status == "verified":
        verified_at = cost_date(body.get("verifiedAt"), "The verification date")
        if verified_at > today:
            raise ValueError("The verification date cannot be in the future.")
        verified_by = user or optional_text(body, "verifiedBy", "Who verified it", 80)
        if not verified_by:
            raise ValueError("A verified cost needs who verified it.")
    elif body.get("verifiedAt") or body.get("verifiedBy"):
        raise ValueError("Only a verified cost has a verification date and verifier.")
    out.update(size_key=size_key(size), size=None if size is None else json.dumps(size), classification=cls, basis=basis,
               status=status, amount=amount, supplier=optional_text(body, "supplier", "The supplier", 120),
               supplier_sku=optional_text(body, "supplierSku", "The supplier SKU", 60), effective_from=frm, effective_until=until,
               notes=notes, verified_at=verified_at, verified_by=verified_by,
               reason=optional_text(body, "reason", "The reason for the change", 500),
               changed_by=user or optional_text(body, "by", "Your name", 80))
    return out


def record_cost(db, part, body, user):
    """Keep a new cost record for a component (never changing one kept before) and note it in the change log."""
    today = cost_today()
    rec = check_cost(db, part, body, user, today)
    prev = db.execute("SELECT * FROM component_costs WHERE part = ? AND size_key = ? ORDER BY effective_from DESC, id DESC LIMIT 1",
                      (part["id"], rec["size_key"])).fetchone()
    seen = body.get("replaces")
    if prev is not None:
        if seen is not None and seen != prev["id"]:
            raise Conflict("The cost was changed elsewhere since you opened it. Reload it and make your change again.")
        if rec["effective_from"] < prev["effective_from"]:
            raise ValueError(f"A cost is already recorded from {prev['effective_from']}: a new one is effective from then or later "
                             "(earlier costs are kept as they were).")
        if prev["currency"] and rec["currency"] and prev["currency"] != rec["currency"] and body.get("currencyChange") is not True:
            raise ValueError(f"The currency changes from {prev['currency']} to {rec['currency']}: confirm the change "
                             "(costs are not converted between currencies).")
    elif seen is not None:
        raise Conflict("The cost was changed elsewhere since you opened it. Reload it and make your change again.")
    rec.update(created_at=time.time(), replaces=prev["id"] if prev else None, prev_amount=prev["amount"] if prev else None,
               prev_currency=prev["currency"] if prev else None, prev_status=prev["status"] if prev else None)
    cols = list(rec)
    cur = db.execute(f"INSERT INTO component_costs ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", [rec[c] for c in cols])
    row = cost_row(db.execute("SELECT * FROM component_costs WHERE id = ?", (cur.lastrowid,)).fetchone())
    record(db, "cost", "component", part["id"], None if prev is None else cost_row(prev), row)
    return row


def may_edit_costs(user):
    if COST_EDITORS and user not in COST_EDITORS:
        raise Forbidden("Only the people allowed to keep component costs can change them.")


def add_cost(pid, body, user):
    may_edit_costs(user)
    with _lock, connect() as db:
        record_cost(db, existing_part(db, pid), body, user)
    return component_costs(pid)


# ---- Product manufacturing cost (Phase 8 Step 2B: internal, behind the /officein login) ----
#
# A product's manufacturing cost is worked out here, never in the browser, from a kept bill of materials (the BOM the
# Phase 7 code generated and the server keeps unchanged), the component costs that apply on the costing date (Step 2A,
# costs_at) and the product's additional manufacturing cost lines (labour, machine time, packaging, ... entered by
# hand; no rate is assumed). The BOM is not regenerated or changed: its lines are its quantities and units.
#
#   line cost = BOM quantity × cost per BOM unit (the record's amount, × its perBomUnit when it is costed in another unit)
#   total     = the BOM lines' costs + the additional costs, per currency (never added across currencies)
#
# Status: complete (every cost verified or actual), indicative (all costed, some only estimated), incomplete (a cost is
# missing: pending, no cost for that size, no conversion, ...; the known part is shown, never as the total) or
# mixed_currency (costed, but in more than one currency: no single total until the currencies are resolved).
#
# A calculation that is kept is a snapshot: what was costed (BOM, revision, the cost records used, the amounts) and its
# totals. A snapshot is never changed (the database refuses); a recalculation is a new one.

EXTRA_CATEGORIES = ("labour", "machine", "assembly", "packaging", "other")
EXTRA_BASES = ("per_product", "fixed")
EXTRA_STATUSES = ("estimated", "actual")
COSTING_STATUSES = ("complete", "indicative", "incomplete", "mixed_currency")
COST_GROUPS = ("purchased", "manufactured", "custom", "assembly")
NOT_MANUFACTURING = re.compile(r"\b(transport|freight|shipping|delivery|installation|install|carriage)\b", re.I)


def dec(v):
    from decimal import Decimal
    return Decimal(repr(v)) if isinstance(v, float) else Decimal(v)


def money(v):
    """A displayed amount: rounded half up to the currency's 2 places (the exact value is kept beside it)."""
    from decimal import ROUND_HALF_UP
    return float(dec(v).quantize(dec("0.01"), rounding=ROUND_HALF_UP))


def exact(v):
    return float(v)


def extra_row(r):
    return {"id": r["id"], "product": r["product"], "line": r["line"], "category": r["category"], "description": r["description"],
            "amount": r["amount"], "currency": r["currency"], "basis": r["basis"], "status": r["status"], "notes": r["notes"],
            "effectiveFrom": r["effective_from"], "removed": bool(r["removed"]), "reason": r["reason"], "changedBy": r["changed_by"],
            "createdAt": r["created_at"], "replaces": r["replaces"]}


def extra_records(db, pid):
    return [extra_row(r) for r in db.execute("SELECT * FROM product_extra_costs WHERE product = ? ORDER BY id", (pid,))]


def extras_at(records, at):
    """The additional cost lines that apply on a date: per line, the latest record effective by then, unless it ends the line."""
    best = {}
    for r in records:
        if r["effectiveFrom"] <= at and (r["line"] not in best or (r["effectiveFrom"], r["id"]) > (best[r["line"]]["effectiveFrom"], best[r["line"]]["id"])):
            best[r["line"]] = r
    return sorted((r for r in best.values() if not r["removed"]), key=lambda r: r["id"])


def _same_size(rec_size, ln):
    s, k = ln.get("size"), ln.get("kind")
    return bool(rec_size and s and k and rec_size.get("kind") == k
                and all(round(rec_size[a] * 10) == s[b] for a, b in (("w", "l"), ("d", "d"), ("h", "h"))))


def cost_line(ln, applying_, uoms, role):
    """One BOM line costed: the record that applies to its component (for its exact size where costed by size), the cost
    per BOM unit and the line's cost; or why it cannot be costed. Never a cost of 0 for something unknown."""
    comp = ln.get("component")
    qty = ln.get("qty") or 0
    out = {"line": ln.get("id"), "no": ln.get("no"), "component": comp, "sku": ln.get("sku"), "name": ln.get("name"), "kind": ln.get("kind"),
           "role": role, "qty": qty, "uom": ln.get("uom") or "pcs", "size": ln.get("size"), "sizeText": ln.get("sizeText") or "",
           "version": ln.get("version"), "record": None, "classification": None, "basis": None, "costStatus": None,
           "amount": None, "currency": None, "costUnit": None, "perBomUnit": None, "unitCost": None, "lineCost": None,
           "state": None, "reason": None}

    def unresolved(reason, rec=None):
        out.update(state="missing", reason=reason)
        if rec:
            out.update(record=rec["id"], classification=rec["classification"], basis=rec["basis"], costStatus=rec["status"])
        return out

    if role == "visual":                 # drawn only, not made: never costed (the BOM does not count it either)
        out.update(state="excluded", reason="visual")
        return out
    if not comp:
        return unresolved("identity")
    recs = applying_.get(comp, {})
    sized = [r for k, r in recs.items() if k and _same_size(r["size"], ln)]
    rec = sized[0] if sized else recs.get("")
    if rec is None:
        return unresolved("no_size_cost" if any(recs) else "no_cost")
    out.update(record=rec["id"], classification=rec["classification"], basis=rec["basis"], costStatus=rec["status"])
    if rec["status"] == "pending":
        return unresolved("pending", rec)
    if rec["status"] == "not_applicable":
        if rec["classification"] == "non_costed" and role != "component":
            out.update(state="excluded", reason="non_costed")
            return out
        # A physical component counted in the BOM cannot be left out by calling it non-costed, and an assembly with no
        # cost of its own has no parts in this BOM to cost it by: both are missing (a real zero is recorded as zero).
        return unresolved("non_costed_physical" if rec["classification"] == "non_costed" else "assembly_no_cost", rec)
    unit, uom = rec["unit"], out["uom"]
    if unit == uom:
        factor = dec(1)
    elif rec["perBomUnit"] and uoms.get(comp) == uom:
        factor = dec(rec["perBomUnit"])
    else:
        return unresolved("conversion", rec)
    per = dec(rec["amount"]) * factor
    line = per * dec(qty)
    out.update(amount=rec["amount"], currency=rec["currency"], costUnit=unit, perBomUnit=rec["perBomUnit"],
               unitCost=exact(per), lineCost=exact(line), state=rec["status"])
    return out


# BOM validation errors that make the BOM's quantities untrustworthy for costing: placed parts left out of the BOM
# (unlinked), an incompatible combination (e.g. overlapping tops counted twice), or a line without a valid quantity,
# size or component. Not approval or a missing SKU: they do not change what the product is made of.
BOM_COST_ERRORS = ("unlinked", "incompatible", "qty", "size", "identity", "archived")


def cost_product(db, prod, bom, at):
    """The manufacturing cost of a product from one of its kept BOMs, on a date. Pure reading: nothing is kept."""
    data = json.loads(bom["data"])
    lines = data.get("lines") or []
    others = data.get("excluded") or []
    comps = {ln.get("component") for ln in lines + others if ln.get("component")}
    applying_ = costs_at(db, at, comps)
    uoms = {r["id"]: bom_uom(r["id"], json.loads(r["info"]) if r["info"] else {})
            for r in db.execute("SELECT id, info FROM parts")}
    costed = [cost_line(ln, applying_, uoms, "component") for ln in lines]
    costed += [cost_line(ln, applying_, uoms, ln.get("role") or "process") for ln in others]
    extras = extras_at(extra_records(db, prod["id"]), at)

    sums = {}

    def add(cur, group, v):
        t = sums.setdefault(cur, {g: dec(0) for g in COST_GROUPS + ("components", "additional")})
        t[group] += v

    for c in costed:
        if c["state"] in ("estimated", "verified"):
            add(c["currency"], c["classification"] if c["classification"] in COST_GROUPS else "manufactured", dec(c["lineCost"]))
            add(c["currency"], "components", dec(c["lineCost"]))
    for e in extras:
        add(e["currency"], "additional", dec(e["amount"]))
    missing = [c for c in costed if c["state"] == "missing"]
    problems = [{"code": i.get("code"), "message": i.get("message") or ""} for i in (data.get("validation") or {}).get("errors") or []
                if isinstance(i, dict) and i.get("code") in BOM_COST_ERRORS]
    estimated = [c for c in costed if c["state"] == "estimated"] + [e for e in extras if e["status"] == "estimated"]
    currencies = sorted(sums)
    if missing or problems:
        status = "incomplete"
    elif len(currencies) > 1:
        status = "mixed_currency"
    elif estimated:
        status = "indicative"
    else:
        status = "complete"
    totals = {cur: {**{k: money(v) for k, v in t.items()}, "total": money(t["components"] + t["additional"])} for cur, t in sums.items()}
    exact_totals = {cur: {**{k: exact(v) for k, v in t.items()}, "total": exact(t["components"] + t["additional"])} for cur, t in sums.items()}
    single = currencies[0] if len(currencies) == 1 else None
    final = status in ("complete", "indicative") and single is not None
    summary = data.get("summary") or {}
    build = json.loads(prod["build"])
    cfg = build.get("config") or {}
    warnings = []
    if not extras:
        warnings.append("no_additional")
    if len(currencies) > 1:
        warnings.append("mixed_currency")
    if bom["product_revision"] != prod["revision"]:
        warnings.append("earlier_revision")
    if problems:
        warnings.append("bom_problems")
    return {
        "product": prod["id"], "name": prod["name"], "productRevision": bom["product_revision"], "currentRevision": prod["revision"],
        "productStatus": prod["status"], "configId": summary.get("configId") or cfg.get("id") or prod["id"],
        "use": summary.get("use") or cfg.get("use") or "standard", "family": summary.get("family") or cfg.get("family"),
        "familyName": summary.get("familyName"),
        "bom": {"id": bom["id"], "revision": bom["revision"], "productRevision": bom["product_revision"], "status": bom["status"],
                "createdAt": bom["created_at"], "buildSha": bom["build_sha"], "errors": len((data.get("validation") or {}).get("errors") or [])},
        "costingDate": at, "status": status, "currencies": currencies, "currency": single,
        "total": totals[single]["total"] if final else None, "totals": totals, "exact": exact_totals,
        "lines": costed, "extras": extras, "bomProblems": problems,
        "counts": {"lines": len(costed), "verified": sum(c["state"] == "verified" for c in costed),
                   "estimated": sum(c["state"] == "estimated" for c in costed), "missing": len(missing),
                   "excluded": sum(c["state"] == "excluded" for c in costed)},
        "warnings": warnings,
    }


def costing_inputs(calc):
    """What a calculation was made from: compared to tell whether a product needs recalculating."""
    return {"bom": calc["bom"]["id"], "productRevision": calc["productRevision"],
            "lines": {c["line"]: [c["record"], c["qty"], c["unitCost"], c["state"]] for c in calc["lines"]},
            "extras": sorted(e["id"] for e in calc["extras"])}


def compare_costing(prev, cur):
    """What changed from one calculation to the next: component costs, newly missing costs, BOM quantities and lines,
    additional costs and the totals."""
    if not prev:
        return None
    pl, cl = {c["line"]: c for c in prev["lines"]}, {c["line"]: c for c in cur["lines"]}
    out = {"costs": [], "newlyMissing": [], "nowCosted": [], "quantities": [], "added": [], "removed": [], "additional": [], "totals": {}}
    for k, c in cl.items():
        p = pl.get(k)
        if p is None:
            out["added"].append({"line": k, "name": c["name"], "qty": c["qty"]})
            continue
        if p["qty"] != c["qty"]:
            out["quantities"].append({"line": k, "name": c["name"], "from": p["qty"], "to": c["qty"], "uom": c["uom"]})
        if c["state"] == "missing" and p["state"] != "missing":
            out["newlyMissing"].append({"line": k, "name": c["name"], "reason": c["reason"]})
        elif p["state"] == "missing" and c["state"] != "missing":
            out["nowCosted"].append({"line": k, "name": c["name"], "state": c["state"]})
        elif (p["record"], p["unitCost"], p["currency"], p["state"]) != (c["record"], c["unitCost"], c["currency"], c["state"]):
            out["costs"].append({"line": k, "name": c["name"], "from": {"unitCost": p["unitCost"], "currency": p["currency"], "state": p["state"], "record": p["record"]},
                                 "to": {"unitCost": c["unitCost"], "currency": c["currency"], "state": c["state"], "record": c["record"]}})
    for k, p in pl.items():
        if k not in cl:
            out["removed"].append({"line": k, "name": p["name"], "qty": p["qty"]})
    pe, ce = {e["line"]: e for e in prev["extras"]}, {e["line"]: e for e in cur["extras"]}
    for k in sorted(set(pe) | set(ce)):
        a, b = pe.get(k), ce.get(k)
        if a and b and a["id"] == b["id"]:
            continue
        out["additional"].append({"line": k, "description": (b or a)["description"],
                                  "from": None if not a else {"amount": a["amount"], "currency": a["currency"], "status": a["status"]},
                                  "to": None if not b else {"amount": b["amount"], "currency": b["currency"], "status": b["status"]}})
    for cur_ in sorted(set(prev["totals"]) | set(cur["totals"])):
        a, b = (prev["totals"].get(cur_) or {}).get("total"), (cur["totals"].get(cur_) or {}).get("total")
        if a != b:
            out["totals"][cur_] = {"from": a, "to": b}
    out["status"] = {"from": prev["status"], "to": cur["status"]} if prev["status"] != cur["status"] else None
    out["changed"] = any(out[k] for k in ("costs", "newlyMissing", "nowCosted", "quantities", "added", "removed", "additional", "totals")) or bool(out["status"])
    return out


def snapshot_row(r, with_data=True):
    out = {"id": r["id"], "product": r["product"], "productRevision": r["product_revision"], "configId": r["config_id"],
           "bom": r["bom"], "bomRevision": r["bom_revision"], "costingDate": r["costing_date"], "status": r["status"],
           "currency": r["currency"], "total": r["total"], "calculatedBy": r["calculated_by"], "note": r["note"],
           "createdAt": r["created_at"], "previous": r["previous"]}
    data = json.loads(r["data"])
    out["totals"] = data["totals"]
    out["counts"] = data["counts"]
    if with_data:
        out["data"] = data
    return out


def existing_product(db, pid):
    prod = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    if not prod:
        raise NotFound("No such product.")
    return prod


def default_bom(db, prod):
    """The BOM a product is costed from unless one is chosen: the latest of its current revision, else its latest."""
    return (db.execute("SELECT * FROM boms WHERE product = ? AND product_revision = ? ORDER BY revision DESC LIMIT 1", (prod["id"], prod["revision"])).fetchone()
            or db.execute("SELECT * FROM boms WHERE product = ? ORDER BY revision DESC LIMIT 1", (prod["id"],)).fetchone())


def chosen_bom(db, prod, bid):
    if bid:
        bom = db.execute("SELECT * FROM boms WHERE id = ? AND product = ?", (bid, prod["id"])).fetchone()
        if not bom:
            raise NotFound("No such bill of materials for this product.")
        return bom
    bom = default_bom(db, prod)
    if not bom:
        raise ValueError("This product has no bill of materials yet: generate one on the Configurations page first.")
    return bom


def latest_snapshot(db, pid):
    return db.execute("SELECT * FROM product_cost_snapshots WHERE product = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", (pid,)).fetchone()


def recalc_reasons(db, prod, snap, today):
    """Why a product's latest calculation no longer describes it: another BOM or revision, or the costs that apply
    today, the BOM's quantities or the additional costs are not those it used."""
    bom = default_bom(db, prod)
    if not bom:
        return []
    if not snap:
        return ["never"]
    reasons = []
    if snap["bom"] != bom["id"]:
        reasons.append("bom")
    if snap["product_revision"] != prod["revision"]:
        reasons.append("revision")
    now = costing_inputs(cost_product(db, prod, bom, today))
    then = json.loads(snap["inputs"])
    if now["lines"] != then["lines"] and "bom" not in reasons:
        reasons.append("costs")
    if now["extras"] != then["extras"]:
        reasons.append("additional")
    return reasons


def product_type(prod):
    return (json.loads(prod["build"]).get("config") or {}).get("use") or "standard"


def list_costing(query, user=None):
    """GET /costing: every workstation configuration with its BOM and its latest calculation. Filters: ?type=standard|
    customer, ?status=complete|indicative|incomplete|mixed_currency|not_calculated|no_bom, ?recalc=1, ?family=<id>."""
    params = urllib.parse.parse_qs(query)
    want_type, want_status = (params.get("type") or [None])[0], (params.get("status") or [None])[0]
    want_family = (params.get("family") or [None])[0]
    if want_type and want_type not in ("standard", "customer"):
        raise ValueError("Filter by type: standard or customer.")
    if want_status and want_status not in COSTING_STATUSES + ("not_calculated", "no_bom"):
        raise ValueError("Filter by costing status: " + ", ".join(COSTING_STATUSES + ("not_calculated", "no_bom")) + ".")
    today = cost_today()
    out = []
    with connect() as db:
        for prod in db.execute("SELECT * FROM products ORDER BY name_key"):
            build = json.loads(prod["build"])
            cfg = build.get("config") or {}
            bom = default_bom(db, prod)
            snap = latest_snapshot(db, prod["id"])
            reasons = recalc_reasons(db, prod, snap, today) if bom else []
            row = {"product": prod["id"], "name": prod["name"], "configId": cfg.get("id") or prod["id"], "revision": prod["revision"],
                   "productStatus": prod["status"], "type": cfg.get("use") or "standard", "family": cfg.get("family"),
                   "sides": build.get("sides"), "seats": build.get("seats"),
                   "bom": None if not bom else {"id": bom["id"], "revision": bom["revision"], "productRevision": bom["product_revision"], "status": bom["status"]},
                   "boms": db.execute("SELECT COUNT(*) FROM boms WHERE product = ?", (prod["id"],)).fetchone()[0],
                   "latest": None if not snap else snapshot_row(snap, False),
                   "costingStatus": "no_bom" if not bom else (snap["status"] if snap else "not_calculated"),
                   "needsRecalc": bool(reasons) and reasons != ["never"], "recalcReasons": reasons}
            out.append(row)
        families = {r["id"]: r["name"] for r in db.execute("SELECT id, name FROM families")}
    for r in out:
        r["familyName"] = families.get(r["family"])
    if want_type:
        out = [r for r in out if r["type"] == want_type]
    if want_status:
        out = [r for r in out if r["costingStatus"] == want_status]
    if want_family:
        out = [r for r in out if r["family"] == want_family]
    if (params.get("recalc") or ["0"])[0] in ("1", "true"):
        out = [r for r in out if r["needsRecalc"]]
    return {"today": today, "user": user, "canEdit": not COST_EDITORS or user in COST_EDITORS, "products": out}


def costing_detail(pid, query="", user=None):
    """GET /costing/<id>?bom=&at=: the calculation as it would be now (not kept), the latest kept one and what differs,
    every kept calculation, the product's BOMs and its additional cost lines (those applying, and every record)."""
    params = urllib.parse.parse_qs(query)
    bid = (params.get("bom") or [None])[0]
    today = cost_today()
    at = cost_date((params.get("at") or [today])[0], "The costing date")
    with connect() as db:
        prod = existing_product(db, pid)
        boms = [bom_row(r, False) for r in db.execute("SELECT * FROM boms WHERE product = ? ORDER BY revision DESC", (pid,))]
        snaps = [snapshot_row(r, False) for r in db.execute("SELECT * FROM product_cost_snapshots WHERE product = ? ORDER BY created_at DESC, rowid DESC", (pid,))]
        snap = latest_snapshot(db, pid)
        extras_all = extra_records(db, pid)
        current = None
        if boms or bid:
            current = cost_product(db, prod, chosen_bom(db, prod, bid), at)
        latest = snapshot_row(snap) if snap else None
        return {"product": pid, "name": prod["name"], "revision": prod["revision"], "productStatus": prod["status"], "type": product_type(prod),
                "today": today, "at": at, "user": user, "canEdit": not COST_EDITORS or user in COST_EDITORS,
                "boms": boms, "current": current, "latest": latest, "snapshots": snaps,
                "changes": compare_costing(latest["data"] if latest else None, current) if current else None,
                "recalcReasons": recalc_reasons(db, prod, snap, today),
                "extras": extras_at(extras_all, at), "extraHistory": list(reversed(extras_all))}


def calculate_costing(pid, body, user):
    """POST /costing/<id>/calculate {bom?, at?, note?}: work out the cost and keep it as a new snapshot (an earlier one
    is never replaced). 200 → the snapshot, with what changed from the previous one."""
    may_edit_costs(user)
    body = body if isinstance(body, dict) else {}
    at = cost_date(body.get("at") or cost_today(), "The costing date")
    note = optional_text(body, "note", "The note", 500)
    with _lock, connect() as db:
        prod = existing_product(db, pid)
        bom = chosen_bom(db, prod, body.get("bom"))
        calc = cost_product(db, prod, bom, at)
        prev = latest_snapshot(db, pid)
        sid = f"pcs-{secrets.token_hex(6)}"
        db.execute("INSERT INTO product_cost_snapshots (id, product, product_revision, config_id, bom, bom_revision, costing_date, status, currency, "
                   "total, data, inputs, calculated_by, note, created_at, previous) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   (sid, pid, calc["productRevision"], calc["configId"], bom["id"], bom["revision"], at, calc["status"], calc["currency"],
                    calc["total"], json.dumps(calc), json.dumps(costing_inputs(calc)), user, note, time.time(), prev["id"] if prev else None))
        row = snapshot_row(db.execute("SELECT * FROM product_cost_snapshots WHERE id = ?", (sid,)).fetchone())
        record(db, "costing", "product", pid, None, {k: row[k] for k in ("id", "productRevision", "bom", "costingDate", "status", "currency", "total")})
        row["changes"] = compare_costing(json.loads(prev["data"]) if prev else None, calc)
        return row


def get_snapshot(sid):
    with connect() as db:
        r = db.execute("SELECT * FROM product_cost_snapshots WHERE id = ?", (sid,)).fetchone()
        if not r:
            raise NotFound("No such product cost calculation.")
        out = snapshot_row(r)
        prev = db.execute("SELECT * FROM product_cost_snapshots WHERE id = ?", (r["previous"],)).fetchone() if r["previous"] else None
        out["changes"] = compare_costing(json.loads(prev["data"]) if prev else None, out["data"])
        return out


def add_extra_cost(pid, body, user):
    """POST /costing/<id>/additional {line?, category, description, amount, currency, basis, status, notes?, effectiveFrom,
    reason?, replaces?} or {line, remove: true, effectiveFrom, reason?}: a new record for an additional manufacturing cost
    line (a new line, a change to one, or its end). Records are never changed. 200 → as GET /costing/<id>."""
    may_edit_costs(user)
    if not isinstance(body, dict):
        raise ValueError("Send the cost line: {category, description, amount, currency, basis, status, effectiveFrom}.")
    with _lock, connect() as db:
        existing_product(db, pid)
        line = body.get("line")
        prev = None
        if line is not None:
            if not isinstance(line, str):
                raise ValueError("A cost line is named by its id.")
            prev = db.execute("SELECT * FROM product_extra_costs WHERE product = ? AND line = ? ORDER BY effective_from DESC, id DESC LIMIT 1", (pid, line)).fetchone()
            if not prev:
                raise NotFound("No such additional cost line for this product.")
            seen = body.get("replaces")
            if seen is not None and seen != prev["id"]:
                raise Conflict("The cost line was changed elsewhere since you opened it. Reload it and make your change again.")
        frm = cost_date(body.get("effectiveFrom"), "The effective date")
        if prev and frm < prev["effective_from"]:
            raise ValueError(f"This line already has a record from {prev['effective_from']}: a change is effective from then or later.")
        reason = optional_text(body, "reason", "The reason for the change", 500)
        if body.get("remove") is True:
            if not prev:
                raise ValueError("Name the cost line to remove.")
            if prev["removed"]:
                raise ValueError("That cost line has already been removed.")
            rec = {k: prev[k] for k in ("category", "description", "amount", "currency", "basis", "status", "notes")}
            rec.update(removed=1)
        else:
            cat_ = body.get("category")
            if cat_ not in EXTRA_CATEGORIES:
                raise ValueError("The category is direct labour, machine or processing, assembly labour, packaging or other manufacturing cost.")
            desc = text(body.get("description"), "The description", 160)
            if NOT_MANUFACTURING.search(desc):
                raise ValueError("Transport, delivery and installation are commercial costs, not manufacturing costs: they are not added here.")
            amount = body.get("amount")
            if isinstance(amount, (int, float)) and not isinstance(amount, bool) and amount < 0:
                raise ValueError("A cost cannot be negative.")
            amount = number(amount, 0, MAX_PRICE, "The amount")
            notes = optional_text(body, "notes", "The notes", 2000)
            if amount == 0 and not notes:
                raise ValueError("A cost of zero needs a note saying why it is zero.")
            cur = body.get("currency")
            if not isinstance(cur, str) or cur.strip().upper() not in ISO_CURRENCIES:
                raise ValueError("Give the currency as an ISO code (e.g. INR).")
            if body.get("basis") not in EXTRA_BASES:
                raise ValueError("The basis is per product or a fixed amount.")
            if body.get("status") not in EXTRA_STATUSES:
                raise ValueError("Say whether the amount is estimated or actual.")
            rec = {"category": cat_, "description": desc, "amount": amount, "currency": cur.strip().upper(), "basis": body["basis"],
                   "status": body["status"], "notes": notes, "removed": 0}
        rec.update(product=pid, line=line or f"x-{secrets.token_hex(5)}", effective_from=frm, reason=reason, changed_by=user or optional_text(body, "by", "Your name", 80),
                   created_at=time.time(), replaces=prev["id"] if prev else None)
        cols = list(rec)
        cur_ = db.execute(f"INSERT INTO product_extra_costs ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", [rec[c] for c in cols])
        row = extra_row(db.execute("SELECT * FROM product_extra_costs WHERE id = ?", (cur_.lastrowid,)).fetchone())
        record(db, "cost", "product_extra", pid, None if prev is None else extra_row(prev), row)
    return costing_detail(pid, "", user)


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


# ---- Quotations from a plan (Phase 8) ----
# The editor names what is in the plan; prices come only from here: the Furniture Library (catalog_items), the
# workstation products saved from the designer (their price when saved, config.priced) and the legacy store product
# file (LEGACY_PRODUCTS_FILE, the original quote page's products). Nothing is priced from the request, a missing price
# is never zero, and a confirmed quote is a snapshot that later catalogue changes do not touch.

MAX_QUOTE_ENTRIES = 400
MAX_QUOTE_BODY = 4 * 1024 * 1024
MAX_QTY = 10000
QUOTE_VALID_DAYS = 30
QUOTE_NUMBER = re.compile(r"^OQ-\d{6}-[0-9A-F]{4,8}$")
QUOTE_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")
WORKSTATION_CURRENCY = "INR"   # the designer's cost sheet is in rupees (workstationItem.formatRupees)
_legacy = {"mtime": None, "data": None}


def legacy_products():
    """The legacy store products by catalog id (planId), the file's currency and price date; reread when it changes.
    None when there is no such file (then legacy pieces are listed as unavailable, never priced)."""
    try:
        mtime = os.path.getmtime(LEGACY_PRODUCTS_FILE)
    except OSError:
        return None
    if _legacy["mtime"] != mtime:
        try:
            with open(LEGACY_PRODUCTS_FILE, encoding="utf-8") as f:
                data = json.load(f)
            by_plan = {p["planId"]: p for p in data.get("products", []) if isinstance(p, dict) and p.get("planId")}
        except (OSError, ValueError, KeyError, TypeError):
            return None
        _legacy.update(mtime=mtime, data={"products": by_plan, "currency": data.get("currency") or "USD",
                                          "pricesAsOf": data.get("pricesAsOf"), "priceNote": data.get("priceNote")})
    return _legacy["data"]


def priced_amount(v):
    """A usable price, or None (missing, not a number, negative): a missing price is never taken as zero."""
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
        return None
    return round(float(v), 2)


def quote_label(v, most=120):
    return v.strip()[:most] if isinstance(v, str) and v.strip() else None


def canonical_build(build):
    """A workstation build as compared for identity: its parameters, parts and layout snapshot; not its name nor the
    configuration's record-keeping (price when saved, customer, …), which do not change what is made."""
    if not isinstance(build, dict):
        return None
    out = {k: v for k, v in build.items() if k not in ("name", "config")}
    snap = (build.get("config") or {}).get("snapshot") if isinstance(build.get("config"), dict) else None
    if snap is not None:
        out["snapshot"] = snap
    return json.dumps(out, sort_keys=True, separators=(",", ":"))


MAX_LAYOUT_PARTS = 2000
_LAYOUT_NUM = ("x", "y", "w", "d", "h")


def _layout_part(p):
    if not isinstance(p, dict) or not isinstance(p.get("kind"), str) or p.get("rot") not in (0, 90, 180, 270):
        return None
    if not all(isinstance(p.get(k), (int, float)) and not isinstance(p.get(k), bool) and math.isfinite(p[k]) for k in _LAYOUT_NUM):
        return None
    slot, part_id = p.get("slot"), p.get("partId")
    return (p["kind"], *(round(float(p[k]), 2) for k in _LAYOUT_NUM), p["rot"], slot if isinstance(slot, str) else None,
            part_id if isinstance(part_id, str) else None)


def layout_key(parts):
    """A workstation's laid-out parts (kind, place, size, turn, slot, component), in a set order; None if not a layout."""
    if not isinstance(parts, list) or not 1 <= len(parts) <= MAX_LAYOUT_PARTS:
        return None
    out = [_layout_part(p) for p in parts]
    return None if any(p is None for p in out) else sorted(out, key=repr)


def saved_layout(build):
    """The parts a saved workstation product lays out to: its own parts, or the layout snapshot kept when saved."""
    if not isinstance(build, dict):
        return None
    if isinstance(build.get("parts"), list):
        return layout_key(build["parts"])
    snap = (build.get("config") or {}).get("snapshot") if isinstance(build.get("config"), dict) else None
    return layout_key(snap.get("parts")) if isinstance(snap, dict) else None


def layout_matches(placed, saved):
    """The same parts in the same places; a placed part that names its component must name the saved one's."""
    if placed is None or saved is None or len(placed) != len(saved):
        return False
    strip = lambda ps: sorted((p[:-1] for p in ps), key=repr)
    if strip(placed) != strip(saved):
        return False
    named = {}
    for p in saved:
        named.setdefault(p[:-1], []).append(p[-1])
    for p in placed:
        if p[-1] is not None and p[-1] not in named.get(p[:-1], []):
            return False
    return True


def workstation_spec(build):
    seats, sides = build.get("seats"), build.get("sides")
    bits = []
    if isinstance(seats, int):
        bits.append(f"{seats}-seat")
    if sides in ("single", "double"):
        bits.append(f"{sides}-sided")
    if build.get("privacy") in ("glass", "fabric"):
        bits.append(f"{build['privacy']} screen")
    head = " ".join(bits[:2]) + (f", {bits[2]}" if len(bits) > 2 else "")
    extras = [label for key, label in (("pedestal", "pedestal"), ("wireTray", "wire tray"), ("flipbox", "flip box"),
                                       ("namePlate", "name plate")) if build.get(key) is True]
    dims = build.get("dims") if isinstance(build.get("dims"), dict) else {}
    size = " × ".join(f"{dims[k]:g} cm" for k in ("seatW", "seatD") if isinstance(dims.get(k), (int, float)))
    return "; ".join(x for x in (head, ", ".join(extras), f"seat {size}" if size else "") if x)


def quote_entries(body):
    if not isinstance(body, dict):
        raise ValueError("Send {items}.")
    items = body.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_QUOTE_ENTRIES:
        raise ValueError(f"A quote has 1 to {MAX_QUOTE_ENTRIES} entries; the plan has nothing to quote.")
    out = []
    for i, it in enumerate(items, 1):
        if not isinstance(it, dict) or it.get("kind") not in ("plan", "library", "workstation"):
            raise ValueError(f"Entry {i} is not a plan item, a library product or a workstation.")
        qty = it.get("qty")
        if isinstance(qty, bool) or not isinstance(qty, int) or not 1 <= qty <= MAX_QTY:
            raise ValueError(f"Entry {i}: the quantity must be a whole number from 1 to {MAX_QTY}.")
        out.append(it)
    return out


def _line(key, **kw):
    base = {"key": key, "status": "price_on_request", "name": "", "sku": None, "image": None, "description": "",
            "qty": 0, "unitPrice": None, "lineTotal": None, "currency": None, "priceSource": None, "priceAsOf": None,
            "reason": None, "ref": {}, "configuration": None}
    base.update(kw)
    return base


def _library_line(db, it):
    pid, vid = it.get("productId"), it.get("variantId")
    if not isinstance(pid, str) or not ITEM_ID.match(pid) or (vid is not None and (not isinstance(vid, str) or not VARIANT_ID.match(vid))):
        raise ValueError("A library entry names its product (and variant) by id.")
    key = f"library:{pid}:{vid or ''}"
    named = quote_label(it.get("name")) or pid
    row = db.execute("SELECT * FROM catalog_items WHERE id = ?", (pid,)).fetchone()
    if not row:
        return _line(key, status="unavailable", name=named, sku=quote_label(it.get("sku"), 60), reason="deleted",
                     ref={"kind": "library", "productId": pid, "variantId": vid})
    item = item_row(row)
    variant = next((v for v in item.get("variants", []) if v["id"] == vid), None) if vid else None
    name = item["name"] + (f" – {variant['name']}" if variant else "")
    ref = {"kind": "library", "productId": pid, "variantId": vid, "category": item.get("category")}
    picture = (variant or {}).get("image") or item.get("image")
    common = dict(name=name, sku=(variant or item)["sku"], image={"asset": picture} if picture else None, ref=ref,
                  description=", ".join(x for x in (item.get("brand"), item.get("type"),
                                                    *((variant or {}).get(k) or item.get(k) for k in ("material", "finish", "colour")),
                                                    (variant or {}).get("upholstery")) if x),
                  configuration={"width": (variant or {}).get("width") or item.get("width"), "depth": (variant or {}).get("depth") or item.get("depth"),
                                 "height": (variant or {}).get("height") or item.get("height"), "unit": item.get("unit")})
    if vid and not variant:
        return _line(key, status="unavailable", reason="variant_gone", **common)
    if item["status"] != "active":
        return _line(key, status="unavailable", reason="archived", **common)
    price = priced_amount((variant or {}).get("price"))
    if price is None:
        price = priced_amount(item.get("price"))
    if price is None or not item.get("currency"):
        return _line(key, status="price_on_request", reason="no_price", **common)
    return _line(key, status="priced", unitPrice=price, currency=item["currency"], priceSource="library",
                 priceAsOf=time.strftime("%Y-%m-%d", time.gmtime(row["updated_at"])), **common)


def _workstation_line(db, it):
    build = it.get("build")
    canon = canonical_build(build)
    if canon is None:
        raise ValueError("A workstation entry carries its build.")
    key = "workstation:" + hashlib.sha256(canon.encode()).hexdigest()[:24]
    config = build.get("config") if isinstance(build.get("config"), dict) else {}
    found, revision = None, None
    rows = db.execute("SELECT * FROM products").fetchall()
    # The saved product this is: the one with its configuration id first, then any with the same build.
    rows.sort(key=lambda r: 0 if config.get("id") and (json.loads(r["build"]).get("config") or {}).get("id") == config.get("id") else 1)
    for r in rows:
        if canonical_build(json.loads(r["build"])) == canon:
            found = r
            break
    if found is None and config.get("id"):
        for r in rows:
            if (json.loads(r["build"]).get("config") or {}).get("id") != config.get("id"):
                continue
            for rv in db.execute("SELECT * FROM product_revisions WHERE product = ? ORDER BY revision DESC", (r["id"],)):
                if canonical_build(json.loads(rv["build"])) == canon:
                    found, revision = r, rv
                    break
            if found:
                break
    matched_by = None
    if found is None and not config.get("id"):
        # Placed before configurations were recorded (no configuration id): the plan's copy predates the designer's
        # later save of the product (which adds part links, a layout snapshot, or writes a slot list out as parts), so
        # compare what the two lay out to. Only a single product with exactly those parts counts.
        placed = layout_key(it.get("layout"))
        if placed is not None:
            hits = [r for r in rows if layout_matches(placed, saved_layout(json.loads(r["build"])))]
            if len(hits) == 1:
                found, matched_by = hits[0], "layout"
    spec = workstation_spec(build)
    if found is None:
        return _line(key, status="price_on_request", reason="not_saved", name=quote_label(build.get("name"), 80) or "Workstation",
                     description=spec, ref={"kind": "workstation", "configId": config.get("id")},
                     configuration={"build": build, "partColors": it.get("partColors") if isinstance(it.get("partColors"), dict) else {}})
    saved = json.loads((revision or found)["build"])
    rev_no = revision["revision"] if revision else found["revision"]
    ref = {"kind": "workstation", "productId": found["id"], "configId": (saved.get("config") or {}).get("id"), "revision": rev_no,
           "productStatus": found["status"]}
    if matched_by:
        ref["matchedBy"] = matched_by
    common = dict(name=(revision or found)["name"], sku=(saved.get("config") or {}).get("id"), description=spec, ref=ref,
                  configuration={"build": {**saved, "name": (revision or found)["name"]},
                                 "partColors": json.loads((revision or found)["part_colors"])})
    if found["status"] == "archived":
        return _line(key, status="unavailable", reason="archived", **common)
    priced = (saved.get("config") or {}).get("priced") or {}
    price = priced_amount(priced.get("price")) if isinstance(priced, dict) else None
    if price is None:
        return _line(key, status="price_on_request", reason="saved_without_price", **common)
    at = priced.get("at")
    as_of = time.strftime("%Y-%m-%d", time.gmtime(at / 1000)) if isinstance(at, (int, float)) and at > 0 else None
    return _line(key, status="priced", unitPrice=price, currency=WORKSTATION_CURRENCY, priceSource="workstation", priceAsOf=as_of, **common)


def _legacy_line(legacy, product, it):
    finish = quote_label(it.get("finish"), 60)
    key = f"legacy:{product['planId']}:{finish or ''}"
    variants = [v for v in product.get("variants", []) if isinstance(v, dict)]
    if finish:
        variants = [v for v in variants if any(isinstance(o, str) and o.lower() == finish.lower() for o in v.get("options", []))]
    offered = sorted((v for v in variants if v.get("available", True) and priced_amount(v.get("price")) is not None),
                     key=lambda v: v["price"])
    common = dict(name=product.get("name") or product["planId"], image={"url": product["image"]} if isinstance(product.get("image"), str) else None,
                  description=product.get("vendor") or "",
                  ref={"kind": "legacy", "catalogId": product["planId"], "productId": product.get("productId"), "code": product.get("code"),
                       "url": product.get("url"), "finish": finish})
    if not offered:
        return _line(key, status="unavailable", reason="finish_unavailable" if finish and not variants else "not_offered",
                     sku=product.get("code"), **common)
    v = offered[0]   # the chosen finish's variant, or the cheapest (the "from" price the original quote page starts from)
    common["ref"]["variantId"] = v.get("id")
    if v.get("title") and v["title"] != "Default Title":
        common["configuration"] = {"variant": v["title"]}
    return _line(key, status="priced", sku=v.get("sku") or product.get("code"), unitPrice=priced_amount(v["price"]),
                 currency=legacy["currency"], priceSource="legacy", priceAsOf=legacy.get("pricesAsOf"), **common)


def price_plan(db, body):
    """Price what the plan holds, as of now. Lines of the same product (and variant, finish or configuration) are one
    line with their quantities added; pieces that are no product (a generic desk symbol, a drawn table) are listed
    apart as not quoted."""
    legacy = None
    lines, not_quoted = {}, {}
    for it in quote_entries(body):
        if it["kind"] == "library":
            line = _library_line(db, it)
        elif it["kind"] == "workstation":
            line = _workstation_line(db, it)
        else:
            cid = it.get("catalogId")
            if not isinstance(cid, str) or not 0 < len(cid) <= 120:
                raise ValueError("A plan entry names its catalog id.")
            if legacy is None:
                legacy = legacy_products() or {"products": {}, "currency": None}
            product = legacy["products"].get(cid)
            if product is None:
                name = quote_label(it.get("name"), 80) or cid
                not_quoted[name] = not_quoted.get(name, 0) + it["qty"]
                continue
            line = _legacy_line(legacy, product, it)
        have = lines.get(line["key"])
        if have:
            have["qty"] += it["qty"]
        else:
            line["qty"] = it["qty"]
            lines[line["key"]] = line
    out = list(lines.values())
    subtotals = {}
    for l in out:
        if l["status"] == "priced":
            l["lineTotal"] = round(l["unitPrice"] * l["qty"], 2)
            subtotals[l["currency"]] = round(subtotals.get(l["currency"], 0) + l["lineTotal"], 2)
    order = {"priced": 0, "price_on_request": 1, "unavailable": 2}
    out.sort(key=lambda l: order[l["status"]])
    counts = {s: sum(1 for l in out if l["status"] == s) for s in order}
    return {"lines": out, "notQuoted": [{"name": n, "qty": q} for n, q in sorted(not_quoted.items())],
            "subtotals": subtotals, "counts": counts,
            "legacyPriceNote": (legacy or {}).get("priceNote") if any(l["priceSource"] == "legacy" for l in out) else None}


def preview_quote(body):
    with connect() as db:
        return price_plan(db, body)


def create_quote(body):
    priced = None
    c = body.get("contact") if isinstance(body, dict) else None
    if not isinstance(c, dict):
        raise ValueError("Enter the customer's name and email.")
    contact = {k: (c.get(k) or "").strip()[:most] if isinstance(c.get(k) or "", str) else ""
               for k, most in (("name", 100), ("email", 254), ("phone", 30), ("company", 120), ("notes", 1000))}
    if not contact["name"]:
        raise ValueError("Enter the customer's name.")
    if not QUOTE_EMAIL.match(contact["email"]):
        raise ValueError("Enter a valid email address.")
    project = body.get("project") if isinstance(body.get("project"), dict) else {}
    project = {"id": quote_label(project.get("id"), 80), "name": quote_label(project.get("name"), 120)}
    with _lock, connect() as db:
        priced = price_plan(db, body)
        if not priced["lines"]:
            raise ValueError("Nothing in the plan is a product to quote.")
        now = time.time()
        for _ in range(20):
            number = "OQ-" + time.strftime("%y%m%d", time.gmtime(now)) + "-" + secrets.token_hex(2).upper()
            if not db.execute("SELECT 1 FROM quotes WHERE number = ?", (number,)).fetchone():
                break
        else:
            raise Conflict("Could not number the quote; try again.")
        quote = {"number": number, "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)),
                 "validUntil": time.strftime("%Y-%m-%d", time.gmtime(now + QUOTE_VALID_DAYS * 86400)),
                 "status": "awaiting_pricing" if priced["counts"]["price_on_request"] else "priced",
                 "source": "officein-plan", "project": project, "contact": contact, **priced}
        db.execute("INSERT INTO quotes (number, created_at, project, data) VALUES (?,?,?,?)",
                   (number, now, project["id"], json.dumps(quote)))
        record(db, "create", "quote", number, None, {"lines": len(priced["lines"]), "subtotals": priced["subtotals"]})
    return quote


def list_plan_quotes():
    with connect() as db:
        out = []
        for r in db.execute("SELECT data FROM quotes ORDER BY created_at DESC LIMIT 500"):
            q = json.loads(r["data"])
            out.append({k: q.get(k) for k in ("number", "createdAt", "validUntil", "status", "project", "subtotals", "counts")}
                       | {"customer": q["contact"]["name"], "company": q["contact"].get("company", ""),
                          "items": sum(l["qty"] for l in q["lines"])})
        return out


def get_plan_quote(number):
    if not QUOTE_NUMBER.match(number):
        raise NotFound("No such quote.")
    with connect() as db:
        r = db.execute("SELECT data FROM quotes WHERE number = ?", (number,)).fetchone()
    if not r:
        raise NotFound("No such quote.")
    return json.loads(r["data"])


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
        if path == "/quotes":
            return self.send(200, list_plan_quotes())
        try:
            m = re.match(r"^/quotes/([A-Za-z0-9-]{1,40})$", path)
            if m:
                return self.send(200, get_plan_quote(m.group(1)))
            m = re.match(r"^/products/([A-Za-z0-9-]{1,40})/revisions$", path)
            if m:
                return self.send(200, product_revisions(m.group(1)))
            if path == "/boms":
                q = re.search(r"(?:^|&)product=([A-Za-z0-9-]{1,40})(?:&|$)", self.path.partition("?")[2])
                if not q:
                    return self.error(400, "Name the product: /boms?product=<id>.")
                return self.send(200, list_boms(q.group(1)))
            m = re.match(r"^/boms/([A-Za-z0-9-]{1,40})$", path)
            if m:
                return self.send(200, get_bom(m.group(1)))
        except NotFound as e:
            return self.error(404, str(e))
        try:
            if path == "/costs":
                return self.send(200, list_costs(self.path.partition("?")[2], self.user()))
            m = re.match(r"^/parts/([^/]+)/costs$", path)
            if m:
                return self.send(200, component_costs(urllib.parse.unquote(m.group(1)), self.path.partition("?")[2]))
            if path == "/costing":
                return self.send(200, list_costing(self.path.partition("?")[2], self.user()))
            m = re.match(r"^/costing/snapshots/(pcs-[0-9a-f]{12})$", path)
            if m:
                return self.send(200, get_snapshot(m.group(1)))
            m = re.match(r"^/costing/([A-Za-z0-9-]{1,40})$", path)
            if m:
                return self.send(200, costing_detail(m.group(1), self.path.partition("?")[2], self.user()))
        except NotFound as e:
            return self.error(404, str(e))
        except ValueError as e:
            return self.error(400, str(e))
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
        except Forbidden as e:
            return self.error(403, str(e))
        except ValueError as e:
            return self.error(400, str(e))

    def user(self):
        """The /officein login name nginx passes (X-Remote-User, set by nginx from $remote_user and so never the
        browser's own); None when there is none (a test or a local run)."""
        v = (self.headers.get("X-Remote-User") or "").strip()
        return v[:80] or None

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
        if path == "/quotes/preview":
            return self.write(lambda: self.send(200, preview_quote(self.body(MAX_QUOTE_BODY))), PROJECT_WRITES_PER_IP_HOUR)
        if path == "/quotes":
            return self.write(lambda: self.send(200, create_quote(self.body(MAX_QUOTE_BODY))), QUOTES_PER_IP_HOUR)
        if path == "/parts":
            return self.write(lambda: self.send(200, add_parts(self.body())))
        if path == "/parts/skus":
            return self.write(lambda: self.send(200, map_skus(self.body())))
        if path == "/components":
            return self.write(lambda: self.send(200, add_component(self.body(), self.user())))
        m = re.match(r"^/parts/([^/]+)/costs$", path)
        if m:
            pid = urllib.parse.unquote(m.group(1))
            return self.write(lambda: self.send(200, add_cost(pid, self.body(), self.user())))
        m = re.match(r"^/costing/([A-Za-z0-9-]{1,40})/(calculate|additional)$", path)
        if m:
            fn = calculate_costing if m.group(2) == "calculate" else add_extra_cost
            return self.write(lambda: self.send(200, fn(m.group(1), self.body() if int(self.headers.get("Content-Length") or 0) else {}, self.user())))
        if path == "/products":
            return self.write(lambda: self.send(200, save_product(self.body())))
        if path == "/families":
            return self.write(lambda: self.send(200, add_family(self.body())))
        m = re.match(r"^/products/([A-Za-z0-9-]{1,40})/(status|clone)$", path)
        if m:
            fn = set_product_status if m.group(2) == "status" else clone_product
            return self.write(lambda: self.send(200, fn(m.group(1), self.body())))
        if path == "/boms":
            return self.write(lambda: self.send(200, add_bom(self.body())))
        m = re.match(r"^/boms/([A-Za-z0-9-]{1,40})/final$", path)
        if m:
            return self.write(lambda: self.send(200, finalise_bom(m.group(1), self.body() if int(self.headers.get("Content-Length") or 0) else {})))
        m = re.match(r"^/families/([A-Za-z0-9-]{1,40})/(archive|restore)$", path)
        if m:
            return self.write(lambda: self.send(200, set_family_status(m.group(1), "archived" if m.group(2) == "archive" else "active")))
        if path == "/items":
            return self.write(lambda: self.send(200, add_item(self.body())))
        m = re.match(r"^/items/([^/]+)/(archive|restore)$", path)
        if m:
            return self.write(lambda: self.send(200, set_item_status(m.group(1), "archived" if m.group(2) == "archive" else "active")))
        m = re.match(r"^/parts/([^/]+)/pieces(/remove)?$", path)
        if m:
            pid = urllib.parse.unquote(m.group(1))
            return self.write(lambda: self.send(200, change_piece(pid, self.body(), remove=bool(m.group(2)))))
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
