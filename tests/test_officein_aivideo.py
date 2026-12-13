"""The realistic-video service against a stand-in for OpenRouter (no real calls, no money)."""
import importlib.util
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 200


class FakeOpenRouter(BaseHTTPRequestHandler):
    jobs = {}
    submitted = []
    credit = None          # the key's limit_remaining (None: no limit)
    over_limit = False     # answer submissions as OpenRouter does once the key's limit is passed

    def reply(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        assert self.headers["Authorization"] == "Bearer test-key"
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if FakeOpenRouter.over_limit:
            return self.reply(403, {"error": {"message": "Key limit exceeded (total limit).", "code": 403}})
        FakeOpenRouter.submitted.append(body)
        jid = f"job{len(FakeOpenRouter.submitted)}"
        FakeOpenRouter.jobs[jid] = 0
        self.reply(202, {"id": jid, "status": "pending"})

    def do_GET(self):
        assert self.headers["Authorization"] == "Bearer test-key"
        parts = self.path.strip("/").split("/")      # api/v1/videos/<id>[/content] or api/v1/key
        if parts[2] == "key":
            return self.reply(200, {"data": {"limit": None if FakeOpenRouter.credit is None else 7, "limit_remaining": FakeOpenRouter.credit}})
        jid = parts[3]
        if len(parts) > 4:
            return self.reply(200, MP4 + jid.encode(), "video/mp4")
        FakeOpenRouter.jobs[jid] += 1
        if FakeOpenRouter.jobs[jid] < 2:
            return self.reply(200, {"id": jid, "status": "in_progress"})
        port = self.server.server_address[1]
        return self.reply(200, {"id": jid, "status": "completed", "usage": {"cost": 0.5},
                                "unsigned_urls": [f"http://openrouter.ai.localhost:{port}/api/v1/videos/{jid}/content"]})

    def log_message(self, *a):
        pass


class AiVideoTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeOpenRouter)
        threading.Thread(target=cls.fake.serve_forever, daemon=True).start()
        port = cls.fake.server_address[1]
        cls.dir = tempfile.mkdtemp()
        os.environ.update(OR_KEY="test-key", AIVIDEO_DIR=cls.dir, DAILY_LIMIT_USD="2", JOBS_PER_IP_HOUR="5",
                          OPENROUTER_API=f"http://127.0.0.1:{port}/api/v1", PUBLIC_BASE="https://example.test/ai-video")
        spec = importlib.util.spec_from_file_location("aivideo", os.path.join(HERE, "..", "server", "officein_aivideo.py"))
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.m.POLL_EVERY = 0
        # The fake serves results from a host named like OpenRouter's, which resolves to this machine.
        real = urllib.request.Request

        def request(url, *a, **k):
            return real(url.replace("openrouter.ai.localhost", "127.0.0.1"), *a, **k)
        cls.m.urllib.request.Request = request
        cls.m.init()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), cls.m.Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    def call(self, method, path, data=None, ip="1.1.1.1"):
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"X-Real-IP": ip, "Content-Type": "video/mp4"})
        try:
            with urllib.request.urlopen(req) as r:
                body = r.read()
                return r.status, (json.loads(body) if r.headers["Content-Type"] == "application/json" else body)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_1_piece_made_and_fetched(self):
        code, info = self.call("GET", "/")
        self.assertEqual((code, info["enabled"], info["maxSeconds"]), (200, True, 14))   # FLUX refuses 15 s pieces
        code, job = self.call("POST", "/jobs?seconds=10", MP4)
        self.assertEqual(code, 200, job)
        self.assertAlmostEqual(job["estimate"], 0.3, places=3)          # FLUX Video Edit: 3 cents a second
        sent = FakeOpenRouter.submitted[-1]
        self.assertEqual(sent["model"], "black-forest-labs/flux-video-edit")
        # The model fetches the piece from a public, unguessable address on this service.
        url = sent["input_references"][0]["video_url"]["url"]
        self.assertRegex(url, r"^https://example\.test/ai-video/inputs/[A-Za-z0-9_-]{32}\.mp4$")
        path = url[len("https://example.test/ai-video"):]
        code, piece = self.call("GET", path)
        self.assertEqual((code, piece), (200, MP4))
        self.assertEqual(self.call("GET", "/inputs/short.mp4")[0], 404)
        self.assertIn("Preserve architectural accuracy", sent["prompt"]); self.assertIn("Keep the camera exactly", sent["prompt"])
        self.assertEqual(self.call("GET", f"/jobs/{job['id']}")[1]["status"], "in_progress")
        self.assertEqual(self.call("GET", f"/jobs/{job['id']}")[1], {"status": "completed", "cost": 0.5})
        code, video = self.call("GET", f"/jobs/{job['id']}/video")
        self.assertEqual(code, 200)
        self.assertTrue(video.startswith(MP4))
        self.assertEqual(self.call("GET", "/")[1]["spentToday"], 0.5)   # the real cost, not the estimate
        self.assertEqual(self.call("GET", path)[0], 404)                 # the piece is gone once made

    def test_2_refuses_bad_pieces(self):
        self.assertEqual(self.call("POST", "/jobs?seconds=10", b"not a video" * 5, ip="2.2.2.2")[0], 400)
        self.assertEqual(self.call("POST", "/jobs?seconds=20", MP4, ip="2.2.2.2")[0], 400)
        self.assertEqual(self.call("POST", "/jobs?seconds=15", MP4, ip="2.2.2.2")[0], 400)    # over FLUX's 14 s
        self.assertEqual(self.call("POST", "/jobs", MP4, ip="2.2.2.2")[0], 400)
        self.assertEqual(self.call("GET", "/jobs/nosuchjobnosuchjob1")[0], 404)
        self.assertEqual(self.call("GET", "/jobs/../etc/passwd")[0], 404)

    def test_3_daily_limit(self):
        # 0.5 spent; limit 1: one 14 s piece (0.42) fits, a second does not.
        self.m.DAILY_LIMIT = 1
        self.assertEqual(self.call("POST", "/jobs?seconds=14", MP4, ip="3.3.3.3")[0], 200)
        code, err = self.call("POST", "/jobs?seconds=14", MP4, ip="3.3.3.3")
        self.assertEqual(code, 429)
        self.assertIn("limit", err["error"])

    def test_4_per_visitor_limit(self):
        self.m.DAILY_LIMIT = 100
        codes = [self.call("POST", "/jobs?seconds=3", MP4, ip="4.4.4.4")[0] for _ in range(6)]
        self.assertEqual(codes[-1], 429)

    def test_5_key_credit(self):
        self.m.DAILY_LIMIT = 100
        FakeOpenRouter.credit = 0.5
        self.m._credit["at"] = 0
        code, info = self.call("GET", "/")
        self.assertEqual(code, 200)
        self.assertLessEqual(info["creditLeft"], 0.5)       # less the pieces still under way
        code, err = self.call("POST", "/jobs?seconds=10", MP4, ip="5.5.5.5")
        self.assertEqual(code, 402)
        self.assertIn("credit is used up", err["error"])
        # OpenRouter refusing on its own limit reads the same, not "try again later".
        FakeOpenRouter.credit, FakeOpenRouter.over_limit = None, True
        self.m._credit["at"] = 0
        code, err = self.call("POST", "/jobs?seconds=3", MP4, ip="5.5.5.6")
        self.assertEqual(code, 402)
        self.assertIn("Raise the OpenRouter key's limit", err["error"])
        FakeOpenRouter.over_limit = False


if __name__ == "__main__":
    unittest.main()
