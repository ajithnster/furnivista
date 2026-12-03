"""Phone → desktop room photo hand-off (server/room_handoff.py through server/clear_room.py).

    python3 -m unittest discover -s tests -v

Runs the real HTTP handler on a free local port with temporary directories and a small product
file; the Gemini call for /blend is replaced by a stub, so nothing leaves the machine.
"""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp(prefix="handoff-test-")
PRODUCTS = os.path.join(TMP, "products.json")
os.environ.update(STATE_FILE=os.path.join(TMP, "state", "usage.json"), PRODUCTS_FILE=PRODUCTS,
                  QUOTES_DIR=os.path.join(TMP, "quotes"), GEMINI_API_KEY="test", HANDOFF_PER_IP_HOUR="1000")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import clear_room  # noqa: E402
import room_handoff  # noqa: E402

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 2000
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
SOFA = {"handle": "nash-sofa", "productId": "111", "code": "VH-000111", "name": "Nash Sofa", "category": "sofa",
        "image": "https://cdn.example/nash.jpg", "pictured": {"Size": "3 Seat Sofa"},
        "options": [{"name": "Size", "values": ["Loveseat", "3 Seat Sofa"]}],
        "variants": [{"id": "1", "title": "Loveseat", "options": ["Loveseat"], "price": 40999},
                     {"id": "2", "title": "3 Seat Sofa", "options": ["3 Seat Sofa"], "price": 49999}]}
with open(PRODUCTS, "w") as f:
    json.dump({"currency": "INR", "products": [SOFA]}, f)


class Api:
    def __init__(self, base):
        self.base = base

    def call(self, method, path, body=None, token=None, raw=False, ctype=None):
        data = body if isinstance(body, bytes) or body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if token:
            req.add_header("X-Handoff-Token", token)
        if data is not None:
            req.add_header("Content-Type", ctype or ("application/octet-stream" if isinstance(body, bytes) else "application/json"))
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                out = r.read()
                return r.status, (out if raw else json.loads(out)), r.headers
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.loads(e.read() or b"{}"), e.headers


class HandoffHttpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), clear_room.Handler)
        cls.srv.daemon_threads = True
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.api = Api(f"http://127.0.0.1:{cls.srv.server_address[1]}")

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def setUp(self):
        st = clear_room.handoff_store()
        st.wait_s = 1.0
        st.ttl_s = 1200

    def create(self, **body):
        code, s, _ = self.api.call("POST", "/handoff", {"productId": "111", "room": "living-room", **body})
        self.assertEqual(code, 200, s)
        return s

    def test_full_flow(self):
        s = self.create(finish={"colour": "#3B5B7A", "material": "velvet"})
        self.assertEqual(s["status"], "pending")
        self.assertEqual(s["product"]["variantId"], "2")          # the pictured 3-seat variant
        self.assertEqual(s["finish"]["colour"], "#3b5b7a")
        sid, phone, desk = s["id"], s["phoneToken"], s["desktopKey"]
        self.assertRegex(sid, r"^[A-Za-z0-9_-]{16}$")
        self.assertGreaterEqual(len(phone), 32)
        self.assertNotEqual(phone, desk)

        # phone opens the page: sees the product, not the room or photo version
        code, v, _ = self.api.call("GET", f"/handoff/{sid}", token=phone)
        self.assertEqual(code, 200)
        self.assertEqual(v["product"]["name"], "Nash Sofa")
        self.assertNotIn("photoVersion", v)

        # desktop long-polls; the phone upload wakes it
        result = {}
        t = threading.Thread(target=lambda: result.update(r=self.api.call("GET", f"/handoff/{sid}?since={s['rev']}", token=desk)))
        clear_room.handoff_store().wait_s = 5.0
        t.start()
        time.sleep(0.3)
        code, up, _ = self.api.call("POST", f"/handoff/{sid}/photo", JPEG, token=phone, ctype="image/jpeg")
        self.assertEqual(code, 200, up)
        self.assertEqual(up["status"], "uploaded")
        t.join(5)
        code, polled, _ = result["r"]
        self.assertEqual(code, 200)
        self.assertEqual(polled["status"], "uploaded")
        self.assertEqual(polled["photoVersion"], 1)

        # desktop fetches the photo, byte for byte, with no storage path anywhere
        code, data, headers = self.api.call("GET", f"/handoff/{sid}/photo", token=desk, raw=True)
        self.assertEqual((code, data, headers["Content-Type"]), (200, JPEG, "image/jpeg"))
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertNotIn(clear_room.HANDOFF_DIR, json.dumps(polled))

        # AI picture: processing → completed, visible to the phone
        for st in ("processing", "completed"):
            code, v, _ = self.api.call("POST", f"/handoff/{sid}/status", {"status": st}, token=desk)
            self.assertEqual((code, v["status"]), (200, st))
        code, v, _ = self.api.call("GET", f"/handoff/{sid}", token=phone)
        self.assertEqual(v["status"], "completed")

        # retake: a second upload replaces the photo
        code, up, _ = self.api.call("POST", f"/handoff/{sid}/photo", PNG, token=phone)
        self.assertEqual((code, up["status"]), (200, "uploaded"))
        code, data, headers = self.api.call("GET", f"/handoff/{sid}/photo", token=desk, raw=True)
        self.assertEqual((data, headers["Content-Type"]), (PNG, "image/png"))

    def test_roles_are_separate(self):
        s = self.create()
        sid, phone, desk = s["id"], s["phoneToken"], s["desktopKey"]
        # desktop key cannot upload; phone token cannot fetch the photo or change status/product
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/photo", JPEG, token=desk)[0], 403)
        self.api.call("POST", f"/handoff/{sid}/photo", JPEG, token=phone)
        self.assertEqual(self.api.call("GET", f"/handoff/{sid}/photo", token=phone, raw=True)[0], 403)
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/status", {"status": "completed"}, token=phone)[0], 403)
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/product", {"productId": "111"}, token=phone)[0], 403)

    def test_other_customers_session_is_not_reachable(self):
        a, b = self.create(), self.create()
        self.api.call("POST", f"/handoff/{a['id']}/photo", JPEG, token=a["phoneToken"])
        # b's secrets do not open a's session; no secret at all doesn't either
        for tok in (b["desktopKey"], b["phoneToken"], None, "x" * 32):
            self.assertEqual(self.api.call("GET", f"/handoff/{a['id']}/photo", token=tok, raw=True)[0], 403)
            self.assertEqual(self.api.call("POST", f"/handoff/{a['id']}/photo", JPEG, token=tok)[0], 403)
        self.assertEqual(self.api.call("GET", "/handoff/AAAAAAAAAAAAAAAA", token=a["desktopKey"])[0], 404)
        self.assertEqual(self.api.call("GET", "/handoff/../../etc", token=a["desktopKey"])[0], 404)

    def test_upload_validation(self):
        s = self.create()
        sid, phone = s["id"], s["phoneToken"]
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/photo", b"GIF89a" + b"\0" * 50, token=phone)[0], 415)
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/photo", b"<svg/>", token=phone)[0], 415)
        # Too large: checked in the store (over HTTP the server answers 413 before reading the body,
        # and in production nginx's client_max_body_size rejects it first).
        with self.assertRaises(room_handoff.HandoffError) as e:
            clear_room.handoff_store().upload(sid, phone, JPEG[:3] + b"\0" * clear_room.MAX_BYTES)
        self.assertEqual(e.exception.code, 413)
        code, v, _ = self.api.call("GET", f"/handoff/{sid}", token=s["desktopKey"])
        self.assertEqual((v["status"], v["photoVersion"]), ("pending", 0))     # failed uploads change nothing
        self.assertEqual(self.api.call("GET", f"/handoff/{sid}/photo", token=s["desktopKey"], raw=True)[0], 404)

    def test_upload_limit_per_session(self):
        s = self.create()
        for _ in range(clear_room.handoff_store().max_uploads):
            self.assertEqual(self.api.call("POST", f"/handoff/{s['id']}/photo", JPEG, token=s["phoneToken"])[0], 200)
        self.assertEqual(self.api.call("POST", f"/handoff/{s['id']}/photo", JPEG, token=s["phoneToken"])[0], 429)

    def test_product_and_finish_validation(self):
        self.assertEqual(self.api.call("POST", "/handoff", {"productId": "999"})[0], 400)
        self.assertEqual(self.api.call("POST", "/handoff", {"productId": "111", "variantId": "7"})[0], 400)
        self.assertEqual(self.api.call("POST", "/handoff", {"productId": "111", "finish": {"colour": "red", "material": "velvet"}})[0], 400)
        self.assertEqual(self.api.call("POST", "/handoff", {"productId": "111", "room": "garage"})[0], 400)
        self.assertEqual(self.create(variantId="1")["product"]["variant"], "Loveseat")
        s = self.create()
        code, v, _ = self.api.call("POST", f"/handoff/{s['id']}/product",
                                   {"productId": "111", "finish": {"look": "cozy-ink"}, "room": "bedroom"}, token=s["desktopKey"])
        self.assertEqual((code, v["finish"]["look"], v["room"]), (200, "cozy-ink", "bedroom"))

    def test_expiry_deletes_photo(self):
        s = self.create()
        sid = s["id"]
        self.api.call("POST", f"/handoff/{sid}/photo", JPEG, token=s["phoneToken"])
        folder = os.path.join(clear_room.HANDOFF_DIR, sid)
        self.assertTrue(os.path.exists(os.path.join(folder, "photo")))
        store = clear_room.handoff_store()
        with store.cond:
            store.sessions[sid]["expiresAt"] = time.time() - 1
        code, v, _ = self.api.call("GET", f"/handoff/{sid}", token=s["phoneToken"])
        self.assertEqual(code, 410)
        self.assertIn("expired", v["error"])
        self.assertFalse(os.path.exists(folder))
        self.assertEqual(self.api.call("POST", f"/handoff/{sid}/photo", JPEG, token=s["phoneToken"])[0], 410)

    def test_long_poll_times_out_unchanged(self):
        s = self.create()
        t0 = time.time()
        code, v, _ = self.api.call("GET", f"/handoff/{s['id']}?since={s['rev']}", token=s["desktopKey"])
        self.assertEqual((code, v["rev"]), (200, s["rev"]))
        self.assertGreaterEqual(time.time() - t0, 0.9)

    def test_sessions_survive_restart(self):
        s = self.create()
        self.api.call("POST", f"/handoff/{s['id']}/photo", JPEG, token=s["phoneToken"])
        fresh = room_handoff.HandoffStore(clear_room.HANDOFF_DIR, PRODUCTS, clear_room.clean_finish, clear_room.image_type)
        self.assertEqual(fresh.photo(s["id"], s["desktopKey"]), (JPEG, "image/jpeg"))

    def test_secrets_not_stored(self):
        s = self.create()
        with open(os.path.join(clear_room.HANDOFF_DIR, s["id"], "session.json")) as f:
            text = f.read()
        self.assertNotIn(s["phoneToken"], text)
        self.assertNotIn(s["desktopKey"], text)

    def test_create_rate_limit(self):
        store = clear_room.handoff_store()
        old = store.create_per_ip_hour
        store.create_per_ip_hour = len([t for t in store.creates.get("127.0.0.1", []) if time.time() - t < 3600]) + 1
        try:
            self.create()
            self.assertEqual(self.api.call("POST", "/handoff", {"productId": "111"})[0], 429)
        finally:
            store.create_per_ip_hour = old

    def test_blend_uses_fixed_prompt(self):
        seen = {}
        orig = clear_room.gemini_edit
        clear_room.gemini_edit = lambda prompt, data, mime, w, h: seen.update(prompt=prompt, w=w, h=h) or PNG
        state = os.environ["STATE_FILE"]
        try:
            req = urllib.request.Request(self.api.base + "/blend", data=JPEG, method="POST",
                                         headers={"X-Image-Width": "1536", "X-Image-Height": "1024"})
            with urllib.request.urlopen(req, timeout=10) as r:
                self.assertEqual((r.status, r.read()), (200, PNG))
        finally:
            clear_room.gemini_edit = orig
        self.assertEqual(seen["prompt"], clear_room.BLEND_PROMPT)
        self.assertEqual((seen["w"], seen["h"]), (1536, 1024))
        self.assertTrue(os.path.exists(state))


if __name__ == "__main__":
    unittest.main()
