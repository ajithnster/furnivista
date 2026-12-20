# Verona showroom image pipeline

Turns product photos from `veronahomefurniture.com/collections/sofa` into the transparent,
room-positioned layers used by the virtual showroom (verona-virtual-showroom.vercel.app).

```
Shopify products.json ──► catalog.json ──► AI render: product staged in empty room
   (scrape)               (edit by hand)        │  + one recolour per fabric, from the same render
                                                ▼
                         diff vs empty-room.webp ─► feathered RGBA layer + {x,y,width,height}
                                                ▼
                         QA (room drift, size, placement) ─► auto-retry ─► products.generated.json
```

## Background-free, recolourable assets (`assets` command)

```bash
# catalogue: sofas plus chairs and coffee tables (each command adds to catalog.json)
.venv/bin/python -m pipeline scrape
.venv/bin/python -m pipeline scrape --collection chairs-1 --category chair
.venv/bin/python -m pipeline scrape --collection coffee-cocktail-tables --category coffee-table

.venv/bin/python -m pipeline assets --only raleigh-sofa,wallace-chair,dino-large-coffee-table
open out/assets/demo.html   # room composer: add pieces, move/resize/recolour, change background
```

Room styling (walls any colour, wood-tone tints, AI floor materials):

```bash
.venv/bin/python -m pipeline room            # 5 floor styles, one Gemini call each (≈ $0.20, cached)
.venv/bin/python -m pipeline room --styles herringbone-oak,walnut   # pick styles (see pipeline/room.py)
```

Bedroom and dining room (empty rooms generated in the living room's style, then masks + floors):

```bash
.venv/bin/python -m pipeline room --room bedroom --create
.venv/bin/python -m pipeline room --room dining --create
.venv/bin/python -m pipeline scrape --collection beds --category bed
.venv/bin/python -m pipeline scrape --collection dining-tables --category dining-table
.venv/bin/python -m pipeline scrape --collection dining-chairs-benches --category dining-chair
```

Room layouts and which furniture each room offers: `ROOM_SETUP` in `pipeline/demo.py`.
Note: always pass `--only` (or `--limit`) to `assets`; a bare run builds every enabled product.

Walls use `rooms/living-room/wall-mask.png`; the floor mask is detected automatically. AI floors
are pasted back through the floor mask, so walls, windows and furniture placement never shift.

Sofas and chairs get any-colour recolouring; coffee tables keep their photographed finish
(named finishes can be AI-rendered with `--fabrics`).

Per sofa, in `out/assets/<id>/` (all the same canvas size, transparent background, soft floor shadow):

| File | Use |
|---|---|
| `original.webp` | sofa as photographed; place on any background |
| `fabric-<id>.webp` | AI-rendered named fabrics (with `--fabrics`) |
| `neutral.webp` + `shading.webp` | any colour at runtime: `SofaRecolor.render(neutral, shading, "#3b5b7a")` from `pipeline/web/recolor.js` |
| `asset.json` | file list, box, floor line (86% of canvas height) |

Background removal uses BiRefNet-lite (MIT) locally: `models/birefnet_lite.onnx`
(download: `curl -L -o models/birefnet_lite.onnx https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx`).
One Gemini call per sofa for the neutral version, plus one per named fabric.

## Remove furniture from an uploaded room (live site)

On the showroom page, **Upload your room…** then **Remove furniture** sends the photo to
`server/clear_room.py` (Gemini image edit, ≈ $0.04 per photo) and returns the empty room.
It runs on medharank.com as `showroom-api.service` (127.0.0.1:8092), proxied by nginx at
`/showroom/api/`. The key is in `/etc/showroom-api.env`; limits (`PER_IP_HOUR`, `PER_DAY`)
are in the unit file. Photos are not stored. Logs: `journalctl -u showroom-api`.

Update it: copy `server/clear_room.py` to `/opt/showroom-api/` and `systemctl restart showroom-api`.

## Meeting room tab

Upload a top-down floor plan (CAD style, light-on-dark or dark-on-light), then drag a chair from the
panel onto any chair drawn in it: every chair symbol that looks the same is found and filled
(`pipeline/web/seats.js`, in the browser, no server call). Dropping onto chairs already placed swaps
them all for the new chair ("Just that chair" changes one). Chairs are drawn from above using their
3D model (the 3D view's / House plan's `.glb`), or a simple outline in the chair's colour when there is
no model. Placed chairs count towards **Get a quote**. Sample plan: `rooms/meeting-room/sample-plan.jpg`. **Room photo** opens on a sample
room until the visitor uploads their own: `rooms/meeting-room/empty-room.webp` (an empty meeting room
generated with Gemini, no third-party photo) with its floor corners in `photo.json`, so the plan's chairs
and table go straight into it; Remove furniture and Re-furnish wait for the visitor's own photo.

**Room photo** (switch above the plan): the room composer for a photo of the meeting room: upload it,
**Remove furniture** (same `api/clear-room`), place chairs, dining chairs and tables (photo or 3D,
colours, turn), **Create AI picture**. Scene id `meeting-room`, no room picture of its own. The quote
counts the floor plan's chairs; photo pieces count only when the plan has none.
**Show plan chairs in this photo**: drag 4 handles onto the photo's floor corners (back left/right,
front right/left); a homography maps the plan's room rectangle onto that floor ("Turn plan" picks the
back wall). Each plan chair is placed at its spot in 3D, turned to its plan direction, at its real
width (from its 3D model) and the photo's scale there; the plan's table is drawn as a plain wooden
table (75 cm, not a product). Coming back from the Floor plan re-places the chairs in the same
alignment, so plan changes show in the photo. Then **Create AI picture** makes it photorealistic.
**Move & rotate all** (shown once the plan's furniture is placed): drag the table to move the whole
group across the floor; **✥ Move all** makes a drag on any piece move the group (and the mouse wheel
turns it 5° a notch); the **Rotate all** slider turns it about the table's centre (−180°…180°, snapping to 0°, ±45°, ±90°… within 6°), **↻ Turn 90°** a quarter turn; **Reset**
puts it back on the plan's spot. The offset (`fit.move`: dx, dy in cm, angle) is applied in plan space in
`buildFit`, so chairs keep their places around the table and the 3D chairs turn with it; it is kept when
the plan changes. `buildFit` also keeps the set in the room: chairs (with their size) and table stay 10 cm
clear of the side and back walls and come at most 140 cm past the photo's front floor edge
(`FIT_WALL`, `FIT_FRONT`); a set wider than the room is centred, one deeper stays against the back wall.
**Part colours** (any 3D piece, select it): as in the Workplace plan (`furnitureParts.ts`), the chair
models are one mesh with one photo texture, so their parts are the texture's 2–3 main colours (k-means
over the texels the mesh uses, darkest first: e.g. Cove's metal legs and its upholstery); a part's
colour replaces its texels by their shading times the colour (`partsMaterial`). By default a colour goes
to every chair of that model in the photo ("All N of this model") and becomes the set's colours
(`PART_COLOURS`): chairs placed from the Floor plan later take them and the plan's top-view chairs show
them; "Only this one" changes the selected chair. A one-colour model (Rockworth Aurex) has no parts.
On the **Floor plan** the same colours are set in the **Chair colours** card (`renderPlanColours`), per chair
model, for every chair of it; the Room photo's chairs of that model change with them.
Part colours are a preview: they are not sent to the quote or the phone hand-off yet.

**Office chairs (Rockworth)**: /officein's chairs are six computer chairs from shop.rockworthindia.com
(Aurex, Clutch GT, Ergion, Ergion Mid Back, Poise, Tryst) instead of the Emma and Wallace lounge chairs
(still on /showroomin; hidden on /officein by `SITES["officein"]["hide"]` in `pipeline/demo.py` and
`homeOnly` in openPlan3D's catalogue). The shop is Next.js/WordPress, not Shopify: product data (colour
variants, SKU, INR price) comes from each product page's schema.org JSON and is saved in
`cache/rockworth/chairs.json`; `pipeline products` adds them to products.json with Rockworth's own prices
(ids `RW-<slug>`, variant ids = SKUs). Assets: catalog.json entries `rockworth-*` (main photo), built with
`pipeline assets --only rockworth-…`. 3D models: AI-generated like the Verona pieces
(tools/house-plan-models), Ergion turned 180°, shrunk, in openPlan3D `static/models/rockworth_*.glb`, with
the sizes from the product pages. products.json is copied to both /var/www/officein and
/var/www/showroomin (the shared API validates quotes against the showroomin copy).

**Share with a client** (Room photo panel, `shareRoom`): **Save view-only page** downloads one static HTML
file: the room photo with the furniture as placed, the re-furnished photo and AI picture if made, the floor
plan with chairs, and the furniture list with indicative prices. Pictures are embedded (JPEG data URIs);
there is no script and no control, so it opens offline and the client can only look.

**Share 3D view** (Workplace plan editor, Export menu; openPlan3D `src/lib/services/viewOnlyShare.ts`):
exports the 3D scene as an embedded GLB (helpers, text labels and ceilings left out) inside a small three.js
viewer page (orbit, zoom, pan; no editor code), downloaded as `<plan name> - 3D view.html`. three.js comes
from the jsDelivr CDN, so this file needs an internet connection to open.

**Meeting table** (Floor plan panel): a table designed here (not a store product: "price on request",
not in the quote): rounded-end top in Walnut / Natural oak / White / Black on two dark panel legs.
Dropped on the plan's own table it takes that size, elsewhere 3 × 1.1 m; drag to move, Turn / Remove.
Drawn on the plan, in the photo (in perspective) and sent to the House plan editor as a `table` in
its colour; its card pictures and AI reference are three.js renders (`renderTable3D`).

**Re-furnish my photo** (Room photo): `POST api/replace-furniture` (server/clear_room.py) with the
original photo (before Remove furniture), the plan's most-used chair (catalogue photo) and, if
placed, the meeting table's render. Gemini swaps each chair (and the table) where the originals
stand; fixed prompt, same limits as the other AI features. Model: `GEMINI_REPLACE_MODEL`, default
`gemini-3-pro-image` (Nano Banana Pro). On a 16-chair meeting room (2026-12-01) the default flash
model returned the photo nearly unchanged; Pro swapped the table every time and all chairs in 1 of 3
runs (the test photo mixed two kinds of chairs). It can also drop a chair or keep part of the old
table base; trying again helps.

**Open in House plan editor** (same tab) turns the room into an editable openPlan3D project and opens
it in the editor inside the tab, so every House plan feature works on it (2D editing, 3D, AI render,
furniture, quote). Built in the browser, no server call: walls = a rectangle around the room's empty
floor area (`SeatFinder.room`), table = closed outlines inside it (`SeatFinder.tables`, generic
`table` item at its size), chairs = the placed seats with their House plan catalogue ids (`planId`)
and directions. Scale: the room size boxes (wall centre to wall centre, like the editor measures),
estimated from the chairs (~60 cm a seat) until typed. Hand-off: the editor home loads with
`?handoff=1`, posts `openplan3d:ready` to the page, and opens the `openplan3d:open-project` message
it gets back (openPlan3D `src/lib/services/embeddedPlan.ts`, same origin only). Doors and windows
come from the plan's walls (`SeatFinder.openings`): a gap in the wall band is a door (hinge = the end
with the leaf line; swings into the room), blue lines in it a window. Non-rectangular rooms are not
carried over yet.

