# OfficeIn Phase 5: Intelligent Workstation Assembly and Component Replacement

Branch `phase-5-workstation-assembly`, from `main` after the Phase 4 merge.

This phase extends the existing Workstation Designer. It is not a new designer, and it adds no second Parts
Library and no new 3D engine. A workstation's parts are now components from the Phase 4 Parts Library:
- They are drawn with their own 3D models.
- Each part knows which component, model version and SKU it is.
- Each part knows what it is attached to.
- Each part can be replaced with a compatible component.
- Assemblies are checked, and the problems found are shown to the person.

## 1. Architecture assessment (what existed, what was the smallest change)

| Area | What existed after Phase 4 | Phase 5 change |
|---|---|---|
| 3D | `createWorkstationModel` (synchronous) draws every part procedurally by kind. It is used by the designer preview, product thumbnails and the plan editor (`createPlacedFurnitureModel`). | Each part node is tagged with its part. A new asynchronous pass, `attachComponentModels`, puts the component's model into the node and hides the generic drawing. The synchronous builder and all three callers are otherwise unchanged. |
| Models | Component GLBs are stored as hashed assets (`info.model`, `modelVersion`, `modelHistory`), with a loader (`loadLocalGLBModel`) and disposal (`disposeModel`). | Reused as they are. A per-hash template cache was added. |
| Identity | Free-layout parts carry `partId` and `partVersion` (Phase 4). Standard builds have slot strings (`top:f:0`, `seat:b:1`, …). | Parts also record `sku` and `slot`. Standard-build parts get their identity from the component of their piece. A stretched part keeps its identity. |
| Slots | The standard build places every part in a slot (`assemblyToFree`). | The attachment table (`workstationAssembly.ts`) describes each kind's connection, mounting, parent and anchor. It reproduces the standard build's positions exactly; a unit test checks this for 1, 3, 4 and 6-seat builds. |
| Pedestals | Priced as their own product (`pedestalCosting`). `PIECES.pedestal` named the part `pedestal`, but no part row existed. | A `pedestal` part row is seeded once, in the existing parts table (Storage › Pedestals). It is uncosted, so pricing stays with `pedestalCosting`. |
| Compatibility | Proposed in the Phase 4 document only. | Optional `connection`, `mounting` and `fitsWith` fields on the component, used by the checks and by Replace. |

Nothing was rewritten. All new behaviour is additive and optional, so a design or component without the new
fields behaves as it did in Phase 4.

## 2. Implementation summary

New files:
- `src/lib/workstation/workstationAssembly.ts` (pure):
  - The attachment table and parent finding (`parentOf`).
  - Attachment points and `alignToParent`.
  - The assembly tree.
  - The checks (`checkAssembly`).
  - Replacement (`replacePart`, `alternativesFor`).
- `src/lib/workstation/componentModelFit.ts` (pure): which model version a part is drawn with (`modelFor`), and how the model is sized (`fitModel`).
- `src/lib/workstation/componentModels3d.ts`: the model template cache and `attachComponentModels`.
- `src/lib/workstation/assemblyText.ts`: part names and issue texts.
- `src/lib/components/sidebar/WorkstationComponentInspector.svelte`: the component panel in the designer's inspector.
- `src/lib/components/sidebar/WorkstationAssemblyTree.svelte`: the assembly tree.
- `src/lib/components/catalog/NewComponentDialog.svelte`: "New component" in the Parts Library.

Changed files:
- `workstationBom.ts`: types for `PartInfo` and `FreePart.sku/slot`, `componentIdentity`, an identity-aware `pieceOf`, and `piecePrice`.
- `workstationGeometry.ts` and `workstationLayout.ts`: identity for standard builds and stamped parts.
- `workstationModel3d.ts`: part tags.
- `workstationPreview3d.ts`: models, a selection outline and click-to-pick.
- `workstationLibrary.ts`: thumbnails use the models.
- `furnitureModelLoader.ts`: the plan editor uses the models.
- `furnitureModelResources.ts`: shared meshes are never disposed.
- `projectValidation.ts`: validates `sku` and `slot`.
- `componentQuery.ts` and `ComponentPanel.svelte`: the assembly fields in the Parts Library.
- `WorkstationDesigner.svelte` and `WorkstationLayout.svelte`: the tree, inspector, flags and pick.
- `workstationCatalog.ts`: `addComponent`.
- `server/officein_catalog.py`: the pedestal component, the assembly field checks and `POST /components`.
- `en.ts` and `pt.ts`: about 100 keys.

