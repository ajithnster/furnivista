# Phase 8 Step 2B.1, Stage B: change report (tested on a copy, not deployed)

Branch: `phase-8-product-costing` (not merged, not pushed). Every change below was made and checked on a **copy of the live
database** taken on 2026-12-21. **Live is unchanged.** Deployment waits for review of the corrected design, the component
identities and the prices (see section 9 for what deployment will do).

## 1. Summary

| Area | What was done on the copy | What was deliberately not done |
|---|---|---|
| B12 | New customer draft `wsp-9ff4640e6358`, "B12 seater, 1 seat (corrected)": the duplicate tabletop and the centre end panel are removed; ₹8,963 | Original `wsp-818a71ad16d5` not touched: still draft rev 1, ₹13,063, all 43 placements |
| B1 2-seat | Inspected only | No product created: seat count, flipbox 791 mm and glass 597 mm await confirmation |
| Component linkage | New explicit identity review per configuration. Saving no longer re-links parts by size | No identity chosen on the review copy or on live: the choices are for OfficeIn / Rockworth |
| SKUs | 26 internal `OI-` SKUs set. Separate Rockworth official SKU and manufacturer SKU fields. Bulk mapping endpoint with uniqueness | 12 dimension-dependent SKUs left empty |
| Dimensions | 18 components marked "dimensions pending", each with a note | Nothing normalised |
| Unused components | All 4 kept active | `modestyDouble-1356x56-1306x56` not archived (section 7) |
| BOMs, approval | None generated, none approved or published | |

## 2. Product changes

| | Original | New |
|---|---|---|
| Product id | `wsp-818a71ad16d5` | `wsp-9ff4640e6358` |
| Name | B12 seater | B12 seater, 1 seat (corrected) |
| Status / revision | draft, rev 1 (unchanged; row hash identical before and after) | draft, rev 1 |
| Use | standard | customer (customer name left blank, to fill in) |
| Configuration id | `cfg-mxwl7zgj-oumwk` | `cfg-mxwwpwja-gobso`, `basedOn: cfg-mxwl7zgj-oumwk` |
| Designer price | ₹13,063 | ₹8,963 (−₹4,100) |
| Plan placements | 43 (all still resolve here, ₹13,063) | 0 |

Revision handling (F): the original was not changed, so it did not need submitting. It stays draft rev 1 and keeps its price
and placements. The correction is a separate product, saved with the designer's own "Save as a new variation". Its price
was worked out by the designer's own pricing.

### B12 component changes

| Part | Kind / size (mm) | Component | Original | Corrected |
|---|---|---|---|---|
| p1 | tabletop 1200 × 600 × 25 at (0, 0) | `tabletop` | yes | yes |
| p12 | tabletop 1200 × 600 × 25 at (0, 0): **exact duplicate of p1** | `tabletop` | yes | **removed** |
| p2, p3 | end panels 25 × 600 × 750 at the two ends (±61.25) | `endPanel600` | yes | yes |
| p13 | end panel 25 × 600 × 750 **at the centre (0, 0)** | `endPanel600` | yes | **removed** |
| p4, p5 | B1 end legs 60 × 480 × 725 | `b1LegDouble` | yes | yes |
| p9 | pedestal 450 × 450 × 650 | `pedestal` | yes | yes |
| p11 | name plate 200 × 15 × 60 | `namePlate` | yes | yes |
| p18 | fabric screen 1200 × 25 × 350 | `fabricPrivacy` | yes | yes |
| p19 | flip box 250 × 100 × 12 at the centre | `flipbox` | yes | yes (to review) |
| p20 | wire tray 1120 × 240 × 60 | `wireTrayDouble` | yes | yes (to review) |

Why the centre end panel is not structural: the standard B1 single build has exactly two end panels, one at each end,
with mid legs between seats. A one-seat desk has no joint for a centre panel, and p13 sat inside the tabletop's
footprint. This was checked against the construction rules, not on a physical desk.

Still to review on the corrected B12 (not changed, because each would be a design decision):
- p20 is a **double** wire tray (240 mm deep) on a single-sided desk.
- p19 is a flip box at the centre of the top.
- The customer name.

### Price difference: designer logic, line by line

