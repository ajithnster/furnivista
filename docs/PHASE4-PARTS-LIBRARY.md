# OfficeIn Phase 4: Parts Library and Component Management

How reusable workstation components are managed, what they are built on, how the Workstation Designer uses them,
and what is left for later.

## What already existed (architecture discovery)

| Piece | Where it is defined | Where it is stored | 3D |
|---|---|---|---|
| Parts (the cost sheet: frames, legs, tops, screens, trays…) | seeded in `server/officein_catalog.py`; client copy in `workstationBom.ts` (`PARTS`, `PIECES`, `PRICES`) | catalogue service, SQLite table `parts` (+ `pieces`, `materials`) | **procedural**, drawn per part kind (`workstationGeometry.ts`) |
| Stretched parts (sizes added from the designer) | `POST /parts` from *Save product* | `parts` with `based_on` | procedural |
| Workstation products (finished designs) | the Workstation Designer | `products` (a build: standard assembly or free layout of parts) | drawn from the build |
| Catalogue products (Phase 3) | *Furniture Library › Manage* | `catalog_items`, `catalog_categories` | GLB |

There was no Parts Library page. The parts were shown only as the *Lay out parts* palette in the Workstation
Designer (`WorkstationPalette.svelte`). They already have a stable id (`tabletop`, `b1LegDouble`, …), a name and
a size, both prices, and a costing type (made, bought or uncosted). Saved designs list parts by kind and size.
The BOM matches each one to its costed piece with `pieceOf`.

So in Phase 4, **a component is a catalogue part**. The Parts Library is a new page over the same `parts` table:
no new table, no copy of any record, and no second palette. Finished products stay in the Furniture Library
(Phase 3) and in workstation products.

## Data model (smallest backward-compatible change)

Catalogue service, the same SQLite file. `migrate()` runs on start and only adds columns:

- `parts.info TEXT`: the component's details as JSON, every field optional:
  `sku, manufacturer, category, subcategory, description, unit (mm|cm|m|in), dimensions {l, w, h}, weight (kg),
  material, finish, colour, unitPrice, currency, image (asset hash), model {hash, filename, bytes, width, depth, height},
  modelVersion, modelHistory [{version, hash, filename, bytes, replacedAt}] (last 10)`.
- `parts.status TEXT NOT NULL DEFAULT 'active'`: `active` or `archived`.
- `catalog_categories.scope TEXT NOT NULL DEFAULT 'product'`: component categories (`component`) share the Phase 3
  table but are listed, used and checked apart from product categories.

The id, name, size, prices, costing type and `based_on` columns are not changed by this phase. The cost sheet stays
where it was, and so do the prices the BOM uses. Created/updated times come from the existing `created_at` and
`updated_at` columns.

**Categories are data, not code.** A database gets the suggested set once (recorded in `changes` as
`component-categories`), and after that it can be edited freely:

- Structural components: Metal frames, Legs, Supporting panels, Brackets, Connectors
- Work surfaces: Tabletops, Side extensions, Return tables, Countertops
- Screens and partitions: Glass screens, Fabric screens, Acoustic panels, Privacy panels
- Storage: Pedestals, Drawer units, Cabinets, Shelves
- Accessories: Cable trays, Cable ducts, Power modules, Monitor arms

Existing parts are given a category from the kind of piece they lay out as (a tabletop goes under Work surfaces ›
Tabletops). A stretched part takes its base part's category.

**Designs.** A free-layout part (`FreePart` in a saved product) gains two optional fields:

- `partId`: the component it is.
- `partVersion`: that component's 3D model version when the design was saved, if it had a model.

They are stamped when a design is saved (`stampParts`), from the same `pieceOf` match the BOM prices with. A part
stretched to a size that no piece has names no component. Older designs have neither field and open as before.
`readProject` (client) and `check_build` (server) accept the fields and check them when present.

## API (behind the existing /officein login)

| Method and path | Does |
|---|---|
| `GET /` | unchanged shape; each part now also has `info`, `status`, `createdAt`, `updatedAt` |
| `PUT /parts/<id>` `{info, name?, updatedAt}` | edit a component's details. 400 with a field message; 409 if the SKU is taken by another part, or if the part changed since it was opened. A new model hash makes the next version and moves the old model to `modelHistory` |
| `POST /parts/<id>/archive`, `/restore` | take a component out of the palette / bring it back |
| `GET /categories?scope=component` | component categories (no `scope` = product categories, as before) |
| `POST /categories` `{name, parent, scope}`, `PUT`/`DELETE /categories/<id>` | manage them. A parent must have the same scope; deleting a category that components use, or that has subcategories, is refused (409) with the reason |

