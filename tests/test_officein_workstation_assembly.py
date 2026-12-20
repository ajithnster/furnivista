"""Phase 5 (workstation assembly) in server/officein_catalog.py: the pedestal as a component (its part row, once,
in Storage › Pedestals, still uncosted as a part), the assembly fields of a component (model sizing and turn,
connection, mounting, explicit compatibility), and new components added from the Parts Library (part, size and
description in one change).

    python3 -m unittest tests.test_officein_workstation_assembly -v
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

TMP = tempfile.mkdtemp(prefix="workstation-assembly-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


class AssemblyTest(unittest.TestCase):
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

    def catalog(self):
        return call("GET", "")[1]

    def part(self, pid):
        return next(p for p in self.catalog()["parts"] if p["id"] == pid)

    def cat_name(self, cid):
        return next(c["name"] for c in call("GET", "/categories?scope=component")[1] if c["id"] == cid)

    def edit(self, pid, info):
        return call("PUT", f"/parts/{pid}", {"updatedAt": self.part(pid)["updatedAt"], "info": info})

    def test_pedestal_is_a_storage_component_and_still_priced_as_its_own_product(self):
        c = self.catalog()
        ped = self.part("pedestal")
        self.assertEqual((ped["kind"], ped["priceDouble"], ped["priceSingle"], ped["status"]), ("uncosted", None, None, "active"))
        self.assertEqual((self.cat_name(ped["info"]["category"]), self.cat_name(ped["info"]["subcategory"])), ("Storage", "Pedestals"))
        self.assertEqual([p for p in c["pieces"] if p["kind"] == "pedestal"], [{"part": "pedestal", "kind": "pedestal", "w": 45, "d": 45, "h": 65}])
        # Once: starting again adds nothing, and a description written since is kept.
        self.assertEqual(self.edit("pedestal", {**ped["info"], "sku": "PED-2D"})[0], 200)
        cat.init()
        self.assertEqual(self.part("pedestal")["info"]["sku"], "PED-2D")
        self.assertEqual(sum(1 for p in self.catalog()["parts"] if p["id"] == "pedestal"), 1)

    def test_assembly_fields_are_checked_and_kept(self):
        info = self.part("glass350")["info"]
        code, out = self.edit("glass350", {**info, "modelFit": "stretch", "modelTurn": 90, "connection": "clamp", "mounting": "top-edge",
                                           "fitsWith": ["tabletop", "tabletop"]})
        self.assertEqual(code, 200, out)
        got = self.part("glass350")["info"]
        self.assertEqual((got["modelFit"], got["modelTurn"], got["connection"], got["mounting"], got["fitsWith"]),
                         ("stretch", 90, "clamp", "top-edge", ["tabletop"]))
        # Defaults are not stored: a fixed-size model at no turn.
        code, out = self.edit("glass350", {**info, "modelFit": "", "modelTurn": 0})
        self.assertEqual(code, 200, out)
        self.assertNotIn("modelTurn", self.part("glass350")["info"])
        for bad in ({"modelFit": "squash"}, {"modelTurn": 45}, {"connection": "glue"}, {"mounting": "ceiling"},
                    {"fitsWith": ["nope"]}, {"fitsWith": ["glass350"]}, {"fitsWith": "tabletop"}):
            code, out = self.edit("glass350", {**info, **bad})
            self.assertEqual(code, 400, (bad, out))

    def test_new_component_from_the_library(self):
        top = next(c["id"] for c in call("GET", "/categories?scope=component")[1] if c["name"] == "Work surfaces")
        code, out = call("POST", "/components", {"name": "Oak tabletop 1400", "kind": "top", "w": 140, "d": 70, "h": 2.5, "make": "bought",
                                                 "price": 5200, "info": {"sku": "OAK-1400", "manufacturer": "Acme", "category": top,
                                                                         "connection": "bolt", "mounting": "on-frame"}})
        self.assertEqual(code, 200, out)
        pid = out["added"]
        self.assertEqual(pid, "oak-tabletop-1400")
        p = self.part(pid)
        self.assertEqual((p["kind"], p["priceDouble"], p["priceSingle"], p["size"], p["source"]), ("bought", 5200, 5200, "1400 × 700 × 25", "library"))
        self.assertEqual((p["info"]["sku"], p["info"]["connection"]), ("OAK-1400", "bolt"))
        self.assertIn({"part": pid, "kind": "top", "w": 140, "d": 70, "h": 2.5}, out["pieces"])
        # Same name again: its own code. No category given: the kind's suggested one.
        code, out = call("POST", "/components", {"name": "Oak tabletop 1400", "kind": "top", "w": 140, "d": 70, "h": 2.5, "make": "uncosted"})
        self.assertEqual((code, out.get("added")), (200, "oak-tabletop-1400-2"))
        self.assertEqual(self.cat_name(self.part("oak-tabletop-1400-2")["info"]["subcategory"]), "Tabletops")
        # A taken SKU, a missing price, an unknown kind, a size out of range: nothing is added.
        before = len(self.catalog()["parts"])
        for body, want in ((dict(name="X", kind="top", w=1, d=1, h=1, make="uncosted", info={"sku": "oak-1400"}), 409),
                           (dict(name="X", kind="top", w=1, d=1, h=1, make="bought"), 400),
                           (dict(name="X", kind="chair", w=1, d=1, h=1, make="uncosted"), 400),
                           (dict(name="X", kind="top", w=0, d=1, h=1, make="uncosted"), 400),
                           (dict(name="X", kind="top", w=1, d=1, h=1, make="made"), 400)):
            code, out = call("POST", "/components", body)
            self.assertEqual(code, want, (body, out))
        self.assertEqual(len(self.catalog()["parts"]), before)

    def test_saved_designs_keep_component_identity(self):
        parts = [{"id": "p1", "kind": "top", "x": 0, "y": 30, "w": 120, "d": 60, "h": 2.5, "rot": 0,
                  "partId": "tabletop", "partVersion": 2, "sku": "WS-TOP", "slot": "top:f:0"}]
        build = {"sides": "single", "seats": 1, "privacy": "glass", "pedestal": False, "wireTray": False, "flipbox": False,
                 "namePlate": False, "parts": parts}
        code, out = call("POST", "/products", {"name": "Assembly keeps identity", "build": build, "partColors": {}})
        self.assertEqual(code, 200, out)
        saved = next(p for p in self.catalog()["products"] if p["build"]["name"] == "Assembly keeps identity")
        self.assertEqual(saved["build"]["parts"], parts)


class UpgradeTest(unittest.TestCase):
    def test_phase4_database_gets_the_pedestal_component(self):
        path = os.path.join(TMP, "p4", "catalog.db")
        os.makedirs(os.path.dirname(path))
        saved = cat.DB_PATH
        try:
            cat.DB_PATH = path
            cat.init()
            with cat.connect() as db:   # as a Phase 4 database was: no pedestal row, no record of adding it
                db.execute("DELETE FROM parts WHERE id = 'pedestal'")
                db.execute("DELETE FROM changes WHERE entity = 'pedestal-component'")
            cat.init()
            with cat.connect() as db:
                rows = db.execute("SELECT make, source FROM parts WHERE id = 'pedestal'").fetchall()
                self.assertEqual([tuple(r) for r in rows], [("uncosted", "component-seed")])
        finally:
            cat.DB_PATH = saved

    def test_empty_database_is_left_empty(self):
        path = os.path.join(TMP, "empty", "catalog.db")
        saved, seed = cat.DB_PATH, cat.SEED_FILE
        try:
            cat.DB_PATH, cat.SEED_FILE = path, os.path.join(TMP, "no-seed.json")
            cat.init()
            with cat.connect() as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM parts").fetchone()[0], 0)
        finally:
            cat.DB_PATH, cat.SEED_FILE = saved, seed


if __name__ == "__main__":
    unittest.main()
