"""The furniture catalogue in server/officein_catalog.py: products, their SKUs and variants, categories,
archiving, and deletion only while no saved plan uses a product.

    python3 -m unittest tests.test_officein_furniture_catalogue -v
"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp(prefix="furniture-catalogue-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""


def call(method, path, body=None, raw=None):
    data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


class FurnitureCatalogueTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        cat.DB_PATH = os.environ["CATALOG_DB"]
        cat.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        code, cats = call("GET", "/categories")
        cls.chairs = next(c["id"] for c in cats if c["name"] == "Office chairs")
        cls.storage = next(c["id"] for c in cats if c["name"] == "Storage cabinets")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def product(self, **over):
        item = {"name": "Task chair", "sku": "TC-100", "category": self.chairs, "unit": "cm", "width": 65, "depth": 60, "height": 110}
        item.update(over)
        return item

    def test_default_categories_once(self):
        code, cats = call("GET", "/categories")
        self.assertEqual(code, 200)
        names = [c["name"] for c in cats]
        self.assertTrue(all(names.count(n) == 1 for n in cat.DEFAULT_CATEGORIES))
        cat.init()  # starting again does not add them twice
        self.assertEqual(len(call("GET", "/categories")[1]), len(cats))

    def test_add_edit_and_duplicate_sku(self):
        code, a = call("POST", "/items", {"item": self.product(sku="DUP-1", brand="Acme", material="Mesh")})
        self.assertEqual(code, 200, a)
        self.assertEqual((a["status"], a["brand"], a["material"], a["variants"], a["symbol"]), ("active", "Acme", "Mesh", [], None))
        code, s = call("POST", "/items", {"item": self.product(sku="SYM-1", symbol="office_chair")})
        self.assertEqual((code, s["symbol"]), (200, "office_chair"))
        code, err = call("POST", "/items", {"item": self.product(name="Other", sku="dup-1")})
        self.assertEqual(code, 409)
        self.assertIn("DUP-1".lower(), err["error"].lower())
        # A variant may not take another product's SKU either.
        code, err = call("POST", "/items", {"item": self.product(name="Other", sku="DUP-2", variants=[{"name": "Red", "sku": "DUP-1"}])})
        self.assertEqual(code, 409)
        # Editing keeps the product's own SKU; a stale version is refused.
        code, b = call("PUT", f"/items/{a['id']}", {"item": self.product(sku="DUP-1", name="Task chair 2"), "updatedAt": a["updatedAt"]})
        self.assertEqual((code, b["name"]), (200, "Task chair 2"))
        code, err = call("PUT", f"/items/{a['id']}", {"item": self.product(sku="DUP-1"), "updatedAt": a["updatedAt"]})
        self.assertEqual(code, 409)
        self.assertIn("changed elsewhere", err["error"])

    def test_validation_messages(self):
        for over, words in ((dict(name=""), "product name"), (dict(sku="!!"), "SKU"), (dict(category="cat-0000000000"), "category"),
                            (dict(width=0), "Width"), (dict(height=None), "Height"), (dict(unit="ft"), "unit"),
                            (dict(model={"hash": "0" * 64, "filename": "x.glb", "bytes": 100}), "uploaded"),
                            (dict(model={"hash": "0" * 64, "filename": "x.obj", "bytes": 100}), "GLB"),
                            (dict(variants=[{"name": "A", "sku": "val-1"}]), "own SKU"), (dict(symbol="no spaces!"), "plan symbol")):
            code, err = call("POST", "/items", {"item": self.product(**{"sku": "VAL-1", **over})})
            self.assertEqual(code, 400, (over, err))
            self.assertIn(words.lower(), err["error"].lower(), over)

    def test_prices_swatch_and_shop_link(self):
        code, a = call("POST", "/items", {"item": self.product(sku="PR-1", swatch="#838383", price=19399, listPrice=22000, currency="INR",
                                                                url="https://shop.example.com/product/pr-1",
                                                                variants=[{"name": "Grey", "sku": "PR-1-G", "swatch": "#838383", "price": 19399, "listPrice": 23000}])})
        self.assertEqual(code, 200, a)
        self.assertEqual(a["swatch"], "#838383")
        self.assertEqual((a["price"], a["listPrice"], a["currency"], a["url"]), (19399, 22000, "INR", "https://shop.example.com/product/pr-1"))
        self.assertEqual((a["variants"][0]["swatch"], a["variants"][0]["price"], a["variants"][0]["listPrice"]), ("#838383", 19399, 23000))
        # Older products, without any of these, read as empty.
        code, b = call("POST", "/items", {"item": self.product(sku="PR-2")})
        self.assertEqual((b["price"], b["listPrice"], b["currency"], b["url"]), (None, None, None, None))
        for over, words in ((dict(price=100), "currency"), (dict(price=-1, currency="INR"), "price"),
                            (dict(price=200, listPrice=100, currency="INR"), "list price must not be below"),
                            (dict(currency="rupees"), "three-letter"), (dict(swatch="red"), "swatch"), (dict(url="javascript:alert(1)"), "shop link"),
                            (dict(currency="INR", variants=[{"name": "A", "sku": "PR-3-A", "price": 5, "listPrice": 1}]), "Variant 1: the list price"),
                            (dict(variants=[{"name": "A", "sku": "PR-3-A", "swatch": "grey"}]), "swatch"),
                            (dict(variants=[{"name": "A", "sku": "PR-3-A", "price": 5}]), "currency")):
            code, err = call("POST", "/items", {"item": self.product(sku="PR-3", **over)})
            self.assertEqual(code, 400, over)
            self.assertIn(words, err["error"])

    def test_variants_and_assets(self):
        code, up = call("POST", "/projects/assets", raw=b"Z2xURg==")
        self.assertEqual(code, 200)
        model = {"hash": up["hash"], "filename": "chair.glb", "bytes": 1000, "width": 65, "depth": 60, "height": 110}
        variants = [{"name": "Black mesh", "sku": "VAR-1-BLK", "colour": "Black"}, {"name": "Wide", "sku": "VAR-1-W", "width": 80, "model": model}]
        code, a = call("POST", "/items", {"item": self.product(sku="VAR-1", model=model, image=up["hash"], variants=variants)})
        self.assertEqual(code, 200, a)
        self.assertEqual([v["sku"] for v in a["variants"]], ["VAR-1-BLK", "VAR-1-W"])
        self.assertTrue(all(v["id"].startswith("v-") for v in a["variants"]))
        # Ids are kept on edit, so plans placed with a variant still name it.
        code, b = call("PUT", f"/items/{a['id']}", {"item": {**self.product(sku="VAR-1", model=model), "variants": a["variants"]}, "updatedAt": a["updatedAt"]})
        self.assertEqual([v["id"] for v in b["variants"]], [v["id"] for v in a["variants"]])

    def test_archive_and_safe_delete(self):
        code, a = call("POST", "/items", {"item": self.product(sku="DEL-1")})
        code, b = call("POST", f"/items/{a['id']}/archive")
        self.assertEqual((code, b["status"]), (200, "archived"))
        self.assertEqual(call("POST", f"/items/{a['id']}/restore")[1]["status"], "active")
        # A plan that names the product keeps it from being deleted.
        plan = {"id": "plan-del-1", "name": "P", "customModels": [{"id": "m", "catalogProduct": {"id": a["id"], "sku": "DEL-1"}}]}
        self.assertEqual(call("PUT", "/projects/plan-del-1", {"rev": None, "project": plan})[0], 200)
        code, err = call("DELETE", f"/items/{a['id']}")
        self.assertEqual(code, 409)
        self.assertIn("Archive it instead", err["error"])
        code, c = call("POST", "/items", {"item": self.product(sku="DEL-2")})
        self.assertEqual(call("DELETE", f"/items/{c['id']}")[0], 200)
        self.assertNotIn(c["id"], [i["id"] for i in call("GET", "/items")[1]["items"]])
        # Its SKU is free again.
        self.assertEqual(call("POST", "/items", {"item": self.product(sku="DEL-2")})[0], 200)

    def test_categories(self):
        code, cats = call("POST", "/categories", {"name": "Mesh chairs", "parent": self.chairs})
        self.assertEqual(code, 200)
        sub = next(c for c in cats if c["name"] == "Mesh chairs")
        self.assertEqual(call("POST", "/categories", {"name": "mesh chairs", "parent": self.chairs})[0], 409)
        code, a = call("POST", "/items", {"item": self.product(sku="CAT-1", subcategory=sub["id"])})
        self.assertEqual(code, 200, a)
        code, err = call("POST", "/items", {"item": self.product(sku="CAT-2", category=self.storage, subcategory=sub["id"])})
        self.assertEqual(code, 400)
        self.assertEqual(call("DELETE", f"/categories/{sub['id']}")[0], 409)
        self.assertEqual(call("DELETE", f"/categories/{self.chairs}")[0], 409)
        code, cats = call("PUT", f"/categories/{sub['id']}", {"name": "Mesh task chairs"})
        self.assertIn("Mesh task chairs", [c["name"] for c in cats])
        code, cats = call("POST", "/categories", {"name": "Spare"})
        spare = next(c for c in cats if c["name"] == "Spare")
        code, cats = call("DELETE", f"/categories/{spare['id']}")
        self.assertEqual(code, 200)
        self.assertNotIn("Spare", [c["name"] for c in cats])


if __name__ == "__main__":
    unittest.main()