There is no delete for parts: a component is archived, so the designs and cost sheets that name it keep working.
Pictures and GLBs go to the existing content-addressed asset store (`/projects/assets`), so they need no new storage,
nginx location or upload limit. Every change is written to `changes`, as before.

## Parts Library page (`/parts`, in the shell navigation)

- Active / Archived / All tabs with counts.
- A search over name, SKU, part code, manufacturer, material, finish, colour, category and size ("1200x600").
- Category chips, a subcategory list, and a *With 3D model* filter.
- List and grid views (the choice is remembered), each row or card showing a picture.
- Details open beside the list, not in a modal. They show the part code, SKU, manufacturer, category, specified size
  and cost-sheet size, material, finish, colour, weight, unit price, cost-sheet price, costing type and last change;
  the sizes the designer lays the part out at; "Used by N saved workstation products"; and the 3D model with its
  version, earlier versions and *Preview 3D model*.
- *Edit* opens the details as a form in the same panel:
  - Every field is checked as the server checks it, with the message shown at the field.
  - Upload a picture.
  - Upload or replace a GLB. It goes through the existing check (`checkModelFile`), which shows *Checking* or
    *Optimising* and gives the reason when a file is refused; large models are optimised automatically (Phase 3).
  - Replacing a model keeps every other detail and makes the next version.
- The preview gives the model's structure (meshes, materials, named nodes). A stored model that cannot be read is
  flagged where the preview would be.
- *Component categories* opens the Phase 3 category manager (`CategoryManager.svelte`) with component settings.

The part code, cost and designer sizes stay with the cost sheet. The form says so and does not offer them.

## Workstation Designer integration

The *Lay out parts* palette is the same component. It gains:

- a *Components* tag (building blocks, not finished products) and a link to the Parts Library;
- search by SKU, manufacturer, material, finish, colour and category, as well as by name;
- a category filter;
- a picture for each part: its own picture or model if it has one, otherwise the part's plan symbol;
- the SKU on each row;
- an ⓘ button that opens the component's details in place, with a link to it in the Parts Library.

Archived components are not offered for new layouts. A layout that already uses one still lists it, so it can be
seen and removed.

These all work as before:

- drag and drop, + / −, stretching, turning, duplicating, undo/redo;
- the standard build, DWG/DXF import and AI generation;
- saving a product, and offering new stretched sizes as parts.

## Identity and versioning

- A component's id never changes. Edits change only its details. Archiving keeps it; nothing deletes it.
- A saved design records which component each part is and, if it had one, the model version (`partVersion`).
  Replacing a model makes a new version and keeps the old one in the history, so an approved design still shows
  which version it was built with (`placedVersion` tells a design's version apart from the current one).
- Costing does not depend on the new fields. The BOM still prices by kind and size, so no saved design costs
  differently because of this phase.

## Model decomposition (documented, not automated)

A GLB uploaded for a component is kept as one component, even when it holds several meshes. The preview says so:
"Made of 3 meshes and 2 materials. Its meshes are kept as one component". To split a supplier's assembly (a desk
with frame, top and screen in one file):

1. Open it in Blender (or similar) and separate the meshes into their own objects. Name each one, e.g. `frame`
   or `top`.
2. Export each one as its own GLB in metres, with +Y up and its front (the side facing the person seated at it)
   towards +Z. The origin does not matter: the designer centres a model on its footprint, base at 0. A model
   drawn along its depth instead can be marked turned 90°, 180° or 270° in the Parts Library (Phase 5).
   (An earlier version of this note said −Z. That was wrong: the designer has always drawn parts front +Z.)
3. Run large files through `tools/catalogue-models/shrink.mjs` if needed (the page also does this itself).
4. Upload each GLB to its own component in the Parts Library.

The named nodes listed in the preview are where an automatic split would start (Phase 5).

## Compatibility model (foundation only; nothing enforces it yet)

> Superseded by Phase 5. See `PHASE5-WORKSTATION-ASSEMBLY.md`: connection, mounting and the compatible-components
> list are now stored on the component and checked by the designer.

The fields below are proposed for a future `info.fit`. Nothing reads or writes them yet. They would be optional,
so no migration is needed when they are added.

