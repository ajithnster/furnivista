"""Meeting room re-furnish: POST /replace-furniture in server/clear_room.py.

    python3 -m unittest discover -s tests -v

Runs the real HTTP handler on a free local port; the Gemini call is replaced by a stub, so nothing
leaves the machine.
"""
import base64
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

TMP = tempfile.mkdtemp(prefix="replace-test-")
# setdefault: when run with the other tests, clear_room is already set up by them; keep their settings.
for k, v in dict(STATE_FILE=os.path.join(TMP, "usage.json"), GEMINI_API_KEY="test", PER_IP_HOUR="1000",
                 QUOTES_DIR=os.path.join(TMP, "quotes"), PRODUCTS_FILE=os.path.join(TMP, "products.json")).items():
    os.environ.setdefault(k, v)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server"))
import clear_room  # noqa: E402

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 2000
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
b64 = lambda b: base64.b64encode(b).decode()  # noqa: E731


class ReplaceFurnitureTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), clear_room.Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.server.server_address[1]}/replace-furniture"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        self.seen = {}
        self.orig = clear_room.gemini_edit

        def stub(prompt, data, mime, w, h, extra=(), model=""):
            self.seen.update(prompt=prompt, data=data, mime=mime, w=w, h=h, extra=extra, model=model)
            return PNG
        clear_room.gemini_edit = stub

    def tearDown(self):
        clear_room.gemini_edit = self.orig

    def post(self, body, raw=None):
        req = urllib.request.Request(self.url, data=raw if raw is not None else json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "X-Image-Width": "1536", "X-Image-Height": "1024"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_chair_only(self):
        status, out = self.post({"photo": b64(JPEG), "chair": b64(PNG)})
        self.assertEqual(status, 200)
        self.assertEqual(out, PNG)
        self.assertEqual(self.seen["data"], JPEG)
        self.assertEqual(self.seen["mime"], "image/jpeg")
        self.assertEqual(self.seen["extra"], ((PNG, "image/png"),))
        self.assertEqual((self.seen["w"], self.seen["h"]), (1536, 1024))
        self.assertIn("Replace every chair", self.seen["prompt"])
        self.assertEqual(self.seen["model"], clear_room.REPLACE_MODEL)   # its own (stronger) model
        self.assertNotIn("image 3", self.seen["prompt"])

    def test_chair_and_table(self):
        status, _ = self.post({"photo": b64(JPEG), "chair": b64(PNG), "table": b64(JPEG)})
        self.assertEqual(status, 200)
        self.assertEqual(len(self.seen["extra"]), 2)
        self.assertIn("image 3 is a picture of a table", self.seen["prompt"])
        self.assertIn("Replace the table in image 1", self.seen["prompt"])

    def test_rejects_bad_input(self):
        self.assertEqual(self.post({"photo": b64(JPEG)})[0], 400)                       # no chair
        self.assertEqual(self.post(None, raw=b"not json")[0], 400)
        self.assertEqual(self.post({"photo": "%%%", "chair": b64(PNG)})[0], 400)        # not base64
        self.assertEqual(self.post({"photo": b64(b"hello"), "chair": b64(PNG)})[0], 415)  # not an image
        self.assertEqual(self.seen, {})                                                  # model never called


if __name__ == "__main__":
    unittest.main()
