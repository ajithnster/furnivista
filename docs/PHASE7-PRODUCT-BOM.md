# OfficeIn Phase 7: Product Configuration Management and Manufacturing BOM

Branch `phase-7-product-bom`, from `main` after the Phase 6 merge (cdb6049). Not merged.

This phase turns the workstation products saved from the designer into managed configurations:
- each has a revision and a review status (draft, submitted for review, approved, superseded, archived)
- each can be cloned without touching the original
- each can produce manufacturing bills of materials (BOMs), which are kept exactly as generated and exported
  to Excel, CSV and a PDF specification

The Parts Library form now edits the size and finish settings that Phase 6 could only set through the API, plus
two manufacturing fields (BOM role and unit of measure).

No new catalogue, no second parts library and no duplicate product or component records were added. A
configuration is the existing `products` row; a BOM line refers to the existing `parts` row by its code and SKU.

## 1. Architecture assessment

What already existed (Phases 3–6) and how Phase 7 uses it:

| Existing | Where | Phase 7 use |
|---|---|---|
| Workstation products (finished designs) | `products` table, `server/officein_catalog.py`; `workstationLibrary.ts` | The configuration record. Two columns added: `status`, `revision`. |
| Configuration record in the build (`config`: id, family, family version, preset, basedOn, use, customer, snapshot, priced) | Phase 6, `workstationBom.ts` | Identity, lineage, customer. `project` added. |
| Parts Library components (SKU, model versions, category, material, sizing, finish slots) | `parts`, `pieces` tables; `componentQuery.ts`; `ComponentPanel.svelte` | The single source of component identity in a BOM. |
| Cost sheet quantities and prices (`clusterPartLines`, `buildCosting`, `pedestalCosting`) | `workstationBom.ts` | BOM quantities are taken from the same lines the price uses, so the two cannot disagree. Pricing code is unchanged. |
| Saved parts (part id, model version, SKU, slot per placed part) | Phase 5 | A BOM line's identity and instances, as saved. |
| Change log (`changes` table) | Phase 4 | Records status changes, clones and BOM actions. |

Gaps found and filled:
- No lifecycle. Approved designs could be overwritten.
- No BOM.
- Customer designs were offered in the Furniture Library.
- The Parts Library form dropped Phase 6 fields on edit: `resize`, `scaleRange` and `finishSlots` were lost when
  a component was saved from the form. This is fixed: the form now carries every field.

## 2. Standard products and customer configurations

- **Standard catalogue product** (`config.use = 'standard'`, or no `config` for older designs): offered in the
  Furniture Library and the plan's Products stage.
- **Customer configuration** (`config.use = 'customer'`, with customer and optional project reference): kept out
  of the Furniture Library and the Products list.
- **Publishing a customer design.** Use **Clone → Save the copy as: Standard catalogue product**. This makes a
  new draft without the customer's name; the original is not changed.
- **Archived** configurations are not offered for new plans. Plans that already use them keep them.

Each configuration shows:
- configuration ID, family and preset, name, revision and status
- use, customer and project reference, the configuration it was based on
- created and updated times
- a 3D preview

The component references, versions, dimensions and finishes are in its build and in its BOMs.

## 3. Lifecycle

```
draft ──submit──▶ submitted ──approve──▶ approved ──(newer revision approved, or mark superseded)──▶ superseded
  ▲                   │
  └──return to draft──┘                 any status ──archive──▶ archived ──restore──▶ its previous status
```

- **Submit** freezes a copy of the revision in `product_revisions`.
- **Return to draft** drops that copy. It was never approved.
- **Approve** needs the reviewer's name (recorded with the time and an optional note). It marks the kept copy
  approved, and any earlier approved revision becomes superseded.
- **Approved designs are never silently overwritten.** Saving over a submitted, approved or superseded revision
  without `newRevision: true` returns 409. The designer shows "Revision N is approved and is kept as it is: this
  saves your changes as revision N+1, a draft", and the save button reads "Save as revision N+1". The kept
  approved copy does not change.