Live at **medharank.com/officein** (nginx block: `server/nginx-officein.conf`, after the /showroomin
block). **Login:** everything under /officein (pages, editor, its APIs) is behind nginx basic auth,
user `admin`, hash in `/etc/nginx/officein.htpasswd`. Change the password:
`printf 'NEW' | openssl passwd -apr1 -stdin` → `admin:<hash>` in that file, then `systemctl reload nginx`.
It shares the /showroomin API (same limits; quotes land in the same list, /showroomin/quotes/).
Its **Workplace plan** editor is its own openPlan3D: `server/openplan3d-office.service` (127.0.0.1:8096,
`/opt/openplan3d-office`, built with `BASE_PATH=/officein/plan BUILD_DIR=build-officein`), with
`PUBLIC_TEMPLATE_SET=workplace`: only workplace templates (`workplaceTemplates` in openPlan3D
`src/lib/utils/houseTemplates.ts`, empty for now, so the template buttons are hidden; /showroomin keeps
the home templates). Plans are saved per browser and the two editors share that library (same site).
Files: `/var/www/officein/` (`m/`, `quote/`, `models3d/`, `products.json` copied from /showroomin).
**Furniture from AutoCAD (DXF / DWG)**: the editor's *My 3D models* → **Import DXF / DWG drawing**
(openPlan3D `src/lib/services/cadFurniture.ts`). A DXF is read in the browser (dxf-parser, plus our own
handlers for POLYLINE meshes, MESH and thickness); a DWG is first converted to DXF by the API
(`POST /officein/api/cad-convert`, LibreDWG's `dwg2dxf` run on the server, `PUBLIC_CAD_CONVERT_ENDPOINT`).
3D drawings (3D faces, meshes, shapes with a thickness, blocks) keep their shape and colours; a 2D top
view has its outline raised to a height the user types, with the drawing printed on top. A sheet with several views (top, front,
side, as manufacturers draw them) is split into its views (dimension and notes layers left out); the
user picks the top view (guessed from the titles, else the highest view), and the piece is rebuilt from
the front and side views where both show rectangles (worktop, legs, panels: `assemble`), or the top view
is raised to the height the elevations show. Either way the
result is a GLB that goes through the normal custom-model import (preview, real width, type). AutoCAD 3D
solids (ACIS) can't be read: the user is told to run CONVTOMESH. LibreDWG is GPL and runs as a separate
program on the server (built from source: Ubuntu 24.04 has no package). Tests: `tests/test_cad_convert.py`,
openPlan3D `tests/cad-furniture.test.ts` and `tests/browser/cad-furniture.spec.ts`.

**Office layouts from AutoCAD (DXF / DWG)**: the Workplace plan's *Layouts* tab → **Import DWG / DXF
layout** (openPlan3D `src/lib/services/cadLayout.ts`) opens a floor plan as a new plan. The drawing is
read in the browser (DWG converted first, as above): building lines on one side; furniture layers,
dimensions, notes and frames left out; the building's extent is the heaviest group of nearby lines (a
stray far-off line or second sheet is ignored). Units come from `$INSUNITS` or the plan's size, and the
user can change them in the summary (size, units, desks and chairs found). The building lines are drawn
at a known scale and sent to the plan reader (`POST /officein/api/plan-import?px_per_cm=…`: the image
reader's walls, doors, windows and Gemini room names, with the scale given instead of measured;
`originPx` in the answer lines up what else was drawn). Blocks named or layered as chairs / seats
become **chair spots** and desks / tables / workstations **table spots** (inside a cluster block too), at
their places and sizes; chairs turn to face the nearest table. Drop a chair or table on a spot to fill
them all. The rest of the drawn furniture (sofas, lounge chairs, round tables, poufs, counters) comes in
as **drawn furniture** (`drawn_furniture`, `src/lib/utils/drawnFurniture.ts`): the furniture lines that
aren't part of a chair or table are drawn onto a 2.5 cm grid, enclosed areas of furniture size filled,
and every solid at least 20 cm through (25 cm–9 m long) traced, smoothed and saved as the item's
`outline`. In 2D it's drawn as that shape; in 3D it's extruded to 45 cm (up to 65 cm across) or 72 cm. It
is never quoted. Curved walls and partitions (arcs, circles, ellipses, splines, bulged polylines) are
paired face to face and built as chains of short walls as thick as the gap. Those on a non-wall building
layer must be at least 3 m long and are made glass. A lone curve on a wall layer becomes a 10 cm wall.
A drawing wall is left out only where it runs beside one already there (not past that wall's end, so the
pieces of a curve don't hide each other). Plans imported before this need the DWG imported again to get
these. The whole drawing lies underneath as a locked background at 35 %; if no closed rooms are found
the plan still opens with the drawing and spots to trace over. Tests: openPlan3D `tests/cad-layout.test.ts`,
`tests/cad-drawn.test.ts`
(fixture `tests/fixtures/cad/office-layout.dxf`, made by `make_office_layout.py` with ezdxf).
**The OfficeIn app (Phase 1 shell)**: `/officein/` is now a small page (`index.html`, 400 bytes) that sends the
visitor to the office editor's home, `/officein/plan/` (query string and hash kept). The old single page is kept
as `/var/www/officein/classic.html`. On the workplace site the editor's home is a **dashboard** inside an app shell
(openPlan3D `src/lib/components/shell/`, `src/lib/shell/`): a sidebar with Dashboard, My Projects, Furniture Library,
AI Design Studio, Walkthroughs, Shared with Me and Settings (it collapses, and below 768 px it is a drawer), and a top
bar with search over projects and pages (Ctrl/Cmd+K), notifications, the signed-in user (`api/whoami`) with Log out,
and **New Project**. New Project asks for name, customer, type and description and starts from a blank plan, an
imported floor plan (the plan reader) or a workplace template. The customer, type and status are saved beside the
plan by the parts database (`project_meta` table: `GET /officein/api/projects/meta`,
`PUT /officein/api/projects/<id>/meta`); the plan itself and its description stay in the existing project format.
The Meeting Room Planner and Room Composer open inside the shell from `/officein/meeting.html?embed=1` (`#photo` for
the composer): the Meeting room page built with `SHOWROOM_SITE=officein-meeting` (writes `out/assets/meeting.html`).
The editor needs `PUBLIC_SITE_ROOT=/officein/` (in `server/openplan3d-office.service`) for whoami, log out and the
meeting pages. Other sites (the house editor) keep their old home page (`ProjectLibrary.svelte`); the new routes
redirect there.
Update the page: rebuild it and copy `out/assets/demo.html` to `/var/www/officein/classic.html`.
**The OfficeIn editor (Phase 2 layout)**: on the workplace site the plan editor (`/officein/plan/editor`) has four
regions. (1) A graphite top bar (`TopBar.svelte`, the `ed-bar` branch): logo, Projects › project name, floor picker;
undo/redo, the save status (Saved / Saving / Unsaved changes / Save failed: click to save or retry), zoom, fit, grid
and snap; 2D/3D, **AI tools** (workstation generation, the walkthrough video panel, AI Design Studio), **Preview**
(3D without the editing panels; Esc leaves), Share, Export, Get a quote and More. Below 1700 px the labels shorten
("AI", "Quote"; the Projects crumb shows from 1800 px), and only below 1180 px do they give way to icons; every button
keeps a tooltip and an accessible name. (2) A section rail (`editor/EditorRail.svelte`) and a tool panel (`BuildPanel.svelte` with `section`):
Select, Draw & Modify, Furniture (the two-stage catalogue), Doors & Windows, Walls & Partitions (walls and columns;
partitions are walls), Lighting & Fixtures (the catalogue's light fittings, and its electrical and plumbing plan
symbols, which are 2D only) and Imported Models. The panel collapses (pick the open section again, or its arrow) and
its edge drags or takes the arrow keys to resize (260–440 px). (3) The canvas, which fills what is left. (4) An
inspector column (`PropertiesPanel.svelte` with `embedded`): the selection's properties (furniture also gets
Position X/Y), or with nothing selected the project, the floor's counts and the canvas settings
(`editor/InspectorOverview.svelte`; its canvas and display settings are marked *All projects*: they apply to every
project in the browser); it hides to a tab. With the Wall tool on, the canvas and the panel show the size of new walls
(`NEW_WALL_THICKNESS` / `NEW_WALL_HEIGHT` in `stores/project.ts`: 15 cm, 2.8 m). The canvas's floating selection bar also rotates 90°, locks and
groups. Section, panel width and open/closed panels are remembered in the browser (`src/lib/stores/editorUi.ts`).
The plan format, tools, shortcuts and placement are unchanged; the house editor keeps its old layout.