| Line | Original | Corrected | Change |
|---|---|---|---|
| tabletop 2 → 1 @ 726.80 | 1,453.60 | 726.80 | −726.80 |
| endPanel600 3 → 2 @ 786 | 2,358.00 | 1,572.00 | −786.00 |
| woodSupport 4 → 2 @ 286.40 | 1,145.60 | 572.80 | −572.80 |
| hardware kit 2 → 1 @ 200 | 400.00 | 200.00 | −200.00 |
| grommetCap 2 → 1 @ 25 | 50.00 | 25.00 | −25.00 |
| tieBar, grommetVertebrae 2 → 1; endModesty 3 → 2; scallopCut 1 → 0 | unpriced | unpriced | 0 |
| legs, name plate, flip box, wire tray, end clamps | 4,591.40 | 4,591.40 | 0 |
| **Parts** | **8,398.60** | **6,088.00** | **−2,310.60** |
| Packing 3 % | 251.96 | 182.64 | −69.32 |
| Overhead ₹900 × seats (tops) 2 → 1 | 1,800 | 900 | −900 |
| Cost | 10,450.56 | 7,170.64 | |
| **Price (cost + 25 %)** | **13,063** | **8,963** | **−4,100** |

The designer derives the wood supports, hardware kit and grommets per tabletop. Removing the duplicate top therefore
removes them too.

Pre-existing: `fabricPrivacy` is unpriced in the designer, so the fabric screen adds ₹0 to both prices. This is unchanged
and is not part of this correction.

## 3. B1 2-seat (`wsp-e6714b9fca77`): inspection only, awaiting confirmation

No change was made. It stays draft rev 1, unpriced, and its placements still resolve to it: 9 matched by layout plus 1
by configuration id.

Findings:
- **Duplicate tabletop:** p12 is identical to p1 (same size, place and turn). The readiness check and the BOM generator
  both flag it (`tops-overlap`).
- **Extra wire tray:** p13 is at the top centre, in addition to the tray under the seat.
- **Unconfirmed sizes:** the 791 mm flipbox and the 597 mm glass. Both stay pending, not approved.
- **Parts are not linked to components:** all 14 parts are unlinked. They will need explicit identities once the
  construction is confirmed.

Needed before a corrected product is prepared:
- Is it one seat or two?
- If two: where do the second top and the joint go?
- Are the 791 mm flipbox and 597 mm glass real sizes?

## 4. Component linkage: explicit identity

- **Saving no longer guesses identity.**
  - Before: the designer re-linked any part by price dimension (within 0.5 %). This is how the 4-seat double's 185 mm
    tray came to name `wireTrayDouble-1401`.
  - Now a part is only re-linked when its stale link matches exactly one other component in all three dimensions. Even
    then it is marked not confirmed.
  - A part placed from the library, or chosen in the review, is marked `confirmed` and is never re-linked.
