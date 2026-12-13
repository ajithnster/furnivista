"""Realistic walkthrough videos for the Workplace plan (medharank.com/officein/api/ai-video/).

The editor makes a walkthrough video of a plan in the browser (plain 3D) and cuts it into pieces of at most
15 seconds. Each piece comes here; this service asks an AI video model (Gemini Omni on OpenRouter) to redo it
as real camera footage, keeping the camera, the rooms and the furniture, and hands the result back. The
editor joins the pieces again. The OpenRouter key stays on this server; the prompt is fixed here.

    GET  /                  {enabled, pricePerSecond, maxSeconds, dailyLimit, spentToday}
    POST /jobs?seconds=N    body: one MP4 piece (video/mp4, 3–15 s, at most 25 MB) → {id, estimate}
    GET  /jobs/<id>         {status: pending|in_progress|completed|failed|…, cost?, error?}
    GET  /jobs/<id>/video   the finished piece (MP4)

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
    AIVIDEO_MODEL     default google/gemini-omni-1.2-flash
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
MODEL = os.environ.get("AIVIDEO_MODEL", "google/gemini-omni-1.2-flash")
API = os.environ.get("OPENROUTER_API", "https://openrouter.ai/api/v1")
PRICE_PER_SECOND = 0.069504     # 720p with sound, OpenRouter's price for Gemini Omni 1.2 Flash
MAX_SECONDS = 15
MAX_BODY = 25 * 1024 * 1024
MAX_RESULT = 200 * 1024 * 1024
MAX_PENDING = 8
POLL_EVERY = 8                  # seconds between asking OpenRouter about one job
JOB_ID = re.compile(r"^[A-Za-z0-9_-]{16,40}$")
DONE = {"completed", "failed", "cancelled", "expired"}

PROMPT = (
    "Make this architectural walkthrough look like real camera footage of a modern, newly furnished corporate office in India. "
    "Keep the exact same camera path, timing, room layout, walls, doors and proportions. "
    "Keep every piece of furniture exactly as it is, in the same place, size, shape and colour: workstations, desks, screens, "
    "pedestals, chairs, tables, sofas and storage. Do not add, remove, replace or restyle any furniture, and do not add any "
    "objects, plants, screens, computers or people. "
    "Photorealistic materials and lighting only: real flooring, matte painted walls, a white ceiling with recessed LED panel "
    "lights, soft natural daylight, realistic shadows and reflections, steady gimbal camera at eye height. "
    "Keep any white room-name caption in the lower left corner exactly as it is. "
    "Audio: quiet office ambience only, no music, no speech."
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
    with connect() as db:
        db.executescript(SCHEMA)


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
    for r in db.execute("SELECT id FROM jobs WHERE created_at < ?", (old,)).fetchall():
        with contextlib.suppress(FileNotFoundError):
            os.remove(video_path(r["id"]))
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
            db.execute("INSERT INTO jobs (id, created_at, day, seconds, estimate, status) VALUES (?, ?, ?, ?, ?, 'submitting')",
                       (job_id, time.time(), today(), seconds, estimate))
    try:
        res = openrouter("POST", "/videos", {
            "model": MODEL, "task": "edit", "duration": seconds, "resolution": "720p", "prompt": PROMPT,
            "input_references": [{"type": "video_url", "video_url": {"url": "data:video/mp4;base64," + base64.b64encode(data).decode()}}],
        }, timeout=180)
    except urllib.error.HTTPError as e:
        detail = e.read(2000).decode("utf-8", "replace")
        print(f"officein-aivideo: submit refused {e.code}: {detail[:300]}", file=sys.stderr, flush=True)
        with connect() as db:
            db.execute("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?", (f"refused ({e.code})", job_id))
        raise Refused(502, "The video service refused this piece; please try again later.") from None
    except Exception as e:
        print(f"officein-aivideo: submit failed: {e}", file=sys.stderr, flush=True)
        with connect() as db:
            db.execute("UPDATE jobs SET status = 'failed', error = 'unreachable' WHERE id = ?", (job_id,))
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
            return self.send(200, {"enabled": bool(KEY), "pricePerSecond": PRICE_PER_SECOND, "maxSeconds": MAX_SECONDS,
                                   "dailyLimit": DAILY_LIMIT, "spentToday": round(spent, 2)})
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