**The furniture catalogue (Phase 3)**: the Furniture Library (`/officein/plan/library`) is a searchable product
library of any manufacturer's furniture, next to the editor's built-in furniture and the workstations: search by name,
SKU or product code (a variant's too), filters (source, category and subcategory, product type, brand, 3D model),
sorting (name, category, recently added), grid or list, and a details view with the product's attributes, its
variants and its GLB model to turn and zoom (`catalog/ProductDetailsDialog.svelte`, reusing `CustomModelPreview`).
**Manage catalogue** (`/library/manage`) is the administration page: add, edit, duplicate, archive and restore
products, delete one no saved plan uses, and manage categories (`catalog/ProductEditor.svelte`,
`catalog/CategoryManager.svelte`). Products live in the catalogue service (`server/officein_catalog.py`: tables
`catalog_items`, `catalog_skus`, `catalog_categories`; `GET/POST /items`, `PUT/DELETE /items/<id>`,
`POST /items/<id>/archive|restore`, `/categories`); pictures and GLBs are uploaded to the plan asset store and named
by hash. In the editor (Furniture › Products) the *Catalogue products* section places a product (or a variant) through
the checked GLB import, as an AI workstation is placed: the plan keeps its own copy of the model, and the model names
its product (`CustomModelDef.catalogProduct` = {id, sku, name, variantId}), which a bill of materials can map placed
pieces by. Details, limits and the Phase 4 notes: [docs/PHASE3-CATALOGUE.md](docs/PHASE3-CATALOGUE.md).

The page is built per site (`SITES` in `pipeline/demo.py`, chosen with `SHOWROOM_SITE`, default
`officein`): **officein** shows only **Workplace plan** (the plan editor), with no tab bar; its Meeting
room tab is hidden for now (`"meeting": False`; set it to `True` to bring the tab back, and the page then
opens on the Meeting room); **showroomin** keeps the Living room / Bedroom / Dining room tabs and calls
the editor House plan. Build /showroomin's page with `SHOWROOM_SITE=showroomin`.

**Workplace plan templates** (openPlan3D `workplaceTemplates`, shown only on /officein): plans traced
from office layout drawings, with furniture. *Open-Plan Office*:
`tools/workplace-templates/open_plan_office.py` (walls, doors and column traced by hand from a client's
layout drawing at 2.906 cm/px; the drawing itself stays out of git as `*.private.webp`; chairs from the
Meeting room chair finder, saved in `open-plan-office-seats.json`; each workstation chair faces its own
desk) writes openPlan3D `src/lib/utils/templates/open-plan-office.json`. A 40-seat version of the same
floor (team areas of 20 and 16 workstations, 2 managers, 2 visitor chairs): run it with `40` as the third
argument → `open-plan-office-40.json`. Rebuild and redeploy the office editor after changes
(`BASE_PATH=/officein/plan BUILD_DIR=build-officein npm run build`, copy to `/opt/openplan3d-office/build`,
`systemctl restart openplan3d-office`).

**Workplace plan stages** (openPlan3D `workplaceStage.ts`, office editor only): **1 · Layout** builds the
floor (Layouts: templates and DWG/DXF/picture import; Draw: walls, columns, doors, windows, notes;
Furniture: desks, workstations, tables, chair spots, own CAD models; no chairs). **2 · Products** offers
only finished products (`product: true` in `furnitureCatalog.ts`: the Rockworth chairs), plus GLB
models imported there (**Import GLB model**, listed under Imported furniture with the Layout stage's DXF/DWG
imports); walls, doors,
windows, columns, rooms, notes and the drawing underneath are locked, furniture can still be moved. A
product's **Finish** (properties panel, `ProductFinishes.svelte`) offers its real colour variants with
prices from products.json (`options` / `pictured`), applied to all of that model, that room's or just
one; the photographed finish is the 3D model as made, another recolours it (shading kept). Get a quote
sends each finish as `<id>:<qty>:o-<finish>`, which the quote page (`pipeline/web/quote.html`, copied to
`/var/www/officein/quote/index.html` and `/var/www/showroomin/quote/index.html`) opens on that variant.
The stage is remembered per project in the browser; a project starts in Layout.

**Workstation bill of materials** (openPlan3D `src/lib/workstation/workstationBom.ts`): the Linear
workstation with B1 leg from *Modular Furniture BOQ.xlsx* (sheets B1 WS, B1 Count, Pedestal), taken as
specified: materials with the sheet's rates → parts (made from a recipe + labour, or bought) → finished
products (a cluster, double-sided 2–16 or single-sided 1–8 seats, 1200 × 600; a mobile pedestal per
seat where chosen). Options: pedestal, glass or fabric privacy, wire tray, flipbox, name plate. Cost =
parts at the sheet's listed prices + 3% packing + ₹900 overhead a seat; price = cost × (1 + `MARGIN`,
a 25% placeholder). `tests/workstation-bom.test.ts` rebuilds the sheet's project and must match its
counts and totals. Requirements for a project as CSV (products, parts, materials):
`node tools/workstation-bom/requirements.ts tools/workstation-bom/sample-project.json`.

