"""The Parts Library in server/officein_catalog.py: the designer's parts described as components (SKU, category,
model with versions, archive) without changing their ids, costs or sizes; component categories kept apart from
product categories; and an older catalogue database upgraded in place.

    python3 -m unittest tests.test_officein_parts_library -v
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

TMP = tempfile.mkdtemp(prefix="parts-library-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""
GLB = b"glTF" + b"\x00" * 60   # the asset store keeps any bytes; the client checks the model itself


def call(method, path, body=None, raw=None):
    data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


class PartsLibraryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        cat.DB_PATH = os.environ["CATALOG_DB"]
        cat.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def part(self, pid):
        return next(p for p in call("GET", "")[1]["parts"] if p["id"] == pid)

    def components(self):
        return call("GET", "/categories?scope=component")[1]

    def cat_id(self, name, parent=None):
        return next(c["id"] for c in self.components() if c["name"] == name and c["parent"] == parent)

    def asset(self, payload):
        code, out = call("POST", "/projects/assets", raw=payload)
        self.assertEqual(code, 200, out)
        return out["hash"]

    def edit(self, pid, info, name=None):
        old = self.part(pid)
        body = {"updatedAt": old["updatedAt"], "info": info}
        if name:
            body["name"] = name
        return call("PUT", f"/parts/{pid}", body)

    def test_component_categories_are_separate_and_seeded_once(self):
        comp, prod = self.components(), call("GET", "/categories")[1]
        tops = [c["name"] for c in comp if c["parent"] is None]
        self.assertEqual(tops, [c[0] for c in cat.COMPONENT_CATEGORIES])
        self.assertFalse({c["id"] for c in comp} & {c["id"] for c in prod})
        self.assertNotIn("Work surfaces", [c["name"] for c in prod])
        cat.init()   # a restart does not seed again
        self.assertEqual(len(self.components()), len(comp))

    def test_existing_parts_get_a_suggested_category(self):
        surfaces, tabletops = self.cat_id("Work surfaces"), self.cat_id("Tabletops", self.cat_id("Work surfaces"))
        top = self.part("tabletop")
        self.assertEqual((top["info"]["category"], top["info"]["subcategory"]), (surfaces, tabletops))
        self.assertEqual(top["status"], "active")
        # The cost sheet's fields are untouched.
        self.assertIn("priceDouble", top)
        self.assertEqual(top["source"], "sheet")

    def test_describe_a_component_keeps_cost_and_sizes(self):
        before = self.part("tabletop")
        pieces = [p for p in call("GET", "")[1]["pieces"] if p["part"] == "tabletop"]
        code, row = self.edit("tabletop", {"sku": "WS-TOP-1200", "manufacturer": "In-house", "category": before["info"]["category"],
                                           "subcategory": before["info"]["subcategory"], "material": "Pre-laminated board",
                                           "finish": "Matt", "colour": "Oak", "weight": 18.5, "unit": "mm",
                                           "dimensions": {"l": 1200, "w": 600, "h": 25}, "unitPrice": 4200, "currency": "INR",
                                           "description": "Desk top"})
        self.assertEqual(code, 200, row)
        self.assertEqual(row["info"]["sku"], "WS-TOP-1200")
        self.assertEqual(row["info"]["dimensions"], {"l": 1200, "w": 600, "h": 25})
        self.assertEqual(row["priceDouble"], before["priceDouble"])
        self.assertEqual(row["name"], before["name"])
        self.assertEqual([p for p in call("GET", "")[1]["pieces"] if p["part"] == "tabletop"], pieces)
        # A stale edit is refused rather than overwriting.
        code, out = call("PUT", "/parts/tabletop", {"updatedAt": before["updatedAt"], "info": {}})
        self.assertEqual(code, 409, out)

    def test_validation(self):
        cases = [({"sku": "bad sku!"}, 400), ({"category": "cat-0000000000"}, 400), ({"unitPrice": 10}, 400),
                 ({"unit": "yd", "dimensions": {"l": 1}}, 400), ({"weight": -1}, 400), ({"image": "ab" * 32}, 400)]
        for info, want in cases:
            code, out = self.edit("glass350", info)
            self.assertEqual(code, want, (info, out))
        surfaces = self.cat_id("Work surfaces")
        code, out = self.edit("glass350", {"category": surfaces, "subcategory": self.cat_id("Legs", self.cat_id("Structural components"))})
        self.assertEqual(code, 400, out)

    def test_sku_is_unique_among_components(self):
        self.assertEqual(self.edit("b1LegDouble", {"sku": "LEG-B1-D"})[0], 200)
        code, out = self.edit("midLegSingle", {"sku": "leg-b1-d"})
        self.assertEqual(code, 409, out)

    def test_model_versions_and_replacement_keep_metadata(self):
        h1, h2 = self.asset(GLB + b"1"), self.asset(GLB + b"2")
        info = {"sku": "FLIP-3D", "material": "CRCA steel", "model": {"hash": h1, "filename": "ped.glb", "bytes": 65, "width": 40}}
        code, row = self.edit("flipbox", info)
        self.assertEqual(code, 200, row)
        self.assertEqual(row["info"]["modelVersion"], 1)
        # Saving again with the same model does not make a new version.
        code, row = self.edit("flipbox", {**info, "finish": "Powder coat"})
        self.assertEqual(row["info"]["modelVersion"], 1)
        # A new model: version 2, the first kept in the history, the description kept.
        code, row = self.edit("flipbox", {**info, "finish": "Powder coat", "model": {"hash": h2, "filename": "ped-v2.glb", "bytes": 65}})
        self.assertEqual(code, 200, row)
        self.assertEqual(row["info"]["modelVersion"], 2)
        self.assertEqual(row["info"]["model"]["hash"], h2)
        self.assertEqual([(h["version"], h["hash"]) for h in row["info"]["modelHistory"]], [(1, h1)])
        self.assertEqual((row["info"]["sku"], row["info"]["material"], row["info"]["finish"]), ("FLIP-3D", "CRCA steel", "Powder coat"))
        # Removing the model keeps its version number and history.
        code, row = self.edit("flipbox", {"sku": "FLIP-3D"})
        self.assertNotIn("model", row["info"])
        self.assertEqual(row["info"]["modelVersion"], 2)
        self.assertEqual(len(row["info"]["modelHistory"]), 2)
        code, out = self.edit("flipbox", {"model": {"hash": h1, "filename": "ped.obj", "bytes": 65}})
        self.assertEqual(code, 400, out)

    def test_archive_and_restore_never_delete(self):
        code, row = call("POST", "/parts/wireTrayDouble/archive")
        self.assertEqual((code, row["status"]), (200, "archived"))
        cat_ = call("GET", "")[1]
        self.assertIn("wireTrayDouble", [p["id"] for p in cat_["parts"]])
        self.assertIn("wireTrayDouble", [p["part"] for p in cat_["pieces"]])
        code, row = call("POST", "/parts/wireTrayDouble/restore")
        self.assertEqual((code, row["status"]), (200, "active"))
        self.assertEqual(call("POST", "/parts/no-such-part/archive")[0], 404)
        self.assertEqual(call("DELETE", "/parts/wireTrayDouble")[0], 404)

    def test_stretched_part_takes_its_base_category(self):
        base = self.part("glass350")
        part = {**{k: base[k] for k in ("name", "kind", "priceDouble", "priceSingle")}, "id": "glass400", "size": "1200 × 400", "basedOn": "glass350"}
        code, out = call("POST", "/parts", {"parts": [{"part": part, "piece": {"part": "glass400", "kind": "glass", "w": 120, "d": 1, "h": 40}}]})
        self.assertEqual(code, 200, out)
        self.assertEqual(self.part("glass400")["info"].get("category"), base["info"]["category"])

    def test_component_category_in_use_cannot_be_deleted(self):
        code, out = call("DELETE", f"/categories/{self.cat_id('Cable trays', self.cat_id('Accessories'))}")
        self.assertEqual(code, 409)
        self.assertIn("component", out["error"])
        code, cats = call("POST", "/categories", {"name": "Fixings", "scope": "component"})
        self.assertEqual(code, 200)
        fix = next(c for c in cats if c["name"] == "Fixings")
        self.assertNotIn("Fixings", [c["name"] for c in call("GET", "/categories")[1]])
        self.assertEqual(call("DELETE", f"/categories/{fix['id']}")[0], 200)
        # A product category cannot sit under a component category.
        code, out = call("POST", "/categories", {"name": "Mixed", "parent": self.cat_id("Storage")})
        self.assertEqual(code, 400, out)


class UpgradeTest(unittest.TestCase):
    def test_older_database_is_upgraded_in_place(self):
        path = os.path.join(TMP, "old", "catalog.db")
        os.makedirs(os.path.dirname(path))
        db = sqlite3.connect(path)
        db.executescript(cat.SCHEMA)   # the tables as they were, then drop the new columns by rebuilding them
        db.executescript("""
            DROP TABLE parts; CREATE TABLE parts (id TEXT PRIMARY KEY, name TEXT NOT NULL, size TEXT, make TEXT NOT NULL,
              recipe TEXT, labour REAL, other REAL, price_double REAL, price_single REAL, based_on TEXT, source TEXT NOT NULL,
              created_at REAL NOT NULL, updated_at REAL NOT NULL);
            INSERT INTO parts VALUES ('legacy', 'Old leg', NULL, 'bought', NULL, NULL, NULL, 100, 60, NULL, 'designer', 1, 1);
            INSERT INTO pieces (part, kind, w, d, h) VALUES ('legacy', 'midLeg', 5, 60, 72);
            INSERT INTO catalog_categories VALUES ('cat-aaaaaaaaaa', 'Office chairs', NULL, 0, 1, 1);
        """)
        db.commit()
        db.close()
        saved = cat.DB_PATH
        try:
            cat.DB_PATH = path
            cat.init()
            with cat.connect() as db:
                c = cat.catalog(db)
                legacy = next(p for p in c["parts"] if p["id"] == "legacy")
                self.assertEqual((legacy["status"], legacy["priceDouble"]), ("active", 100))
                self.assertTrue(legacy["info"].get("category"))
                self.assertEqual([r["name"] for r in cat.list_categories(db)], ["Office chairs"])
                self.assertTrue(cat.list_categories(db, "component"))
        finally:
            cat.DB_PATH = saved


if __name__ == "__main__":
    unittest.main()
