"""Realistic walkthrough videos for the Workplace plan (medharank.com/officein/api/ai-video/).

The editor makes a walkthrough video of a plan in the browser (plain 3D) and cuts it into pieces of at most
15 seconds. Each piece comes here; this service asks an AI video model to redo it as real camera footage,
keeping the camera, the rooms and the furniture, and hands the result back. The editor joins the pieces again.
The keys stay on this server; the prompt is fixed here.

Two providers:
  gemini      Gemini Omni straight from the Gemini API (default when GEMINI_API_KEY is set). One synchronous call
              a piece, made in a thread here. Google refuses video editing from the EEA, Switzerland and the UK,
              so from this server (France) the call goes out through GEMINI_PROXY (a US proxy).
  openrouter  FLUX Video Edit on OpenRouter. FLUX fetches the piece from a public address:
              GET /inputs/<token>.mp4, a random token only given to OpenRouter, deleted when the piece is done.

    GET  /                  {enabled, pricePerSecond, maxSeconds, dailyLimit, spentToday}
    POST /jobs?seconds=N    body: one MP4 piece (video/mp4, 3–15 s, at most 25 MB) → {id, estimate}
    GET  /jobs/<id>         {status: pending|in_progress|completed|failed|…, cost?, error?}
    GET  /jobs/<id>/video   the finished piece (MP4)
    GET  /inputs/<token>.mp4  a piece being made, for the model to fetch

Money is limited: each day (UTC) at most DAILY_LIMIT_USD is spent (pieces under way count at their
estimate), and each visitor may send at most JOBS_PER_IP_HOUR pieces an hour. Pieces and results are
deleted after KEEP_HOURS. Standard library only; no client addresses are stored.

Environment (from an EnvironmentFile readable by root only):
    GEMINI_API_KEY    the Gemini API key; when set, Gemini is used
    GEMINI_PROXY      http://user:pass@host:port, the proxy Gemini calls go through (needed outside the US)
    GEMINI_MODEL      default gemini-omni-1.2-flash
    GEMINI_RESOLUTION default 720p (or 360p, about a third of the price)
    AIVIDEO_PROVIDER  gemini or openrouter, to choose when both keys are set
    OR_KEY            the OpenRouter API key
    PORT              default 8099 (bind 127.0.0.1; nginx proxies /officein/api/ai-video/ here)
    AIVIDEO_DIR       default /var/lib/officein-aivideo
    DAILY_LIMIT_USD   default 10
    JOBS_PER_IP_HOUR  default 12
    KEEP_HOURS        default 48
    AIVIDEO_MODEL     default black-forest-labs/flux-video-edit (or google/gemini-omni-1.2-flash, sent inline)
    PUBLIC_BASE       default https://medharank.com/officein/api/ai-video (where the model fetches pieces)
"""
import base64
import contextlib
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8099"))
DIR = os.environ.get("AIVIDEO_DIR", "/var/lib/officein-aivideo")
OR_KEY = os.environ.get("OR_KEY", "").strip()
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_PROXY = os.environ.get("GEMINI_PROXY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-omni-1.2-flash")
GEMINI_RESOLUTION = os.environ.get("GEMINI_RESOLUTION", "720p")
GEMINI_API = os.environ.get("GEMINI_API", "https://generativelanguage.googleapis.com/v1beta")
PROVIDER = os.environ.get("AIVIDEO_PROVIDER", "gemini" if GEMINI_KEY else "openrouter")
GEMINI = PROVIDER == "gemini"
KEY = GEMINI_KEY if GEMINI else OR_KEY
DAILY_LIMIT = float(os.environ.get("DAILY_LIMIT_USD", "10"))
JOBS_PER_IP_HOUR = int(os.environ.get("JOBS_PER_IP_HOUR", "12"))
KEEP_HOURS = float(os.environ.get("KEEP_HOURS", "48"))
MODEL = os.environ.get("AIVIDEO_MODEL", "black-forest-labs/flux-video-edit")
API = os.environ.get("OPENROUTER_API", "https://openrouter.ai/api/v1")
PUBLIC_BASE = os.environ.get("PUBLIC_BASE", "https://medharank.com/officein/api/ai-video").rstrip("/")
# OpenRouter's price a second of output: FLUX Video Edit 3 cents (no sound: the editor adds music); Gemini Omni
# 1.2 Flash at 720p with sound.
PRICES = {"black-forest-labs/flux-video-edit": 0.03, "google/gemini-omni-1.2-flash": 0.069504}
# Gemini API's price a second of output video, by resolution.
GEMINI_PRICES = {"360p": 0.023, "720p": 0.07, "1080p": 0.14}
PRICE_PER_SECOND = GEMINI_PRICES.get(GEMINI_RESOLUTION, 0.07) if GEMINI else PRICES.get(MODEL, 0.07)
INLINE = GEMINI or MODEL.startswith("google/gemini-omni")   # Gemini Omni takes the video in the request; others fetch it
TOKEN = re.compile(r"^[A-Za-z0-9_-]{24,64}$")
# FLUX Video Edit refuses a 15 s piece (HTTP 422) and takes 14 s ones; Gemini Omni takes up to 15 s.
MAX_SECONDS = 15 if INLINE else 14
MAX_BODY = 25 * 1024 * 1024
MAX_RESULT = 200 * 1024 * 1024
MAX_PENDING = 8
POLL_EVERY = 8                  # seconds between asking OpenRouter about one job
JOB_ID = re.compile(r"^[A-Za-z0-9_-]{16,40}$")
DONE = {"completed", "failed", "cancelled", "expired"}