**Workstations in the plan editor** (Workplace plan, `src/lib/workstation/workstationItem.ts`, `…Plan.ts`,
`…Model3d.ts`): Layout stage → Furniture → **Build a workstation** (sides, seats, privacy, options, with its
price and parts) → **Place on plan**. A placed cluster is one item, catalogue `workstation_b1` (hidden,
`product`), whose `workstation` field holds the build; its size, plan symbol (tops, screen, end panels,
dashed pedestals, flip boxes, seat marks) and 3D model come from that build, so its handles only turn it.
Properties change the build (all selected workstations at once), the top laminate, **Add chair spots at
its seats** (a Rockworth chair dropped on one in the Products stage fills them all) and download the
plan's **requirements CSV** (finished products, parts, materials). A selected desk, or tables found in an
imported drawing, gets **Make into a B1 workstation**: touching desks become one workstation per row (a
row longer than 8 seats along is cut). Not yet in the quote: the quote page prices from products.json.
**Workstation designer** (`WorkstationDesigner.svelte`, `workstationPreview3d.ts`, loaded on open): Layout →
Furniture → **Open workstation designer**, or straight from the projects page (**Workstation designer**,
`/designer`, no plan needed: nothing to place on, saved products are placed from a plan's Products stage),
builds the product away from the layout, on a plain backdrop:
3D (orbit) or a plan with overall dimensions in mm.
**Lay out parts** (designer mode; `parts` on the build: `workstationGeometry.ts`, `workstationLayout.ts`,
`WorkstationLayout.svelte`, `WorkstationPalette.svelte`): a dashed **placeholder** (W × D in mm, resized
by its corners or typed; Fit to the parts) on a grid, and every B1 part on the left in its standard sizes
(tabletop, end panel 1200 / 600, B1 end leg, mid leg double / single, glass and fabric screens 350 / 300,
modesty, wire tray double / single, pedestal, flip box, name plate) with its price. The list stays usable as the catalogue
grows: **On this layout** shows only the parts in use; **Search** finds any size of any part by name, size
in mm or part code (all words must match); the rest is in folding groups (tops; legs and end panels;
screens and modesty; cable and desk accessories; storage), one row per part with its sizes in a list. Drag one onto the
layout or click it to add; each row has − / + and a count of that piece on the layout (− takes off the
chosen one or the last put down; clicking the count picks out the next one, also those under a top such as
pedestals); drag to move (snaps to the placeholder and to other parts' edges and centres;
Alt: no snapping); drag the round handles to stretch what stretches (tops in length and depth, panels,
legs, screens, modesty and trays along their length, flip boxes in length and depth, priced by length from
the sheet's 250 mm box, an estimate; screens and modesty also in height in the
inspector); R / Shift+R turn, Ctrl+D duplicates alongside, Delete removes, arrows nudge (Shift: 10 cm),
Ctrl+Z / Ctrl+Shift+Z undo / redo. The inspector sets X, Y, length, depth and height in mm. Start from
the standard build or Clear layout. Every build (standard, the older slot assembly, or a layout) is drawn
from placed parts (`freePartsOf`), so the plan symbol, 3D, seats and size read the same thing. A layout's
sides follow from its tops (double if some face the others), its seats are its tops, its size is the
parts' box. Price: each part at the sheet's price of its nearest standard piece, scaled by its size
(`pieceOf`: a 1500 × 600 top is 1.25 tops; the requirements list it as its own sized part, recipe
scaled), plus fixings per top (wood supports, tie bars, hardware), glass holders, end clamps, accessory
rails; overhead per top. The standard build laid out as parts prices as the sheet does (tested).
**A finished product from a drawing** (Lay out parts → **Import DWG / DXF drawing**; openPlan3D
`src/lib/workstation/cadProduct.ts`, boxes from cadFurniture `partBoxes`): a manufacturer's sheet with a top view
plus front and side views (rectangles) is read like the furniture import; each box is named as a part by shape
and height (thin slab at the top: tabletop; posts on the floor: legs, paired into one B1 leg across the depth;
thin sheet on the floor: end panel; hanging under the top: modesty or wire tray; on the top: screen, flip box,
name plate; a box on the floor: pedestal) and listed by kind and size, each marked *In inventory* or *New part*
(guesses marked ?, kind changeable or *Leave out*). **Lay out** puts them on the layout at their places and
sizes; saving the product then offers the new sizes as parts (below). A 3D drawing or one without front and
side views is refused with a message. Tests: openPlan3D `tests/cad-product.test.ts`.
**Parts and products database** (`server/officein_catalog.py`, `officein-catalog.service` on 127.0.0.1:8098,
nginx `/officein/api/catalog/`; editor `PUBLIC_CATALOG_ENDPOINT`, `workstationCatalog.ts`): one SQLite file
(`/var/lib/officein-catalog/catalog.db`) with materials, parts (prices for double- and single-sided clusters,
recipes, labour), the sizes each part is laid out at ("pieces") and the finished products. It starts from
`server/officein_catalog_seed.json` (the cost sheet; regenerate with
`node tools/workstation-bom/export-seed.ts > server/officein_catalog_seed.json`). The editor loads it over the
built-in catalogue (`applyCatalog`), so its parts price, search and lay out like the sheet's; without it the
built-in one is used. Saved products live there (shared by every browser; ones saved only in a browser before
are added once). Saving a design with stretched sizes the database lacks first lists them (`stretchedParts`):
each ticked, priced in proportion to its standard size (editable; the other cluster side's price follows in
the same proportion), and **Add n parts and save** adds them as parts of their own (id e.g.
`tabletop-1500x600`, recipe scaled, `basedOn` its standard part); the design then prices them as those parts.
API: `GET /`, `POST /parts`, `POST /products` (same name replaces), `DELETE /products/<id>`, `GET /changes`.
Every change is recorded with what it was and became. Writes are checked and limited per visitor (120 an
hour) but not password-protected yet: the plan is to put the whole tool behind a password.
Tests: `python3 -m unittest tests.test_officein_catalog`.
**Filling tables with a workstation product** (`swapTablesForWorkstation`, canvas `tryWorkstationSwap`): a
workstation product clicked onto a table, desk, table spot or another workstation replaces every one of
that kind on the floor (a workstation: every one of the same build) in place, one undo step; Alt: just
that one; then **Just this room (n)** / **Just this one**. The run follows the table's long side; a
single-sided product turns its seats to the nearest chair within 1.5 m.
**Finished workstation products** (`workstationLibrary.ts`, this browser's localStorage): a design (builder
or a placed one, Layout stage) is named and **Saved as finished product**; the Products stage lists them as
cards above the chairs, placed **Single** or as a **Group** (rows × workstations per row, aisles in cm),
a group being kept as an editor group so it moves together. Part colours (`partColors` keys top, screen,
panel, frame, pedestal; palettes in `PART_PALETTES`, the screen's by glass or fabric) apply to the
selected, all of that product, this room's or just one. In the Products stage the build itself is fixed.

**Chair fill in the plan editor** (openPlan3D `swapSeats` / `trySeatSwap`, both editors): dropping or
click-placing a chair from the catalogue onto a chair in the plan replaces every chair of that kind on
the floor, keeping each one's spot and direction (Alt: only that chair); one undo step, with a notice.
**Moving chairs and tables** (Workplace plan): a plain drag on a chair or table moves only that piece (any
other selection is dropped first); Ctrl-drag or ⌘-drag moves every chair, or every table/desk/workstation,
as one group (the selection ends on release; on a Mac the Ctrl-press right-click menu is suppressed).

**Remove all chairs (N)** (top right of the 2D plan, `removeAllSeats`) turns every chair on the floor into
a **chair spot** (catalogue `chair_spot`: hidden from the catalogue, 2D only, a dashed outline with the
direction it faced), keeping desks and everything else. Drop a chair on any spot to fill them all (Alt:
one). With only spots left the button reads **Clear chair spots (N)** and deletes them. One undo step each.

**Workstation** (Workplace plan catalogue, Office: `workstation_single`, 129 × 68 × 125 cm): one seat in the
style of `tools/workplace-models/workstation-linear-6.webp`: wood top, green fabric screen with glass top,
3-drawer pedestal. In a row only the two outer ends have green side panels and seats are separated by glass,
so there are four pieces (same outer size; the three row pieces are hidden from the catalogue and chosen
automatically from neighbours by `assignRowPieces`): single `workstation_single` (green|green), row start
`workstation_row_start` (green|open), middle `workstation_row_mid` (glass|open), end `workstation_row_end`
(glass|green). Models: `tools/workplace-models/workstation.html` (three.js,
`?left=green|glass|open&right=green|open&seats=N&rows=R`), built with
`PLAYWRIGHT=… node tools/workplace-models/build.mjs "workstation.html?left=…&right=…" OUT.glb [preview.png]`
into openPlan3D `static/models/workstation_*.glb`; 2D symbols `workstationIcon` in `furnitureIcons.ts`.
Seat side is the front (+y at rotation 0).

**Table fill** (`swapTables`): a table or workstation dropped on a desk/table replaces every one of that
kind on the floor, each keeping its position, direction and footprint (Alt: only that one); one undo step.
**Rows** (`ROW_PIECES`, `rowSnap`, `settleRowFlips` in FloorPlanCanvas): a workstation dropped or dragged
within about half a unit of the free spot beside another snaps edge to edge and takes its direction; every
workstation then gets its row piece (`settleRows`). The Open-Plan Office template's desks face their chairs (rotation = chair + 180°), so a
filled workstation's open side faces its chair.

**Walkthrough video** (3D view, play-button icon in the top-right toolbar; `WalkthroughVideoPanel.svelte`,
`walkthroughTour.ts`, `walkthroughVideo.ts`, `tourRenderer` in ThreeViewer): tick the areas of the active floor
to show; the video is filmed like an architectural presentation, from the plan's own 3D model (no AI, nothing
added to the plan).

- *Sequence*: an aerial view of the whole floor turning slowly, with the opening title (project name, "Office
  walkthrough"), craning down outside the **main entrance** (a door with the outside on one side; the widest wins,
  garage doors last; with none, a fade to the first area); then each ticked area: reception first, executive areas
  last, nearest first in between (the rest of an area once in it); then a fade back to the aerial view with the
  closing title. "Aerial opening and titles" in the panel turns the aerial views and titles off.
- *Areas* (`shotKind`): reception, workstations, meeting room, collaboration area, cabin, executive area or
  room, from the room's name (Reception, MD/CEO/Director…, Meeting/Conference…, Lounge/Cafe/Pantry/Dining/Lab…,
  Cabin/Manager…), else from what stands in it (lounge pieces and drawn furniture: collaboration; one big table
  with 4+ chairs: meeting; 4+ desks: workstations; a small room with a desk: cabin). Each kind has its own time,
  field of view (62–72°) and downward look. A big area with furniture spread through it gets a stop per group
  (about 9.5 m across, up to 8).
