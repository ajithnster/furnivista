"""Parts and products database for the Workplace plan (medharank.com/officein/api/catalog/).

One SQLite file holds the workstation catalogue: materials, parts (with their prices in double- and
single-sided clusters, recipes and labour), the sizes each part is laid out at in the designer
("pieces"), and the finished products saved from the designer. Every change is recorded (what it was,
what it became) so any edit can be looked up and undone.

    GET    /                 {materials, parts, pieces, products}: the whole catalogue
    POST   /parts            {parts: [{part, piece}]}: add parts (e.g. a stretched size kept as a part of
                             its own) with the size they are laid out at. An id already there with the same
                             content is fine; a different one is refused (409). 200 → the catalogue
    POST   /products         {name, build, partColors, id?}: save a finished product; the same name (any
                             case) is replaced. With the id of a product (editing it), that product is
                             updated, and renamed to name; a name another product has is refused (409).
                             200 → the product
    DELETE /products/<id>    take a product out of the catalogue
    GET    /changes          the latest changes (newest first)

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
"""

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


def insert_part(db, p, source):
    now = time.time()
    db.execute("INSERT INTO parts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (p["id"], p["name"], p["size"], p["kind"], None if p["recipe"] is None else json.dumps(p["recipe"]),
                p["labour"], p["other"], p["priceDouble"], p["priceSingle"], p["basedOn"], source, now, now))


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
                insert_part(db, p, "designer")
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
    if len(json.dumps(build)) > 200 * 1024:
        raise ValueError("The build is too large.")
    return {k: v for k, v in build.items() if k != "name"}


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
        if path == "/products":
            return self.write(lambda: self.send(200, save_product(self.body())))
        return self.error(404, "not found")

    def do_DELETE(self):
        path, _, query = self.path.partition("?")
        path = path.rstrip("/")
        m = re.match(r"^/projects/([^/]+)$", path)
        if m:
            q = re.search(r"(?:^|&)rev=(\d+)", query)
            return self.write(lambda: (delete_project(project_id(m.group(1)), int(q.group(1)) if q else None),
                                       self.send(200, {"deleted": m.group(1)}))[1], PROJECT_WRITES_PER_IP_HOUR)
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
