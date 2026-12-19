"""Claude tool loop for the workstation chatbot.

The model gathers the spec through `record_spec` and builds with
`build_workstation`. The server, not the model, decides whether the spec is
complete: `build_workstation` refuses until every required field is recorded
and valid, so an incomplete spec can never be built.
"""
from __future__ import annotations

import asyncio
import json
import logging
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import anthropic

from colors import HELP as COLOR_HELP
from workstation import INTEGER_FIELDS, LIMITS, build_and_export, summary

from .spec import ENUMS, FIELDS, apply_patch, spec_dict, status, to_spec

MODEL = "claude-opus-5-5"
MAX_STEPS = 8
BUILDS_DIR = Path(__file__).resolve().parents[2] / "out" / "builds"


# USD per million tokens: input, 5-minute cache write, cache read, output.
PRICES = {
    "claude-opus-5-5": (4.0, 5.0, 0.20, 20.0),
    "claude-sonnet-5-5": (2.0, 2.5, 0.10, 10.0),
    "claude-haiku-5-5": (0.10, 0.125, 0.01, 0.50),
}
log = logging.getLogger("aigen.usage")


# The models a chat can run on, cheapest last. Haiku has no server-side refusal fallback.
MODELS = {
    "claude-opus-5-5": "Best",
    "claude-sonnet-5-5": "Balanced",
    "claude-haiku-5-5": "Economy",
}
FALLBACK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5"}


def _log_usage(resp) -> float:
    """One line per Claude call with its tokens and estimated cost, in the service journal.
    Returns the estimated cost in USD (0 if the model's price is unknown)."""
    u = resp.usage
    write = u.cache_creation_input_tokens or 0
    read = u.cache_read_input_tokens or 0
    p = PRICES.get(resp.model)
    cost = (p and (u.input_tokens * p[0] + write * p[1] + read * p[2]
                   + u.output_tokens * p[3]) / 1e6)
    log.warning("claude %s in=%d cache_write=%d cache_read=%d out=%d cost=%s",
                resp.model, u.input_tokens, write, read, u.output_tokens,
                f"${cost:.4f}" if cost is not None else "?")
    return cost or 0.0


def _rng(f):
    return f"{LIMITS[f][0]}-{LIMITS[f][1]}"


SYSTEM = f"""You help people specify an industrial workstation, then build its 3D CAD model.

The workstation is a steel frame (60x40 RHS legs and beams, 40x40 SHS top frame) carrying a rectangular \
tabletop, with optional standard fixtures. All lengths are in mm.

Base parameters (always needed):
- width_mm {_rng('width_mm')}, depth_mm {_rng('depth_mm')}, work_surface_height_mm (floor to top of \
the work surface) {_rng('work_surface_height_mm')}, top_thickness_mm {_rng('top_thickness_mm')}
- top_material: {', '.join(ENUMS['top_material'])}. With laminate it also needs top_color.
- frame_color: the powder-coat colour of the steel frame.

Colours (top_color, frame_color, glass_color and the optional finishes below) are given as \
{COLOR_HELP}. If the user names a colour loosely ("blue", "dark green"), suggest the closest one or two \
RAL colours from the list and record the one they pick. Tell the user that on-screen RAL colours are \
approximate.

Fixtures (each one needs an answer, even if it is none):
- glass_screen: none or rear (a toughened glass separator standing in clamps on the far edge of the top). \
With rear it also needs glass_height_mm (top of the glass above the work surface, {_rng('glass_height_mm')}), \
glass_width_mm ({_rng('glass_width_mm')}, at most the table width), glass_thickness_mm \
({_rng('glass_thickness_mm')}, usually 6, 8 or 10) and glass_finish: clear, frosted, or tinted \
(see-through in a colour; then also glass_color, for example grey tint, bronze tint, blue tint, green tint \
or any colour above).
- drawers: none, left, right, centre or left_and_right (hung under the top). Also needs drawer_width_mm \
({_rng('drawer_width_mm')}) and drawer_height_mm ({_rng('drawer_height_mm')}); the build check reports \
if they do not fit the table.
- lower_shelf: none or yes (full-width shelf in the top material, on the lower stretchers).
- monitor_arms: none, single or dual (pole-mounted arm at the rear of the top).
- feet: floor_plates (bolt-down plates) or castors (swivel castors; the work surface height stays the same).
- pedestal: none, left, right or left_and_right (a floor-standing steel drawer cabinet under the top, \
fixed to the frame). Also needs pedestal_width_mm ({_rng('pedestal_width_mm')}) and pedestal_drawers \
(a whole number, {_rng('pedestal_drawers')}). A pedestal cannot be combined with the lower shelf, must not \
be on the same side as under-top drawers, and must leave 500 mm knee space; the build check reports if it \
does not fit.

Optional finishes (never ask about these; set them only when the user asks, and mention once after the \
first build that they can be changed): drawer_color (default: frame colour), shelf_material and \
shelf_color (default: same as the top), monitor_arm_color (default: aluminium), pedestal_color \
(default: frame colour). Send an empty string to \
reset one to its default.

Reference configuration: 1800 x 750, work surface 915, 25 thick laminate in light grey, graphite \
frame, no fixtures, floor plates. Typical fixture values: glass 8 mm clear, 300 high, as wide as the table; \
drawers 450 wide, 150 high; pedestal 450 wide with 3 drawers.

How to work:
- Record every value the user gives you with record_spec as soon as they give it, converting units to mm. \
Its result lists the fields still missing or invalid.
- Record only values the user stated or clearly agreed to. Never fill a gap with a guess or a default on \
your own. You may suggest a value; record it once the user accepts it. If the user says to use defaults \
or "you decide" for the rest, that counts as agreement: record the reference or typical values for the \
remaining fields and tell them which ones you chose. When the user says they want only certain fixtures \
(for example "just a glass screen") or "no fixtures", record the other fixtures as none. "Under-desk \
drawers" is ambiguous: ask whether they mean drawers hung under the top or a floor-standing pedestal.
- "Same width as the table" means glass_width_mm equal to width_mm. If the table width changes later and \
the screen was set to the table width, ask whether the screen should follow.
- While fields are missing, ask about them: two or three related things per message, base parameters \
first, then the fixtures in one short question listing them. Mention ranges or options when it helps.
- If a value is out of range or does not fit, explain the limit and ask for a new value.
- Requests outside these parameters (towers or overhead uprights, pegboards, side screens, lighting, \
other shapes) cannot be modelled yet: say so plainly and continue with what can be built.
- When record_spec reports the spec complete, call build_workstation straight away, without asking for \
confirmation. Then report the result in a few lines: the overall size, and whether the assembly \
checks passed. The user sees the 3D model and download links next to the chat, so do not list files.
- After a build, the user may ask for changes: record them and build again.
- Keep replies short and plain. No markdown headings or tables."""


