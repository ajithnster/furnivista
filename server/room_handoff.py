"""Phone → desktop room photo hand-off ("View in your room", QR code on the showroom screen).

The desktop page creates a session for the piece the customer is looking at and shows a QR code
for the phone page (/showroomin/m/#s=<id>&t=<phone token>). The phone uploads a room photo; the
desktop, waiting on a long poll, fetches it and shows the piece in that room.

    POST /handoff                {productId, variantId?, finish?, room?}
                                 200 → {id, phoneToken, desktopKey, ...state}
    GET  /handoff/<id>[?since=<rev>]
                                 state for the caller's role; with since=, waits up to WAIT_S for a
                                 change (long poll). 404 unknown · 410 expired
    POST /handoff/<id>/product   desktop: change the piece/finish while waiting for a photo
    POST /handoff/<id>/photo     phone: JPEG/PNG/WebP bytes → status "uploaded" (re-upload = retake)
    GET  /handoff/<id>/photo     desktop: the photo bytes
    POST /handoff/<id>/status    desktop: {status: "processing" | "completed" | "uploaded"}

Every call except create sends its secret in the X-Handoff-Token header (never in the URL, so it
is not in access logs). Two secrets per session: the phone token (in the QR code) can only read
the product and upload; the desktop key (kept by the page that created the session) can only
read the status and fetch the photo. Only SHA-256 hashes of the secrets are stored.

Sessions expire TTL_S after creation; then the photo is deleted and the session reads "expired"
for an hour. Photos are kept only in HANDOFF_DIR/<id>/ (served only through this API) and are
never used for anything else. Standard library only, like clear_room.py.
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import threading
import time

STATUSES = ("pending", "uploaded", "processing", "completed", "expired")
ID_RE = re.compile(r"[A-Za-z0-9_-]{16}")
ROOMS = ("living-room", "bedroom", "dining")


class HandoffError(Exception):
    def __init__(self, code: int, msg: str):
        super().__init__(msg)
        self.code, self.msg = code, msg


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class HandoffStore:
    def __init__(self, root: str, products_file: str, clean_finish, image_type, *, ttl_s: int = 20 * 60,
                 max_sessions: int = 300, create_per_ip_hour: int = 20, max_uploads: int = 6,
                 max_bytes: int = 5 * 1024 * 1024, wait_s: float = 25.0):
        self.root, self.products_file = root, products_file
        self.clean_finish, self.image_type = clean_finish, image_type
        self.ttl_s, self.max_sessions, self.create_per_ip_hour = ttl_s, max_sessions, create_per_ip_hour
        self.max_uploads, self.max_bytes, self.wait_s = max_uploads, max_bytes, wait_s
        self.cond = threading.Condition()
        self.sessions: dict[str, dict] = {}
        self.tombstones: dict[str, float] = {}        # id → when it expired (reads "expired" for an hour)
        self.creates: dict[str, list[float]] = {}
        os.makedirs(root, mode=0o750, exist_ok=True)
        self._load()

    # ---------- persistence (survives a service restart) ----------
    def _dir(self, sid: str) -> str:
        return os.path.join(self.root, sid)

    def _save(self, s: dict) -> None:
        d = self._dir(s["id"])
        os.makedirs(d, mode=0o750, exist_ok=True)
        tmp = os.path.join(d, "session.json.tmp")
        with open(tmp, "w") as f:
            json.dump(s, f)
        os.replace(tmp, os.path.join(d, "session.json"))

    def _load(self) -> None:
        for sid in os.listdir(self.root):
            if not ID_RE.fullmatch(sid):
                continue
            try:
                with open(os.path.join(self._dir(sid), "session.json")) as f:
                    self.sessions[sid] = json.load(f)
            except (OSError, ValueError):
                shutil.rmtree(self._dir(sid), ignore_errors=True)
        with self.cond:
            self._sweep(time.time())

    def _sweep(self, now: float) -> None:
        """Expire old sessions (deleting their photos). Caller holds self.cond."""
        changed = False
        for sid, s in list(self.sessions.items()):
            if now >= s["expiresAt"]:
                del self.sessions[sid]
                shutil.rmtree(self._dir(sid), ignore_errors=True)
                self.tombstones[sid] = now
                changed = True
        for sid, t in list(self.tombstones.items()):
            if now - t > 3600:
                del self.tombstones[sid]
        if changed:
            self.cond.notify_all()                   # wake long polls so they see "expired"

    # ---------- products ----------
    def _product(self, product_id, variant_id) -> dict:
        try:
            with open(self.products_file) as f:
                catalog = json.load(f)
        except (OSError, ValueError):
            raise HandoffError(503, "Product data is unavailable right now. Please try again.")
        p = next((p for p in catalog.get("products", []) if p.get("productId") == str(product_id or "")), None)
        if p is None:
            raise HandoffError(400, "Unknown product.")
        variants = p.get("variants") or []
        v = next((v for v in variants if v["id"] == str(variant_id or "")), None)
        if v is None and variant_id:
            raise HandoffError(400, "Unknown variant for this product.")
        if v is None:      # the variant the showroom picture shows (as on the quote page), else the first
            want = p.get("pictured") or {}
            names = [o["name"] for o in p.get("options", [])]
            v = next((v for v in variants if want and all(
                v["options"][names.index(k)] == val for k, val in want.items() if k in names)), None) \
                or (variants[0] if variants else None)
        return {"productId": p["productId"], "handle": p.get("handle"), "code": p.get("code"),
                "name": p.get("name"), "image": p.get("image"), "category": p.get("category"),
                "variantId": v["id"] if v else None,
                "variant": v["title"] if v and v["title"] != "Default Title" else "",
                "price": v["price"] if v else None, "currency": catalog.get("currency")}

    def _selection(self, body: dict) -> dict:
        if not isinstance(body, dict):
            raise HandoffError(400, "Invalid request.")
        product = self._product(body.get("productId"), body.get("variantId"))
        try:
            finish = self.clean_finish(body.get("finish"))
        except ValueError as e:
            raise HandoffError(400, str(e))
        room = body.get("room")
        if room is not None and room not in ROOMS:
            raise HandoffError(400, "Unknown room.")
        return {"product": product, "finish": finish, "room": room}

    # ---------- access ----------
    def _get(self, sid: str, token: str) -> tuple[dict, str]:
        """The live session and the caller's role ("phone" or "desktop"). Caller holds self.cond."""
        self._sweep(time.time())
        if not (isinstance(sid, str) and ID_RE.fullmatch(sid)):
            raise HandoffError(404, "This link is not valid.")
        s = self.sessions.get(sid)
        if s is None:
            if sid in self.tombstones:
                raise HandoffError(410, "This code has expired. Show a new code on the showroom screen.")
            raise HandoffError(404, "This link is not valid or has expired.")
        h = _hash(token or "")
        if hmac.compare_digest(h, s["desktopHash"]):
            return s, "desktop"
        if hmac.compare_digest(h, s["phoneHash"]):
            return s, "phone"
        raise HandoffError(403, "This link is not valid.")    # same session id, wrong secret

    def _view(self, s: dict, role: str) -> dict:
        out = {"id": s["id"], "status": s["status"], "rev": s["rev"], "expiresAt": int(s["expiresAt"]),
               "product": s["product"], "finish": s["finish"], "hasPhoto": s["photoVersion"] > 0,
               "uploadsLeft": max(0, self.max_uploads - s["uploads"])}
        if role == "desktop":
            out.update(room=s["room"], photoVersion=s["photoVersion"])
        return out

    def _touch(self, s: dict) -> None:
        s["rev"] += 1
        s["updatedAt"] = time.time()
        self._save(s)
        self.cond.notify_all()

    # ---------- API ----------
    def create(self, body: dict, ip: str) -> dict:
        sel = self._selection(body)
        now = time.time()
        with self.cond:
            self._sweep(now)
            hits = [t for t in self.creates.get(ip, []) if now - t < 3600]
            if len(hits) >= self.create_per_ip_hour:
                raise HandoffError(429, "Too many QR codes requested. Please try again later.")
            if len(self.sessions) >= self.max_sessions:
                raise HandoffError(503, "The phone upload is busy right now. Please try again in a few minutes.")
            self.creates[ip] = hits + [now]
            self.creates = {k: v for k, v in self.creates.items() if v and now - v[-1] < 3600}
            sid = secrets.token_urlsafe(12)                        # 16 chars, 96 bits
            phone, desktop = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
            s = {"id": sid, "phoneHash": _hash(phone), "desktopHash": _hash(desktop),
                 "createdAt": now, "updatedAt": now, "expiresAt": now + self.ttl_s,
                 "status": "pending", "rev": 1, "uploads": 0, "photoVersion": 0, "photoType": None, **sel}
            self.sessions[sid] = s
            self._save(s)
            return {**self._view(s, "desktop"), "phoneToken": phone, "desktopKey": desktop}

    def get(self, sid: str, token: str, since: int | None = None) -> dict:
        deadline = time.time() + self.wait_s
        with self.cond:
            s, role = self._get(sid, token)
            while since is not None and s["rev"] == since:
                left = min(deadline, s["expiresAt"]) - time.time()
                if left <= 0:
                    break
                self.cond.wait(left)
                s, role = self._get(sid, token)     # raises 410 if it expired while waiting
            return self._view(s, role)

    def set_product(self, sid: str, token: str, body: dict) -> dict:
        sel = self._selection(body)
        with self.cond:
            s, role = self._get(sid, token)
            if role != "desktop":
                raise HandoffError(403, "Not allowed.")
            if s["status"] in ("processing",):
                raise HandoffError(409, "The AI visualization is running. Please wait for it to finish.")
            s.update(sel)
            self._touch(s)
            return self._view(s, role)

    def upload(self, sid: str, token: str, data: bytes) -> dict:
        if not data:
            raise HandoffError(400, "No photo received.")
        if len(data) > self.max_bytes:
            raise HandoffError(413, "That photo is too large.")
        mime = self.image_type(data)
        if not mime:
            raise HandoffError(415, "Please send a JPEG, PNG or WebP photo.")
        with self.cond:
            s, role = self._get(sid, token)
            if role != "phone":
                raise HandoffError(403, "Not allowed.")
            if s["status"] == "processing":
                raise HandoffError(409, "The showroom is working on your last photo. Please wait a moment.")
            if s["uploads"] >= self.max_uploads:
                raise HandoffError(429, "You've sent the most photos allowed for this code. Show a new code on the showroom screen.")
            d = self._dir(sid)
            tmp = os.path.join(d, "photo.tmp")
            with open(tmp, "wb") as f:                   # written fully, then swapped in: an interrupted
                f.write(data)                           # upload never leaves a half photo behind
            os.replace(tmp, os.path.join(d, "photo"))
            s.update(status="uploaded", uploads=s["uploads"] + 1, photoVersion=s["photoVersion"] + 1,
                     photoType=mime, uploadedAt=time.time())
            self._touch(s)
            return self._view(s, role)

    def photo(self, sid: str, token: str) -> tuple[bytes, str]:
        with self.cond:
            s, role = self._get(sid, token)
            if role != "desktop":
                raise HandoffError(403, "Not allowed.")
            if not s["photoVersion"]:
                raise HandoffError(404, "No photo yet.")
            with open(os.path.join(self._dir(sid), "photo"), "rb") as f:
                return f.read(), s["photoType"]

    def set_status(self, sid: str, token: str, body: dict) -> dict:
        status = body.get("status") if isinstance(body, dict) else None
        with self.cond:
            s, role = self._get(sid, token)
            if role != "desktop":
                raise HandoffError(403, "Not allowed.")
            if status not in ("uploaded", "processing", "completed"):
                raise HandoffError(400, "Invalid status.")
            if not s["photoVersion"]:
                raise HandoffError(409, "No photo yet.")
            s["status"] = status
            self._touch(s)
            return self._view(s, role)
