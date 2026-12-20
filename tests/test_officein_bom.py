"""Phase 7 (configuration lifecycle and manufacturing BOMs) in server/officein_catalog.py: a product's status and
revision (submit, approve, return, supersede, archive, restore), approved revisions kept as they were (a change saves
the next revision), cloning without touching the original, delete protection, kept BOMs (numbered, immutable, made
final only from an approved revision with no blocking errors), predefined sizes, and a component's sizing, finishes
(checked against its GLB's materials) and BOM role.

    python3 -m unittest tests.test_officein_bom -v
"""
import base64
import json
import os
import struct
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp(prefix="bom-test-")
os.environ.update(CATALOG_DB=os.path.join(TMP, "db", "catalog.db"), WRITES_PER_IP_HOUR="10000", PROJECT_WRITES_PER_IP_HOUR="10000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import officein_catalog as cat  # noqa: E402

BASE = ""
BUILD = {"sides": "double", "seats": 4, "pedestal": True, "privacy": "glass", "wireTray": True, "flipbox": True, "namePlate": True}


def call(method, path, body=None, raw=None):
    data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
    req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def glb(materials):
    """A minimal binary glTF: just a JSON chunk naming its materials."""
    doc = json.dumps({"asset": {"version": "2.0"}, "materials": [{"name": m} for m in materials]}).encode()
    doc += b" " * (-len(doc) % 4)
    raw = b"glTF" + struct.pack("<II", 2, 20 + len(doc)) + struct.pack("<II", len(doc), 0x4E4F534A) + doc
    return ("data:model/gltf-binary;base64," + base64.b64encode(raw).decode()).encode()   # as the client uploads it


def bom(lines=1, errors=()):
    return {"summary": {"name": "x"}, "lines": [{"id": f"l{i}", "name": f"Line {i}", "qty": 2, "sku": "S"} for i in range(lines)],
            "validation": {"errors": list(errors), "warnings": [], "notes": []}}


class BomTest(unittest.TestCase):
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

    def product(self, name, **config):
        build = {**BUILD, "config": {"id": f"cfg-{name.lower().replace(' ', '')}", **config}} if config is not None else BUILD
        code, p = call("POST", "/products", {"name": name, "build": build, "partColors": {"top": "#7a5236"}})
        self.assertEqual(code, 200, p)
        return p

    def status(self, pid, status, **extra):
        return call("POST", f"/products/{pid}/status", {"status": status, **extra})

    def part(self, pid):
        return next(p for p in call("GET", "/")[1]["parts"] if p["id"] == pid)

    def edit(self, pid, info):
        return call("PUT", f"/parts/{pid}", {"updatedAt": self.part(pid)["updatedAt"], "info": info})

    # ---- Lifecycle ----

    def test_new_products_are_draft_revision_1(self):
        p = self.product("Fresh one")
        self.assertEqual((p["status"], p["revision"]), ("draft", 1))
        self.assertIn("createdAt", p)
        # An existing (Phase 6) product saved without the fields is a draft at revision 1 too.
        _, c = call("GET", "/")
        self.assertTrue(all(q["status"] in cat.STATUSES and q["revision"] >= 1 for q in c["products"]))

    def test_submit_approve_and_frozen_saves(self):
        p = self.product("Bench A", use="standard")
        code, s = self.status(p["id"], "submitted", note="Ready")
        self.assertEqual((code, s["status"]), (200, "submitted"), s)
        # Submitted: kept as submitted. A plain save is refused, not applied over it.
        code, out = call("POST", "/products", {"id": p["id"], "name": "Bench A", "build": {**BUILD, "seats": 6}, "partColors": {}})
        self.assertEqual(code, 409, out)
        self.assertIn("revision 2", out["error"])
        # Approve (only a submitted revision can be).
        code, a = self.status(p["id"], "approved", by="Reviewer", revision=1)
        self.assertEqual((code, a["status"], a["revision"]), (200, "approved", 1), a)
        _, revs = call("GET", f"/products/{p['id']}/revisions")
        self.assertEqual([(r["revision"], r["status"], r["decidedBy"], r["note"]) for r in revs], [(1, "approved", "Reviewer", "Ready")])
        self.assertEqual(revs[0]["build"]["seats"], 4)
        # A change to the approved design saves revision 2, a draft; revision 1 is kept as approved, unchanged.
        code, r2 = call("POST", "/products", {"id": p["id"], "name": "Bench A", "build": {**BUILD, "seats": 6}, "partColors": {}, "newRevision": True})
        self.assertEqual((code, r2["revision"], r2["status"], r2["build"]["seats"]), (200, 2, "draft", 6), r2)
        _, revs = call("GET", f"/products/{p['id']}/revisions")
        self.assertEqual([(r["revision"], r["status"], r["build"]["seats"]) for r in revs], [(1, "approved", 4)])
        # Revision 2 through review: approving it supersedes revision 1.
        self.assertEqual(self.status(p["id"], "submitted")[0], 200)
        code, a2 = self.status(p["id"], "approved", by="Reviewer", revision=2)
        self.assertEqual((code, a2["status"]), (200, "approved"), a2)
        _, revs = call("GET", f"/products/{p['id']}/revisions")
        self.assertEqual(sorted((r["revision"], r["status"]) for r in revs), [(1, "superseded"), (2, "approved")])

    def test_return_to_draft_and_refused_moves(self):
        p = self.product("Bench B")
        self.assertEqual(self.status(p["id"], "approved", revision=1)[0], 409)         # not submitted
        self.assertEqual(self.status(p["id"], "draft")[0], 409)                         # already a draft
        self.assertEqual(self.status(p["id"], "submitted")[0], 200)
        self.assertEqual(self.status(p["id"], "submitted")[0], 409)                     # twice
        code, d = self.status(p["id"], "draft", note="Wider top please")
        self.assertEqual((code, d["status"]), (200, "draft"))
        self.assertEqual(call("GET", f"/products/{p['id']}/revisions")[1], [])          # the review copy is dropped
        # A draft saves in place (same revision).
        code, again = call("POST", "/products", {"id": p["id"], "name": "Bench B", "build": {**BUILD, "seats": 2}, "partColors": {}})
        self.assertEqual((code, again["revision"]), (200, 1))
        self.assertEqual(self.status(p["id"], "bogus")[0], 400)
        self.assertEqual(self.status("wsp-nope", "submitted")[0], 404)

    def test_archive_restore_and_supersede(self):
        p = self.product("Bench C")
        self.status(p["id"], "submitted")
        self.status(p["id"], "approved", revision=1, by="R")
        code, ar = self.status(p["id"], "archived")
        self.assertEqual((code, ar["status"]), (200, "archived"))
        self.assertEqual(call("POST", "/products", {"id": p["id"], "name": "Bench C", "build": BUILD, "partColors": {}, "newRevision": True})[0], 409)
        code, back = self.status(p["id"], "restore")
        self.assertEqual((code, back["status"]), (200, "approved"))                     # restored as it was approved
        code, sup = self.status(p["id"], "superseded", revision=1)
        self.assertEqual((code, sup["status"]), (200, "superseded"))
        # Status changes are recorded in the change log.
        _, ch = call("GET", "/changes")
        self.assertTrue(any(c["action"] == "status" and c["id"] == p["id"] for c in ch))

    def test_delete_protection(self):
        p = self.product("Bench D")
        self.status(p["id"], "submitted")
        self.status(p["id"], "approved", revision=1)
        self.assertEqual(call("DELETE", f"/products/{p['id']}")[0], 409)
        q = self.product("Bench E")
        self.assertEqual(call("POST", "/boms", {"product": q["id"], "revision": 1, "data": bom()})[0], 200)
        self.assertEqual(call("DELETE", f"/products/{q['id']}")[0], 409)
        r = self.product("Bench F")
        self.assertEqual(call("DELETE", f"/products/{r['id']}")[0], 200)                # a plain draft can go

    # ---- Clone ----

    def test_clone_leaves_the_original(self):
        p = self.product("Customer bench", use="customer", customer="Acme", project="HQ fit-out", priced={"price": 1234, "at": 1700000000})
        before = call("GET", "/")[1]
        orig = next(q for q in before["products"] if q["id"] == p["id"])
        code, c = call("POST", f"/products/{p['id']}/clone", {"name": "Customer bench v2"})
        self.assertEqual(code, 200, c)
        self.assertNotEqual(c["id"], p["id"])
        self.assertEqual((c["status"], c["revision"]), ("draft", 1))
        cfg = c["build"]["config"]
        self.assertNotEqual(cfg["id"], p["build"]["config"]["id"])
        self.assertEqual(cfg["basedOn"], p["build"]["config"]["id"])
        self.assertEqual((cfg["use"], cfg["customer"]), ("customer", "Acme"))
        self.assertNotIn("priced", cfg)                                                  # priced again when saved
        after = next(q for q in call("GET", "/")[1]["products"] if q["id"] == p["id"])
        self.assertEqual(after, orig)                                                    # untouched
        # Published as a standard product: the customer is not carried over.
        code, std = call("POST", f"/products/{p['id']}/clone", {"name": "Bench for catalogue", "use": "standard"})
        self.assertEqual(code, 200, std)
        self.assertEqual(std["build"]["config"]["use"], "standard")
        self.assertNotIn("customer", std["build"]["config"])
        self.assertNotIn("project", std["build"]["config"])
        self.assertEqual(call("POST", f"/products/{p['id']}/clone", {"name": "customer BENCH v2"})[0], 409)   # name taken
        self.assertEqual(call("POST", f"/products/{p['id']}/clone", {"name": "X", "revision": 7})[0], 404)

    def test_clone_a_kept_revision(self):
        p = self.product("Bench G")
        self.status(p["id"], "submitted")
        self.status(p["id"], "approved", revision=1)
        call("POST", "/products", {"id": p["id"], "name": "Bench G", "build": {**BUILD, "seats": 6}, "partColors": {}, "newRevision": True})
        code, c = call("POST", f"/products/{p['id']}/clone", {"name": "Bench G (rev 1)", "revision": 1})
        self.assertEqual((code, c["build"]["seats"]), (200, 4), c)

    # ---- BOMs ----

    def test_bom_revisions_are_kept_and_final_needs_approval(self):
        p = self.product("Bench H")
        code, b1 = call("POST", "/boms", {"product": p["id"], "revision": 1, "data": bom(3)})
        self.assertEqual((code, b1["revision"], b1["status"], b1["productRevision"]), (200, 1, "draft", 1), b1)
        self.assertEqual(len(b1["buildSha"]), 64)
        # Not approved: cannot be final.
        self.assertEqual(call("POST", f"/boms/{b1['id']}/final", {})[0], 409)
        self.status(p["id"], "submitted")
        self.status(p["id"], "approved", revision=1, by="R")
        code, b2 = call("POST", "/boms", {"product": p["id"], "revision": 1, "data": bom(2, errors=[{"code": "sku"}])})
        self.assertEqual(b2["revision"], 2)
        code, out = call("POST", f"/boms/{b2['id']}/final", {})
        self.assertEqual(code, 409, out)                                                 # blocking errors
        code, b3 = call("POST", "/boms", {"product": p["id"], "revision": 1, "data": bom(2)})
        code, f3 = call("POST", f"/boms/{b3['id']}/final", {"by": "Planner"})
        self.assertEqual((code, f3["status"], f3["finalBy"]), (200, "final", "Planner"), f3)
        self.assertEqual(call("POST", f"/boms/{b3['id']}/final", {})[0], 409)          # already final
        # A later BOM made final supersedes the earlier final one; both are kept as they were.
        code, b4 = call("POST", "/boms", {"product": p["id"], "revision": 1, "data": bom(4)})
        call("POST", f"/boms/{b4['id']}/final", {})
        _, kept = call("GET", f"/boms?product={p['id']}")
        self.assertEqual(sorted((b["revision"], b["status"]) for b in kept), [(1, "draft"), (2, "draft"), (3, "superseded"), (4, "final")])
        _, again = call("GET", f"/boms/{b3['id']}")
        self.assertEqual(again["data"], bom(2))
        # A change to the product (revision 2) leaves the kept BOMs as they were.
        call("POST", "/products", {"id": p["id"], "name": "Bench H", "build": {**BUILD, "seats": 6}, "partColors": {}, "newRevision": True})
        self.assertEqual(call("GET", f"/boms/{b3['id']}")[1]["data"], bom(2))
        code, b5 = call("POST", "/boms", {"product": p["id"], "revision": 2, "data": bom(1)})
        self.assertEqual((code, b5["revision"], b5["productRevision"]), (200, 5, 2))
        self.assertNotEqual(b5["buildSha"], b3["buildSha"])

    def test_bom_checks(self):
        p = self.product("Bench I")
        for data in ({}, {**bom(), "lines": []}, {**bom(), "lines": [{"id": "a", "name": "A", "qty": -1}]},
                     {**bom(), "lines": [{"id": "a", "name": "A"}]}, {**bom(), "validation": {}}, {k: v for k, v in bom().items() if k != "summary"}):
            self.assertEqual(call("POST", "/boms", {"product": p["id"], "revision": 1, "data": data})[0], 400, data)
        self.assertEqual(call("POST", "/boms", {"product": p["id"], "revision": 9, "data": bom()})[0], 404)
        self.assertEqual(call("POST", "/boms", {"product": "wsp-nope", "revision": 1, "data": bom()})[0], 404)
        self.assertEqual(call("GET", "/boms/bom-nope")[0], 404)

    # ---- Parts Library: sizes, finishes, BOM role ----

    def test_predefined_sizes(self):
        before = [p for p in call("GET", "/")[1]["pieces"] if p["part"] == "glass350"]
        kind = before[0]["kind"]
        code, out = call("POST", "/parts/glass350/pieces", {"kind": kind, "w": 155, "d": 0.8, "h": 35})
        self.assertEqual(code, 200, out)
        self.assertIn({"part": "glass350", "kind": kind, "w": 155, "d": 0.8, "h": 35}, [{k: p[k] for k in ("part", "kind", "w", "d", "h")} for p in out["pieces"]])
        self.assertEqual(call("POST", "/parts/glass350/pieces", {"kind": kind, "w": 155, "d": 0.8, "h": 35})[0], 409)   # twice
        self.assertEqual(call("POST", "/parts/glass350/pieces", {"kind": "pedestal", "w": 40, "d": 50, "h": 60})[0], 400)  # another kind
        self.assertEqual(call("POST", "/parts/glass350/pieces/remove", {"kind": kind, "w": 155, "d": 0.8, "h": 35})[0], 200)
        self.assertEqual(call("POST", "/parts/glass350/pieces/remove", {"kind": kind, "w": 155, "d": 0.8, "h": 35})[0], 404)
        only = [p for p in call("GET", "/")[1]["pieces"] if p["part"] == "glass350"]
        self.assertEqual(only, before)
        if len(only) == 1:
            pc = only[0]
            self.assertEqual(call("POST", "/parts/glass350/pieces/remove", {k: pc[k] for k in ("kind", "w", "d", "h")})[0], 409)   # keeps one
        self.assertEqual(call("POST", "/parts/nope/pieces", {"kind": kind, "w": 1, "d": 1, "h": 1})[0], 404)

    def test_component_size_and_bom_fields(self):
        code, row = self.edit("flipbox", {"resize": "scale", "scaleRange": [0.8, 1.5], "scaleAxes": ["w"], "sizeLimits": {"w": [20, 60]},
                                          "variants": ["namePlate"], "bomRole": "component", "uom": "set"})
        self.assertEqual(code, 200, row)
        i = row["info"]
        self.assertEqual((i["scaleAxes"], i["sizeLimits"], i["variants"], i["uom"]), (["w"], {"w": [20, 60]}, ["namePlate"], "set"))
        for bad in ({"scaleAxes": ["x"]}, {"sizeLimits": {"w": [60, 20]}}, {"sizeLimits": {"q": [1, 2]}}, {"variants": ["no-such-part"]},
                    {"variants": ["flipbox"]}, {"bomRole": "decor"}, {"uom": "yd"}):
            self.assertEqual(self.edit("flipbox", bad)[0], 400, bad)
        self.assertEqual(self.edit("flipbox", {"bomRole": "visual"})[1]["info"]["bomRole"], "visual")
        self.edit("flipbox", {})

    def test_finish_slots_checked_against_the_model(self):
        code, a = call("POST", "/projects/assets", raw=glb(["Top_Laminate", "Steel"]))
        self.assertEqual(code, 200, a)
        model = {"hash": a["hash"], "filename": "top.glb", "bytes": 100}
        slots = [{"material": "Top_Laminate", "group": "wood", "options": ["#7a5236", "#d8c8a8"], "default": "#7a5236"},
                 {"material": "steel", "group": "metal"}]
        code, row = self.edit("namePlate", {"model": model, "finishSlots": slots})
        self.assertEqual(code, 200, row)
        self.assertEqual(row["info"]["finishSlots"][0]["default"], "#7a5236")
        code, out = self.edit("namePlate", {"model": model, "finishSlots": [{"material": "Glass", "group": "glass"}]})
        self.assertEqual(code, 400, out)
        self.assertIn("no material called Glass", out["error"])
        for bad in ([{"material": "Steel", "group": "metal", "default": "#123456", "options": ["#654321"]}],     # default not offered
                    [{"material": "Steel", "group": "metal"}, {"material": "steel", "group": "metal"}],           # twice
                    [{"material": "Steel", "group": "metal", "options": ["red"]}]):
            self.assertEqual(self.edit("namePlate", {"model": model, "finishSlots": bad})[0], 400, bad)
        # Without a model the names cannot be checked: kept as given.
        self.assertEqual(self.edit("wireTrayDouble", {"finishSlots": [{"material": "Anything", "group": "metal"}]})[0], 200)
        self.edit("wireTrayDouble", {})


if __name__ == "__main__":
    unittest.main()