## 3. 3D component rendering

### How a part gets its model

1. `createWorkstationModel` builds the generic parts as before. Each part node is named `part_<id>` and carries the part (`userData.workstationPart`) and its height (`userData.level`).
2. `attachComponentModels(group)` (asynchronous) does the following for each tagged node:
   - **Chooses the model version** (`modelFor`):
     - If the part is pinned (`partVersion`), it uses that version, taken from the current model or from `modelHistory`.
     - If the pinned version is no longer kept, the part is drawn generic with the reason "version-gone".
     - If the part is not pinned, it is drawn generic and the inspector offers "Use model version N".
     - A standard build pins the component's current version when it is laid out.
   - **Loads the model once per asset hash** (a template cache shared by the preview, thumbnails and plan editor; a failed load can be retried after 30 s). On load, the model is:
     - centred on its footprint with its base at 0;
     - scaled from metres to the designer's centimetres;
     - left with its own materials;
     - given shadows;
     - marked as shared.
   - **Sizes the model** (`fitModel`, below). If the model does not fit, it is not drawn, and the inspector says why: "its model (1200 × 600 × 28 mm) is another size and may not be resized".
   - **Places a clone** of the template inside the node: holder (height, scale) → turn → clone. The clone shares the template's geometry and materials. The node's generic children are hidden, not removed, so the generic drawing is still there.
3. The status of each part (`model`, version N; or `generic` and why) goes to the inspector and the tree.

Fallbacks: a part is always drawn generic, with its reason shown, in each of these cases:
- the part is not linked to a component;
- the component has no model;
- the part is not pinned to a version;
- its version is no longer kept;
- the model failed to load (missing, damaged or unsupported);
- the model is the wrong size.

The page carries on working in every case. A damaged GLB was tested in the browser: one failure was counted, the part was drawn generic and no page errors occurred.

### Orientation

A component model is expected to be in metres, with +Y up and its front (the side facing the person seated at
it) towards +Z. Every designer part has always been drawn front +Z; the Phase 4 note that said −Z has been
corrected.

`modelTurn` (90°, 180° or 270°, set in the Parts Library) turns a model that was drawn along a different axis.
Without it, `fitModel` tries the model as drawn and turned a quarter, and uses whichever matches the part's
size, so a top modelled along its depth is still recognised. The part's own turn on the plan is applied by the
node, exactly as for generic parts.

### Sizing policy: no indiscriminate stretching

Each component chooses one of three policies (Parts Library → Assembly → "3D model sizing"):

| Policy | Rule | When to use |
|---|---|---|
| **Its own size only** (`fixed`, the default) | Scale 1. The model must match the part on every axis. | Most bought-in parts: pedestals, legs, flip boxes, name plates. A real product does not change size, so a mismatch means a different product. |
| **Scaled evenly** (`uniform`) | One scale for all axes (the length ratio). Every axis must match at that scale. | A model exported in the wrong unit, or a product that comes in proportional sizes. |
| **Stretched as the designer stretches it** (`stretch`) | Only the axes the designer lets that kind stretch (`STRETCH`: a top's length and depth, a screen's length and height, …), each between 0.2× and 5×. Every other axis must match. | Boards, screens and trays that are made to size. A top is stretched along its length and depth, never in thickness. |

"Match" allows 6% or 2.5 cm, whichever is more, but never more than half the dimension, measured against the smaller of the two sizes. This lets a pedestal whose handles stick out (470 mm deep for a nominal 450 mm) be drawn with its model. A 1200 mm model is not used on a 1400 mm part, and a 25 mm top is not used for a 50 mm one.