- **Saving a new design** under the name of a frozen product is refused in the designer, with the reason.
- **Delete** is refused for a product with an approved or superseded revision, or with any kept BOM. Archive
  instead.
- **Every status change** goes to the change log (who, note, from and to).
- **Who may change status:** anyone behind the OfficeIn login. See limitations.

No workflow engine was added: it is a status column, a table of kept revisions, and five checked transitions.

## 4. Parts Library: sizes, finishes, manufacturing

The component panel's edit form has three new sections. The view lists the same settings.

### Sizes
- **Sizing:** automatic (from the model), made to size (parametric), scales within a range, or fixed sizes only.
- **Scale range**, shown only when the component scales.
- **Resizable along:** length, depth and/or height. None ticked means any axis.
- **Size limits** per axis in mm. They are stored in cm, like the rest of the catalogue.
- **Size variants:** components of the same kind the designer tries first.
- **Predefined sizes:** add or remove a size the component is made at. These are kept immediately, through
  `POST /parts/<id>/pieces` and `/pieces/remove`. A component keeps at least one size, and a size must be of a
  kind the component is already laid out as.

The designer honours all of these (`resolvePiece`): outside the limits or axes a component is not resized, and the
next named variant is used instead.

### Finishes
- **Finishable materials** are chosen from the model's own material names. The form reads them from the GLB; if
  the model cannot be read in the browser, the name can be typed.
- **The server checks the names** against the uploaded GLB's material list and refuses unknown ones with the list
  of real names. It refuses duplicates, and a default that is not among the offered finishes.
- **Offered finishes** are ticked from the designer's palette for that finish type. None ticked means all of them.
- **Default finish:** the material's default.
- **In 3D**, each slot is tinted only with a finish that is offered for it. Any other choice gets the slot's
  default; with no default, the model keeps its own look. Wood texture maps apply only to wood slots.

### Manufacturing
- **BOM role:** component (default), visual only, or process. Visual-only objects and processes are listed in a
  BOM but not counted.
- **Unit of measure:** pcs (default), set, pair, m, m², kg.
- The cost sheet's scallop cutting defaults to *process*, and its hardware kit to *set*.

Model versions and saved configurations are untouched by these settings: saved designs keep their own sizes, SKUs
and model versions.

## 5. BOM data model

A BOM is generated in the browser from one configuration revision (`generateBom`, `manufacturingBom.ts`). It is
then kept on the server as an immutable JSON document (`boms` table) with a SHA-256 of the build it came from.

```
Bom {
  schema: 1, generatedAt, language, revision (BOM revision, from the server), status (draft | final | superseded),
  summary: { productId, name, configId, revision, status, family, familyName, use, customer, project, basedOn,
             sides, seats, layout, overall {w,d,h} mm, tabletop, workHeight, screenHeight, pedestalSide,
             finishes [{part, finish}], createdAt, updatedAt },
  groups: [{ id, parent, name }],                    // shallow hierarchy
  lines: [BomLine],                                  // counted components, in hierarchy order
  excluded: [BomLine],                               // visual-only objects and processes: listed, not counted
  validation: { errors, warnings, notes },           // each { level, code, message, line?, component? }
  cost: { components, pedestals, uncosted, estimate { parts, packing, overhead, cost, pedestals, total } }
}
BomLine {
  id: "<group>:<component>:<LxDxH>:v<model version>",   // stable across BOM revisions
  no, group (parent assembly), component (part code), sku, name, category, kind, role, qty, uom,
  size {l,d,h} mm, sizeText, material, finish, finishColour, version (model version),
  instances (placed slots, e.g. top:f:0), unitCost (cost sheet, ₹), notes
}
```

Server:
- `product_revisions (product, revision, name, build, part_colors, status, created_at, decided_at, decided_by, note)`
- `boms (id, product, product_revision, revision, status, data, build_sha, created_at, final_at, final_by)`
- BOM revisions are numbered per product.
- **Final** needs an approved configuration revision and no blocking errors. A later final BOM supersedes the
  earlier final one.
