"""Realistic walkthrough videos for the Workplace plan (medharank.com/officein/api/ai-video/).

The editor makes a walkthrough video of a plan in the browser (plain 3D) and cuts it into pieces of at most
15 seconds. Each piece comes here; this service asks an AI video model on OpenRouter (FLUX Video Edit; Gemini
Omni was failing nearly every edit) to redo it as real camera footage, keeping the camera, the rooms and the
furniture, and hands the result back. The editor joins the pieces again. The OpenRouter key stays on this
server; the prompt is fixed here. FLUX fetches the piece from a public address: GET /inputs/<token>.mp4, a
random token that is only given to OpenRouter, the file deleted when the piece is done.

    GET  /                  {enabled, pricePerSecond, maxSeconds, dailyLimit, spentToday}
    POST /jobs?seconds=N    body: one MP4 piece (video/mp4, 3–15 s, at most 25 MB) → {id, estimate}
    GET  /jobs/<id>         {status: pending|in_progress|completed|failed|…, cost?, error?}
    GET  /jobs/<id>/video   the finished piece (MP4)
    GET  /inputs/<token>.mp4  a piece being made, for the model to fetch

Money is limited: each day (UTC) at most DAILY_LIMIT_USD is spent (pieces under way count at their
estimate), and each visitor may send at most JOBS_PER_IP_HOUR pieces an hour. Pieces and results are
deleted after KEEP_HOURS. Standard library only; no client addresses are stored.

Environment:
    OR_KEY            the OpenRouter API key (from an EnvironmentFile readable by root only)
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
KEY = os.environ.get("OR_KEY", "").strip()
DAILY_LIMIT = float(os.environ.get("DAILY_LIMIT_USD", "10"))
JOBS_PER_IP_HOUR = int(os.environ.get("JOBS_PER_IP_HOUR", "12"))
KEEP_HOURS = float(os.environ.get("KEEP_HOURS", "48"))
MODEL = os.environ.get("AIVIDEO_MODEL", "black-forest-labs/flux-video-edit")
API = os.environ.get("OPENROUTER_API", "https://openrouter.ai/api/v1")
PUBLIC_BASE = os.environ.get("PUBLIC_BASE", "https://medharank.com/officein/api/ai-video").rstrip("/")
# OpenRouter's price a second of output: FLUX Video Edit 3 cents (no sound: the editor adds music); Gemini Omni
# 1.2 Flash at 720p with sound.
PRICES = {"black-forest-labs/flux-video-edit": 0.03, "google/gemini-omni-1.2-flash": 0.069504}
PRICE_PER_SECOND = PRICES.get(MODEL, 0.07)
INLINE = MODEL.startswith("google/gemini-omni")   # Gemini Omni takes the video in the request; others fetch it
TOKEN = re.compile(r"^[A-Za-z0-9_-]{24,64}$")
# FLUX Video Edit refuses a 15 s piece (HTTP 422) and takes 14 s ones; Gemini Omni takes up to 15 s.
MAX_SECONDS = 15 if INLINE else 14
MAX_BODY = 25 * 1024 * 1024
MAX_RESULT = 200 * 1024 * 1024
MAX_PENDING = 8
POLL_EVERY = 8                  # seconds between asking OpenRouter about one job
JOB_ID = re.compile(r"^[A-Za-z0-9_-]{16,40}$")
DONE = {"completed", "failed", "cancelled", "expired"}

PROMPT = (
    "Turn this basic 3D office walkthrough into a premium, photorealistic architectural visualization film of a high-end "
    "corporate office: professional architectural interior photography, not a CAD walkthrough. "
    "Preserve architectural accuracy above everything else. Keep the exact floor plan, room arrangement, walls, partitions, "
    "glass walls, doors, columns, meeting rooms, cabins and collaboration spaces, and every workstation, desk, screen, "
    "pedestal, chair, table, sofa and storage unit exactly where it is, at the same size, shape and colour. Do not redesign, "
    "invent, add, remove, replace or rearrange anything: no extra objects, plants, artwork, computers or people. "
    "Keep the camera exactly as it moves in this video: the same path, framing, height, speed and timing, smooth and "
    "stable, never passing through walls or furniture; keep the elevated establishing and closing views as they are. "
    "Materials: real versions of the finishes shown (realistic wood flooring where the floor is wood), fabric and leather upholstery, laminate and wood desk tops, clear glass with soft "
    "reflections, brushed and powder-coated metal, matte painted walls, a clean white ceiling with recessed LED panels. "
    "Lighting: bright, soft natural daylight with balanced warm-neutral corporate interior lighting, realistic soft "
    "shadows, ambient occlusion and subtle reflections; a bright, welcoming, sophisticated workplace. "
    "Keep any white text (room names in the lower left, titles in the centre) exactly as it is. "
    "Audio: silence or very quiet room tone only; no music, narration, dialogue or sound effects (music is added afterwards)."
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
    it has not been charged for yet; None when the key has no limit or cannot be asked."""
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
        if row["status"] not in DONE and row["remote_id"] and time.time() - row["polled_at"] >= POLL_EVERY:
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