- *Where to stand*: every free spot of the area is scored for all its furniture in the frame, near it, clear
  of the walls and with no wall across the middle of the view; the best 60 then for what they really see: the
  share of the furniture past the walls, the depth of the view (a wall within 2 m fills the picture) and
  furniture close in front of the lens. A cabin is best seen from its doorway. With no good spot in the area,
  one near it looking in; with none at all (a sliver of a room, furniture seen only through a wall) the area is
  left out and named in the panel rather than filmed as a wall.
- *Route*: the shortest way keeping to aisle middles on a 10–20 cm grid (walls, columns and furniture grown by
  the camera's clearance, door openings free), straightened only where the straight line keeps room to spare,
  corners rounded only where every interpolated point stays clear. It never passes through furniture: where
  there is no clear way (a doorway walled over in an imported drawing, furniture across it), the video fades
  across. A way longer than 25 m between areas also fades, to 6 m before the next area, and walks in from there.
- *Camera*: eye height 168 cm, level horizon; the look is independent of the walk: ahead, then (once the area's
  furniture is in sight within 6.5 m) turning to it; never straight at a wall closer than 2.4 m (it looks the
  nearest open way). Turns are a damped spring (no overshoot, at most 0.7 rad/s); the walk eases in, glides up to
  1.8× the pace on long stretches, slows on arrival and eases out. At each area: settle on one side of the view,
  pan once slowly across it, drift in up to 70 cm where clear, and hold.
- *Check* (`checkTour`, shown in the panel): on every eye-level frame, the nearest wall (door openings not
  counting), frames inside furniture, and frames whose view a wall fills (half of it closer than 1.5 m).
- *Look*: the final render adds image-based light (a studio room, for reflections and soft fill), ambient
  occlusion (GTAO) on a 4× multisampled target, a 2048 px sun shadow map kept round the camera and anisotropic
  texture filtering; then a light grade (contrast, saturation, vignette), the area name as a lower third (its
  kind above it; drawing sizes and seat counts taken off the name) and the titles. The scene is left as it was.
- *Preview*: **Preview** plays the camera in a small quick view (play, pause, scrub), and the map marks the
  route, what each shot looks at and where the previewed camera is.
- 720p, 1080p (default) or 1440p; Relaxed or Normal pace. Encoded in the browser: H.264 MP4 through WebCodecs
  (Chrome, Edge, Safari; muxed by `muxMp4`, no library), or a real-time WebM recording elsewhere (Firefox). The
  video is not uploaded.
- *Music* (`walkthroughMusic.ts`, **Background music**, on by default): a quiet instrumental piece written in the
  code (pad, electric-piano arpeggio, bass, and from the third chord a light beat that stops 8 s before the end;
  D maj9 – B m9 – G maj9 – A sus2, 80 bpm), rendered for the video's exact length with an OfflineAudioContext,
  fading in over 2 s and out over 4 s, encoded as 160 kbps AAC (WebCodecs `AudioEncoder`) and muxed under the
  picture (`withMusic`). No licence and no file. The same track replaces the sound of the realistic version, so
  the music runs on across its 15 s pieces. MP4 only (the WebM recording has no sound).

The room list puts rooms with chairs or tables first and shows their counts (each piece counts in the smallest
room round it); **With furniture** picks just those; pointing at a room lights it up on the map.
Imported office drawings name a room holding three or more different labels **Open area** (the open floor round
other spaces), and a label inside a room drawn within a bigger one names only the smaller room.

**Ceiling lights** (`ceilingLights.ts`, `addCeilingLights` in ThreeViewer): every room with a flat ceiling gets
600 × 600 mm LED panels on an even grid about 2.4 m apart, lined up with its longest wall, at least 45 cm from the
walls, none over a room inside it; seen from inside only (like the ceiling), and the ceiling glows as if lit.
Lighting panel → **Ceiling lights** turns them off. They show in the 3D view, walkthroughs, photos and videos.

**Accessories** (`officeAccessories.ts`; models `desk_setup`, `wall_display`, `office_picture` in
`furnitureModels3d.ts`, hidden in the catalogue): the 3D view dresses each floor by itself, for the 3D view, photos
and videos only (never saved in the plan, drawn in 2D or quoted). A monitor, keyboard and mouse at every desk seat
(each chair at a desk or workstation, and every seat of a built B1 workstation): the monitor at the back of the
seat's half, facing the person. Tall plants in room corners clear of doors and furniture. Framed prints on free
stretches of wall (no door, window or furniture in front; up to six a room), a clock in rooms of 25 m² or more, and
a wall screen at the end of each meeting or conference table. A room inside another counts only as itself. Placement
follows the plan, so the same plan always looks the same; the walkthrough route goes round the plants. Lighting
panel → **Accessories** turns them off.

**Realistic version (AI)** (`aiWalkthrough.ts`; server `server/officein_aivideo.py`, port 8099, nginx
`/officein/api/ai-video/`, unit `officein-aivideo.service`, editor env `PUBLIC_AI_VIDEO_ENDPOINT`): under a finished
MP4, **Preview first: 24 s · about $0.72** makes just two 12 s clips realistic, to judge the look cheaply
(`previewStarts`/`previewPieces`, cut at key frames by `cutMp4`): from 4 s before the camera reaches eye height
(the end of the aerial opening and the way in), and from 2 s before the first workstation area's name shows (else
the first area's, else the middle); a tour under 26 s is one clip, and the button only shows when it is under $2
and well under the whole. It gets its own music. **Make realistic (AI) · about $X** cuts the whole video at key
frames into pieces of at most the service's `maxSeconds` (15 s with Gemini, 14 s with FLUX, which refuses 15 s with
HTTP 422; `splitMp4`). A piece that fails is
sent once more; if it fails again the pieces already made are kept, and the button becomes **Make the N missing
piece(s)**, which makes and pays for only those. When all pieces are ready the panel says it is joining them. Each piece is re-encoded to 720p at about 3 Mbps (`shrinkMp4`)
and sent to the server, which has it redone (fixed prompt: a premium photorealistic architectural film, keeping the
plan, every piece of furniture and the camera's path exactly; real wood, fabric, glass and metal, soft daylight,
ambient occlusion). The pieces are joined in the browser (`concatMp4`, no ffmpeg) with the background music under them.

