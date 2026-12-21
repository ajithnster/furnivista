# OfficeIn Phase 8, Step 2B.1, Stage A: inspection and correction report

Date: 2026-12-21.

- **Branch and commit:** `phase-8-product-costing` at `97defdd`, working tree clean. Step 2A (component costs) and
  Step 2B (product costing) are on this branch and deployed.
- **Data inspected:** a fresh copy of the live catalogue database. Nothing on live was changed.
- **Not done in this stage:** no BOM generated or kept, no SKU assigned, no configuration saved.

Files with this report:

- `docs/phase8-samples/step2b1-component-instances.csv`: every placed part of the 10 laid-out configurations (163
  rows). For each: size, position, linkage state, the linked or proposed component, and a review note.
- `docs/phase8-samples/step2b1-sku-proposal.csv`: all 43 Parts Library records. For each: recorded and layout sizes,
  where it is used, a **provisional** internal SKU, and what blocks it.

## 1. How the system works (what the inspection found)

- **Components** are `parts` records. Their 3D sizes are `pieces` rows: a kind and a w × d × h in cm.
  - Designer-made variants (`source: designer`, `based_on`) were created by resizing a sheet component in the
    designer. Several were created *from these older designs' own geometry*, so an "exact" size match to them
    confirms nothing about the physical size.
  - **No component has a 3D model file.** The designer draws each part from its kind and saved w/d/h, so the "GLB
    model dimensions" check does not apply: the saved configuration's size *is* the drawn geometry.
- **Linking a placed part to a component** (`partId`):
  - Parts placed from the library carry it.
  - Saving in the designer (`stampParts`) links any part whose size matches a component's piece **on the price
    dimensions only, within 0.5%**. A wire tray, for example, compares only its length.
  - That is how the priced *B1 4-seat double, glass* got a 185 mm-deep tray linked as the 393 mm-deep
    `wireTrayDouble-1401`.
  - **Re-saving the older designs in the designer would therefore link them on approximate dimensions**, which this
    task forbids. Stage B needs an explicit, per-part link step (section 7).
- **SKU:**
  - `info.sku` on a component, checked unique (case ignored) by the server.
  - Every component change, the SKU included, is logged with its before and after in `changes`, so SKU history is
    kept.
  - The supplier SKU is a separate field on component cost records.
  - **No component has a SKU**, and no Rockworth SKU list exists in the system.
- **Revisions:**
  - All 11 products are **draft revision 1**, and none has a kept revision (`product_revisions` is empty).
  - Saving a draft **overwrites revision 1 in place**; only the `changes` log keeps the old build.
  - To keep revision 1 as it is, it must first be *submitted*, which freezes a copy. The correction is then saved as
    revision 2 (draft).
  - An archived product cannot be saved without restoring it.
- **Plan placements and quotes:**
  - Older placements (with no configuration id) are matched to a product **by their laid-out parts against the
    product's current build only**, not against earlier revisions.
  - Live has **0 confirmed quotations**.
  - Placements matched by layout: 96 for B1 1-seat glass, 97 for B11, 1 for the 4-seat double, **43 for B12**, **9 for
    the 2-seat** (unpriced), 3 for the 6-seat and 2 for the 4-seat single.
- **Designer price** (`clusterCosting`): parts at sheet prices + 3% packing + ₹900 overhead per seat, then a 25%
  margin.
  - The seat count is the number of tabletops.
  - Recomputing the six saved prices reproduces them exactly: 6,852; 37,268; 9,232; 13,063; 13,328; 10,537.

## 2. B12 seater (wsp-818a71ad16d5): confirmed duplicate

Saved layout, as opened in the designer's plan view:

- **One desk footprint:** a placeholder of 1250 × 600 mm.
- **p1 and p12:** both tabletops 1200 × 600, both at (0, 0), rotation 0. An exact duplicate, flagged by the designer
  with its overlap marker.
- **End panels:** p2 at −61.25 and p3 at +61.25 (the two ends), and **p13 at (0, 0)**, through the middle of the
  single top.
- **Also, for review:**
  - **p20:** a *double* wire tray (1120 × 240) on a single-sided desk; the other singles use the 120 mm single tray.
  - **p19:** a flipbox at the desk centre (0, 0), where the other singles have theirs at y = −21.
  - **Legs:** 2 B1 legs *and* 2 end panels, as in "new single" and B11, so that is consistent with them.
- **Why it counts as 2 seats:** the designer names it "2 seat single-sided" only because it counts two tops. A real
  2-seat single run is about 2450 mm long.

