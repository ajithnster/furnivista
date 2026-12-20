"""Phase 6 (parametric workstations) in server/officein_catalog.py: product families (seeded once for the cost
sheet's B1, added, changed with a version check, archived and restored, their rules checked), a build's parameters,
component choices and configuration record kept with a product and checked, and a component's resizing and
finishable materials.

    python3 -m unittest tests.test_officein_parametric -v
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

TMP = tempfile.mkdtemp(prefix="parametric-test-")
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


BUILD = {"sides": "double", "seats": 4, "pedestal": True, "privacy": "glass", "wireTray": True, "flipbox": True, "namePlate": True}
RULES = {
    "sides": ["double"], "seats": {"double": [2, 4, 6]},
    "width": {"min": 1200, "max": 1800, "step": 100}, "depth": {"min": 600, "max": 800},
    "presets": [{"id": "std", "name": "1200 × 600", "width": 1200, "depth": 600}, {"id": "wide", "name": "1600 × 750", "width": 1600, "depth": 750}],
}


class ParametricTest(unittest.TestCase):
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

    def test_b1_family_seeded_once(self):
        _, c = call("GET", "/")
        b1 = [f for f in c["families"] if f["name"] == "B1 linear workstation"]
        self.assertEqual(len(b1), 1)
        self.assertEqual([p["id"] for p in b1[0]["rules"]["presets"]], ["1200x600", "1400x700", "1600x750"])
        cat.init()                                   # a restart does not add it again, nor bring back a renamed one
        _, c = call("GET", "/")
        self.assertEqual(len([f for f in c["families"] if f["name"] == "B1 linear workstation"]), 1)

    def test_family_add_change_archive(self):
        code, fam = call("POST", "/families", {"name": "Test bench", "description": "For tests", "rules": RULES})
        self.assertEqual(code, 200, fam)
        self.assertEqual(fam["version"], 1)
        self.assertEqual(fam["rules"]["width"], {"min": 1200, "max": 1800, "step": 100})
        self.assertEqual(call("POST", "/families", {"name": "test BENCH", "rules": {}})[0], 409)
        code, changed = call("PUT", f"/families/{fam['id']}", {"rules": {**RULES, "depth": {"min": 600, "max": 900}}, "version": 1})
        self.assertEqual(code, 200, changed)
        self.assertEqual(changed["version"], 2)
        # Edited from an old copy: refused, not overwritten.
        self.assertEqual(call("PUT", f"/families/{fam['id']}", {"name": "Other", "version": 1})[0], 409)
        code, archived = call("POST", f"/families/{fam['id']}/archive")
        self.assertEqual((code, archived["status"], archived["version"]), (200, "archived", 3))
        self.assertEqual(call("POST", f"/families/{fam['id']}/restore")[1]["status"], "active")
        self.assertEqual(call("PUT", "/families/fam-nothere", {"version": 1})[0], 404)

    def test_family_rules_checked(self):
        bad = [
            {"sides": ["triple"]},
            {"seats": {"double": [3]}},
            {"width": {"min": 1800, "max": 1200}},
            {"width": {"min": 100, "max": 1200}},
            {"width": {"min": 1200, "max": 1600}, "presets": [{"id": "x", "name": "Too wide", "width": 1800, "depth": 600}]},
            {"presets": [{"id": "x", "name": "A", "width": 1200, "depth": 600}, {"id": "x", "name": "B", "width": 1400, "depth": 600}]},
            {"components": {"top": "no-such-part"}},
            {"components": {"chair": "tabletop"}},
        ]
        for i, rules in enumerate(bad):
            code, out = call("POST", "/families", {"name": f"Bad {i}", "rules": rules})
            self.assertEqual(code, 400, (rules, out))
        code, ok = call("POST", "/families", {"name": "With components", "rules": {"components": {"top": "tabletop"}}})
        self.assertEqual((code, ok["rules"]["components"]), (200, {"top": "tabletop"}))

    def test_product_keeps_parameters_and_configuration(self):
        build = {**BUILD, "dims": {"seatW": 160, "seatD": 75, "height": 74, "screenH": 40, "pedestal": "left"},
                 "components": {"top": "tabletop"}, "config": {"id": "cfg-abc", "family": "fam-x", "familyVersion": 2, "preset": "wide", "use": "customer", "customer": "Acme"}}
        code, saved = call("POST", "/products", {"name": "Wide test", "build": build, "partColors": {}})
        self.assertEqual(code, 200, saved)
        _, c = call("GET", "/")
        got = next(p for p in c["products"] if p["id"] == saved["id"])["build"]
        for k in ("dims", "components", "config"):
            self.assertEqual(got[k], build[k])
        call("DELETE", f"/products/{saved['id']}")

    def test_product_parameters_checked(self):
        bad = [
            {"dims": {"seatW": 1600}},                       # cm, not mm
            {"dims": {"width": 160}},
            {"dims": {"pedestal": "middle"}},
            {"components": {"chair": "x"}},
            {"config": {"family": "x"}},                     # no id
            {"config": {"id": "c", "use": "public"}},
            {"config": {"id": "c", "familyVersion": "2"}},
        ]
        for extra in bad:
            code, out = call("POST", "/products", {"name": "Bad", "build": {**BUILD, **extra}, "partColors": {}})
            self.assertEqual(code, 400, (extra, out))

    def test_component_resizing_and_finishes(self):
        def updated():
            _, c = call("GET", "/")
            return next(p for p in c["parts"] if p["id"] == "tabletop")
        code, out = call("PUT", "/parts/tabletop", {"updatedAt": updated()["updatedAt"], "info": {
            "resize": "variants", "scaleRange": [0.8, 1.25], "finishSlots": [{"material": "Top", "group": "wood"}]}})
        self.assertEqual(code, 200, out)
        info = updated()["info"]
        self.assertEqual((info["resize"], info["scaleRange"], info["finishSlots"]), ("variants", [0.8, 1.25], [{"material": "Top", "group": "wood"}]))
        for bad in ({"resize": "stretchy"}, {"scaleRange": [1.2, 2]}, {"finishSlots": [{"material": "Top", "group": "paint"}]}):
            self.assertEqual(call("PUT", "/parts/tabletop", {"updatedAt": updated()["updatedAt"], "info": bad})[0], 400, bad)
        call("PUT", "/parts/tabletop", {"updatedAt": updated()["updatedAt"], "info": {}})


if __name__ == "__main__":
    unittest.main()
