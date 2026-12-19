"""FastAPI server for the workstation chatbot.

Run from /Users/advaith/sculta/b123d:
    .venv/bin/uvicorn app.main:app --port 8000
"""
from __future__ import annotations

import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import anthropic
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .agent import BUILDS_DIR, Agent
from .drawjob import draw
from .spec import FIELDS, status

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


class ChatIn(BaseModel):
    session_id: str
    message: str = Field(min_length=1, max_length=4000)


def _state(sid: str) -> dict:
    s = agent.sessions[sid]
    return {"session_id": sid, "spec": status(s.values), "labels": {k: v[0] for k, v in FIELDS.items()},
            "build": s.builds[-1] if s.builds else None}


@app.post("/api/sessions")
async def new_session():
    return _state(agent.new_session().id)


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
        return FileResponse(WEB_DIST / "index.html")