| Option | Designer price | vs saved ₹13,063 |
|---|---|---|
| A. As saved: 2 tops, 3 end panels, 2 seats of overhead | 13,063 | – |
| B. Remove the duplicate top p12 | **9,975** | −3,088 |
| C. Remove p12 and the centre end panel p13 | **8,963** | −4,100 |
| D. Lay it out as a real 2-seat (move p12 beside p1, p13 to the joint, end panels outward) | to price once laid out | – |

**Two decisions are needed:**

- **Was B12 meant to be one seat (B or C) or two (D)?** Its name ("B12 seater", perhaps "B1 2-seater") points to
  two; its footprint to one.
- **What happens to its 43 plan placements?** They hold the old layout. Once B12 is corrected they no longer match
  its current build, and they become "not saved" in new quote previews. They don't move or change. Options:
  1. Correct B12 as revision 2, and extend layout matching to a product's kept revisions. Old placements would then
     be priced as revision 1 (₹13,063); new placements as revision 2.
  2. Correct B12 and accept that the old placements show as not saved until they are replaced.
  3. Leave B12 unchanged and save the corrected design as a new product.

## 3. B1 2-seat single, glass (wsp-e6714b9fca77): same pattern

- **Duplicate top:** p1 and p12 are both 1200 × 600 tops at (−0.4, −0.02). The footprint is 1250 × 650, one desk.
- **Second wire tray:** p13, a single tray at the top's centre (−0.4, −0.02); p8 is the rear tray at y = −22.
- **Two sizes with no component:**
  - **p10 flipbox, 791 × 100 × 12.** `flipbox-781x100` is 781 long: a 1.3% difference.
  - **p14 glass, 597 × 8 × 300,** turned 270° at the left end as a side screen. The nearest component is `glass300`
    (1200 × 300). A cut-to-size panel is plausible but unconfirmed.
- **Never priced.** What the designer would record:

| As | Price |
|---|---|
| As saved | 17,716 |
| Without p12 | 14,628 |
| Without p12 and p13 | 14,139 |

- **Placements:** 9, all matched by layout and shown as price on request: 2 in "LAYOUT PLAN -1"
  (`plan-mxq7xdnq-ig09p`) and 7 in "LAYOUT PLAN -2" (`plan-mxq8dh2w-h969k`).
- **Decisions needed:**
  - The same one-seat-or-two question as B12.
  - Whether the 791 flipbox and the 597 glass are real manufacturing sizes. If they are not, the configuration should
    use the standard 781 and 1200 parts, which changes its geometry.
  - What happens to the 9 placements (same options as B12).

## 4. The older designs: component linkage

Every placed part is listed in `step2b1-component-instances.csv`. No size matches more than one component exactly,
so there are no ambiguous exact matches. "No exact match" parts need a manual choice:

| Product | Parts | Exact size match, one component | No exact match (manual) | Duplicates |
|---|---|---|---|---|
| B1 2-seat single, glass | 14 | 12 | 2 (flipbox 791, glass 597) | top p1 = p12 |
| B1 5-seat double, glass (customer, draft) | 15 | 14 | 1 (tray 1401 × 186 × 150) | none |
| B1 6-seat double | 13 | 11 | 2 (legs 95 × 1496: the piece is 96) | none |
| B1 4-seat single | 26 | 21 | 5 (4 trays 1401 × 185 × 150; leg 96 × 746, the piece is 95) | none |
| B1 0-seat single, glass (archived) | 35 | 0 | 35, sizes up to 35 m | none |

"Exact" is not the same as "verified". Most exact matches are to designer variants made from these same designs, and
some of those have the dimensions in section 5. Proposed handling:

- **Leg widths 95 vs 96 mm:** link to the existing leg of the same depth, if you confirm 1 mm is a drawing difference.
- **The 185 mm-deep trays** (4-seat single ×4, 5-seat ×1, and one in the priced 4-seat double): they are neither the
  single (120 deep) nor the double (393 deep) tray. Is a third tray size real? If so, it needs its own component
  (none exists, and one would be added only after confirmation). If not, which tray is it?
- **4-seat single, "wire trays" 397 × 131 × 26 (×5):** same length and positions as the 4-seat double's five
  flipboxes (397 × 117 × 25). These are **probably flipboxes saved as wire trays**. Correcting the kind changes the
  drawn geometry, so it needs your decision.
- **0-seat:** archived, and saving would require restoring it, which this task forbids. **Leave it as it is**, and
  exclude it from BOM readiness.

## 5. Dimensions to confirm (the 23 flagged worksheet rows)

Correction to the worksheet: its note says the leg is "50 mm deep". It is 50 mm **wide** (the BOM size is width ×
depth × height).