- **Identity review on the configuration page.** For each laid-out part it shows the kind, the size (mm), the place and
  the current link (confirmed / not confirmed / unlinked, and whether the part is at its component's size).
  - It offers every active component of that kind, each with its sizes, internal and Rockworth SKUs, 3D model and
    version (none have a model today), and "dimensions pending".
  - **Nothing is preselected.** A same-size candidate is labelled "same size" but is not chosen.
- **Saving the review:**
  - A draft is first submitted (kept unchanged, not approved), and the review becomes the next revision, a draft. A
    frozen revision likewise gets a new draft revision.
  - Only identity changes: places, sizes and quantities stay. A part that keeps its component keeps its model version.
  - A choice that would change a priced configuration's designer price is refused.
  - Archived configurations are locked.
- **BOM readiness panel** (read-only, nothing kept): structural readiness is reported apart from approval. It blocks on:
  missing SKU, unlinked, unconfirmed, unknown component, duplicate part, part not at its component's size, one BOM line
  counting parts of different sizes, pending dimensions, quantity/unit problems and generator errors.
- **185 mm and 397 mm trays (C.8):**
  - The 185 mm tray on the 4-seat double is shown as off its component's size (`wireTrayDouble-1401` is 393 mm deep). It
    must be chosen by hand.
  - `wireTraySingle-397` (397 × 131 × 26) is offered only as a wire tray, marked dimensions pending with the note "may be
    a flipbox".
  - The review does not reclassify kinds: if it is a flipbox, the part or the component must be corrected in the designer
    or the Parts Library.

### Readiness of all products on the review copy (no identity chosen yet, so none is ready)

| Product | State | Blocking reasons |
|---|---|---|
| B1 1-seat single, glass | blocked | SKU (`b1LegDouble`), not confirmed, off-size legs, pending dimensions |
| B1 4-seat double, glass | blocked | SKU, not confirmed, off-size (incl. 185 mm tray), mixed sizes in one line, pending |
| B11 Single Seat Glass Top | blocked | not confirmed, pending (glass300, modestySingle, wireTraySingle lengths) |
| B1 2-seat single, glass | blocked | SKU, unlinked, duplicate top p1 = p12, pending, `tops-overlap` |
| B12 seater (original) | blocked | SKU, not confirmed, duplicate top p1 = p12, pending, `tops-overlap` |
| new single | blocked | SKU, not confirmed, pending |
| B1 1-seat single, fabric | blocked | SKU (`b1LegDouble`, `fabricPrivacy`), pending |
| B1 5-seat double, glass | blocked | SKU, unlinked, mixed sizes, pending |
| B1 6-seat double | blocked | SKU, unlinked, pending |
| B1 0-seat single, glass | archived | not assessed; stays archived |
| B1 4-seat single | blocked | SKU, unlinked, mixed sizes, pending |
| **B12 seater, 1 seat (corrected)** | blocked | SKU (`b1LegDouble`, `fabricPrivacy`), not confirmed, pending. **No duplicate or overlap any more** |

## 5. SKUs

New Parts Library fields:
- **`sku`**: internal `OI-` code, unique.
- **`officialSku`**: Rockworth's code, "not mapped yet" until known. Unique against both internal and official codes.
- **`manufacturerSku`**: the supplier's code, not unique.
- **`dimensionStatus`** (`verified` | `pending`) and **`dimensionNote`**.

The mapping mechanism for Rockworth's official SKUs is `POST /parts/skus` `{field: sku | officialSku | manufacturerSku,
map: {component: code}, replace?, dryRun?}`:
- all or nothing;
- a code given twice in one batch is refused;
- a component that already has a different code keeps it unless `replace` is sent;
- each change is recorded in the change history with the component as it was;
- `dryRun` reports without saving.

### The 26 internal SKUs assigned

| Component | SKU | Component | SKU |
|---|---|---|---|
| `accRail` | OI-RAIL-ACC | `midLegSingle` | OI-LEG-MID-S-60x500 |
| `endClamp` | OI-CLAMP-WT | `midLegSingle-496-deep` | OI-LEG-MID-S-496D |
| `endModesty` | OI-MOD-END | `midLegSingle-496-deep-996-deep` | OI-LEG-MID-S-996D |
| `endPanel600` | OI-EP-FAB18-600x750 | `modestySingle` | OI-MOD-S-1050x450 |
| `flipbox` | OI-FLIP-250x100 | `namePlate` | OI-NP-200x15 |
| `flipbox-781x100` | OI-FLIP-781x100 | `pedestal` | OI-PED-2D-450x450x650 |
| `glass300` | OI-GL-LAC08-1050x300 | `tabletop` | OI-TT-OSL25-1200x600 |
| `glass350` | OI-GL-LAC08-1050x350 | `tabletop-1400x700` | OI-TT-OSL25-1400x700 |
| `glassHolder` | OI-GL-HOLD | `tabletop-1400x700-1500x750` | OI-TT-OSL25-1500x750 |
| `grommetCap` | OI-GROM-CAP | `tieBar` | OI-TIEBAR |
| `grommetVertebrae` | OI-GROM-VERT | `wireTrayDouble` | OI-WT-D-1200 |
| `hardware` | OI-HW-KIT-SEAT | `wireTraySingle` | OI-WT-S-1200 |
| `mastCover` | OI-MAST-COV | `woodSupport` | OI-WS-OSL18-1200x200 |

All 26 are unique. Running the assignment a second time changes nothing.

**Inconsistency to decide:** five of these components also have a pending *length*: `glass300`, `glass350`,
`modestySingle`, `wireTrayDouble` and `wireTraySingle`. Their SKUs carry the cost sheet's length (e.g. 1050 or 1200),
while the layout draws 1200 or 1120. Each has a note saying so.
- If the layout length is confirmed, change the SKU with `replace` (the history keeps the old one).
- Alternatively, keep these five SKUs back until the length is known.

### The 12 dimension-dependent SKUs kept pending (no SKU)

`b1LegDouble`, `b1LegDouble-1496-deep`, `b1LegDouble-746-deep`, `fabricPrivacy`, `flipbox-781x100-397x117`,
`glass350-1400x350-1352x360`, `modestyDouble-1356x56`, `modestyDouble-1356x56-1306x56`, `modestyDouble-345x1`,
`modestySingle-1321x735`, `wireTrayDouble-1401` and `wireTraySingle-397`.

### Dimensions marked pending (18), each with a note: nothing normalised

The 12 above, plus the 6 with a length to confirm: `glass300`, `glass350`, `modestyDouble`, `modestySingle`,
`wireTrayDouble` and `wireTraySingle`.

Together these cover every item in D:
- 29 mm glass;
- 1 mm modesty;
- 25 mm flipbox;
- 50 vs 60 mm and 95 vs 96 mm legs;
- glass, modesty and wire tray lengths;
- 300 / 350 mm fabric heights;
- the 2-seat's flipbox and glass, which stay unapproved on the product.

## 6. Unused components (G)

All 4 stay active, and nothing was deleted.

`modestyDouble-1356x56-1306x56` has **no live references**: no product and no plan names it. However, its specification
(1306 × **1** × 56 mm) is one of the pending dimensions in D, so "no valid manufacturing specification" cannot be
established yet. **It is not archived.** Archive it once the 1 mm modesty question is answered and it is confirmed not to
be a real part.

## 7. Regression checks (H)

The review copy was compared with an untouched copy of live:

| Check | Result |
|---|---|
| All 43 component records preserved | 43 → 43; costs, names and sizes identical. Only `info` changed on 39 (SKU and/or dimension status). Pieces identical |
| The six workstation prices | 6,852 / 37,268 / 9,232 / 13,063 / 13,328 / 10,537: unchanged |
| B12 placements | 43 resolve to `wsp-818a71ad16d5` at ₹13,063 (old code on old data = new code on review copy) |
| 2-seat placements | 10 (9 by layout, 1 by configuration id) resolve to `wsp-e6714b9fca77` |
| All other placements | every one of the 11 live plans gives identical quote lines on old and new: 96, 97, 1, 3, 2 and 1 unmatched |
| Confirmed quotations | live has 0; quotes table identical |
| Original revisions recoverable | originals untouched (draft rev 1); `product_revisions` still empty |
| Component links persist after reopening | the corrected B12 reopens in the designer with the same 10 parts and links. On a throwaway copy, identities chosen in the review persisted after reopening and after visiting the designer |
| No BOM generated or published | `boms`: 0 |
| Plans, categories, families, costs | identical |

Database differences (review copy vs live copy):
- `parts`: 39 rows' `info` changed.
- `products`: 1 added.
- `changes`: 45 added (44 component edits and 1 product create).

Nothing else differs.

**Throwaway copy (discarded, never the review copy):**
- The identity review was exercised end to end. Nothing is preselected, and candidates show SKU, model, size and pending
  status.
- Saving submitted rev 1 (status submitted, `decided_at` empty, so not approved) and created rev 2 as a draft. Price and
  places were unchanged.
- An archived product's review is locked.
- **Relinking a part of the original B12 to another component** (as a new revision) left all 43 placements resolving to
  it at ₹13,063. Placed workstations in plans do not record component ids, so identity choices do not break placement
  matching.

Tests:
- New server suite `tests/test_officein_sku_readiness.py` (8): bulk SKUs, history, dry run, uniqueness (including official
  vs internal), replace, manufacturer SKU, dimension status, review revisions, archived.
- New unit tests `openPlan3D/tests/bom-readiness.test.ts` (8): readiness codes, candidates, explicit identity that leaves
  geometry and model version alone, refused choices, the price guard.
- The `stampParts` test was rewritten for the new rule.
- All server suites pass. Vitest: 2,107 pass; the only failures are the 2 pre-existing `ai-furniture` tests.
- svelte-check: 0 errors.

## 8. Decisions needed

1. **Corrected B12:** accept the layout and the ₹8,963 price? Also: the customer name; whether the double wire tray
   should be single; whether the centre flip box is wanted.
2. **2-seat:**
   - Is it one seat or two?
   - Are the flipbox 791 mm and the glass 597 mm real sizes?
   - Is the second wire tray meant to be there?
3. **Identities:** OfficeIn / Rockworth to choose each part's component in the identity review, after deployment.
4. **The five length-pending SKUs:** keep them, or withdraw them until the lengths are confirmed (section 5).
5. **Rockworth's official SKUs**, when available: they are loaded with the mapping endpoint.

## 9. Deployment plan (after review)

1. Back up the live database and the current build.
2. Deploy the server and the frontend.
3. Apply the 26 SKUs and the 18 pending dimensions with the reviewed script. It is idempotent, and dry-run first.
4. Create the corrected B12 in the live designer exactly as on the copy.
5. Verify on live:
   - six prices;
   - placements (43 / 10 / others);
   - 0 BOMs;
   - originals unchanged;
   - the corrected product's parts and price.

No identity is chosen and no BOM is generated as part of deployment.