**Predefined variants** are separate components, each with its own model at its own size (for example "Tabletop
1200" and "Tabletop 1400"). Replace switches between them. A layout part that is stretched to a size no
component has keeps its identity, and is drawn with the model only if the component's policy allows that size.

### Performance and disposal

- One load per asset hash per page session.
- Instances are clones that share geometry and materials. In the browser, a 4-seat build loaded 4 models for 12 instances; an 8-seat build added instances with no new loads.
- `disposeModel` skips meshes marked `sharedComponent`, so closing the preview, a thumbnail or the plan view never disposes a template that other instances use.
- A preview update that arrives after a newer build is ignored.
- There is no instancing or LOD programme, as the brief asked.

## 4. Identity and versioning

A placed part (`FreePart`) records:
- `id`: the instance id;
- `kind`, position (`x`, `y`), `rot` and size (`w`, `d`, `h`);
- `partId`: the component;
- `partVersion`: the model version;
- `sku`;
- `slot`: the standard-build position;
- quantity, by count.

Identity is explicit, never inferred from geometry alone:
- Moving, turning, stretching, copying, undo/redo and save/reopen keep `partId`, `partVersion` and `sku`.
- `pieceOf` still prices by kind and size. When two components share a size, it now prefers the part's own component, so an older design that has no `partId` prices exactly as before.
- On save, `stampParts` gives a part its component only if the part has none, or if its size is exactly another component's piece. A stretched top stays a tabletop.

Saved designs never change silently:
- A new model version is not applied to saved designs. A saved design keeps drawing its pinned version, and the inspector offers "Use model version N". Applying it is the person's choice, and it changes that one part (browser checks 18 and 18b).
- An archived component stays in the designs that use it, drawn with its model, and is marked "Archived in the Parts Library: kept here, no longer offered". It is not offered as a replacement (check 19).
- Older designs have no ids, versions, SKUs or slots:
  - They open and price as before.
  - Their parts are drawn generic, because nothing links them to a model.
  - A part whose size is exactly a component's piece offers "Use model version N". Applying it links the part, again by the person's choice (checks 21 and 21b).
- `readProject` accepts both the old and the new fields, and rejects broken values (unit tests).

## 5. Attachment points and compatibility

### Attachment table

Every kind has an attachment entry (`ATTACH` in `workstationAssembly.ts`):

| Kind | Connection | Mounting | Parent | Anchor |
|---|---|---|---|---|
| top | bolt | on-frame | (none: a top is a root) | back edge |
| endPanel, b1Leg, midLeg | bolt | floor | top | centre |
| glass | clamp | top-edge | top | centre |
| fabric | clamp | top-edge | top | centre |
| modesty | bracket | under-top | top | centre |
| wireTray | bracket | under-top | top | centre |
| pedestal | freestanding | floor | top | back edge |
| flipbox | cutout | in-top | top | centre |
| namePlate | clip | on-screen | glass or fabric screen | centre |

`attachPoint(child, parent)` gives the standard-build position of a part on its parent, in the parent's frame
(the unit tests reproduce standard builds exactly). **Align** in the inspector moves a part back to that point.
Manual placement is always allowed: a part placed away from any top is "Not attached to a top: placed by hand,
not validated" (an information note, not an error).

### Component fields (Parts Library → Assembly; all optional)

- `connection`: bolts, clamps, brackets, a cut-out, a clip, or standing free.
- `mounting`: on the floor, on the frame, on a top's edge, under the top, in the top, or on a screen.
- `fitsWith`: the components it is explicitly compatible with. It constrains only the kinds it lists, so a screen that lists two tops still fits any leg.
- `modelFit` and `modelTurn`: see section 3.

### Checks (`checkAssembly`)

| Level | Code | Rule |
|---|---|---|
| error | `longer-than-run` | A screen, modesty panel or tray is longer than the run of tops it attaches to. |
| error | `too-tall` | A part under the top is taller than the space under it. |
| error | `tops-overlap` | Two tops overlap. |
| error | `mounting` / `connection` | The component's stated mounting or connection is not what this position needs. |
| error | `not-listed` | The component lists compatible parts of the parent's kind, and the parent is not among them. |
| warning | `outside-zone` | The part is not fully under or on its top. |
| warning | `unsupported-end` | An end of a run has no leg, mid leg or end panel under it. |
| warning | `missing` | The component is not in the Parts Library (only reported once the catalogue has loaded). |
| info | `unattached` | Placed by hand away from any top: not validated. |
| info | `archived` | The component is archived but kept in this design. |

### Replace Component workflow

Select → **Replace component** → the alternatives list → pick one → its 3D preview and reasons → **Replace with this**.

Alternatives are components of the same kind, or the same group (glass ↔ fabric screens), that are active and differ from the current one. Each alternative is checked by replacing it in a copy of the layout and running the checks:
- **Compatible**: no new errors, and the component describes its connection, mounting or compatible list.
- **Not validated**: fits by size, but has no compatibility information. It can still be used, and the panel says compatibility has not been checked.
- **Incompatible**: it would add an error, or its connection differs from the current part's. The reason is shown and "Replace with this" is disabled. An invalid assembly is never created silently.

Replacing keeps the instance id, place, turn and slot, and changes the component, version, SKU and price. A part
anchored at the back (tops, pedestals) keeps its back edge where it was, so a deeper top grows towards the seat.
No other part changes. The browser run checked this by comparing every other part's name and size. Undo and redo
work across a replacement.

## 6. Pedestal integration

- **Data:** one `pedestal` row in the existing parts table, seeded once (change entity `pedestal-component`) and only when parts exist:
  - name "Mobile pedestal, 2 drawer", size 450 × 450 × 650, category Storage › Pedestals;
  - kind `uncosted`, so it has no part price;
  - plus its piece (45 × 45 × 65 cm).
  - Edits made later, such as a SKU, survive restarts (server test).
- **Pricing:** unchanged. Pedestals are still priced as their own product by `pedestalCosting`, one per seat where chosen. The BOM still skips pedestal kinds. The Parts Library shows "Priced as its own product (Pedestal sheet): ₹…".
- **Designer:** the pedestal is a component like any other. It has a model (if uploaded), a SKU, an attachment to its top (freestanding, back anchor, turned with the top) and the checks. The standard build's pedestal option and its price line are unchanged (browser check 20: "+ 4 mobile pedestals, ₹19,019").
- **No separate pedestal database.**

## 7. UX

- **Inspector:** the existing inspector now appears in every view when laying out parts. It adds:
  - the component tag, name, SKU and part code;
  - how the part is drawn: "3D model, version 1", or "Drawn generic: …" with the reason;
  - what it is attached to, its issues, and actions (Replace, Align, Parts Library ↗).
- **Assembly tree:** a collapsible section under the palette. Parts are grouped (work surfaces, frame, screens and panels, storage, cable management, accessories). Each row shows the size, what the part is attached to, a dot that is green when the part is drawn with its model, and a flag ("Problem" or "Check"). The section opens by itself when there are problems.
- **3D selection:** the selected part is tinted soft blue. Each of its meshes gets a temporary copy of its material with the colour moved towards blue and a faint blue glow; texture, roughness, metalness and transparency are kept. The component's shared material is never changed, so other copies of the same component stay as they are. Deselecting puts the original materials back and frees the copies; in the browser check, the image after deselecting was pixel-identical to the one before selecting. This works for component models and generic parts. A click in the 3D view selects the part under the pointer; dragging still orbits the view. (This replaced a bounding-box outline.)
- **Layout flags:** parts with problems get a dashed red or amber outline and a "!" badge on the plan.
- **Parts Library:**
  - "New component": a bought-in or uncosted part laid out as one of the designer's kinds, at a given size.
  - An Assembly section in the edit form: model sizing, model turn, fixed by, mounts, and the compatible list with a filter.
  - Pedestal pricing shown in the details.
- **Unchanged:** drag and drop, resize, rotate, quantities, undo/redo, saving and the standard options.

Screenshots: `docs/phase5-screenshots/`

| File | Shows |
|---|---|
| `p5-04-standard-build-3d.png` | A 4-seat standard build with component models: tops with edge band and grommet, leg frames, glass screens with clamps, pedestals with drawers, handles and castors. |
| `p5-05-eight-seat-3d.png` | An 8-seat build with the same 4 models reused. |
| `p5-06-tree-selection-3d.png` | The assembly tree, the selected top tinted in 3D, and the inspector. |
| `tint-1-pedestal.png` | One pedestal selected: only that copy is tinted. |
| `p5-12-replace-preview.png` | Alternatives with a compatible oak top and its 3D preview. |
| `p5-13-replaced-3d.png` | The oak top in place, with the price updated. |
| `p5-14-incompatible.png` | A 1400 top refused: "Overlaps another top". |
| `p5-10-size-fallback.png`, `p5-11-missing-model.png` | Generic fallbacks, with the reason shown. |
| `p5-15-validation.png`, `p5-15b-warning-flag.png` | A part placed by hand; an amber flag in the tree and on the layout. |
| `p5-18-pinned-version.png`, `p5-19-archived.png`, `p5-21-older-design.png` | Saved designs: a pinned version, an archived component, an older layout. |
| `p5-20-pedestal.png` | A pedestal as a component. |
| `p5-23-editor-3d.png` | The plan editor's 3D view with component models. |
| `p5-01`…`p5-03` | The Parts Library: pedestal component, New component, Assembly fields. |

## 8. Tests

| Suite | Result |
|---|---|
| `npx svelte-check --threshold error` | 0 errors (1 warning predates this phase). |
| vitest (all) | 1989 passed, 2 failed. The 2 failures are the TRELLIS tests in `tests/ai-furniture.test.ts`, which fail on `main` too; they are not touched here. |
| `tests/workstation-assembly.test.ts` (new) | 21/21. |
| `tests/component-library.test.ts` | 12/12. The Phase 4 stamp test was rewritten for the new rule: a stretched part keeps its component. |
| `tests/test_officein_workstation_assembly.py` (new) | 6/6. |
| `tests/test_officein_parts_library.py`, `test_officein_furniture_catalogue.py`, `test_officein_catalog.py` | 10/10, 7/7, 5/5. |
| `tests/test_officein_aivideo.py` | 4/5. The failure predates this phase: the test expects older prompt wording, and neither the prompt nor the test is changed here. Left as it is and reported. |
| Browser run (Playwright: local dev server, throwaway catalogue, generated GLBs) | 29/29 checks passed, plus the plan editor check, with no page errors. The AI generator check is skipped locally because it is not configured there; it was checked live. |

The browser run used five GLBs generated for the test (walnut and oak tops, a B1 leg frame, a glass screen with
clamps, a 2-drawer pedestal). They were kept in a scratch folder and are not part of the repository or the live
catalogue.

Browser checks:
1. The pedestal is a component.
2. New component.
3. Assembly fields and model version.
4. The standard build uses the models.
5. One load per model.
6. Tree and selection.
7. Click to pick.
8. Move and rotate keep the identity.
9. No-model fallback.
10. A wrong-size model is not stretched.
11. A damaged model falls back.
12. Alternatives and preview.
13. Replace keeps the placement and leaves the rest unchanged.
14. Incompatible alternatives are refused.
15. Unattached note.
15b. Warning flags.
16. Undo and redo of a replacement.
17. Save and reopen keep ids, versions, SKUs and slots.
18. A new model version doesn't change the saved design.
19. Archived components.
20. Pedestal pricing and model.
21. Older designs.
22. Product list.
23. Plan editor 3D.

## 9. Limitations

- **Finishes:** they do not recolour component models. A part drawn with its model keeps the model's own materials, as the brief requires. Finishes still apply to generic parts, to BOM descriptions and to products.
- **Models are drawn whole:** a GLB with several meshes is not split into sub-parts (see the Phase 4 decomposition note).
- **Simple compatibility:** the rules cover category, size, connection, mounting and an explicit list. There are no hole patterns, load ratings or electrical rules.
- **Grouped parent finding:** a part is attached to the top it overlaps most. A part spanning two tops (a long screen) is checked against the run of tops it touches. A name plate attaches to the screen it sits on.
- **Unpinned parts stay generic:** a free-layout part placed before its component had a model is drawn generic until the person chooses "Use model version N". This is deliberate, so that designs don't change silently.
- **Cache lifetime:** the template cache lasts for the page session. A model replaced in the Parts Library during a session is a new hash, so it loads fresh, and the old one is kept until reload.
- **AI-generated workstations are separate products:** they are whole GLB products (`aiWorkstations.ts`), not designer parts, so they are not component assemblies. The generator was checked live; it was not changed.

## 10. Recommendations for Phase 6

1. **Finish-aware models:** name a material slot in the GLB (`finish:top`, `finish:frame`) and recolour only those slots, using per-instance material clones.
2. **Automatic decomposition:** split a supplier assembly GLB into components by its named nodes, with a review step.
3. **Richer compatibility:**
   - Hole patterns and bracket families as data.
   - A compatibility matrix view in the Parts Library.
   - Bulk-editing of `fitsWith`.
4. **Bulk upgrade:** "Update all parts in this design to the latest models", with a before/after preview and a summary of price changes.
5. **Instancing:** use `InstancedMesh` for repeated components in large floor plans (100+ workstations), and LODs for the plan editor.
6. **Variants:** a component family ("Tabletop" in 1200/1400/1600) shown as one entry with a size picker in Replace.
7. **Manufacturing BOM:** build it from the assembly tree when it is in scope (out of scope here).