| Component | Source | Products | As recorded (mm) | Question | Likely cause | Status |
|---|---|---|---|---|---|---|
| `glass350-1400x350-1352x360` | piece 135.2 × 2.9 × 36 | 4-seat double (3) | 1352 × **29** × 360 | 8 mm glass drawn 29 mm thick | a drawing artefact (line or channel width), not the glass | pending: physical 1352 × 8 × 360? |
| `modestyDouble-345x1` | piece 34.5 × 1.0 × 0.1 | 4-seat double (2, at the leg ends, turned 90°) | 345 × 10 × **1** | a 1 mm-high "modesty" | drawing artefact; possibly an end trim, not a modesty panel | pending: what is the part? |
| `modestyDouble-1356x56` | piece 135.6 × 0.1 × 5.6 | 4-seat single (4), 5-seat (1) | 1356 × **1** × 56 | 1 mm thick, 56 mm high | a line from an imported drawing | pending |
| `modestyDouble-1356x56-1306x56` | piece 130.6 × 0.1 × 5.6 | none | 1306 × 1 × 56 | as above, unused | as above | pending; archive? |
| `modestySingle-1321x735` | piece 132.1 × 2.2 × 73.5 | 4-seat single (4) | 1321 × 22 × 735 | a full-height modesty | plausible | pending |
| `b1LegDouble` | pieces 60 × 480 × 725 and 60 × 1080 × 725 | 1-seat glass (50 wide); 1-seat fabric, B12, new single, 2-seat (60 wide) | 50 vs 60 wide | which width is the leg? | 1-seat glass's legs were stretched to 50 in the designer | pending |
| `b1LegDouble-1496-deep` | piece 9.6 × 149.6 × 73.2 | 4-seat double (96, 97), 5-seat (96), 6-seat (95) | 95–97 wide | one leg? | drawing rounding | pending |
| `b1LegDouble-746-deep` | piece 9.5 × 74.6 × 73.2 | 4-seat double (96), 5-seat (95), 4-seat single (95, 96) | 95–96 wide | one leg? | drawing rounding | pending |
| `wireTrayDouble-1401` | piece 140.1 × 39.3 × 9.7 | 4-seat double, 5-seat, 6-seat, 4-seat single | 393 deep, **and 185 × 150** | a third tray? | see section 4 | pending |
| `wireTraySingle-397` | piece 39.7 × 13.1 × 2.6 | 4-seat single (5) | 397 × 131 × 26 | probably a flipbox | wrong kind | pending |
| `flipbox-781x100-397x117` | piece 39.7 × 11.7 × 2.5 | 4-seat double (5) | 397 × 117 × **25** | 25 mm vs 12 mm for the other flipboxes | different product or drawing | pending |
| `flipbox-781x100` | piece 78.1 × 10 × 1.2 | new single (781); 2-seat (791) | 781 / 791 | is 791 real? | the 2-seat's size | pending (held since Phase 8 quotes) |
| `glass300` | piece 120 × 0.8 × 30; recorded size 1050 × 300 | B11, new single, 2-seat (and 597 × 300) | 1200 vs 1050 long; 597 | sheet 1050 vs layout 1200; a cut-to-size 597? | the cost sheet lists a shorter glass than the layout draws | pending |
| `glass350`, `modestyDouble`, `modestySingle`, `wireTrayDouble`, `wireTraySingle` | recorded size vs piece | several | sheet 1050 (glass, modesty) or 1200 (trays) vs layout 1120 to 1200 | which is the manufactured size? | the cost sheet and the layout disagree | pending |
| `fabricPrivacy` | pieces 1200 × 25 × 300 and 1200 × 25 × 350 | 1-seat fabric (300), B12 (350) | two heights, one record | two products, or one cut to size? | one record for two sizes | pending |
| `endPanel1200`, `glass350-1400x350`, `midLegDouble`, `modestyDouble` | | none | | still offered? | not in any current BOM | pending |

Nothing has been normalised. Each row stays pending until you or Rockworth confirm it.

## 6. SKU proposal

`step2b1-sku-proposal.csv` gives every record a **provisional internal SKU** in the form `OI-<type>-<size>`, for
example `OI-TT-OSL25-1200x600`.

- The `OI-` prefix marks them as OfficeIn placeholders, not Rockworth identifiers. **Rockworth's official SKUs should
  replace them wherever they exist.**
- The 42 proposed SKUs are unique. Scallop cutting is a process and gets no SKU.
- **Proposed as is:** 26 records.
- **Blocked by a pending dimension:** 12, including:
  - `fabricPrivacy`, one record for two physical sizes
  - `b1LegDouble`, which has a 480 and a 1080 deep piece
  - the drawing-artefact variants above
- **Unused, confirm they are still offered:** 4.
- **Assigning them in Stage B:**
  - through the existing component edit, so uniqueness and history are already handled
  - no supplier SKU is touched

