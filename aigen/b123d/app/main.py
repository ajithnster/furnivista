"""FastAPI server for the workstation chatbot.

Run from /Users/advaith/sculta/b123d:
    .venv/bin/uvicorn app.main:app --port 8000
"""
from __future__ import annotations

import json
import multiprocessing
import re
import threading
from datetime import datetime, timezone
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import anthropic
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .agent import BUILDS_DIR, MODELS, Agent
from .drawjob import draw
from .spec import ENUMS, FIELDS, status
from colors import NAMED, RAL
from workstation import COLOR_FIELDS, LIMITS
from workstation import WorkstationSpec, summary

WEB_DIST = Path(__file__).resolve().parents[1] / "web" / "dist"


# "spawn", not Linux's default "fork": a forked worker copies the server mid-flight (its threads' locks, OCCT
# state) and can hang for ever on a lock no thread will release, leaving the drawing "pending". macOS spawns.
drawing_pool = ProcessPoolExecutor(max_workers=1, mp_context=multiprocessing.get_context("spawn"))


def start_drawing(build: dict) -> None:
    """Make the 2D drawing in the background; the chat reply does not wait for it."""
    fut = drawing_pool.submit(draw, str(BUILDS_DIR / build["id"]), build["spec"])

    def done(f):
        if f.exception():
            build["drawing"] = "failed"
        else:
            build["drawing"] = "ready"
            build["files"].update({k: f"files/{build['id']}/drawing.{k}" for k in ("png", "svg", "dxf")})
    fut.add_done_callback(done)


agent = Agent(on_build=start_drawing)
app = FastAPI(title="Workstation chatbot")
BUILDS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/files", StaticFiles(directory=BUILDS_DIR), name="files")


# ------------------------------------------------------------ products
# Workstations added to the officein products: a shared list (everyone behind the officein login sees it),
# each one a finished build in BUILDS_DIR. The editor lists them in its Products stage and imports the
# GLB into a plan when one is placed.
PRODUCTS_FILE = BUILDS_DIR.parent / "products.json"
_products_lock = threading.Lock()
BUILD_ID = re.compile(r"^[0-9a-f]{10}$")


def _read_products() -> list[dict]:
    try:
        return json.loads(PRODUCTS_FILE.read_text())
    except FileNotFoundError:
        return []


def _write_products(items: list[dict]) -> None:
    tmp = PRODUCTS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, indent=2))
    tmp.replace(PRODUCTS_FILE)


class ProductIn(BaseModel):
    build_id: str = Field(pattern=r"^[0-9a-f]{10}$")


@app.get("/api/products")
async def list_products():
    return {"products": _read_products()}