- Kept BOMs are never rewritten. Delete is refused while a product has any.

API:
- `GET /products/<id>/revisions`
- `POST /products/<id>/status {status, by?, note?, revision?}`
- `POST /products/<id>/clone {name, revision?, use?, customer?, project?}`
- `GET /boms?product=`, `GET /boms/<id>`
- `POST /boms {product, revision, data}`
- `POST /boms/<id>/final {by?}`
- `POST /parts/<id>/pieces`, `POST /parts/<id>/pieces/remove`

### Hierarchy (shallow)

- Work surface
- Frame
  - End frames
  - Middle legs
  - Rails and tie bars
- Screens
- Modesty panels
- Cable management
- Storage
- Accessories and hardware
- Other

Groups carry no quantity of their own; only lines are counted.

## 6. How quantities are calculated

1. **Quantities come from the cost sheet's own lines** (`clusterPartLines`), the same lines the price is built
   from. Each line's quantity is the cost line's quantity, so a BOM cannot count differently from the price.
2. **Placed parts** (the configuration's saved parts, or its snapshot or standard layout) are matched to those
   lines by part and size (`lineKeyOf`). This gives each line its instances, saved SKU and model version.
3. **Identical components** (same component, size and model version) are one line with the total quantity and
   every instance reference.
4. **Assemblies are counted once.** A B1 leg pair or a pedestal is one line, and its make-up (the cost sheet's
   recipe) is not added again.
5. **Pedestals** are a product of their own on the cost sheet: one line in *Storage*, with a note, costed from the
   pedestal sheet.
6. **Visual-only and process items** go to `excluded`.
7. **A count mismatch** between placed parts and the cost line is reported as a warning, never silently
   corrected.

Unit tests check, for double-sided 2/4/8/16 and single-sided 1/3/8 seat builds, that:
- the BOM's quantities equal the cost lines exactly
- every placed part is exactly one instance of one line

## 7. Validation rules

| Code | Level | Meaning |
|---|---|---|
| `unapproved` | error | The configuration revision is not approved: the BOM cannot be final. |
| `identity` | error | A line has no Parts Library component. |
| `unlinked` | error | Placed parts that match no cost line (an older design laid out without components). |
| `sku` | error | A component has no SKU. Nothing is substituted or invented. |
| `qty` | error | A line has no quantity. |
| `size` | error | A sized component has no dimensions. |
| `archived` | error | A component is archived in the Parts Library. |
| `incompatible` | error | The configuration's own checks fail (out of its family's range, a size no component meets, and so on). |
| `material` / `finish` | warning | No material or finish recorded. |
| `finishNotOffered` | warning | The chosen finish is not offered for the component; it is made in its default. |
| `versionGone` | warning | The model version the design was saved with is no longer kept. The model is visual, so this does not block. |
| `count` / `uncounted` | warning | Placed and counted quantities differ, or a placed part is not counted. |
| `noConfigId` | warning | A design saved before configuration IDs; the product ID identifies it. |
| `stale` | note | The library changed since the design was saved; the BOM uses the parts as saved. |

Each issue about a component links to it in the Parts Library (`/parts?id=<code>`). A BOM with any error can be
kept and exported (marked "Not ready"), but not made final.

## 8. Where it is in the UI

**Configurations** is a new sidebar page after the Parts Library. The Workstation Designer gains no manufacturing
controls; it only shows a revision and status tag on saved designs, and the save-as-revision note.

- **List:** status tabs with counts, search (name, configuration ID, customer, project), use filter, sort.
- **Detail:**
  - preview and facts
  - review and approval (name, note, Submit / Approve / Return to draft / Mark superseded / Archive / Restore)
  - **Edit in the designer** (opens it at `/designer?product=<id>`)
  - **Clone**
  - kept revisions table
- **Bills of materials:**
  - choose the revision to generate from (approved by default), then **Generate BOM**, **Keep this BOM** and
    **Make final**
  - the list of kept BOM revisions