| Field | Meaning | Example (glass screen) |
|---|---|---|
| `type` | the component's role | `screen` |
| `connection` | how it attaches | `clamp`, `bolt`, `slot`, `freestanding` |
| `mountsOn` | categories it can attach to | `["Tabletops", "Metal frames"]` |
| `accepts` | categories that can attach to it | `[]` |
| `sizes` | supported dimensions, as ranges or fixed steps, mm | `{l: [600, 1800, 150], h: [300, 450]}` |
| `position` | where it mounts on its host | `rear-edge`, `side-edge`, `under`, `centre` |
| `orientation` | allowed turns relative to the host | `[0, 180]` |

The designer's existing rules (what each kind snaps to, `STRETCH` and `STRETCH_LIMITS`) are the first source of
these values.

## Tests

- **Server:** `tests/test_officein_parts_library.py`, 10 tests:
  - details, SKU uniqueness, field checks;
  - model versions and history;
  - archive and restore, no delete;
  - scoped categories and their delete rules;
  - stale edits refused;
  - stretched parts inheriting a category;
  - an older database upgraded in place.

  Together with the Phase 3 and catalogue tests: 22 tests, OK.
- **Client:** `openPlan3D/tests/component-library.test.ts`, 11 tests:
  - search and filters, the category tree, sizes;
  - the edit form's checks (text and number fields) and what is sent;
  - placed version and usage counts;
  - `placePiece` and `stampParts` identity;
  - designs with and without the new fields, and broken values refused.
- **Full suite:** 1967 passed, 2 failed. The 2 failures are in `tests/ai-furniture.test.ts` (TRELLIS.2 pipeline
  mocks) and fail the same way on `main`; this phase does not touch that code. They are left as they are.
- **Type check:** `svelte-check`: 0 errors, 1 warning (the existing `FloorPlanCanvas` warning).
- **Browser workflows:** 32 checks, all passing. They ran against a throwaway local catalogue, and the screenshots
  are in `docs/phase4-screenshots/`. The checks cover:
  1. the library in the navigation;
  2. search by name, part code, SKU, finish and colour;
  3. category and subcategory filters;
  4. details beside the list, not in a modal;
  5. editing with field validation;
  6. picture upload;
  7. model check, save as version 1, and preview with its structure;
  8. an unsupported file refused with the reason;
  9. replacing the model (version 2, version 1 kept, details kept);
  10. an unreadable model flagged;
  11. archive and restore;
  12. component categories kept apart from product categories, and a used category kept with the reason;
  13. grid view and phone width (no sideways scroll);
  14. the palette's tag, SKU search, details, category filter and archived parts hidden;
  15. a saved design naming its components and model version;
  16. usage shown in the library;
  17. the Furniture Library's own categories unchanged.

## Known limitations

- **Geometry is still procedural.** A component's GLB is shown in the library and the palette, but an assembled
  workstation is still drawn from each part's kind and size. Drawing component GLBs inside a workstation needs
  attachment points (see the compatibility model) and is left for Phase 5.
- **Pedestals have no part row.** The pedestal is costed by `pedestalCosting`, so Storage shows 0 components and a
  saved pedestal names no component. Adding pedestal parts to the cost sheet would fix both.
- `partId` and `partVersion` are informational. The BOM does not read them.
- "Used by" counts saved free-layout workstation products only. Standard-assembly products and plans that place
  them are not counted yet.
- The model history keeps the last 10 versions. Older GLBs stay in the asset store but are no longer listed.
- Components have no variants (finish or colour options of one part). Products have them (Phase 3).

## Recommendations for Phase 5

1. **BOM from components:** list SKU, manufacturer and unit price next to the cost-sheet lines, and make `partId`
   the BOM's key instead of kind and size.
2. **Pedestal and storage parts** in the cost sheet, so Storage is populated and every placed part has an identity.
3. **Compatibility:** add `info.fit` (above), fill it from the existing snap rules, and use it to filter the palette
   ("fits this top") and to warn about connections that don't fit.
4. **Component models in assemblies:** add attachment points to component GLBs, and draw the workstation from them
   where a component has one, falling back to procedural geometry.
5. **Configurations:** a product made of chosen components with options (finish, screen height). This builds on the
   identity and versions added here.
6. **Decomposition assist:** offer to split a GLB by named node into draft components, reviewed before saving.
7. **Usage across plans:** count components placed in saved plans, and warn before archiving one that is in use.
