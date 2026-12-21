"""Phase 8 (plan-driven quotations) in server/officein_catalog.py: quotes priced only from the catalogue (legacy store
products, workstation products at their saved designer price, Furniture Library products and variants), never from the
request; a missing price is "price on request", never zero; archived, deleted and unavailable products are listed apart;
the same product placed several times is one line, different workstation configurations are separate lines; and a
confirmed quote is a snapshot that later catalogue changes (and an attempt to change it in the database) leave as it was.

    python3 -m unittest tests.test_officein_quotes -v
"""
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp(prefix="quote-test-")
LEGACY = os.path.join(TMP, "products.json")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000", PROJECT_WRITES_PER_IP_HOUR="10000",
                  QUOTES_PER_IP_HOUR="10000", LEGACY_PRODUCTS_FILE=LEGACY)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""
CHAIRS = {"rockworth_aurex": ("Aurex", [("White", 17002), ("Black", 15002)]), "rockworth_clutch_gt": ("Clutch GT", [(None, 11499)]),
          "rockworth_ergion": ("Ergion", [("Grey", 19399), ("Black", 19999)]), "rockworth_ergion_mid_back": ("Ergion Mid Back", [(None, 16500)]),
          "rockworth_poise": ("Poise", [("Black", 15199), ("White", 11500)]), "rockworth_tryst": ("Tryst", [("Black", 14999), ("Purple", 19599)])}


def legacy_file(prices=None, extra=()):
    products = []
    for i, (plan_id, (name, variants)) in enumerate(CHAIRS.items()):
        products.append({"planId": plan_id, "handle": plan_id, "productId": str(100 + i), "code": f"RW-{i}", "name": name, "vendor": "Rockworth",
                         "url": f"https://example.com/{plan_id}", "image": f"https://example.com/{plan_id}.jpg",
                         "options": [{"name": "Colour", "values": [c for c, _ in variants]}] if variants[0][0] else [],
                         "variants": [{"id": f"{plan_id}-{c or 'default'}", "title": c or "Default Title", "options": [c] if c else [],
                                       "price": (prices or {}).get(plan_id, p), "sku": f"{plan_id.upper()}-{c or 'STD'}", "available": True}
                                      for c, p in variants]})
    products.extend(extra)
    with open(LEGACY, "w") as f:
        json.dump({"currency": "INR", "pricesAsOf": "2026-11-23", "priceNote": "Indicative prices", "products": products}, f)
    os.utime(LEGACY, (os.path.getmtime(LEGACY) + 1,) * 2)   # a new mtime even within the same second


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        with e:
            return e.code, json.loads(e.read())


BUILD = {"sides": "double", "seats": 4, "pedestal": True, "privacy": "glass", "wireTray": True, "flipbox": False, "namePlate": False}
CONTACT = {"name": "Asha Rao", "email": "asha@example.com", "company": "Acme"}


class QuoteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        legacy_file()
        cat.DB_PATH = os.environ["CATALOG_DB"]
        cat.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cats = call("GET", "/categories")[1]
        cls.cat = {c["name"]: c["id"] for c in cats}

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        legacy_file()

    def item(self, **over):
        body = {"name": "Desk", "sku": "D-1", "category": self.cat["Office desks"], "unit": "cm", "width": 160, "depth": 80, "height": 75, **over}
        code, it = call("POST", "/items", {"item": body})
        self.assertEqual(code, 200, it)
        return it

    def workstation(self, name, price=None, seats=4, **config):
        cfg = {"id": f"cfg-{name.lower().replace(' ', '-')}", **config}
        if price is not None:
            cfg["priced"] = {"price": price, "at": 1766275200000}
        code, p = call("POST", "/products", {"name": name, "build": {**BUILD, "seats": seats, "config": cfg}, "partColors": {}})
        self.assertEqual(code, 200, p)
        return p

    def preview(self, items):
        code, q = call("POST", "/quotes/preview", {"items": items})
        self.assertEqual(code, 200, q)
        return q

    def line(self, q, **match):
        return next(l for l in q["lines"] if all(l["ref"].get(k) == v for k, v in match.items()))

    # ---- legacy store products ----

    def test_all_six_rockworth_chairs(self):
        q = self.preview([{"kind": "plan", "catalogId": cid, "qty": 2} for cid in CHAIRS])
        self.assertEqual(len(q["lines"]), 6)
        for cid, (name, variants) in CHAIRS.items():
            l = self.line(q, catalogId=cid)
            cheapest = min(p for _, p in variants)
            self.assertEqual((l["status"], l["name"], l["qty"], l["unitPrice"], l["lineTotal"], l["priceSource"], l["currency"]),
                             ("priced", name, 2, cheapest, cheapest * 2, "legacy", "INR"))
            self.assertTrue(l["sku"] and l["image"]["url"])
        self.assertEqual(q["subtotals"], {"INR": sum(min(p for _, p in v) * 2 for _, v in CHAIRS.values())})

    def test_legacy_finish_selects_its_variant(self):
        q = self.preview([{"kind": "plan", "catalogId": "rockworth_aurex", "finish": "White", "qty": 1},
                          {"kind": "plan", "catalogId": "rockworth_aurex", "finish": "Black", "qty": 3},
                          {"kind": "plan", "catalogId": "rockworth_aurex", "finish": "Gold", "qty": 1}])
        white, black, gold = (self.line(q, catalogId="rockworth_aurex", finish=f) for f in ("White", "Black", "Gold"))
        self.assertEqual((white["unitPrice"], white["sku"], black["unitPrice"], black["qty"]), (17002, "ROCKWORTH_AUREX-White", 15002, 3))
        self.assertEqual((gold["status"], gold["unitPrice"], gold["reason"]), ("unavailable", None, "finish_unavailable"))

    def test_generic_plan_items_are_not_quoted(self):
        q = self.preview([{"kind": "plan", "catalogId": "desk_basic", "name": "Desk", "qty": 3, "price": 999},
                          {"kind": "plan", "catalogId": "plant", "name": "Plant", "qty": 1}])
        self.assertEqual(q["lines"], [])
        self.assertEqual(q["notQuoted"], [{"name": "Desk", "qty": 3}, {"name": "Plant", "qty": 1}])
        self.assertEqual(q["subtotals"], {})

    def test_unavailable_legacy_variant_and_missing_file(self):
        legacy_file(extra=[{"planId": "gone_chair", "name": "Gone", "code": "G", "variants": [{"id": "g", "title": "Default Title", "options": [],
                                                                                              "price": 100, "available": False}]}])
        q = self.preview([{"kind": "plan", "catalogId": "gone_chair", "qty": 1}])
        self.assertEqual((q["lines"][0]["status"], q["lines"][0]["reason"], q["lines"][0]["unitPrice"]), ("unavailable", "not_offered", None))
        os.remove(LEGACY)
        q = self.preview([{"kind": "plan", "catalogId": "rockworth_aurex", "name": "Aurex", "qty": 1}])
        self.assertEqual((q["lines"], q["notQuoted"]), ([], [{"name": "Aurex", "qty": 1}]))

    # ---- workstations ----

    def test_workstation_saved_price(self):
        p = self.workstation("WS Saved", price=84500)
        q = self.preview([{"kind": "workstation", "build": p["build"], "qty": 3}])
        l = q["lines"][0]
        self.assertEqual((l["status"], l["name"], l["unitPrice"], l["lineTotal"], l["priceSource"], l["currency"], l["sku"], l["priceAsOf"]),
                         ("priced", "WS Saved", 84500, 253500, "workstation", "INR", "cfg-ws-saved", "2025-12-21"))
        self.assertEqual(l["ref"]["productId"], p["id"])
        self.assertIn("4-seat double-sided", l["description"])

    def test_client_price_in_the_build_is_not_trusted(self):
        p = self.workstation("WS Trust", price=50000)
        forged = json.loads(json.dumps(p["build"]))
        forged["config"]["priced"] = {"price": 1, "at": 1}
        self.assertEqual(self.preview([{"kind": "workstation", "build": forged, "qty": 1}])["lines"][0]["unitPrice"], 50000)
        unsaved = {**BUILD, "seats": 6, "config": {"id": "cfg-nowhere", "priced": {"price": 1, "at": 1}}}
        l = self.preview([{"kind": "workstation", "build": unsaved, "qty": 2}])["lines"][0]
        self.assertEqual((l["status"], l["unitPrice"], l["lineTotal"], l["reason"]), ("price_on_request", None, None, "not_saved"))

    def test_different_workstation_configurations_are_separate_lines(self):
        a, b = self.workstation("WS Four", price=60000), self.workstation("WS Six", price=90000, seats=6)
        q = self.preview([{"kind": "workstation", "build": a["build"], "qty": 1}, {"kind": "workstation", "build": b["build"], "qty": 2},
                          {"kind": "workstation", "build": a["build"], "qty": 1}])
        self.assertEqual(sorted((l["name"], l["qty"], l["lineTotal"]) for l in q["lines"]), [("WS Four", 2, 120000), ("WS Six", 2, 180000)])
        self.assertEqual(q["subtotals"], {"INR": 300000})

    def test_workstation_without_saved_price_and_changed_and_archived(self):
        old = self.workstation("WS Old")      # saved before prices were kept
        l = self.preview([{"kind": "workstation", "build": old["build"], "qty": 1}])["lines"][0]
        self.assertEqual((l["status"], l["reason"], l["name"]), ("price_on_request", "saved_without_price", "WS Old"))
        p = self.workstation("WS Changed", price=70000)
        changed = {**p["build"], "privacy": "fabric"}
        l = self.preview([{"kind": "workstation", "build": changed, "qty": 1}])["lines"][0]
        self.assertEqual((l["status"], l["reason"]), ("price_on_request", "not_saved"))
        gone = self.workstation("WS Archived", price=65000)
        self.assertEqual(call("POST", f"/products/{gone['id']}/status", {"status": "archived"})[0], 200)
        l = self.preview([{"kind": "workstation", "build": gone["build"], "qty": 1}])["lines"][0]
        self.assertEqual((l["status"], l["reason"], l["unitPrice"]), ("unavailable", "archived", None))

    def test_older_placement_matches_resaved_product_by_layout(self):
        # A plan placed the product before configurations were recorded; the designer saved the product again since
        # (part links added, its slot list written out as parts): the plan's copy is found by what it lays out to.
        parts = [{"id": "p1", "kind": "top", "x": 0, "y": 35, "w": 141, "d": 70, "h": 2.5, "rot": 0, "slot": "top:f:0", "partId": "tabletop"},
                 {"id": "p2", "kind": "pedestal", "x": 50, "y": 30, "w": 40, "d": 50, "h": 60, "rot": 0, "slot": "seat:f:0", "partId": "pedestal"}]
        cfg = {"id": "cfg-ws-resaved", "priced": {"price": 31234, "at": 1766275200000}}
        code, p = call("POST", "/products", {"name": "WS Resaved", "build": {**BUILD, "seats": 1, "sides": "single", "parts": parts, "config": cfg}, "partColors": {}})
        self.assertEqual(code, 200, p)
        old = {**BUILD, "seats": 1, "sides": "single", "assembly": [{"kind": "top", "slot": "top:f:0"}, {"kind": "pedestal", "slot": "seat:f:0"}]}
        laid = [{k: v for k, v in x.items() if k not in ("id", "partId")} for x in parts]
        l = self.preview([{"kind": "workstation", "build": old, "layout": laid, "qty": 2}])["lines"][0]
        self.assertEqual((l["status"], l["name"], l["unitPrice"], l["lineTotal"], l["ref"]["productId"], l["ref"].get("matchedBy")),
                         ("priced", "WS Resaved", 31234, 62468, p["id"], "layout"))
        # Not the same parts, a part naming another component, a placement with its own configuration, nonsense: no match.
        moved = [dict(laid[0]), {**laid[1], "x": 51}]
        other = [{**laid[0], "partId": "tabletop-1400x700"}, laid[1]]
        for entry in ({"build": old, "layout": moved}, {"build": old, "layout": other}, {"build": old, "layout": laid[:1]},
                      {"build": {**old, "config": {"id": "cfg-elsewhere"}}, "layout": laid},
                      {"build": old, "layout": [{"kind": "top", "x": "0"}]}, {"build": old, "layout": "parts"}, {"build": old}):
            l = self.preview([{"kind": "workstation", "qty": 1, **entry}])["lines"][0]
            self.assertEqual((l["status"], l["reason"], l["unitPrice"]), ("price_on_request", "not_saved", None), entry)
        # A standard build saved again keeps a layout snapshot: an older copy without it is found by that snapshot.
        snap = {"of": "k", "parts": [{**x, "id": f"s{i}"} for i, x in enumerate(laid)]}
        snap["parts"][1]["y"] = 31
        code, s = call("POST", "/products", {"name": "WS Snapshot", "build": {**BUILD, "seats": 2, "sides": "single",
                                             "config": {"id": "cfg-ws-snap", "priced": {"price": 22000, "at": 1766275200000}, "snapshot": snap}}, "partColors": {}})
        self.assertEqual(code, 200, s)
        older = {**BUILD, "seats": 2, "sides": "single"}
        l = self.preview([{"kind": "workstation", "build": older, "layout": [laid[0], {**laid[1], "y": 31}], "qty": 1}])["lines"][0]
        self.assertEqual((l["status"], l["unitPrice"], l["ref"]["productId"]), ("priced", 22000, s["id"]))
        # Two products laying out the same: neither is assumed.
        code, twin = call("POST", "/products", {"name": "WS Twin", "build": {**BUILD, "seats": 1, "sides": "single", "privacy": "fabric", "parts": parts,
                                                "config": {"id": "cfg-ws-twin", "priced": {"price": 1, "at": 1766275200000}}}, "partColors": {}})
        self.assertEqual(code, 200, twin)
        l = self.preview([{"kind": "workstation", "build": old, "layout": laid, "qty": 1}])["lines"][0]
        self.assertEqual((l["status"], l["reason"]), ("price_on_request", "not_saved"))

    # ---- Furniture Library ----

    def test_library_desks_tables_and_storage(self):
        desk = self.item(name="Bench desk", sku="LIB-DESK", price=42000, currency="INR")
        table = self.item(name="Meeting table", sku="LIB-TABLE", category=self.cat["Meeting tables"], price=88000.5, currency="INR")
        store = self.item(name="Quire", sku="LIB-STORE", category=self.cat["Storage cabinets"], price=5199, currency="INR",
                          variants=[{"name": "Walnut", "sku": "LIB-STORE-W", "price": 6100}, {"name": "Oak", "sku": "LIB-STORE-O"}])
        walnut, oak = store["variants"]
        q = self.preview([{"kind": "library", "productId": desk["id"], "qty": 4}, {"kind": "library", "productId": table["id"], "qty": 1},
                          {"kind": "library", "productId": store["id"], "variantId": walnut["id"], "qty": 2},
                          {"kind": "library", "productId": store["id"], "variantId": oak["id"], "qty": 1},
                          {"kind": "library", "productId": desk["id"], "qty": 1}])
        got = {l["sku"]: (l["qty"], l["unitPrice"], l["lineTotal"], l["priceSource"]) for l in q["lines"]}
        self.assertEqual(got, {"LIB-DESK": (5, 42000, 210000, "library"), "LIB-TABLE": (1, 88000.5, 88000.5, "library"),
                               "LIB-STORE-W": (2, 6100, 12200, "library"), "LIB-STORE-O": (1, 5199, 5199, "library")})   # oak: the product's price
        self.assertEqual(self.line(q, variantId=walnut["id"])["name"], "Quire – Walnut")
        self.assertEqual(q["subtotals"], {"INR": 315399.5})

    def test_library_unpriced_archived_deleted(self):
        unpriced = self.item(name="Lounge", sku="LIB-NOPRICE")
        archived = self.item(name="Old cabinet", sku="LIB-ARCH", price=3000, currency="INR")
        call("POST", f"/items/{archived['id']}/archive", {})
        q = self.preview([{"kind": "library", "productId": unpriced["id"], "qty": 2},
                          {"kind": "library", "productId": archived["id"], "qty": 1},
                          {"kind": "library", "productId": "cp-000000000000", "name": "Removed sofa", "qty": 1},
                          {"kind": "library", "productId": unpriced["id"], "variantId": "v-00000000", "qty": 1}])
        by = {(l["ref"]["productId"], l["ref"].get("variantId")): l for l in q["lines"]}
        self.assertEqual([(l["status"], l["reason"], l["unitPrice"], l["lineTotal"]) for l in (by[(unpriced["id"], None)], by[(archived["id"], None)],
                                                                                           by[("cp-000000000000", None)], by[(unpriced["id"], "v-00000000")])],
                         [("price_on_request", "no_price", None, None), ("unavailable", "archived", None, None),
                          ("unavailable", "deleted", None, None), ("unavailable", "variant_gone", None, None)])
        self.assertEqual(by[("cp-000000000000", None)]["name"], "Removed sofa")
        self.assertEqual(q["subtotals"], {})
        self.assertEqual(q["counts"], {"priced": 0, "price_on_request": 1, "unavailable": 3})

    # ---- mixed quote, snapshot ----

    def test_mixed_quote_snapshot_survives_price_changes(self):
        desk = self.item(name="Snap desk", sku="SNAP-DESK", price=30000, currency="INR")
        ws = self.workstation("WS Snap", price=100000)
        nop = self.item(name="Snap sofa", sku="SNAP-SOFA")
        items = [{"kind": "library", "productId": desk["id"], "qty": 2}, {"kind": "workstation", "build": ws["build"], "qty": 1},
                 {"kind": "plan", "catalogId": "rockworth_poise", "qty": 3}, {"kind": "library", "productId": nop["id"], "qty": 1},
                 {"kind": "plan", "catalogId": "rug", "name": "Rug", "qty": 1}]
        code, quote = call("POST", "/quotes", {"items": items, "contact": CONTACT, "project": {"id": "p1", "name": "HQ fit-out"}})
        self.assertEqual(code, 200, quote)
        self.assertRegex(quote["number"], r"^OQ-\d{6}-[0-9A-F]{4}$")
        self.assertEqual(quote["status"], "awaiting_pricing")
        self.assertEqual(quote["subtotals"], {"INR": 60000 + 100000 + 3 * 11500})
        self.assertEqual(quote["counts"], {"priced": 3, "price_on_request": 1, "unavailable": 0})
        self.assertEqual(quote["notQuoted"], [{"name": "Rug", "qty": 1}])
        self.assertEqual((quote["project"], quote["contact"]["company"]), ({"id": "p1", "name": "HQ fit-out"}, "Acme"))

        # The catalogue changes afterwards: new prices, an archived product, a changed legacy price list.
        code, d2 = call("PUT", f"/items/{desk['id']}", {"item": {**{k: desk[k] for k in ("name", "sku", "category", "unit", "width", "depth", "height")},
                                                                 "price": 99999, "currency": "INR"}, "updatedAt": desk["updatedAt"]})
        self.assertEqual(code, 200, d2)
        call("POST", f"/products/{ws['id']}/status", {"status": "archived"})
        legacy_file(prices={"rockworth_poise": 1})
        now = self.preview(items)
        self.assertNotEqual(now["subtotals"], quote["subtotals"])

        code, kept = call("GET", f"/quotes/{quote['number']}")
        self.assertEqual((code, kept), (200, quote))
        listed = next(x for x in call("GET", "/quotes")[1] if x["number"] == quote["number"])
        self.assertEqual((listed["customer"], listed["items"], listed["subtotals"]), ("Asha Rao", 7, quote["subtotals"]))
        # Not changeable, even in the database.
        db = sqlite3.connect(os.environ["CATALOG_DB"])
        with self.assertRaises(sqlite3.DatabaseError):
            db.execute("UPDATE quotes SET data = '{}' WHERE number = ?", (quote["number"],))
        db.close()
        self.assertEqual(call("GET", f"/quotes/{quote['number']}")[1], quote)

    def test_quote_validation(self):
        desk = self.item(name="Val desk", sku="VAL-DESK", price=1000, currency="INR")
        ok = [{"kind": "library", "productId": desk["id"], "qty": 1}]
        for body, words in (({"items": ok, "contact": {"name": "", "email": "a@b.co"}}, "name"),
                            ({"items": ok, "contact": {"name": "A", "email": "nope"}}, "email"),
                            ({"items": [], "contact": CONTACT}, "1 to"),
                            ({"items": [{"kind": "library", "productId": desk["id"], "qty": 0}], "contact": CONTACT}, "quantity"),
                            ({"items": [{"kind": "library", "productId": desk["id"], "qty": 1.5}], "contact": CONTACT}, "quantity"),
                            ({"items": [{"kind": "price", "price": 5, "qty": 1}], "contact": CONTACT}, "Entry 1"),
                            ({"items": [{"kind": "plan", "catalogId": "plant", "qty": 1}], "contact": CONTACT}, "Nothing in the plan")):
            code, err = call("POST", "/quotes", body)
            self.assertEqual(code, 400, (body, err))
            self.assertIn(words, err["error"])
        self.assertEqual(call("GET", "/quotes/OQ-000000-0000")[0], 404)
        self.assertEqual(call("GET", "/quotes/../../etc")[0], 404)

    def test_client_price_fields_are_ignored(self):
        desk = self.item(name="Fixed desk", sku="FIX-DESK", price=2500, currency="INR")
        q = self.preview([{"kind": "library", "productId": desk["id"], "qty": 1, "price": 1, "unitPrice": 1},
                          {"kind": "plan", "catalogId": "rockworth_tryst", "qty": 1, "price": 1}])
        self.assertEqual(sorted(l["unitPrice"] for l in q["lines"]), [2500, 14999])


if __name__ == "__main__":
    unittest.main()