- **BOM view:**
  - summary cards (overall size, layout, lines, pieces, validation)
  - family, use and finishes
  - validation list with Parts Library links
  - changes since the previous BOM revision
  - hierarchy or table view, filter, assembly filter, "with problems only", sortable columns
  - "listed, not counted" items
  - cost estimate, kept apart from the BOM
  - **Excel**, **CSV** and **PDF specification** buttons

Screenshots are in `docs/phase7-screenshots/`.

## 9. Exports

Samples, from the browser test's approved configuration, are in `docs/phase7-samples/`:

- **Excel** (`bom-sample.xlsx`), built as plain OOXML with JSZip; no new dependency. Four sheets:
  - Summary: the configuration's facts and the validation status
  - BOM: every column of every line, frozen header and auto-filter
  - Validation: every issue with its line and component
  - Cost estimate
- **CSV** (`bom-sample.csv`): flat, one row per line with the parent assembly as a column, UTF-8 with one
  byte-order mark. Cells starting with `= + - @` are prefixed with `'` so spreadsheets do not run them as
  formulas.
- **PDF specification** (`bom-sample-specification.pdf`), via jspdf:
  - name, configuration ID and revision, BOM revision, generation time
  - facts and overall dimensions
  - the 3D preview
  - finishes
  - the grouped component table
  - a validation summary with the first 30 issues
  - page footer

Nothing is fabricated: a missing SKU, material or size is shown as missing ("—" or "no SKU").

## 10. Pricing, quotations, integration

- Pricing code is unchanged. The BOM reads the cost sheet; it does not change it. The browser test checks the
  designer's price of a product is identical before and after BOM work (₹38,040 → ₹38,040).
- The BOM, the cost estimate (kept apart, labelled "not a price or a quotation") and quotations stay separate. No
  quotation workflow was added.
- Stable identifiers (configuration ID, product ID, revision numbers, line IDs, component codes and SKUs) and the
  structured JSON, XLSX and CSV make a later ERP integration possible. None was built.

## 11. Tests

### Unit (vitest): `openPlan3D/tests/manufacturing-bom.test.ts`, 33 tests

Covers:
- quantities against the cost lines across seven builds
- aggregation and instances; assemblies once; process and visual exclusion
- parametric sizes; identity and model versions as saved; materials and finishes
- readiness errors (SKU, unapproved, archived, incompatible, unlinked)
- cost; immutability; `bomDiff`
- CSV, XLSX and PDF
- size limits, axes and variants; slot finishes
- every text the BOM and its exports use is translated (English and Portuguese)
- export details

Full suite: **2062 passed, 2 failed.** Both failures are the existing `ai-furniture.test.ts` TRELLIS tests,
which failed before Phase 7 and were left as they are. `svelte-check`: **0 errors**; its one warning is in
`FloorPlanCanvas.svelte` and predates this phase.

### Server (unittest): `tests/test_officein_bom.py`, 12 tests, all pass

Covers:
- new and existing products are draft revision 1
- submit, approve, frozen save (409) and new revision; revision 2 approved supersedes revision 1
- return to draft and refused moves
- archive, restore, supersede and the change log
- delete protection
- clone (the original untouched, publish as standard, name clash, missing revision); clone of a kept revision
- BOM numbering, the final rules (unapproved, blocking errors, already final, superseded), immutability, a new
  revision's BOM with a different build hash; BOM input checks
- predefined sizes; component size and BOM fields
- finish slots checked against a real GLB's materials

All other Python suites pass:
- catalog, furniture catalogue, parametric, parts library, workstation assembly, handoff, CAD convert

The exception is `test_officein_aivideo`: 1 failure, the same prompt-wording failure as before this phase.

### Browser (Playwright, local dev server and a throwaway catalogue DB): 31/31 pass

Results in `docs/phase7-samples/browser-results.txt`. The 24 required tests:

| # | Check |
|---|---|
| 1 | A standard configuration opens with its ID, family, revision and status |
| 2 | A customer configuration opens with its customer, and is not in the Furniture Library |
| 3 | Clone: a new draft with its own configuration ID, based on the original |
| 4 | The clone is changed in the designer and saved (same product, still revision 1) |
| 5 | The original is unchanged |
| 6 | Submitted for review |
| 7 | Approved by a named reviewer, kept as approved |
| 8 | A BOM is generated from the approved revision with no blocking problems (plus: table view filters) |
| 9 | Every line carries the component's SKU from the Parts Library |
| 10 | Quantities: 4 tabletops, 4 pedestals, 2 B1 leg pairs for a 4-seat double |
| 11 | Overall size, a 1400 mm tabletop and its finish |
| 12 | Shallow hierarchy: assemblies and sub-assemblies |
| 13 | A missing SKU is a blocking error, linked to the component |
| 14 | An archived component is a blocking error |
| 15 | A visual-only object is listed, not counted |
| 16 | Nothing counted twice: one line per component and size; the leg pair is one line |
| 17 | Kept, reopened after a reload exactly as generated, made final |
| 18 | Changing the approved configuration saves revision 2 as a draft; revision 1 stays approved and unchanged |
| 19 | The earlier BOM is unchanged (final, from revision 1); the revision 2 BOM lists what changed |
| 20 | Excel: four sheets, SKUs and quantities, auto-filter |
| 21 | CSV: header and one row per line |
| 22 | PDF specification with the preview image |
| 23 | The designer's price is the same after BOM work |
| 24 | An existing (pre-Phase 6) design opens in the designer and its BOM generates |

Plus P1–P5, the Parts Library checks:
- sizing view
- add and remove a predefined size
- sizing, axes, limits and unit saved
- finishable material chosen from the model's materials, with offered finishes and default saved

Also: no page errors.

### Regression (browser)

- Phase 6 (`p6.mjs`, fresh copy of the Phase 5 DB): **46/46**.
- Phase 5 (`p5.mjs`, Phase 4 DB plus setup): **23 passed, 5 failed, 1 skipped**. The same five fail, with the same
  messages, when the script runs against `main` (cdb6049): 6, 17a, 18, and both checks numbered 21. They come
  from the test DB and setup (model files the script expects), not from this phase.
- Editor 3D check: passes. Selection tint checks: all pass.

## 12. Limitations

- **Authorisation** is the shared OfficeIn login. Anyone signed in can submit, approve or archive. The reviewer's
  name is typed, not verified, and is recorded with the decision. Per-user roles need real user accounts.
- **BOMs are generated in the browser** from the catalogue it has loaded, then kept on the server. The server
  checks a BOM's shape and the final rules, and records the build's hash; it does not recompute the lines.
- **Model version problems are warnings**, because the model is visual. Archived components are errors.
- **Sheet parts without catalogue dimensions** (tie bars, rails, clamps, grommets) show "—" for size. They are
  counted, but their dimensions must be added in the Parts Library for a complete drawing set. Materials
  missing in the library are warnings.
- **The BOM is one level deep** under each assembly. It does not explode a cost-sheet recipe (boards, edge
  banding, fixings) into raw materials; those appear as the line's material text.
- **Excel numbers** are written as values; there are no formulas or totals rows.
- **PDF** lists the first 30 issues; the Excel export has them all.

## 13. Recommendations for Phase 8

1. **User accounts and roles:** reviewer and approver permissions, with approvals tied to a signed-in user.
2. **Recompute BOMs on the server** (or verify them against the build hash and catalogue state) before making
   them final.
3. **Raw-material explosion:** recipe lines (board area, edge banding length, fixings) as a second BOM level, for
   cutting lists and purchasing.
4. **Complete the Parts Library:** dimensions and materials for the sheet-only parts, so BOMs are free of
   warnings.
5. **Drawings:** attach the 2D drawing (already generated in the designer) to the PDF specification.
6. **ERP and quotation integration** built on the stable IDs and the JSON or XLSX structure, with quotations
   referencing a final BOM revision.
7. **Notifications** when a configuration is submitted or a BOM is made final.