The provider (`server/officein_aivideo.py`) is **Gemini Omni 1.2 Flash straight from the Gemini API** when
`GEMINI_API_KEY` is set: one synchronous `POST /v1beta/interactions` a piece (video inline, `response_format`
720p, `GEMINI_RESOLUTION=360p` for about a third of the price), made in a thread of the service, about 10 s a second
of video; $0.07 a second at 720p ($7 for a 100 s tour). Google refuses edits of uploaded video from the EEA,
Switzerland and the UK ("isn't available in your region"), and the server is in France, so these calls go out
through the US proxy in `GEMINI_PROXY` (the same one as `HTTPS_PROXY` in `/etc/medharank.env`); only the Gemini
calls use it. Gemini redraws the room names and titles burnt into the frames, so small text can come out scrambled
("Open orea"). Without a Gemini key (or with `AIVIDEO_PROVIDER=openrouter`) it uses **FLUX Video Edit** on
OpenRouter (`OR_KEY`, $0.03 a second, no sound), which fetches the piece from the service (`/inputs/<random
token>.mp4`, deleted when the piece is done); Gemini Omni through OpenRouter failed almost every edit in Dec 2026.
The keys are only on the server, in `/etc/officein-aivideo.env` (root 600). Spending is capped per day (UTC;
`DAILY_LIMIT_USD`, default $10; pieces under way count at their estimate, finished ones at their cost: OpenRouter's
reported cost, or for Gemini the published price a second) and per visitor (`JOBS_PER_IP_HOUR`, 12 pieces). With
OpenRouter the key's own limit counts too: the service reads what the key has left (`GET /key`, every minute, less
the pieces under way) and reports it as `creditLeft` (null with Gemini); the panel offers a video only if all its
pieces fit, since a video cut short still costs the pieces already made, and the service refuses a piece the credit
does not cover (402, "credit is used up"). A Gemini piece under way when the service restarts is lost (marked
failed), and pieces unfinished after 2 h are marked expired. Pieces and results are deleted after 48 h; state in
`/var/lib/officein-aivideo`.
Chairs come out as similar mesh chairs rather than exact Rockworth models.

