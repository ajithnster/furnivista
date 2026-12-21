"""SKU readiness (Phase 8 Step 2B.1) in server/officein_catalog.py: internal SKUs set in bulk (all or nothing, unique,
recorded with the component as it was), Rockworth's official SKU and the manufacturer's SKU kept apart from the internal
one, dimension status, and the revision handling the component identity review relies on (a draft is submitted, kept
unchanged and not approved; the review becomes the next revision, a draft; an archived product is not saved).

    python3 -m unittest tests.test_officein_sku_readiness -v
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

TMP = tempfile.mkdtemp(prefix="sku-readiness-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db0", "catalog.db"), WRITES_PER_IP_HOUR="100000")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "server"))
import officein_catalog as cat  # noqa: E402

FIX = json.load(open(os.path.join(HERE, "fixtures", "p82b-boms.json"), encoding="utf-8"))
BASE = ""


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json", "X-Remote-User": "admin"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def ok(method, path, body=None):
    code, out = call(method, path, body)
    assert code == 200, (code, out)
    return out


class SkuReadinessTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        cat.DB_PATH = os.path.join(tempfile.mkdtemp(dir=TMP), "catalog.db")
        cat.init()

    def part(self, pid):
        return next(p for p in ok("GET", "")["parts"] if p["id"] == pid)

    def edit(self, pid, **info):
        old = self.part(pid)
        return call("PUT", f"/parts/{pid}", {"updatedAt": old["updatedAt"], "info": {**old.get("info", {}), **info}})

    def table(self, sql):
        db = sqlite3.connect(cat.DB_PATH)
        try:
            return db.execute(sql).fetchall()
        finally:
            db.close()

    # ---- SKUs in bulk ----

    def test_bulk_internal_skus_are_recorded_and_idempotent(self):
        before = {p["id"]: p for p in ok("GET", "")["parts"]}
        changes = self.table("SELECT COUNT(*) FROM changes")[0][0]
        out = ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-1200", "wireTrayDouble": "OI-WT-D-1200"}})
        self.assertEqual(sorted(c["component"] for c in out["changed"]), ["tabletop", "wireTrayDouble"])
        self.assertEqual(self.part("tabletop")["info"]["sku"], "OI-TT-1200")
        # Only the SKU changed: name, costs, sizes and the rest of the description stay.
        after = self.part("tabletop")
        self.assertEqual({k: v for k, v in after.items() if k not in ("info", "updatedAt")},
                         {k: v for k, v in before["tabletop"].items() if k not in ("info", "updatedAt")})
        self.assertEqual({k: v for k, v in after["info"].items() if k != "sku"}, {k: v for k, v in before["tabletop"].get("info", {}).items() if k != "sku"})
        # Each change is recorded with the component as it was.
        rows = self.table("SELECT entity_id, before, after FROM changes ORDER BY id")[changes:]
        self.assertEqual(sorted(r[0] for r in rows), ["tabletop", "wireTrayDouble"])
        self.assertNotIn("OI-TT-1200", next(r[1] for r in rows if r[0] == "tabletop"))
        again = ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-1200", "wireTrayDouble": "OI-WT-D-1200"}})
        self.assertEqual((again["changed"], sorted(again["unchanged"])), ([], ["tabletop", "wireTrayDouble"]))

    def test_dry_run_changes_nothing(self):
        out = ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-1200"}, "dryRun": True})
        self.assertEqual((out["dryRun"], len(out["changed"])), (True, 1))
        self.assertNotIn("sku", self.part("tabletop").get("info", {}))

    def test_all_or_nothing_and_unique(self):
        # A code given twice in one batch, a code another component has, an unknown component: nothing is set.
        self.assertEqual(call("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-X", "pedestal": "oi-x"}})[0], 409)
        self.assertEqual(call("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-Y", "nothing-here": "OI-Z"}})[0], 404)
        self.assertNotIn("sku", self.part("tabletop").get("info", {}))
        ok("POST", "/parts/skus", {"field": "sku", "map": {"pedestal": "OI-PED"}})
        code, out = call("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT", "namePlate": "OI-PED"}})
        self.assertEqual(code, 409, out)
        self.assertNotIn("sku", self.part("tabletop").get("info", {}))

    def test_an_existing_code_is_kept_unless_replaced(self):
        ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-1"}})
        self.assertEqual(call("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-2"}})[0], 409)
        self.assertEqual(self.part("tabletop")["info"]["sku"], "OI-TT-1")
        out = ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT-2"}, "replace": True})
        self.assertEqual(out["changed"], [{"component": "tabletop", "from": "OI-TT-1", "to": "OI-TT-2"}])

    def test_official_and_manufacturer_skus_are_kept_apart(self):
        ok("POST", "/parts/skus", {"field": "sku", "map": {"tabletop": "OI-TT"}})
        ok("POST", "/parts/skus", {"field": "officialSku", "map": {"tabletop": "RW-TT-01"}})
        info = self.part("tabletop")["info"]
        self.assertEqual((info["sku"], info["officialSku"]), ("OI-TT", "RW-TT-01"))
        # Unique across internal and official codes: one code names one component.
        self.assertEqual(call("POST", "/parts/skus", {"field": "officialSku", "map": {"pedestal": "OI-TT"}})[0], 409)
        self.assertEqual(call("POST", "/parts/skus", {"field": "sku", "map": {"pedestal": "rw-tt-01"}})[0], 409)
        self.assertEqual(self.edit("pedestal", officialSku="RW-TT-01")[0], 409)
        # A manufacturer's code is theirs: two components may be bought under the same one.
        ok("POST", "/parts/skus", {"field": "manufacturerSku", "map": {"tabletop": "SUP 1200/25", "pedestal": "SUP 1200/25"}})
        self.assertEqual(self.part("pedestal")["info"]["manufacturerSku"], "SUP 1200/25")
        self.assertEqual(call("POST", "/parts/skus", {"field": "price", "map": {"tabletop": "1"}})[0], 400)

    def test_dimension_status_and_note(self):
        self.assertEqual(self.edit("glass300", dimensionStatus="pending", dimensionNote="Sheet 1050 vs layout 1200.")[0], 200)
        info = self.part("glass300")["info"]
        self.assertEqual((info["dimensionStatus"], info["dimensionNote"]), ("pending", "Sheet 1050 vs layout 1200."))
        self.assertEqual(self.edit("glass300", dimensionStatus="approximately")[0], 400)
        self.assertEqual(self.edit("glass300", dimensionNote="x" * 501)[0], 400)
        self.assertEqual(self.edit("glass300", manufacturerSku="x" * 61)[0], 400)

    # ---- Revisions for the identity review ----

    def product(self, use="standard"):
        build = json.loads(json.dumps(FIX["four"]["build"]))
        build["config"]["use"] = use
        if use == "customer":
            build["config"]["customer"] = "Acme"
        return ok("POST", "/products", {"name": build["name"], "build": build, "partColors": {}})

    def test_review_keeps_the_revision_as_it_was_and_does_not_approve(self):
        prod = self.product(use="customer")
        original = json.loads(json.dumps(prod["build"]))
        sub = ok("POST", f"/products/{prod['id']}/status", {"status": "submitted", "by": "reviewer", "note": "kept before review"})
        self.assertEqual(sub["status"], "submitted")
        reviewed = json.loads(json.dumps(original))
        reviewed["config"]["reviewed"] = True       # the fixture has no laid-out parts: mark the review in its config
        nxt = ok("POST", "/products", {"id": prod["id"], "name": prod["build"]["name"], "build": reviewed, "partColors": {}, "newRevision": True})
        self.assertEqual((nxt["id"], nxt["status"], nxt["revision"]), (prod["id"], "draft", 2))
        self.assertEqual(nxt["build"]["config"].get("use"), "customer")
        rows = self.table(f"SELECT revision, status, decided_at, build FROM product_revisions WHERE product = '{prod['id']}'")
        self.assertEqual([(r[0], r[1], r[2]) for r in rows], [(1, "submitted", None)])     # kept, never approved
        drop = lambda b: {k: v for k, v in b.items() if k != "name"}
        self.assertEqual(drop(json.loads(rows[0][3])), drop(original))
        self.assertNotEqual(drop(json.loads(rows[0][3])), drop(nxt["build"]))
        self.assertEqual(self.table("SELECT COUNT(*) FROM boms")[0][0], 0)                    # no BOM generated

    def test_an_archived_product_is_not_saved(self):
        prod = self.product()
        ok("POST", f"/products/{prod['id']}/status", {"status": "archived", "by": "reviewer"})
        code, _ = call("POST", "/products", {"id": prod["id"], "name": prod["build"]["name"], "build": prod["build"], "partColors": {}, "newRevision": True})
        self.assertNotEqual(code, 200)
        self.assertEqual(self.table(f"SELECT status, revision FROM products WHERE id = '{prod['id']}'"), [("archived", 1)])


if __name__ == "__main__":
    unittest.main()