def _prop(f):
    if f in ENUMS:
        p = {"type": "string", "enum": ENUMS[f]}
    elif f in LIMITS:
        p = {"type": "integer"} if f in INTEGER_FIELDS else {"type": "number"}
    else:
        p = {"type": "string"}
    p["description"] = FIELDS[f][1]
    return p


TOOLS = [
    {
        "name": "record_spec",
        "description": (
            "Record one or more workstation parameters the user has stated or agreed to. "
            "Call it whenever the user gives values, including changes after a build. "
            "Returns the recorded values, the fields still missing, and any problems."
        ),
        # Not strict: 23 optional fields is past strict mode's limit. apply_patch validates every value.
        "input_schema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {f: _prop(f) for f in FIELDS},
            "required": [],
        },
    },
    {
        "name": "build_workstation",
        "description": (
            "Build the 3D model from the recorded spec and run the assembly checks. "
            "Only works once record_spec reports the spec complete."
        ),
        "strict": True,
        "input_schema": {"type": "object", "additionalProperties": False, "properties": {}, "required": []},
    },
]


@dataclass
class Session:
    id: str
    messages: list = field(default_factory=list)
    values: dict = field(default_factory=dict)
    builds: list = field(default_factory=list)   # newest last
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    model: str = MODEL
    cost_usd: float = 0.0                        # estimated spend of this chat so far
    form_edits: dict = field(default_factory=dict)  # spec fields changed in the form since the model's last turn
    form_build: str | None = None                # build made from the form since the model's last turn


