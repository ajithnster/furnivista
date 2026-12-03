"""Local copy of the /showroomin site, for trying the showroom (incl. "View in your room") on a
laptop and a phone on the same Wi-Fi, without nginx.

    .venv/bin/python -m pipeline assets --only <ids>        # builds out/assets/demo.html
    GEMINI_API_KEY=... python3 tools/showroom_dev.py         # → http://<laptop-ip>:8000/showroomin/

Serves the composer (out/assets/demo.html) at /showroomin/, the phone page (pipeline/web/mobile.html)
at /showroomin/m/, the quote page and products.json from out/showroom/, and runs the API
(server/clear_room.py) in this process at /showroomin/api/, like nginx does on the server. State
(usage counts, quotes, phone photos) goes to out/dev-state/. The QR code points at the address the
desktop browser used, so open the composer through the laptop's LAN IP, not localhost.

Plain http is fine for the phone page (the camera opens through a file input, which needs no
secure context). For an https test use a tunnel to port 8000 (e.g. `cloudflared tunnel --url
http://localhost:8000`) and open the composer through the tunnel URL.
"""
import mimetypes
import os
import socket
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "out" / "dev-state"
os.environ.setdefault("STATE_FILE", str(STATE / "usage.json"))
os.environ.setdefault("QUOTES_DIR", str(STATE / "quotes"))
os.environ.setdefault("PRODUCTS_FILE", str(ROOT / "out" / "showroom" / "products.json"))
os.environ.setdefault("PER_IP_HOUR", "50")
sys.path.insert(0, str(ROOT / "server"))
import clear_room  # noqa: E402

PREFIX = "/showroomin"
STATIC = {
    "/": ROOT / "out" / "assets" / "demo.html",
    "/m/": ROOT / "pipeline" / "web" / "mobile.html",
    "/quote/": ROOT / "out" / "showroom" / "quote" / "index.html",
    "/products.json": ROOT / "out" / "showroom" / "products.json",
}


class DevHandler(clear_room.Handler):
    def route(self, method: str):
        path = self.path.split("?")[0]
        if path in (PREFIX, PREFIX + "/m", PREFIX + "/quote"):
            self.send_response(301)
            self.send_header("Location", path + "/")
            self.end_headers()
            return
        if not path.startswith(PREFIX + "/"):
            return self.error(404, "not found")
        rest = self.path[len(PREFIX):]
        if rest.startswith("/api/"):
            self.path = rest[len("/api"):]           # as nginx: /showroomin/api/x → /x
            return getattr(super(), "do_" + method)()
        rel = rest.split("?")[0]
        f = STATIC.get(rel)
        if f is None:
            for sub in ("models3d/",):              # 3D models next to the page
                if rel.startswith("/" + sub):
                    cand = (ROOT / "out" / "showroom" / rel.lstrip("/")).resolve()
                    if cand.is_relative_to(ROOT / "out" / "showroom") and cand.is_file():
                        f = cand
            # The plan editor's 3D models (served by openPlan3D at plan/models/ on the site), from a
            # local openPlan3D checkout (OPENPLAN3D, default ~/verona/openPlan3D).
            if rel.startswith("/plan/models/"):
                base = Path(os.environ.get("OPENPLAN3D", Path.home() / "verona" / "openPlan3D")) / "static" / "models"
                cand = (base / rel[len("/plan/models/"):]).resolve()
                if cand.is_relative_to(base) and cand.is_file():
                    f = cand
        if method != "GET" or f is None or not f.is_file():
            return self.error(404, "not found")
        data = f.read_bytes()
        self.send(200, data, mimetypes.guess_type(f.name)[0] or "text/html; charset=utf-8")

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")


def lan_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    port = int(os.environ.get("DEV_PORT", "8000"))
    if not clear_room.API_KEY:
        print("note: GEMINI_API_KEY not set; the phone hand-off works, the AI buttons will fail", file=sys.stderr)
    print(f"showroom: http://{lan_ip()}:{port}{PREFIX}/   (open this on the laptop, scan the QR with the phone)")
    ThreadingHTTPServer(("0.0.0.0", port), DevHandler).serve_forever()