## House plan tab (live site)

The showroom page's **House plan** tab embeds the openPlan3D floor-plan editor (separate repo,
checked out in `openPlan3D/`, not part of this one). It runs on medharank.com as
`openplan3d.service` (Node, 127.0.0.1:8093), proxied by nginx at `/showroom/plan/`; its
sharing / assistant / MCP endpoints are blocked there and analytics are off. Plans are saved
in each visitor's browser.

Update it:

```bash
cd openPlan3D && BASE_PATH=/showroom/plan BUILD_DIR=build-showroom NODE_ENV=production npm run build
# copy build-showroom/ to /opt/openplan3d/build (plus package*.json; npm ci --omit=dev if deps changed)
# then: systemctl restart openplan3d
```

## Floor plan image → editable plan (House plan tab)

**Upload floor plan** (House plan home page and welcome screen) turns a plan image into an editable
OpenPlan3D project. Walls, door/window gaps, rooms, and door types and swings come from image
processing (`tools/plan-import/plan_geometry.py`); one Gemini call reads room labels and written sizes
(scale) and tells windows from sliding doors (`plan_to_openplan.py`). Rooms are named in the browser
with the editor's own detection (`openPlan3D/src/lib/services/planImageImport.ts`).

Server: `POST /showroom/api/plan-import` in `server/clear_room.py` runs `server/plan_import_worker.py`
in `/opt/showroom-api/venv` (numpy, scipy, pillow) with `plan_import/` = `tools/plan-import/*.py`;
uploads live only in a temp dir for the request. Same per-visitor and daily limits as the other AI
features. Reads two kinds of drawing: presentation plans with walls as solid dark bands, and CAD line
drawings (AutoCAD exports: walls as pairs of thin lines, often hatched; black or white background,
coloured layers). For the second, the wall thickness that encloses the most floor is taken as the
walls, thinner pairs ending on them as partitions, and furniture, dimension lines and window glazing
are left out. Room sizes come from printed sizes or CAD dimension chains (mm); failing those, from door
widths, then from the wall thickness (20 cm), and the project description says so. Windows drawn as
continuous lines along a wall are read as wall. `tests/test_plan_import_cad.py` covers it with
synthetic AutoCAD-style drawings (`tests/cad_plans.py`).

