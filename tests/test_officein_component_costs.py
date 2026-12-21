"""Component costs (Phase 8 Step 2A) in server/officein_catalog.py: effective-dated, append-only cost records kept apart
from the designer's part prices, the supplier unit price, products and quotes; their validation; filters; permission;
and an older catalogue database gaining the table without any existing record changing.

    python3 -m unittest tests.test_officein_component_costs -v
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

TMP = tempfile.mkdtemp(prefix="component-costs-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""


def call(method, path, body=None, user=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "application/json", **({"X-Remote-User": user} if user else {})}
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def est(**kw):
    """An estimated fixed cost per piece in INR, effective today, changed as given."""
    return {"classification": "purchased", "basis": "fixed", "status": "estimated", "amount": 2530.44, "currency": "INR",
            "unit": "pcs", "effectiveFrom": cat.cost_today(), **kw}


class ComponentCostsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        cat.DB_PATH = os.environ["CATALOG_DB"]
        cat.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.catalog_before = call("GET", "")[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def costs(self, pid, at=None):
        code, out = call("GET", f"/parts/{pid}/costs" + (f"?at={at}" if at else ""))
        self.assertEqual(code, 200, out)
        return out

    def post(self, pid, body, user=None, code=200):
        got, out = call("POST", f"/parts/{pid}/costs", body, user)
        self.assertEqual(got, code, out)
        return out

    def refused(self, pid, body, words):
        got, out = call("POST", f"/parts/{pid}/costs", body)
        self.assertEqual(got, 400, out)
        self.assertIn(words.lower(), out["error"].lower())

    def summary(self, pid):
        return next(c for c in call("GET", "/costs")[1]["components"] if c["part"] == pid)

    def piece(self, pid):
        p = next(p for p in call("GET", "")[1]["pieces"] if p["part"] == pid)
        return {k: p[k] for k in ("kind", "w", "d", "h")}

    # ---- existing data ----
    def test_existing_components_start_pending_and_unclassified(self):
        out = call("GET", "/costs")[1]
        parts = {p["id"] for p in self.catalog_before["parts"]}
        listed = {c["part"]: c for c in out["components"]}
        self.assertTrue(parts <= set(listed))
        untouched = [listed[p] for p in parts if not self.costs(p)["history"]]
        self.assertTrue(untouched)
        for c in untouched:
            self.assertEqual((c["costStatus"], c["classification"], c["current"], c["incomplete"]), ("pending", None, None, True))

    def test_catalogue_designer_prices_and_unit_price_unchanged(self):
        self.post("flipbox", est())
        after = call("GET", "")[1]
        self.assertEqual(json.dumps(after["parts"], sort_keys=True), json.dumps(self.catalog_before["parts"], sort_keys=True))
        self.assertEqual(after["pieces"], self.catalog_before["pieces"])
        self.assertNotIn("classification", json.dumps(after))   # costs are never in the catalogue the designer, quotes and BOMs read

    # ---- creating and updating ----
    def test_new_component_with_its_first_cost(self):
        code, out = call("POST", "/components", {"name": "Cost test grommet", "kind": "flipbox", "w": 8, "d": 8, "h": 2, "make": "bought",
                                                 "price": 120, "cost": est(amount=96.5, supplier="Acme", supplierSku="AC-1")})
        self.assertEqual(code, 200, out)
        pid = out["added"]
        c = self.costs(pid)
        self.assertEqual(len(c["history"]), 1)
        cur = c["current"][0]
        self.assertEqual((cur["amount"], cur["currency"], cur["status"], cur["supplier"], cur["supplierSku"]), (96.5, "INR", "estimated", "Acme", "AC-1"))
        part = next(p for p in call("GET", "")[1]["parts"] if p["id"] == pid)
        self.assertEqual(part["priceDouble"], 120)   # the designer price is its own thing
        # A refused cost refuses the component too.
        before = len(call("GET", "")[1]["parts"])
        code, out = call("POST", "/components", {"name": "Cost test bad", "kind": "flipbox", "w": 8, "d": 8, "h": 2, "make": "uncosted",
                                                 "cost": est(amount=-1)})
        self.assertEqual(code, 400, out)
        self.assertEqual(len(call("GET", "")[1]["parts"]), before)

    def test_update_keeps_history_with_previous_values(self):
        first = self.post("glassHolder", est(amount=40))["current"][0]
        out = self.post("glassHolder", est(amount=42, status="verified", verifiedAt=cat.cost_today(), verifiedBy="Ravi",
                                           reason="Supplier invoice 4471", replaces=first["id"]))
        cur = out["current"][0]
        self.assertEqual((cur["amount"], cur["status"], cur["verifiedBy"], cur["reason"]), (42, "verified", "Ravi", "Supplier invoice 4471"))
        self.assertEqual(cur["previous"], {"amount": 40, "currency": "INR", "status": "estimated"})
        self.assertEqual([h["amount"] for h in out["history"]], [42, 40])
        # A change based on an older record is refused rather than lost.
        got, err = call("POST", "/parts/glassHolder/costs", est(amount=43, replaces=first["id"]))
        self.assertEqual(got, 409, err)
        # Logged in the change log too.
        logged = [c for c in call("GET", "/changes")[1] if c.get("action") == "cost" and "glassHolder" in json.dumps(c)]
        self.assertEqual(len(logged), 2)

    def test_records_are_never_changed_or_deleted(self):
        self.post("tieBar", est(amount=15))
        db = sqlite3.connect(cat.DB_PATH)
        with self.assertRaises(sqlite3.DatabaseError):
            db.execute("UPDATE component_costs SET amount = 1 WHERE part = 'tieBar'")
        with self.assertRaises(sqlite3.DatabaseError):
            db.execute("DELETE FROM component_costs WHERE part = 'tieBar'")
        db.close()
        self.assertEqual(self.costs("tieBar")["current"][0]["amount"], 15)

    # ---- validation ----
    def test_amount_rules(self):
        self.refused("hardware", est(amount=-5), "negative")
        self.refused("hardware", est(amount=None), "needs its amount")
        self.refused("hardware", est(status="pending"), "no amount")
        self.refused("hardware", est(status="pending", amount=0), "not zero")
        self.refused("hardware", est(amount=0), "zero needs a note")
        # The hardware kit is counted per set in a bill of materials (Step 2B: the server now knows it), so per set.
        self.refused("hardware", est(amount=12), "costed per pcs: give how many pcs make one set")
        out = self.post("hardware", est(amount=0, unit="set", notes="Supplied free with the frame by the supplier."))
        self.assertEqual(out["current"][0]["amount"], 0)
        # Pending is recorded without an amount and stays distinguishable from zero.
        out = self.post("hardware", {"classification": "purchased", "status": "pending", "effectiveFrom": cat.cost_today()})
        self.assertIsNone(out["current"][0]["amount"])
        self.assertEqual(self.summary("hardware")["costStatus"], "pending")

    def test_currency_and_unit_rules(self):
        self.refused("grommetCap", est(currency=None), "currency")
        self.refused("grommetCap", est(currency="XYZ"), "currency")
        self.refused("grommetCap", est(unit="box"), "unit")
        self.refused("grommetCap", est(basis=None), "basis")
        self.refused("grommetCap", est(basis="formula"), "basis")
        self.refused("grommetCap", est(classification="bought"), "procured")
        self.refused("grommetCap", est(status="approved"), "status")
        # Costed per sqm while a BOM counts pieces: only with the conversion.
        self.refused("grommetCap", est(unit="sqm"), "how many sqm make one pcs")
        out = self.post("grommetCap", est(unit="sqm", perBomUnit=0.12, currency="inr"))
        cur = out["current"][0]
        self.assertEqual((cur["unit"], cur["perBomUnit"], cur["currency"]), ("sqm", 0.12, "INR"))
        # A currency change is explicit.
        self.refused("grommetCap", est(currency="USD", amount=3), "currency changes from INR to USD")
        out = self.post("grommetCap", est(currency="USD", amount=3, currencyChange=True))
        self.assertEqual(out["current"][0]["previous"]["currency"], "INR")
        self.assertEqual(out["current"][0]["currency"], "USD")

    def test_status_and_classification_rules(self):
        self.refused("namePlate", est(classification="non_costed"), "not applicable")
        self.refused("namePlate", {"classification": "purchased", "status": "not_applicable", "effectiveFrom": cat.cost_today()}, "use pending")
        self.refused("namePlate", {"classification": "non_costed", "status": "not_applicable", "amount": 5, "effectiveFrom": cat.cost_today()}, "no amount")
        out = self.post("namePlate", {"classification": "non_costed", "status": "not_applicable", "notes": "Printed in-house, visual only.",
                                      "effectiveFrom": cat.cost_today()})
        self.assertEqual((out["summary"]["costStatus"], out["summary"]["incomplete"], out["current"][0]["amount"]), ("not_applicable", False, None))
        # Verified: a date (not in the future) and who verified it.
        self.refused("mastCover", est(status="verified"), "verification date")
        self.refused("mastCover", est(status="verified", verifiedAt="2999-01-01"), "between 2000 and 2100")
        self.refused("mastCover", est(status="verified", verifiedAt="2099-01-01"), "future")
        self.refused("mastCover", est(status="verified", verifiedAt=cat.cost_today()), "who verified")
        self.refused("mastCover", est(verifiedAt=cat.cost_today()), "only a verified cost")
        # The login name, when there is one, is who verified it (not what the form says).
        out = self.post("mastCover", est(status="verified", verifiedAt=cat.cost_today(), verifiedBy="Someone else"), user="admin")
        self.assertEqual((out["current"][0]["verifiedBy"], out["current"][0]["changedBy"]), ("admin", "admin"))
        self.assertEqual(out["summary"]["costStatus"], "verified")
        self.assertFalse(out["summary"]["incomplete"])

    def test_effective_dates(self):
        self.refused("endClamp", est(effectiveFrom="21/12/2026"), "yyyy-mm-dd")
        self.refused("endClamp", est(effectiveFrom="2026-02-30"), "yyyy-mm-dd")
        self.refused("endClamp", est(effectiveFrom="2026-01-10", effectiveUntil="2026-01-01"), "before the effective date")
        self.post("endClamp", est(amount=10, effectiveFrom="2025-01-01"))
        self.post("endClamp", est(amount=12, effectiveFrom="2026-01-01"))
        self.refused("endClamp", est(amount=11, effectiveFrom="2025-06-01"), "already recorded from 2026-01-01")
        self.post("endClamp", est(amount=14, effectiveFrom="2099-01-01"))
        c = self.costs("endClamp")
        self.assertEqual(c["current"][0]["amount"], 12)                 # today
        self.assertEqual([s["amount"] for s in c["scheduled"]], [14])   # later
        self.assertEqual(self.costs("endClamp", at="2025-03-01")["current"][0]["amount"], 10)   # what applied then
        self.assertEqual(self.costs("endClamp", at="2024-12-31")["current"], [])                # nothing yet: pending
        self.assertEqual(self.costs("endClamp", at="2099-02-01")["current"][0]["amount"], 14)
        # An expired cost no longer applies (pending again).
        self.post("scallopCut", est(amount=9, effectiveFrom="2025-01-01", effectiveUntil="2025-12-31"))
        self.assertEqual(self.costs("scallopCut")["current"], [])
        self.assertEqual(self.summary("scallopCut")["costStatus"], "pending")
        self.assertEqual(self.costs("scallopCut", at="2025-06-01")["current"][0]["amount"], 9)
        got, err = call("GET", "/parts/scallopCut/costs?at=yesterday")
        self.assertEqual(got, 400, err)

    def test_size_based_costs(self):
        size = self.piece("glass300")
        self.refused("glass300", est(basis="size"), "choose the size")
        self.refused("glass300", est(basis="size", size={**size, "w": size["w"] + 1}), "predefined sizes")
        self.refused("glass300", est(size=size), "only a size-based cost")
        out = self.post("glass300", est(basis="size", size=size, amount=1200))
        self.assertEqual(out["current"][0]["size"], size)
        self.assertEqual(out["summary"]["costStatus"], "estimated")
        # A second predefined size without a cost makes the component's cost incomplete (pending).
        code, _ = call("POST", "/parts/glass300/pieces", {"kind": size["kind"], "w": 90, "d": size["d"], "h": size["h"]})
        self.assertEqual(code, 200)
        self.assertEqual(self.summary("glass300")["costStatus"], "pending")
        out = self.post("glass300", est(basis="size", size={**size, "w": 90}, amount=950))
        self.assertEqual(len(out["current"]), 2)
        self.assertEqual(out["summary"]["costStatus"], "estimated")

    def test_costs_at_for_costing_code(self):
        self.post("accRail", est(amount=55))
        with cat.connect() as db:
            got = cat.costs_at(db, parts={"accRail", "woodSupport"})
        self.assertEqual(got["accRail"][""]["amount"], 55)
        self.assertNotIn("woodSupport", got)   # no cost: absent (pending), never 0

    # ---- reading ----
    def test_filters(self):
        self.post("midLegSingle", est(classification="manufactured", amount=800))
        self.post("endModesty", {"classification": "custom", "status": "pending", "effectiveFrom": cat.cost_today()})
        f = lambda q: {c["part"] for c in call("GET", "/costs?" + q)[1]["components"]}
        self.assertIn("midLegSingle", f("classification=manufactured"))
        self.assertNotIn("midLegSingle", f("classification=purchased"))
        self.assertIn("endModesty", f("classification=custom"))
        self.assertIn("endModesty", f("status=pending"))
        self.assertIn("tabletop", f("classification=unclassified"))
        self.assertIn("midLegSingle", f("status=estimated"))
        self.assertIn("midLegSingle", f("incomplete=1"))   # estimated is not yet verified
        self.assertIn("tabletop", f("incomplete=1"))
        for q in ("classification=bought", "status=zero"):
            self.assertEqual(call("GET", "/costs?" + q)[0], 400)
        self.assertEqual(call("GET", "/parts/no-such-part/costs")[0], 404)
        self.assertEqual(call("POST", "/parts/no-such-part/costs", est())[0], 404)

    def test_permission(self):
        cat.COST_EDITORS = {"admin"}
        try:
            got, err = call("POST", "/parts/woodSupport/costs", est())
            self.assertEqual(got, 403, err)
            got, err = call("POST", "/parts/woodSupport/costs", est(), user="visitor")
            self.assertEqual(got, 403, err)
            got, err = call("POST", "/components", {"name": "Cost test perm", "kind": "flipbox", "w": 8, "d": 8, "h": 2, "make": "uncosted", "cost": est()}, user="visitor")
            self.assertEqual(got, 403, err)
            self.assertEqual(self.costs("woodSupport")["history"], [])
            self.assertEqual(self.post("woodSupport", est(), user="admin")["current"][0]["changedBy"], "admin")
            self.assertEqual(call("GET", "/costs")[0], 200)   # reading follows the login, as every other page does
        finally:
            cat.COST_EDITORS = set()

    # ---- an older database ----
    def test_older_database_gains_the_table_and_nothing_else_changes(self):
        path = os.path.join(TMP, "old", "catalog.db")
        old_path = cat.DB_PATH
        try:
            cat.DB_PATH = path
            cat.init()
            db = sqlite3.connect(path)
            for t in ("component_costs_kept", "component_costs_not_deleted"):
                db.execute(f"DROP TRIGGER {t}")
            db.execute("DROP INDEX component_costs_part")
            db.execute("DROP TABLE component_costs")   # a catalogue from before Step 2A
            db.commit()
            dump = lambda: {t: db.execute(f"SELECT * FROM {t} ORDER BY rowid").fetchall()
                            for t in ("parts", "pieces", "products", "families", "product_revisions", "boms", "quotes", "catalog_items")}
            before = dump()
            cat.init()
            self.assertEqual(dump(), before)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM component_costs").fetchone()[0], 0)
            # Rollback (docs/PHASE8-STEP2A-COSTING.md): dropping the table leaves the catalogue as it was.
            for t in ("component_costs_kept", "component_costs_not_deleted"):
                db.execute(f"DROP TRIGGER {t}")
            db.execute("DROP TABLE component_costs")
            db.commit()
            self.assertEqual(dump(), before)
            db.close()
        finally:
            cat.DB_PATH = old_path


if __name__ == "__main__":
    unittest.main()
