# Workstation configurator (build123d + Claude)

A chat interface that asks questions until the workstation specification is complete, then builds the
3D CAD model (STEP + GLB) and a dimensioned 2D drawing (DXF, SVG, PNG).

## Run

```bash
# 1. Credentials for the Claude API (one of these)
ant auth login                 # browser sign-in to a Claude Console account
export ANTHROPIC_API_KEY=...   # or an API key

# 2. Server (serves the built web app on the same port)
cd aigen/b123d
.venv/bin/uvicorn app.main:app --port 8000
# open http://127.0.0.1:8000
```

For frontend development with hot reload: `cd web && npm run dev` (port 5173, proxies to :8000).
After changing the frontend, rebuild it with `cd web && npm run build`.

## Deployed (medharank.com/officein/aigen/)

Opened from the officein workstation designer (**✨ Workstation Generation with AI**, shown when the editor has
`PUBLIC_WORKSTATION_AI_URL`), behind the officein login. `officein-aigen.service` runs this folder from
`/opt/officein-aigen/b123d` with its own venv (`/opt/officein-aigen/venv`, Python 3.12) on 127.0.0.1:8097;
builds go to `/opt/officein-aigen/out/builds`. The Claude API key is `ANTHROPIC_API_KEY` in
`/etc/officein-aigen.env` (root:www-data, 640), read by this service only. The web app uses relative URLs
(`base: "./"`), so it works under the path: rebuild `web/dist` and copy the folder (without `.venv`,
`node_modules` or `.env`) to update it, then `systemctl restart officein-aigen`.

## How it works

| Piece | File | Role |
|---|---|---|
| CAD model | `workstation.py` | `WorkstationSpec`, ranges, `build()`, export, drawing |
| Spec state | `app/spec.py` | Which fields are set, missing or invalid. Decided in code. |
| Chat loop | `app/agent.py` | Claude (`claude-opus-5-5`) with two tools: `record_spec`, `build_workstation` |
| API | `app/main.py` | `POST /api/sessions`, `POST /api/chat`, `GET /api/sessions/{id}`, `/files/...` |
| UI | `web/src/` | React chat, three.js viewer, spec checklist, downloads |

The model records what the user says with `record_spec`. `build_workstation` refuses, with the list of
missing fields, until the spec is complete and valid, so an incomplete spec can never be built, whatever the
model does. Values out of range are rejected and reported back so the model asks again.

Builds take about 1 s and land in `../out/builds/<id>/`. The 2D drawing is made in a background
process (about 20-30 s) and its downloads appear when it is ready.

## Parameters the chat collects

width 1000-2400, depth 600-1000, work surface height 700-1100, top thickness 18-40 (mm);
top material (laminate in any colour, oak, beech, walnut, stainless steel, ESD laminate); frame colour.

Colours can be a RAL code (34 common RAL Classic colours, see colors.py), a hex code such as `#1E5AA8`,
or a name (graphite, light grey, black, white, aluminium, grey/bronze/blue/green tint). On-screen RAL
colours are approximations.

Fixtures (each needs an answer, "none" included):

| Fixture | Options | Extra settings when chosen |
|---|---|---|
| Glass screen | none, rear (in clamps on the far edge) | height above the surface 100-800, width 300 up to the table width, thickness 6-12, clear, frosted or tinted (any colour) |
| Drawers | none, left, right, centre, left_and_right (hung from the upper beams) | width 300-600, height 100-250 (checked against the table size) |
| Lower shelf | none, yes (on the lower stretchers, top material) | - |
| Monitor arms | none, single, dual (pole at the rear of the top) | - |
| Feet | floor_plates, castors (work surface height unchanged) | - |
| Floor pedestal | none, left, right, left_and_right (steel drawer cabinet on glides, fixed under the upper beams) | width 300-600, 2-5 drawers; not with the lower shelf, not on the same side as under-top drawers, 500 mm knee space kept |

Optional finishes, never asked for, only set on request: drawer colour (default: frame), shelf material
and colour (default: top), monitor arm colour (default: aluminium), pedestal colour (default: frame).

To add a parameter or fixture: add it to `WorkstationSpec`/`LIMITS` (and `DEPENDENT` for settings that only
apply when a fixture is chosen) and use it in `build()` in workstation.py, then add it to `FIELDS` and `ENUMS`
in app/spec.py and describe it in the system prompt in app/agent.py. The tool schema and the UI checklist
follow automatically.

## Limits of this prototype

- Sessions live in server memory; restarting the server forgets conversations.
- One workstation family (leg frame and top, no tower). Overhead uprights, pegboards, side screens and
  lighting are not modelled; the bot says so.
- Glass is drawn as an opaque solid in the 2D drawing; the 3D viewer shows it see-through.