# The client's interior-visualization brief (shared with the House plan render in clear_room.py), with the
# camera section made "keep the camera as it moves" for a video, and the text and audio lines added.
PROMPT = (
    "Transform this 3D office walkthrough video into an exceptionally realistic, premium-quality interior visualization film.\n"
    "1. STRICT DESIGN PRESERVATION (HIGHEST PRIORITY). Treat the supplied video as the absolute source of truth. "
    "Preserve the original architectural layout and spatial arrangement. Maintain all furniture in its exact original "
    "position, orientation, proportions and dimensions. Preserve the original furniture design, construction, shapes and "
    "structural details. Do not redesign, replace, simplify, distort or reinterpret any furniture. Retain all existing "
    "components, including tables, workstations, chairs, storage units, partitions, cabinets, shelves and accessories. "
    "Preserve the exact number of furniture items and components. Maintain the original door, window, wall, ceiling and "
    "flooring positions. Do not add, remove or relocate any elements that affect the design or functionality.\n"
    "2. REALISTIC MATERIALS AND TEXTURES. Enhance the existing materials with physically realistic textures: natural wood "
    "grain and laminate finishes; realistic MDF, plywood and particle board surfaces; accurate metal finishes, including "
    "powder-coated steel and aluminium; realistic glass transparency and reflections; detailed fabric, leather, mesh and "
    "upholstery textures; natural surface imperfections and subtle material variations. Retain the original material "
    "colours and specifications wherever provided. Never change the material type of any component.\n"
    "3. PROFESSIONAL LIGHTING. Natural daylight and realistic window illumination; soft ambient and indirect lighting; "
    "physically accurate shadows and ambient occlusion; balanced ceiling and task lighting; realistic highlights and "
    "reflections; natural exposure without excessive brightness or darkness.\n"
    "4. PREMIUM INTERIOR PRESENTATION. Improve the visual appeal of the surrounding environment while respecting the "
    "original design: enhance wall, ceiling and flooring finishes; improve glass partitions and reflective surfaces; add "
    "realistic environmental depth and visual detailing; use tasteful decorative elements only in genuinely unused areas, "
    "without obstructing furniture or changing the layout; maintain a sophisticated, professional and contemporary "
    "interior aesthetic.\n"
    "5. RENDERING QUALITY. Physically based rendering, realistic global illumination, ray-traced reflections, detailed "
    "textures, natural shadows and professional architectural visualization techniques. Avoid artificial-looking "
    "surfaces, exaggerated reflections, oversaturated colours, plastic-looking furniture and unrealistic lighting.\n"
    "6. CAMERA. Keep the camera exactly as it moves in this video: the same path, framing, height, speed and timing, "
    "smooth and stable, never passing through walls or furniture; keep the elevated establishing and closing views as "
    "they are. Natural perspective and realistic proportions, clear visibility of furniture details, appropriate depth, "
    "contrast and exposure, sharp and detailed frames.\n"
    "7. FINAL OUTPUT. A premium, photorealistic film that looks like footage of a completed, professionally executed "
    "interior project, suitable for client presentations, marketing materials and commercial proposals. "
    "Keep any white text (room names in the lower left, titles in the centre) exactly as it is. "
    "Audio: silence or very quiet room tone only; no music, narration, dialogue or sound effects (music is added afterwards).\n"
    "ABSOLUTE PRIORITY: preserve the original design, furniture geometry, dimensions, quantity, materials and spatial "
    "arrangement. Improve ONLY visual quality, material realism, lighting, textures and presentation. DO NOT INVENT A NEW "
    "DESIGN. DO NOT CHANGE THE ORIGINAL FURNITURE. MAKE THE EXISTING DESIGN LOOK REAL."
)

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, remote_id TEXT, created_at REAL NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL,
  estimate REAL NOT NULL, status TEXT NOT NULL, cost REAL, error TEXT, polled_at REAL NOT NULL DEFAULT 0);