class Agent:
    def __init__(self, on_build=None):
        self.client = anthropic.AsyncAnthropic()
        self.sessions: dict[str, Session] = {}
        self.cad_lock = asyncio.Lock()       # one OCCT build at a time
        self.on_build = on_build             # callback(build) -> starts the drawing job

    def new_session(self, model: str | None = None) -> Session:
        s = Session(id=uuid.uuid4().hex[:12], model=model if model in MODELS else MODEL)
        self.sessions[s.id] = s
        return s

    # ------------------------------------------------------------ tools
    async def _record_spec(self, s: Session, inp: dict) -> tuple[str, bool]:
        problems = apply_patch(s.values, inp)
        st = status(s.values)
        st["rejected"] = problems
        return json.dumps(st), False

    async def _build(self, s: Session) -> tuple[str, bool]:
        st = status(s.values)
        if not st["complete"]:
            return json.dumps({"error": "spec incomplete, ask the user about these first",
                               "missing": st["missing"], "problems": st["problems"]}), True
        spec = to_spec(s.values)
        build_id = uuid.uuid4().hex[:10]
        out = BUILDS_DIR / build_id
        async with self.cad_lock:
            report = await asyncio.to_thread(build_and_export, spec, out)
        report.pop("_comp", None)
        build = {
            "id": build_id,
            "spec": spec_dict(s.values),
            "summary": summary(spec),
            "report": report,
            "files": {"glb": f"files/{build_id}/workstation.glb",
                      "step": f"files/{build_id}/workstation.step"},
            "drawing": "pending",
        }
        (out / "spec.json").write_text(json.dumps(build["spec"], indent=2))
        s.builds.append(build)
        if self.on_build:
            self.on_build(build)
        return json.dumps({"build_id": build_id, "summary": build["summary"], **report}), False

    # ------------------------------------------------------------ form
    async def edit_spec(self, s: Session, patch: dict, build: bool) -> list[str]:
        """Apply edits made in the specification form, and rebuild if asked. No Claude call:
        the model hears about the edits with the user's next chat message."""
        async with s.lock:
            before = dict(s.values)
            problems = apply_patch(s.values, patch)
            for k in set(before) | set(s.values):
                if before.get(k) != s.values.get(k):
                    s.form_edits[k] = s.values.get(k)
            if build:
                try:
                    content, err = await self._build(s)
                except Exception as e:
                    content, err = json.dumps({"error": f"build failed: {e}"}), True
                if err:
                    r = json.loads(content)
                    if r.get("missing"):
                        problems.append("Still needed: " + ", ".join(FIELDS[f][0] for f in r["missing"]))
                    problems += r.get("problems") or ([] if r.get("missing") else [r["error"]])
                else:
                    s.form_build = s.builds[-1]["id"]
            return problems

    def _form_note(self, s: Session) -> str:
        if not s.form_edits and not s.form_build:
            return ""
        parts = []
        if s.form_edits:
            changed = ", ".join(f"{k}={v}" for k, v in s.form_edits.items() if v is not None)
            cleared = ", ".join(k for k, v in s.form_edits.items() if v is None)
            parts.append("the user changed the spec in the form" + (f": {changed}" if changed else "")
                         + (f" (cleared: {cleared})" if cleared else "")
                         + ". The recorded spec already holds these values")
        if s.form_build:
            parts.append(f"they rebuilt the model from it (build {s.form_build})")
        s.form_edits, s.form_build = {}, None
        return "[Note from the app, not typed by the user: since your last turn " + "; ".join(parts) + ".]\n\n"

    # ------------------------------------------------------------ loop
    async def chat(self, s: Session, text: str) -> str:
        async with s.lock:
            s.messages.append({"role": "user", "content": self._form_note(s) + text})
            for _ in range(MAX_STEPS):
                # A model switch takes effect on the next call. Thinking blocks another model
                # can't read are dropped by the API, unbilled; the cache restarts once.
                extra = ({"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
                         if s.model in FALLBACK_MODELS else {})
                resp = await self.client.beta.messages.create(
                    model=s.model,
                    max_tokens=16000,
                    system=SYSTEM,
                    tools=TOOLS,
                    messages=s.messages,
                    output_config={"effort": "medium"},
                    # Cache the conversation so far: every later call in this chat re-reads it at
                    # a tenth of the input price instead of paying for it again.
                    cache_control={"type": "ephemeral"},
                    **extra,
                )
                s.cost_usd += _log_usage(resp)
                # Keep the full content (thinking, fallback and tool_use blocks) for the next turn.
                s.messages.append({"role": "assistant", "content": resp.content})
                text_out = "\n".join(b.text for b in resp.content if b.type == "text").strip()

                if resp.stop_reason in ("refusal", "max_tokens"):
                    # Never run tools from a cut-off turn, but answer them so the history stays valid.
                    unanswered = [{"type": "tool_result", "tool_use_id": b.id, "is_error": True,
                                   "content": "not run: the turn was cut off"}
                                  for b in resp.content if b.type == "tool_use"]
                    if unanswered:
                        s.messages.append({"role": "user", "content": unanswered})
                    if resp.stop_reason == "refusal":
                        return text_out or "Sorry, I can't help with that request."
                    return text_out or "My reply was cut off. Please try again."
                if resp.stop_reason != "tool_use":
                    return text_out

                results = []
                for b in resp.content:
                    if b.type != "tool_use":
                        continue
                    if b.name == "record_spec":
                        content, err = await self._record_spec(s, b.input or {})
                    elif b.name == "build_workstation":
                        try:
                            content, err = await self._build(s)
                        except Exception as e:  # CAD failure: let the model tell the user
                            content, err = json.dumps({"error": f"build failed: {e}"}), True
                    else:
                        content, err = json.dumps({"error": f"unknown tool {b.name}"}), True
                    results.append({"type": "tool_result", "tool_use_id": b.id,
                                    "content": content, "is_error": err})
                s.messages.append({"role": "user", "content": results})
            return "I stopped after too many steps. Please say what you'd like next."
