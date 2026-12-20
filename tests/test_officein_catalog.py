"""The Workplace plan's parts and products database (server/officein_catalog.py).

    python3 -m unittest discover -s tests -v

Runs the real HTTP handler on a free local port with a temporary database seeded from the real seed.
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

TMP = tempfile.mkdtemp(prefix="catalog-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="1000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


STRETCHED = {
    "part": {"id": "tabletop-1500x600", "name": "Tabletop, 25 mm OSL", "size": "1500 × 600", "kind": "made",
             "recipe": [{"material": "board25osl", "qty": 10}, {"material": "edgeBand", "qty": 4.5}], "labour": 150,
             "priceDouble": 956.25, "priceSingle": 908.5, "basedOn": "tabletop"},
    "piece": {"part": "tabletop-1500x600", "kind": "top", "w": 150, "d": 60, "h": 2.5},
}


class CatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global BASE
        cat.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cat.Handler)
        BASE = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def test_seeded_from_the_sheet(self):
        code, c = call("GET", "/")
        self.assertEqual(code, 200)
        top = next(p for p in c["parts"] if p["id"] == "tabletop")
        self.assertEqual((top["priceDouble"], top["priceSingle"], top["source"]), (765, 726.8, "sheet"))
        self.assertIn({"part": "tabletop", "kind": "top", "w": 120, "d": 60, "h": 2.5}, c["pieces"])
        cat.init()  # starting again does not seed twice
        self.assertEqual(len(call("GET", "/")[1]["parts"]), len(c["parts"]))

    def test_add_a_stretched_part(self):
        code, c = call("POST", "/parts", {"parts": [STRETCHED]})
        self.assertEqual(code, 200)
        added = next(p for p in c["parts"] if p["id"] == "tabletop-1500x600")
        self.assertEqual((added["priceDouble"], added["basedOn"], added["source"]), (956.25, "tabletop", "designer"))
        self.assertIn(STRETCHED["piece"], c["pieces"])
        # The same again is fine; a different part under the same id is refused.
        self.assertEqual(call("POST", "/parts", {"parts": [STRETCHED]})[0], 200)
        other = json.loads(json.dumps(STRETCHED)); other["part"]["priceDouble"] = 1
        self.assertEqual(call("POST", "/parts", {"parts": [other]})[0], 409)
        self.assertEqual(call("GET", "/changes")[1][0]["entity"], "piece")

    def test_bad_parts_are_refused(self):
        bad = json.loads(json.dumps(STRETCHED)); bad["part"]["recipe"][0]["material"] = "gold"
        self.assertEqual(call("POST", "/parts", {"parts": [bad]})[0], 400)
        bad = json.loads(json.dumps(STRETCHED)); bad["part"]["id"] = "../x"
        self.assertEqual(call("POST", "/parts", {"parts": [bad]})[0], 400)
        bad = json.loads(json.dumps(STRETCHED)); bad["piece"]["kind"] = "sofa"
        self.assertEqual(call("POST", "/parts", {"parts": [bad]})[0], 400)
        # Nothing of a refused batch is kept.
        ok = json.loads(json.dumps(STRETCHED)); ok["part"]["id"] = ok["piece"]["part"] = "tabletop-1600x600"
        bad = json.loads(json.dumps(STRETCHED)); bad["part"]["id"] = bad["piece"]["part"] = "x"; bad["part"]["priceDouble"] = -1
        self.assertEqual(call("POST", "/parts", {"parts": [ok, bad]})[0], 400)
        self.assertFalse(any(p["id"] == "tabletop-1600x600" for p in call("GET", "/")[1]["parts"]))

    def test_products_saved_replaced_and_deleted(self):
        build = {"sides": "double", "seats": 4, "pedestal": True, "privacy": "glass", "wireTray": True, "flipbox": True, "namePlate": True}
        code, p = call("POST", "/products", {"name": "Pod A", "build": build, "partColors": {"top": "#7a5236"}})
        self.assertEqual(code, 200)
        self.assertEqual(p["build"]["name"], "Pod A")
        code, again = call("POST", "/products", {"name": "pod a", "build": {**build, "seats": 8}, "partColors": {}})
        self.assertEqual((again["id"], again["build"]["seats"], again["build"]["name"]), (p["id"], 8, "pod a"))
        self.assertEqual(sum(1 for x in call("GET", "/")[1]["products"] if x["id"] == p["id"]), 1)
        self.assertEqual(call("POST", "/products", {"name": "x", "build": {"sides": "round"}})[0], 400)
        self.assertEqual(call("DELETE", f"/products/{p['id']}")[0], 200)
        self.assertEqual(call("DELETE", f"/products/{p['id']}")[0], 404)
        last = call("GET", "/changes")[1][0]
        self.assertEqual((last["action"], last["before"]["build"]["seats"]), ("delete", 8))

    def test_project_details_beside_the_plan(self):
        plan = {"id": "meta-test-1", "name": "Acme HQ", "updatedAt": "2026-12-19T10:00:00.000Z", "floors": []}
        self.assertEqual(call("PUT", "/projects/meta-test-1", {"rev": None, "project": plan})[0], 200)
        code, m = call("PUT", "/projects/meta-test-1/meta", {"customer": "  Acme   Ltd ", "type": "open_plan", "status": "draft"})
        self.assertEqual((code, m), (200, {"customer": "Acme Ltd", "type": "open_plan", "status": "draft"}))
        # A field left out is kept; the plan itself is not touched.
        self.assertEqual(call("PUT", "/projects/meta-test-1/meta", {"status": "in_review"})[1]["customer"], "Acme Ltd")
        self.assertEqual(call("GET", "/projects/meta")[1]["meta-test-1"]["status"], "in_review")
        self.assertEqual(call("GET", "/projects/meta-test-1")[1]["project"], plan)
        self.assertEqual(call("PUT", "/projects/meta-test-1/meta", {"status": "shipped"})[0], 400)
        self.assertEqual(call("PUT", "/projects/meta-test-1/meta", {"customer": "x" * 200})[0], 400)
        # A deleted plan's details are no longer listed.
        self.assertEqual(call("DELETE", "/projects/meta-test-1")[0], 200)
        self.assertNotIn("meta-test-1", call("GET", "/projects/meta")[1])


if __name__ == "__main__":
    unittest.main()