Try locally: `.venv/bin/python tools/plan-import/plan_to_openplan.py plan.png out.json --debug DIR`
(`DIR/plan-marked.png` shows what was detected), then `name_rooms.mjs` (see its header).

## Product IDs, prices and quotes

`.venv/bin/python -m pipeline products` writes `out/showroom/products.json` from the cached store data
(cache/shopify): Shopify product id + short code (VH-xxxxxx), options, every variant's id and price,
and the House plan id. Refresh prices with `pipeline scrape --collection …` then `pipeline products`,
and copy the file to `/var/www/showroom/products.json`.

- Room composer (`pipeline/web/demo.html`) and House plan (openPlan3D `shopQuote.ts`, enabled by
  `PUBLIC_QUOTE_URL` / `PUBLIC_PRODUCTS_URL`) show code and price and have **Get a quote**.
- Quote page `/showroom/quote/` (`pipeline/web/quote.html`): pick variants, quantities, contact details;
  **Confirm** posts to `POST /showroom/api/quote`, which re-prices everything from its own products.json,
  saves `/var/lib/showroom-api/quotes/<number>.json` and returns the quote; the page downloads a PDF.
- Store list `/showroom/quotes/` (`pipeline/web/quotes-admin.html`) and `GET /showroom/api/quotes`:
  nginx basic auth, user `verona`, hash in `/etc/nginx/showroom-quotes.htpasswd`. Change the password:
  `printf 'NEW' | openssl passwd -apr1 -stdin` → `verona:<hash>` in that file, then `systemctl reload nginx`.

## View in your room (QR code → phone photo)

Selecting a piece in the room composer shows a QR code in the bottom-right of the stage. Scanning
it opens the phone page `/showroomin/m/` (`pipeline/web/mobile.html`; no app, works in Safari and
Chrome): it shows the piece, and the customer takes a photo or picks one from the gallery, previews
or retakes it, and sends it (with a progress bar). The photo appears on the desktop within a
second, in the room the code was made for, with the chosen piece and finish selected. **Create AI
picture** (on the QR card or under Background) sends the stage to `POST /blend` (Gemini, fixed
prompt, same limits as Remove furniture) and shows the photorealistic result; the phone shows
"Creating…" then "Done!".

- Server: `server/room_handoff.py`, routed from `clear_room.py` at `/handoff…` (endpoints in its
  header). Session id + two secrets: the phone token (in the QR code, after `#`, so never sent to a
  server or logged) can only upload; the desktop key (kept by the page) can only read the status
  and fetch the photo. Status: pending → uploaded → processing → completed; expired after
  `HANDOFF_TTL` (20 min), when the photo is deleted. Photos: JPEG/PNG/WebP ≤ 5 MB (the phone page
  re-encodes to ≤ 2048 px JPEG, which also converts iPhone HEIC), 6 per code, in
  `/var/lib/showroomin-api/handoff/<id>/`, served only through the API. 30 codes per IP per hour.
- The desktop learns about the photo through a long poll (`GET /handoff/<id>?since=<rev>`, held up
  to 25 s); no WebSocket or extra service.
- Deploy: copy `server/clear_room.py` **and** `server/room_handoff.py` to `/opt/showroomin-api/`,
  `pipeline/web/mobile.html` to `/var/www/showroomin/m/index.html`, the rebuilt composer to
  `/var/www/showroomin/index.html`, then `systemctl restart showroomin-api`. No nginx change.
- Tests: `python3 -m unittest discover -s tests -v`. Try it with a phone on the same Wi-Fi:
  `GEMINI_API_KEY=... python3 tools/showroom_dev.py` (serves the site and API like nginx does).

## Setup

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
echo "GEMINI_API_KEY=..." > .env  # or OPENAI_API_KEY with --backend openai
```

## Run

```bash
.venv/bin/python -m pipeline scrape                        # 55 sofas -> catalog.json
.venv/bin/python -m pipeline build --only nash-sofa        # one product first
.venv/bin/python -m pipeline build --limit 5               # then a batch
.venv/bin/python -m pipeline build                         # everything enabled
.venv/bin/python -m pipeline build --no-generate           # re-cut cached renders, no API cost
```

Options for `build`: `--backend gemini|openai`, `--model <id>`, `--force` (ignore the cache),
`--retries N` (default 2).

## Edit `catalog.json` before a big run

- `enabled: false` skips a product (e.g. the comfort sleepers).
- `source_image`: the scraper prefers a 3/4-angle ("45"/"angle") shot. Change it if a
  front-on or open-sleeper photo was picked.
- `variants[].prompt`: the fabric description the model renders. Names like "Cozy Ink" mean
  little to a model, so write e.g. `"deep navy-blue soft chenille"`.
- `variants[].swatch_image`: path or URL of a real fabric swatch, for accurate colours.
- Re-running `scrape` keeps your edits (`--fresh` discards them).

## Outputs

| Path | What |
|---|---|
| `out/public/products/<id>/colour-<variant>.webp` | layer drawn over the room |
| `…-thumb.webp`, `…-swatch.webp`, `product-photo.webp` | picker thumbnail, fabric chip, catalogue photo |
| `out/products.generated.json` | product entries in the showroom's schema, including `layer` boxes |
| `out/previews/<id>--<variant>.jpg` | layer composited on the empty room. **Review these.** |
| `out/qa-report.json` | per-variant QA metrics, with failures listed |
| `cache/renders/` | raw model outputs (reused, so re-runs are free) |

Copy `out/public/products/*` into the showroom's `public/products/` and merge
`products.generated.json` into its product list.

## Tuning

- Placement: `pipeline/config.py`, sofa `Spot.hint` (prompt text) and `roi` (search box).
- Cut-out: `extract_layer()` thresholds. `object_thresh` controls what counts as the sofa,
  `shadow_thresh` how much shadow is kept, and `pad`/`feather` the soft floor margin.
- QA limits: `qa_problems()`. `outside_drift` is high when the model repainted the room.