"""


@contextlib.contextmanager
def connect():
    db = sqlite3.connect(os.path.join(DIR, "jobs.db"), timeout=10)
    db.row_factory = sqlite3.Row
    try:
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def init():
    os.makedirs(os.path.join(DIR, "videos"), exist_ok=True)
    os.makedirs(os.path.join(DIR, "inputs"), exist_ok=True)
    with connect() as db:
        db.executescript(SCHEMA)
        with contextlib.suppress(sqlite3.OperationalError):
            db.execute("ALTER TABLE jobs ADD COLUMN input_token TEXT")
        # A Gemini piece is made in a thread of this process: one under way when it stopped is lost. Pieces
        # that never finished in two hours are given up, so they stop counting against the day's limit.
        db.execute("UPDATE jobs SET status = 'failed', error = 'interrupted' WHERE remote_id = 'gemini' AND status NOT IN "
                   "('completed','failed','cancelled','expired')")
        db.execute("UPDATE jobs SET status = 'expired', error = 'never finished' WHERE status NOT IN "
                   "('completed','failed','cancelled','expired') AND created_at < ?", (time.time() - 7200,))


def input_path(token):
    return os.path.join(DIR, "inputs", token + ".mp4")


def drop_input(token):
    if token:
        with contextlib.suppress(FileNotFoundError):
            os.remove(input_path(token))


def today():
    return time.strftime("%Y-%m-%d", time.gmtime())


def video_path(job_id):
    return os.path.join(DIR, "videos", job_id + ".mp4")


def spent_today(db):
    """Money spent today: finished pieces at their cost, pieces under way at their estimate."""
    row = db.execute(
        "SELECT COALESCE(SUM(CASE WHEN cost IS NOT NULL THEN cost WHEN status IN ('failed','cancelled','expired') THEN 0 ELSE estimate END), 0) "
        "FROM jobs WHERE day = ?", (today(),)).fetchone()
    return float(row[0])


def cleanup(db):
    old = time.time() - KEEP_HOURS * 3600
    for r in db.execute("SELECT id, input_token FROM jobs WHERE created_at < ?", (old,)).fetchall():
        with contextlib.suppress(FileNotFoundError):
            os.remove(video_path(r["id"]))
        drop_input(r["input_token"])
    # Rows are kept for the day's spending; only their videos go.
    db.execute("DELETE FROM jobs WHERE created_at < ? AND day <> ?", (old, today()))


def openrouter(method, path, body=None, timeout=60, raw=False):
    req = urllib.request.Request(API + path if path.startswith("/") else path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(MAX_RESULT + 1)
        if len(data) > MAX_RESULT:
            raise ValueError("The result is too large.")
        return data if raw else json.loads(data)


class Refused(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


NO_CREDIT = ("The AI video account's credit is used up ({left} left). Raise the OpenRouter key's limit to make "
             "more realistic videos.")
_credit = {"at": 0.0, "left": None}


def credit_left(db):
    """What the OpenRouter key may still spend (its own limit, set on OpenRouter), less the pieces under way that
    it has not been charged for yet; None when the key has no limit or cannot be asked (or for Gemini, which
    has no such limit to ask about)."""
    if GEMINI:
        return None
    if time.time() - _credit["at"] > 60:
        try:
            data = openrouter("GET", "/key", timeout=15).get("data") or {}
            left = data.get("limit_remaining")
            _credit.update(at=time.time(), left=None if left is None else float(left))
        except Exception as e:
            print(f"officein-aivideo: key check failed: {e}", file=sys.stderr, flush=True)
            _credit.update(at=time.time(), left=None)
    if _credit["left"] is None:
        return None
    pending = db.execute("SELECT COALESCE(SUM(estimate), 0) FROM jobs WHERE cost IS NULL AND status NOT IN "
                         "('completed','failed','cancelled','expired') AND created_at > ?", (time.time() - 7200,)).fetchone()[0]
    return max(0.0, _credit["left"] - float(pending))


_lock = threading.Lock()          # one money decision at a time
_ips = {}


def ip_slot(ip):
    now = time.time()
    with _lock:
        recent = [t for t in _ips.get(ip, []) if now - t < 3600]
        ok = len(recent) < JOBS_PER_IP_HOUR
        if ok:
            recent.append(now)
        _ips[ip] = recent
        return ok


def is_mp4(data):
    return len(data) > 16 and data[4:8] == b"ftyp"


def submit(data, seconds):
    if not KEY:
        raise Refused(503, "Realistic videos are not set up on this server.")
    if not is_mp4(data):
        raise Refused(400, "Send an MP4 video.")
    if not 3 <= seconds <= MAX_SECONDS:
        raise Refused(400, f"Each piece must be 3 to {MAX_SECONDS} seconds.")
    estimate = round(seconds * PRICE_PER_SECOND, 4)
    job_id = secrets.token_urlsafe(18)
    with _lock:
        with connect() as db:
            cleanup(db)
            pending = db.execute("SELECT COUNT(*) FROM jobs WHERE status NOT IN ('completed','failed','cancelled','expired')").fetchone()[0]
            if pending >= MAX_PENDING:
                raise Refused(429, "Too many realistic videos are being made right now; please try again in a few minutes.")
            if spent_today(db) + estimate > DAILY_LIMIT:
                raise Refused(429, f"Today's limit for realistic videos (${DAILY_LIMIT:g}) is reached; please try again tomorrow.")
            credit = credit_left(db)
            if credit is not None and credit < estimate:
                raise Refused(402, NO_CREDIT.format(left=f"${credit:.2f}"))
            db.execute("INSERT INTO jobs (id, created_at, day, seconds, estimate, status) VALUES (?, ?, ?, ?, ?, 'submitting')",
                       (job_id, time.time(), today(), seconds, estimate))
    print(f"officein-aivideo: piece of {seconds} s, {len(data) / 1e6:.1f} MB", file=sys.stderr, flush=True)
    if GEMINI:
        with connect() as db:
            db.execute("UPDATE jobs SET remote_id = 'gemini', status = 'in_progress' WHERE id = ?", (job_id,))
        threading.Thread(target=gemini_job, args=(job_id, data, estimate), daemon=True).start()
        return {"id": job_id, "estimate": estimate}
    if INLINE:
        body = {"model": MODEL, "task": "edit", "duration": seconds, "resolution": "720p", "prompt": PROMPT,
                "input_references": [{"type": "video_url", "video_url": {"url": "data:video/mp4;base64," + base64.b64encode(data).decode()}}]}
    else:
        token = secrets.token_urlsafe(24)
        with open(input_path(token), "wb") as f:
            f.write(data)
        with connect() as db:
            db.execute("UPDATE jobs SET input_token = ? WHERE id = ?", (token, job_id))
        body = {"model": MODEL, "prompt": PROMPT,
                "input_references": [{"type": "video_url", "video_url": {"url": f"{PUBLIC_BASE}/inputs/{token}.mp4"}}]}
    try:
        res = openrouter("POST", "/videos", body, timeout=180)
    except urllib.error.HTTPError as e:
        detail = e.read(2000).decode("utf-8", "replace")
        print(f"officein-aivideo: submit refused {e.code}: {detail[:300]}", file=sys.stderr, flush=True)
        with connect() as db:
            db.execute("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?", (f"refused ({e.code})", job_id))
            drop_input((db.execute("SELECT input_token FROM jobs WHERE id = ?", (job_id,)).fetchone() or [None])[0])
        if e.code in (402, 403) and "limit" in detail.lower():
            _credit.update(at=time.time(), left=0.0)
            raise Refused(402, NO_CREDIT.format(left="$0.00")) from None
        raise Refused(502, "The video service refused this piece; please try again later.") from None
    except Exception as e:
        print(f"officein-aivideo: submit failed: {e}", file=sys.stderr, flush=True)
        with connect() as db:
            db.execute("UPDATE jobs SET status = 'failed', error = 'unreachable' WHERE id = ?", (job_id,))
            drop_input((db.execute("SELECT input_token FROM jobs WHERE id = ?", (job_id,)).fetchone() or [None])[0])
        raise Refused(502, "The video service could not be reached; please try again later.") from None
    with connect() as db:
        db.execute("UPDATE jobs SET remote_id = ?, status = ? WHERE id = ?", (str(res.get("id")), str(res.get("status") or "pending"), job_id))
    return {"id": job_id, "estimate": estimate}


def gemini_call(method, url, body=None, timeout=60):
    handlers = [urllib.request.ProxyHandler({"https": GEMINI_PROXY, "http": GEMINI_PROXY} if GEMINI_PROXY else {})]
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"x-goog-api-key": GEMINI_KEY, "Content-Type": "application/json"})
    with urllib.request.build_opener(*handlers).open(req, timeout=timeout) as r:
        data = r.read(MAX_RESULT + 1)
        if len(data) > MAX_RESULT:
            raise ValueError("The result is too large.")
        return data


def gemini_video(res):
    """The MP4 in a Gemini interactions answer: inline, or a file to fetch."""
    for step in res.get("steps") or []:
        for c in step.get("content") or []:
            if c.get("type") != "video":
                continue
            if c.get("data"):
                return base64.b64decode(c["data"])
            uri = c.get("uri") or c.get("file_uri")
            if uri:
                name = re.search(r"files/[A-Za-z0-9_-]+", uri)
                url = f"{GEMINI_API}/{name.group(0)}:download?alt=media" if name else uri
                return gemini_call("GET", url, timeout=300)
    raise ValueError("no video in the answer")


def gemini_job(job_id, data, estimate):
    """Make one piece with Gemini Omni; the call answers when the video is made (about 10 s a second of video)."""
    body = {"model": GEMINI_MODEL,
            "input": [{"type": "user_input", "content": [
                {"type": "video", "mime_type": "video/mp4", "data": base64.b64encode(data).decode()},
                {"type": "text", "text": PROMPT}]}],
            "response_format": {"type": "video", "resolution": GEMINI_RESOLUTION}}
    started, st, cost, error = time.time(), "failed", None, None
    try:
        res = json.loads(gemini_call("POST", f"{GEMINI_API}/interactions", body, timeout=900))
        video = gemini_video(res)
        if not is_mp4(video):
            raise ValueError("not an MP4")
        tmp = video_path(job_id) + ".part"
        with open(tmp, "wb") as f:
            f.write(video)
        os.replace(tmp, video_path(job_id))
        # The answer gives tokens, not money: the piece is charged at the published price a second.
        st, cost = "completed", estimate
        print(f"officein-aivideo: gemini piece done in {time.time() - started:.0f} s", file=sys.stderr, flush=True)
    except urllib.error.HTTPError as e:
        detail = e.read(2000).decode("utf-8", "replace")
        error = f"refused ({e.code})"
        print(f"officein-aivideo: gemini refused {e.code}: {detail[:300]}", file=sys.stderr, flush=True)
    except Exception as e:
        error = "unreachable" if isinstance(e, (urllib.error.URLError, TimeoutError, OSError)) else "no video"
        print(f"officein-aivideo: gemini failed: {e}", file=sys.stderr, flush=True)
    with connect() as db:
        db.execute("UPDATE jobs SET status = ?, cost = ?, error = ?, polled_at = ? WHERE id = ?",
                   (st, cost, error, time.time(), job_id))


_job_locks = {}


def status(job_id):
    with connect() as db:
        row = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    if not row:
        raise Refused(404, "No such video.")
    with _lock:
        lock = _job_locks.setdefault(job_id, threading.Lock())
    with lock:
        with connect() as db:
            row = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row["status"] not in DONE and row["remote_id"] and row["remote_id"] != "gemini" and time.time() - row["polled_at"] >= POLL_EVERY:
            try:
                res = openrouter("GET", "/videos/" + row["remote_id"])
            except Exception as e:
                print(f"officein-aivideo: poll failed: {e}", file=sys.stderr, flush=True)
                res = {"status": row["status"]}
            st = str(res.get("status") or row["status"])
            cost = (res.get("usage") or {}).get("cost")
            error = res.get("error")
            if st in DONE and st != "completed":
                print(f"officein-aivideo: piece {st}: {str(error)[:300]}", file=sys.stderr, flush=True)
            if st == "completed":
                try:
                    url = (res.get("unsigned_urls") or res.get("urls") or [None])[0]
                    if not url:
                        raise ValueError("no video address")
                    data = openrouter("GET", url, timeout=180, raw=True) if "openrouter.ai" in url else urllib.request.urlopen(url, timeout=180).read(MAX_RESULT)
                    if not is_mp4(data):
                        raise ValueError("not an MP4")
                    tmp = video_path(job_id) + ".part"
                    with open(tmp, "wb") as f:
                        f.write(data)
                    os.replace(tmp, video_path(job_id))
                except Exception as e:
                    print(f"officein-aivideo: download failed: {e}", file=sys.stderr, flush=True)
                    st, error = "in_progress", None      # asked again next time
            with connect() as db:
                db.execute("UPDATE jobs SET status = ?, cost = COALESCE(?, cost), error = ?, polled_at = ? WHERE id = ?",
                           (st, float(cost) if cost is not None else None, str(error)[:300] if error else None, time.time(), job_id))
                row = db.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            if row["status"] in DONE:
                drop_input(row["input_token"])
    out = {"status": row["status"]}
    if row["cost"] is not None:
        out["cost"] = row["cost"]
    if row["status"] in ("failed", "cancelled", "expired"):
        out["error"] = "The video service could not make this piece."
    return out


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def guarded(self, fn):
        try:
            return fn()
        except Refused as e:
            return self.send(e.code, {"error": str(e)})

    def do_GET(self):
        path = self.path.partition("?")[0].rstrip("/")
        if path == "":
            with connect() as db:
                spent = spent_today(db)
                credit = credit_left(db) if KEY else None
            return self.send(200, {"enabled": bool(KEY), "pricePerSecond": PRICE_PER_SECOND, "maxSeconds": MAX_SECONDS,
                                   "dailyLimit": DAILY_LIMIT, "spentToday": round(spent, 2),
                                   "creditLeft": None if credit is None else round(credit, 2)})
        i = re.match(r"^/inputs/([A-Za-z0-9_-]+)\.mp4$", path)
        if i:
            if not TOKEN.match(i.group(1)):
                return self.send(404, {"error": "not found"})
            try:
                with open(input_path(i.group(1)), "rb") as f:
                    data = f.read()
            except FileNotFoundError:
                return self.send(404, {"error": "not found"})
            self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return self.wfile.write(data)
        m = re.match(r"^/jobs/([A-Za-z0-9_-]+)(/video)?$", path)
        if not m or not JOB_ID.match(m.group(1)):
            return self.send(404, {"error": "not found"})
        if not m.group(2):
            return self.guarded(lambda: self.send(200, status(m.group(1))))
        try:
            with open(video_path(m.group(1)), "rb") as f:
                data = f.read()
        except FileNotFoundError:
            return self.send(404, {"error": "The video is not ready, or no longer kept."})
        self.send_response(200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Cache-Control", "private, max-age=3600")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        path, _, query = self.path.partition("?")
        if path.rstrip("/") != "/jobs":
            return self.send(404, {"error": "not found"})
        ip = self.headers.get("X-Real-IP") or self.client_address[0]
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_BODY:
            return self.send(413, {"error": "Each piece must be at most 25 MB."})
        data = self.rfile.read(n)
        m = re.search(r"(?:^|&)seconds=(\d{1,2})(?:&|$)", query)
        if not m:
            return self.send(400, {"error": "Say how many seconds the piece is."})
        if not ip_slot(ip):
            return self.send(429, {"error": "Too many realistic videos from here; please try again in an hour."})
        return self.guarded(lambda: self.send(200, submit(data, int(m.group(1)))))

    def log_message(self, fmt, *args):  # no per-request access log (no client addresses in the journal)
        pass

    def log_error(self, fmt, *args):
        print("officein-aivideo: " + (fmt % args), file=sys.stderr, flush=True)


if __name__ == "__main__":
    init()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