@app.post("/api/products")
async def add_product(body: ProductIn):
    out = BUILDS_DIR / body.build_id
    if not (out / "workstation.glb").is_file() or not (out / "spec.json").is_file():
        raise HTTPException(404, "unknown build")
    raw = json.loads((out / "spec.json").read_text())
    spec = WorkstationSpec(**raw)
    with _products_lock:
        items = _read_products()
        found = next((p for p in items if p["id"] == body.build_id), None)
        if found:
            return {"product": found, "added": False}
        product = {
            "id": body.build_id,
            "name": f"AI workstation {spec.width_mm:g} × {spec.depth_mm:g}",
            "summary": summary(spec),
            "width_mm": spec.width_mm, "depth_mm": spec.depth_mm,
            "work_surface_height_mm": spec.work_surface_height_mm,
            "glb": f"files/{body.build_id}/workstation.glb",
            "added_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        items.insert(0, product)
        _write_products(items)
    return {"product": product, "added": True}


@app.delete("/api/products/{pid}")
async def remove_product(pid: str):
    if not BUILD_ID.match(pid):
        raise HTTPException(404, "unknown product")
    with _products_lock:
        items = _read_products()
        kept = [p for p in items if p["id"] != pid]
        if len(kept) == len(items):
            raise HTTPException(404, "unknown product")
        _write_products(kept)
    return {"removed": pid}


class ChatIn(BaseModel):
    session_id: str
    message: str = Field(min_length=1, max_length=4000)


# Choices for the specification form's dropdowns.
_STEPS = {"width_mm": 100, "depth_mm": 50, "work_surface_height_mm": 25, "glass_height_mm": 50,
          "glass_width_mm": 100, "drawer_width_mm": 50, "drawer_height_mm": 25, "pedestal_width_mm": 50,
          "pedestal_drawers": 1}
_PRESETS = {"top_thickness_mm": [18, 19, 22, 25, 30, 38, 40], "glass_thickness_mm": [6, 8, 10, 12]}


def _options() -> dict:
    out: dict = {}
    for f in FIELDS:
        if f in ENUMS:
            out[f] = {"kind": "enum", "choices": ENUMS[f]}
        elif f in LIMITS:
            lo, hi = LIMITS[f]
            vals = _PRESETS.get(f) or list(range(int(lo), int(hi) + 1, _STEPS.get(f, 50)))
            out[f] = {"kind": "number", "choices": vals}
        elif f in COLOR_FIELDS:
            names = [n for n in NAMED if (f == "glass_color") == n.endswith(" tint")]
            out[f] = {"kind": "color", "choices": [[n, n, NAMED[n]] for n in names]
                      + [[f"RAL {k}", f"RAL {k} {name}", h] for k, (name, h) in RAL.items()]}
    return out


OPTIONS = _options()


def _state(sid: str) -> dict:
    s = agent.sessions[sid]
    return {"session_id": sid, "spec": status(s.values), "labels": {k: v[0] for k, v in FIELDS.items()},
            "build": s.builds[-1] if s.builds else None,
            "model": s.model, "models": MODELS, "cost_usd": round(s.cost_usd, 4), "options": OPTIONS}


class SessionIn(BaseModel):
    model: str | None = None


class ModelIn(BaseModel):
    model: str


@app.post("/api/sessions")
async def new_session(body: SessionIn | None = None):
    return _state(agent.new_session(body.model if body else None).id)


class SpecIn(BaseModel):
    values: dict = {}
    build: bool = False


@app.post("/api/sessions/{sid}/spec")
async def edit_spec(sid: str, body: SpecIn):
    """Edit the spec from the form and optionally rebuild, without a Claude call."""
    if sid not in agent.sessions:
        raise HTTPException(404, "unknown session")
    problems = await agent.edit_spec(agent.sessions[sid], body.values, body.build)
    return {"rejected": problems, **_state(sid)}


@app.put("/api/sessions/{sid}/model")
async def set_model(sid: str, body: ModelIn):
    if sid not in agent.sessions:
        raise HTTPException(404, "unknown session")
    if body.model not in MODELS:
        raise HTTPException(422, "unknown model")
    agent.sessions[sid].model = body.model
    return _state(sid)


@app.get("/api/sessions/{sid}")
async def get_session(sid: str):
    if sid not in agent.sessions:
        raise HTTPException(404, "unknown session")
    return _state(sid)


@app.post("/api/chat")
async def chat(body: ChatIn):
    if body.session_id not in agent.sessions:
        raise HTTPException(404, "unknown session")
    s = agent.sessions[body.session_id]
    try:
        reply = await agent.chat(s, body.message)
    except anthropic.AuthenticationError:
        raise HTTPException(502, "Claude API credentials are missing or invalid. Set ANTHROPIC_API_KEY and restart.")
    except anthropic.RateLimitError:
        raise HTTPException(503, "Claude API rate limit reached. Try again shortly.")
    except anthropic.APIConnectionError:
        raise HTTPException(502, "Could not reach the Claude API.")
    except anthropic.APIStatusError as e:
        raise HTTPException(502, f"Claude API error {e.status_code}: {e.message}")
    return {"reply": reply, **_state(body.session_id)}


# Serve the built React app (web/dist) when present; in development use the Vite dev server.
if WEB_DIST.exists():
    app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/")
    async def index():
        # Revalidate every time, so a deploy shows at once; the hashed assets it names can stay cached.
        return FileResponse(WEB_DIST / "index.html", headers={"Cache-Control": "no-cache"})