## 7. BOM readiness, all 11 (as of now)

Errors block BOM generation. Approval is reported apart from structural readiness.

| Product | Approval | No SKU (lines) | Unlinked (no exact) | Duplicates | Overlap | Components with pending dimensions | Structurally ready |
|---|---|---|---|---|---|---|---|
| B1 1-seat single, glass | draft | 11 | 0 | – | – | 1 (leg width) | no: SKUs, 1 dimension |
| B1 4-seat double, glass | draft | 17 | 0 | – | – | 6 | no: SKUs, 6 dimensions, 185 mm tray linked as 393 |
| B11 Single Seat Glass Top | draft | 17 | 0 | – | – | 0 | **no: SKUs only** |
| new single | draft | 18 | 0 | – | – | 1 (leg width) | no: SKUs, 1 dimension |
| B1 1-seat single, fabric | draft | 18 | 0 (standard build, no laid-out parts) | – | – | 2 | no: SKUs, 2 dimensions |
| B12 seater | draft | 16 | 0 | top p1 = p12 | yes | 2 | no: duplicate, SKUs, 2 dimensions |
| B1 2-seat single, glass | draft | 19 | 14 (2) | top p1 = p12 | yes | 1, plus 2 unconfirmed sizes | no |
| B1 5-seat double, glass | draft, customer | 14 | 15 (1) | – | – | 4 | no |
| B1 6-seat double | draft | 12 | 13 (2) | – | – | 2 | no |
| B1 4-seat single | draft | 14 | 26 (5) | – | – | 5, plus a probable wrong kind | no |
| B1 0-seat single, glass | archived | 10 | 35 | – | – | 3 | excluded (archived) |

- Quantities are whole numbers and units are consistent (`pcs`, with hardware per `set`).
- No component has a model, so a missing model version is not an issue.
- **Generator imprecision to fix in Stage B:** a BOM line takes the size of its first placed part. The 4-seat
  double's "1402 × 395 × 97 ×3" tray line hides that one of its three trays is 185 mm deep. The readiness check
  should flag a line whose parts differ in size.

## 8. Proposed Stage B (after your decisions)

On a copy of the live database first, then on live:

1. **Readiness check** (read-only): a server endpoint plus a panel on the Configurations page. It reports every check
   in section 7 per product, with errors and warnings, and approval apart. No new data model.
2. **Explicit linking:** a link step where each unlinked part is shown with its candidate components and
   - an exact one-candidate match is pre-selected, but confirmed;
   - a no-exact or ambiguous part needs a choice;
   - nothing is linked by approximate size;
   - geometry, quantities and positions are untouched.
3. **Corrections:** B12 and the 2-seat as you decide.
   - Revision 1 is kept by submitting it first.
   - The correction is saved as revision 2 (draft), through the designer, so the price is recalculated by the
     Phase 6 logic.
   - Old and new component lists and prices are recorded.
   - Nothing is approved.
4. **Confirmed dimensions and new variants:** only those you confirm. New variants are added through the existing
   Parts Library.
5. **SKUs:** your approved list, through the existing component edit.
6. **Placements:** handled as you choose (section 2).
7. **Tests and live verification:**
   - the tests required by the spec
   - before and after: placements, prices, quotes and SKU uniqueness
   - no BOMs

## 9. Decisions needed before Stage B

1. **B12:** one seat (option B or C) or two (D)? And its 43 placements: options 1, 2 or 3 in section 2.
2. **2-seat:** one seat or two? Are the 791 flipbox and 597 glass real manufacturing sizes? Its 9 placements.
3. **Wire trays 1401 × 185 × 150:** a real third tray size, or which existing tray?
4. **4-seat single:** are the 397 "wire trays" flipboxes? Changing the kind changes the geometry.
5. **Leg widths:** 50 vs 60 mm (1-seat glass), and 95 vs 96 mm. One leg each?
6. **Drawing artefacts:** the physical sizes of the 1352 × 29 × 360 glass, the 345 × 10 × 1 and 1356 × 1 × 56
   "modesty" parts, and the 25 mm flipbox.
7. **Sheet and layout sizes:** for glass, modesty and trays, which size is manufactured: the sheet's (1050 / 1200) or
   the layout's (1120 / 1200)?
8. **`fabricPrivacy`:** one product or two (300 and 350 high)?
9. **SKUs:** are there Rockworth SKUs? If not, are the provisional `OI-` codes acceptable as agreed internal SKUs?
10. **Revisions:** may revision 1 of a corrected product be *submitted* to keep it frozen? This does not approve it.
11. **Unused records:** do the 4 unused components stay offered, and is `modestyDouble-1356x56-1306x56` archived?
