# OfficeIn Phase 8, Step 2B.1: live BOM and component cost onboarding

Status on 2026-12-21: validated on a copy of the live catalogue. **Nothing was generated or recorded on live.** The
findings below must be resolved before BOMs are kept and costs entered.

## 1. Method

Each of the 11 workstation configurations had its BOM generated on a fresh copy of the live database. The generator,
inputs and wording were exactly what the Configurations page uses (`generateBom` with the product's family,
component categories and English text). The validation the page shows was then read line by line. Product Costing
was run on each BOM.

## 2. What blocks BOMs today

| Problem | Products | Effect |
|---|---|---|
| **No component has a SKU** in the Parts Library | all 11 (every line) | Blocking BOM error `sku`. A BOM records each line's SKU when generated, so BOMs kept before SKUs are added have to be regenerated afterwards. **Add the SKUs first** |
| **Not approved** | all 11 (10 draft, 1 archived) | A BOM can only be made *final* from an approved configuration revision. Not approved here: draft BOMs can be kept for costing, but none can be final until you approve configurations |
| **Placed parts linked to no component** (`unlinked`) | B1 2-seat single, glass (14 parts); B1 5-seat double, glass (15); B1 6-seat double (13); B1 4-seat single (26); B1 0-seat (archived, 35) | Designs saved before the Parts Library linked parts. The generator still counts the parts, choosing the component by the part's type and size. No component was chosen for them, though, and some resulting sizes are implausible (below). Phase 7's message says the parts "cannot be counted"; in fact they are counted, but with inferred identity. Re-save each in the designer with its parts linked |
| **Overlapping tops** (`incompatible: tops-overlap`) | **B12 seater** (priced); B1 2-seat single, glass | Two tabletops at exactly the same position. B12 also has a third end panel at the centre. The BOM counts 2 tops and 3 end panels for what is laid out as one desk, and **B12's saved designer price very likely includes the duplicate**. The 2-seat's duplicate top was already known |
| Sizes needing confirmation | see the worksheet's "Data check" column | e.g. *MS mid modesty, double* at 345 × 10 × 1 mm and 1356 × 1 × 56 mm; 8 mm glass at 1352 × **29** × 360; B1 leg 50 mm deep in one product, 60 mm in the others; 95 vs 96 mm legs; the 2-seat's unvalidated 597 × 300 glass and 791 × 100 flipbox |

BOM summary per product (lines counted; blocking errors other than *not approved* and *no SKU*):

| Product | Priced | Lines | Other blocking errors |
|---|---|---|---|
| B1 1-seat single, glass (wsp-a34db7d06452) | yes | 11 | none |
| B1 4-seat double, glass (wsp-c9342f7402d4) | yes | 18 | none |
| B11 Single Seat Glass Top (wsp-f3c2073dfde8) | yes | 17 | none |
| new single (wsp-e9a3ea2ee883) | yes | 18 | none |
| B1 1-seat single, fabric (wsp-765fb5507c6e) | yes | 18 | none. One mid leg on a 1-seat with end panels and legs: check |
| B12 seater (wsp-818a71ad16d5) | yes | 17 | tops overlap |
| B1 2-seat single, glass (wsp-e6714b9fca77) | no | 20 | unlinked, tops overlap |
| B1 5-seat double, glass (wsp-f5e08eaad098, customer) | no | 15 | unlinked |
| B1 6-seat double (wsp-2d0290a60e0e) | no | 13 | unlinked |
| B1 4-seat single (wsp-4cc7b0c1cc73) | no | 15 | unlinked |
| B1 0-seat single, glass (wsp-dd1135f2ced5, archived) | no | 10 | unlinked. Sizes up to 35 m: leave archived, do not cost |

No duplicate lines were found: the same component at the same size never appears twice in one BOM. Quantities are
whole numbers, and units are `pcs`, except hardware, which is per `set`.

## 3. Change made to Product Costing

Before this change, a BOM with blocking structural errors could still give a Complete or Indicative total once every
line was costed, which would hide the problems above.

Product Costing now treats these BOM errors as making the calculation **Incomplete with no total**, and lists them on
the product page:

- `unlinked`, `incompatible`
- `qty`, `size`, `identity`, `archived`

*Not approved* and *no SKU* do not block a total: they don't change what is counted. This is covered by the test
`test_a_bom_that_leaves_parts_out_has_no_total`.

## 4. Component costs: the worksheet

`docs/phase8-samples/component-cost-worksheet.csv` has one row per component and size used in a current BOM, plus the
components no BOM uses: 51 rows for the 43 components. Columns:

- **Priority:**
  - 1: used by the six priced workstations (36 rows)
  - 2: used only by the other configurations (10)
  - 4: in no current BOM (5)
  - Priority 3 (shared across families) does not apply yet: there is one family, and no configuration is in it.
- **Context:** the BOM unit, the size, the products that use it, and a data check.
- **To fill in for each row:**
  - Classification: purchased, manufactured, custom, assembly or non-costed.
  - Whether the cost is for the whole component or for that size.
  - Amount, currency, cost unit, and the conversion if the cost unit differs from the BOM unit.
  - Verified, estimated or pending, and the effective date.
  - Supplier or source and reference.
  - Notes, which are required for a zero cost.

Designer and cost-sheet prices are deliberately **not** in the worksheet: they are not to be copied into costs. The
Parts Library type ("made" or "bought") is shown only as a hint for the classification.

- **Size-specific costs** apply only to that exact size. A component used at several sizes needs either one cost per
  size, or one whole-component cost if its cost does not depend on size.
- **Processes:** *Scallop cutting* is a process line. Cost it as a component, or mark it non-costed and enter the
  cost as a machine or processing line on the product (not both).

## 5. Order of work

1. **Configuration fixes (your decision):**
   - B12 seater's duplicate top and centre end panel, and whether its saved price must be corrected.
   - The 2-seat's duplicate top and unvalidated sizes (already pending).
   - Re-link the parts of the 6-seat, 4-seat single and 5-seat in the designer.
2. **Confirm the flagged sizes** in the worksheet.
3. **Add SKUs** to the Parts Library components.
4. **Generate and keep the BOMs** on the Configurations page, checking that each has no blocking error except *not
   approved*. Approving configurations, and making BOMs final, stays your decision.
5. **Record component costs** from the completed worksheet: priority 1 first, then 2.
6. **Enter additional costs** (labour, packaging, ...) per product, then **recalculate** in Product Costing and
   compare with Rockworth's own manufacturing estimates.

## 6. Deployment of the costing change

Deployed to medharank.com on 2026-12-21 from commit `3bf47a3`.

- **Backups:** `/root/p82b1-20261221-070539/` (database, previous server file, table and API hashes) and
  `/opt/openplan3d-office/build.bak-20261221-070539`.
- **After the restart:**
  - Every table is identical in row count and content.
  - `GET /`, `/items`, `/quotes`, `/families`, `/costs` and `/costing` are byte-identical.
  - The pages return 200 on the service, and 401 through nginx without the login.
- **Live still has no records:** 0 BOMs, 0 component costs, 0 calculations and 0 additional costs.
