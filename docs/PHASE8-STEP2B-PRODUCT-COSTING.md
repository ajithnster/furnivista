# OfficeIn Phase 8, Step 2B: BOM-based product manufacturing cost

Branch `phase-8-product-costing`, from `dev` at `8a5b7bc` (Step 2A merged).

This step works out what a workstation configuration costs to make, from:

- its kept Manufacturing BOM (Phase 7)
- the component costs that apply on the costing date (Step 2A)
- its additional manufacturing cost lines, entered by hand

It keeps every saved calculation unchanged.

It is not a price:

- No selling price, margin, discount, tax, transport or installation.
- No quote, BOM, designer price or Parts Library record reads it or is changed by it.

## 1. What was inspected and reused

| Existing | Used as |
|---|---|
| `boms` (Phase 7) | The source of quantities and units. A BOM is generated in the browser by `manufacturingBom.ts` and kept by the server unchanged. Costing reads the kept BOM on the server. It never regenerates or edits it, and no second BOM implementation was added |
| BOM line | `component`, `sku`, `kind`, `role` (component, or listed apart as a process or visual-only), `qty`, `uom`, `size` (mm), `version` |
| `component_costs`, `costs_at()` (Step 2A) | The cost that applies on a date, per component and per predefined size. Read only; Step 2A's records and triggers are untouched |
| Products, `product_revisions`, BOM `product_revision` | The revision costed is the one the BOM was generated from |
| `config.use` (standard or customer), `config.family` | Product type and family |
| Login (`X-Remote-User`), `COST_EDITORS` | The same access model as Step 2A |

One fix to Step 2A came out of the inspection:

- **The problem:** the BOM code counts the hardware kit per `set` (`BOM_DEFAULTS` in `workstationBom.ts`), but the Step 2A
  server and cost form assumed a component's BOM unit was `info.uom`, or else `pcs`. A per-set hardware cost would
  therefore have been asked for a conversion, and a per-piece one would have been costed against a BOM that counts
  sets.
- **The fix:** the server now has the same defaults (`BOM_DEFAULTS`, `bom_uom()`), and the cost form uses
  `bomUom()`.
- **Effect on live:** none. There were no cost records when it was deployed.

## 2. Schema (added at start-up with `CREATE ... IF NOT EXISTS`; no existing table or column changed)

```sql
CREATE TABLE product_extra_costs (            -- additional manufacturing cost lines: one record per change
  id INTEGER PRIMARY KEY AUTOINCREMENT, product TEXT NOT NULL, line TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
  amount REAL NOT NULL, currency TEXT NOT NULL, basis TEXT NOT NULL, status TEXT NOT NULL, notes TEXT, effective_from TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0, reason TEXT, changed_by TEXT, created_at REAL NOT NULL, replaces INTEGER);
CREATE TABLE product_cost_snapshots (         -- saved calculations
  id TEXT PRIMARY KEY, product TEXT NOT NULL, product_revision INTEGER NOT NULL, config_id TEXT, bom TEXT NOT NULL, bom_revision INTEGER NOT NULL,
  costing_date TEXT NOT NULL, status TEXT NOT NULL, currency TEXT, total REAL, data TEXT NOT NULL, inputs TEXT NOT NULL,
  calculated_by TEXT, note TEXT, created_at REAL NOT NULL, previous TEXT);
-- an index on each; BEFORE UPDATE and BEFORE DELETE triggers on both refuse any change (RAISE ABORT)
```

- **Additional cost lines:**
  - A change to a line adds a record with the same `line` id.
  - Removing a line adds a record with `removed = 1`.
  - The lines that apply on a date are the latest record per line effective by then, without removed ones.
  - A record cannot be dated before the line's latest record.
- **A snapshot's `data`** holds the whole calculation:
  - product, revision, configuration id, BOM id and revision, costing date
  - every line: component, SKU, quantity and unit, size, cost record id, classification, basis, cost status, amount,
    currency, cost unit, conversion, cost per BOM unit, line cost, state and reason
  - the additional lines with their record ids
  - totals, status and warnings
- **A snapshot's `inputs`** is the fingerprint that "requires recalculation" is compared against.
- **`previous`** names the snapshot before it.

## 3. Calculation (server only: `cost_product`, `cost_line` in `server/officein_catalog.py`)

For each BOM line, the costs that apply to its component on the costing date are found with `costs_at`:

1. **The record:** a size-based record for the line's exact size (same kind, same dimensions in mm), else the
   component's whole-component record. A cost for another size is never scaled.
2. **Missing (incomplete):**
   - no record (`no_cost`)
   - records for other sizes only (`no_size_cost`)
   - pending (`pending`)
   - no component on the line (`identity`)
3. **Non-costed (not applicable):**
   - Excluded only on a line the BOM lists apart as a process.
   - On a counted, physical component it is missing (`non_costed_physical`): non-costed cannot hide a real part. A
     part that really costs nothing is recorded as zero with a note.
4. **An assembly without a cost of its own** (not applicable) is missing (`assembly_no_cost`). Its parts are not in
   the BOM, so nothing else would cost it.
5. **An assembly with a cost** is one BOM line. The Phase 7 BOM never lists an assembly's make-up, so it is counted
   once.
6. **Visual-only lines** are excluded and never costed.
7. **Unit conversion:**
   - If the record's unit is the BOM line's unit, the cost per BOM unit is the amount.
   - If the units differ, it is amount × `perBomUnit`, but only if the component is still counted in the unit that
     conversion was given for.
   - Otherwise the line is missing (`conversion`).
8. **Line cost** = BOM quantity × cost per BOM unit, worked out with decimal arithmetic and never rounded.

**Totals per currency:**

- purchased, manufactured, custom and assembly component cost (by the record's classification)
- component cost
- additional manufacturing cost
- total

Totals are rounded half up to 2 places for display. The exact values are kept beside them (`exact`).

**Status:**

| Status | When | Total |
|---|---|---|
| `incomplete` | any line missing, or the BOM has a blocking error that changes what it counts (`unlinked`, `incompatible`, `qty`, `size`, `identity`, `archived`: listed as `bomProblems`, warning `bom_problems`; added in Step 2B.1) | none. The amounts are "known so far", shown apart |
| `mixed_currency` | all costed, but in more than one currency | none. A subtotal per currency, never added together or converted |
| `indicative` | all costed, at least one component or additional line only estimated | shown, marked indicative |
| `complete` | every component cost verified and every additional line actual | shown: a verified baseline |

**Warnings on a calculation:**

- `no_additional`: no labour, packaging or other additional cost recorded, so the total is components only.
- `mixed_currency`.
- `earlier_revision`: the BOM is of an earlier revision than the product's current one.

**Additional cost lines:**

- **Categories:** direct manufacturing labour, machine or processing, assembly labour, packaging, other manufacturing
  cost.
- **Basis:** per product, or a fixed amount. A calculation is for one product, so both add once; the basis is kept for
  later quantity costing.
- **Amount:** estimated or actual.
- **Refused:**
  - negative amounts
  - zero without a note
  - a currency that is not an ISO code
  - transport, delivery or installation in the description (commercial costs, not manufacturing)
  - back-dated changes
- **Not added:** no rate is assumed or hardcoded.

**Requires recalculation**, compared against the latest snapshot using the product's default BOM today:

- `bom`: a newer BOM
- `revision`: the product has a newer revision
- `costs`: another cost record, cost, quantity or state on any line
- `additional`: the additional lines changed
- `never`: never calculated. This is listed separately and is not counted as requiring recalculation.

**Default BOM:**

- The latest BOM of the product's current revision, else its latest BOM.
- Any of its BOMs can be chosen, to cost a specific revision.

## 4. API (catalogue service, behind the `/officein` login)

| Method and path | What |
|---|---|
| `GET /costing?type=standard\|customer&status=complete\|indicative\|incomplete\|mixed_currency\|not_calculated\|no_bom&recalc=1&family=<id>` | Every configuration: name, configuration id, revision and status, type, family, its default BOM, its latest saved calculation, its costing status, whether it requires recalculation and why. With `today`, the login and whether it may edit |
| `GET /costing/<id>?bom=&at=` | The calculation as it would be now (not saved), the latest saved one and the changes between them, every saved one, the product's BOMs, the additional lines that apply and every record of them |
| `POST /costing/<id>/calculate` `{bom?, at?, note?}` | Calculate and save a new snapshot. 200 → it, with its changes from the previous one. 400 if there is no BOM; 403 if not allowed |
| `GET /costing/snapshots/<id>` | One saved calculation as it was, with its changes from the one before |
| `POST /costing/<id>/additional` | Add a line, change it (`line`, `replaces` for concurrency: 409 if changed since), or end it (`{line, remove: true, effectiveFrom}`) |

- **What changes report:**
  - changed component costs (record, cost per unit, currency or state)
  - newly missing costs, and costs now resolved
  - changed BOM quantities, and added or removed BOM lines
  - changed additional lines
  - changed totals per currency, and the status change
- **Unchanged:** `GET /`, `/items`, `/quotes`, `/boms` and the quote engine. None of them carries product costing
  data.
- **Change log:** each calculation and each additional-cost record is also written to the `changes` log.

## 5. Product Costing page (`/costing`, in the navigation after Configurations)

- **List:**
  - **Columns:** product (and family), configuration id, revision and status, type (standard or customer-specific),
    BOM revision and status (with "of revision N" when not the current one), manufacturing cost, currency, costing
    status, last calculated.
  - **Totals:** the cost is the latest saved total. A calculation with no total shows its known amount per currency,
    marked "known so far, not a total".
  - **Counts at a glance:** "N require recalculation", "N not calculated yet", "N without a bill of materials".
  - **Filters:** all, standard, customer-specific, complete, indicative, incomplete, needs currency resolution, not
    calculated, no BOM, requires recalculation; by family; search.
  - **Family:** choosing one shows its configurations side by side, from their latest saved calculations, by cost
    category. Each is costed from its own BOM; nothing is scaled by seats or size.
- **Product** (`/costing?product=<id>`):
  - **Controls:** BOM (any of the product's, named by its configuration revision) and costing date. Authorised users
    also get a note field and **Recalculate and save**.
  - **What requires recalculation, and why.**
  - **Changes:** since the last saved calculation, or, right after saving, from the previous one.
  - **Overview:**
    - product and configuration id, revision (flagged when the configuration is now at a later revision), BOM
      revision, status and id, costing date, costing status
    - what the status means, and the warnings
    - totals per currency by category, component cost, additional cost, total (or "known so far")
  - **Component costs:** one row per BOM line in BOM order, with:
    - component, size, classification, SKU, quantity and unit
    - cost per BOM unit (with the cost unit and conversion when converted), line total
    - Verified, Estimated, Missing (with the reason) or Excluded
    - **Open in Parts Library** for missing and estimated costs
  - **Additional manufacturing costs:** add, change, remove, and the history of every record.
  - **Saved calculations:** each with date, who, note, revision, BOM revision, costing date, status and total.
    **View** shows one exactly as saved.
- **Without a BOM:** the product page says so and links to Configurations, where Phase 7 generates one.

## 6. Snapshots, revisions, products

- A snapshot is never changed or deleted (database triggers). A later change to a component cost, a BOM or an
  additional line does not alter it. A recalculation is a new snapshot that names the one before.
- **Revisions:**
  - A calculation is of the configuration revision its BOM was generated from.
  - A new revision with its own BOM requires recalculation (`bom`, `revision`).
  - A calculation of an approved revision stays as it was, and that revision can still be costed again by choosing
    its BOM.
  - A calculation from an earlier revision's BOM carries `earlier_revision`.
- **Products:**
  - Additional costs and snapshots belong to one product. Costing one does not change another's.
  - A shared component's changed cost marks every product using it as requiring recalculation, which is correct.
  - Customer-specific configurations are listed and filtered apart. Costing publishes nothing: the Furniture Library
    is unchanged.

## 7. Access

- **Reading:** everything is behind the `/officein` nginx login, like every other admin page.
- **Writing:** recording additional costs and saving calculations follow `COST_EDITORS`, as component costs do:
  - unset (as deployed): any login may
  - set: only the named logins; others get 403 and the page hides the buttons
- **"Who" on a record:** "calculated by" and "changed by" are the login nginx passes.
- **Not individual accountability:** there is one shared login (`admin`). Every calculation and change reads
  `admin`, and that says nothing about which person did it. Separate logins (more htpasswd users), or a user system,
  would be needed for that. Neither was added here.
- **Nothing reaches a customer:** no customer-facing page, quote, PDF or catalogue response carries manufacturing
  costs, supplier costs or costing notes.

## 8. Tests

- **Server and calculation rules:** `tests/test_officein_product_costing.py`, 27/27. The rules are tested directly
  and through the API on real BOMs generated by the Phase 7 code (`tests/fixtures/p82b-boms.json`).
  - **Calculation rules:**
    - quantity × cost, unit conversion (and a missing or stale conversion), size-specific cost (and no scaling)
    - pending and missing costs, a valid zero
    - non-costed (process excluded, physical component missing), assembly (with and without its own cost),
      visual-only
    - verified state, decimal precision and half-up rounding, effective dates of additional lines
  - **Through the API:**
    - listing and the no-BOM case
    - incomplete with no total, indicative (total checked independently, including a per-set hardware cost)
    - one missing cost, complete (verified and actual), classification groups and assembly
    - non-costed physical component, valid zero, mixed currencies, conversion, effective dates and `?at=`
    - snapshot kept and unchanged, triggers, recalculation reasons and comparison, newly missing costs
    - what a snapshot holds (cost record ids, quantities, units)
    - additional-cost validation, change, concurrency, back-dating and removal
    - revisions costed apart, an approved revision's calculation kept and re-costable
    - products not affecting each other, type filters, 404s, customer configuration not published
    - `COST_EDITORS` permission
    - existing tables unchanged by any costing action, including `component_costs` and `boms`
    - an older database gaining the tables with nothing else changing
- **Unit (page logic):** `openPlan3D/tests/product-costing.test.ts`, 8/8:
  - filters
  - totals shown per currency and never summed
  - additional-cost form checks and request body
- **Browser** (Playwright; dev server; the new code on a fresh copy of the live catalogue; the previous code on another
  copy): 20/20, results in `docs/phase8-samples/step2b-browser-results.txt`:
  - a BOM kept from the Configurations page as before
  - the page opens from the navigation and lists all configurations, standard and customer apart
  - the breakdown is the BOM (same components, order, quantities and units)
  - missing costs flagged, with no total and a Parts Library link on each
  - estimated gives indicative, with the total checked independently
  - an additional line entered, and transport refused
  - recalculation saves a new snapshot; a changed cost shows as requiring recalculation, with what changed; the
    earlier snapshot is unchanged
  - a saved calculation viewed as it was
  - verified gives complete
  - mixed currencies show subtotals and no total
  - a new revision is costed apart, and the approved revision keeps its calculation
  - a family comparison
  - filters by status and recalculation
  - customer configuration not published
  - Parts Library and saved workstation prices unchanged; the designer shows the saved prices
  - a confirmed quote unchanged, and a new quote identical to the previous code's
  - the Furniture Library, editor and Parts Library make no costing requests
  - no page errors
- **Placements:** all 11 live plans priced by the previous code and by the new code after costs, additional costs and
  a saved calculation were recorded for all 11 products. Every response is identical: 237 workstation placements
  priced, as before.
- **Migration:** on a fresh copy of the live database, every row of every existing table is identical after start-up;
  `GET /`, `/items`, `/quotes` and `/families` are identical on the previous and new code.
- **Regressions** (server):
  - Step 2A component costs 14/14. One test now costs the hardware kit per set (see section 1).
  - Catalogue 5/5, Parts Library (P4) 10/10, BOM (P7) 12/12, quotes (P8) 14/14, parametric (P6) 6/6, workstation
    assembly (P5) 6/6, Furniture Library 7/7, showroom quote 4/4.
- **Frontend unit:** 2099/2101. The 2 failures are in `ai-furniture.test.ts` and are pre-existing (they fail the same
  way without these changes, as recorded in Step 2A).
- **svelte-check:** 0 errors (1 pre-existing warning).

## 9. Deployment

Deployed to medharank.com on 2026-12-21, from commit `7cb1e78` on `phase-8-product-costing`. Not merged or pushed.

- **Backups:**
  - `/root/p82b-20261221-065444/` holds:
    - `catalog.db`, taken with sqlite `.backup` before the restart
    - the previous `officein_catalog.py`
    - row count and content hash of every table, before and after (`table-hashes-*.txt`)
    - hashes of the main API responses, before and after (`api-*.txt`)
  - Frontend: `/opt/openplan3d-office/build.bak-20261221-065444`.
- **Catalogue service:** `officein_catalog.py` installed; `officein-catalog` restarted and active.
  - Every existing table is identical in row count and content to the backup: `boms` 0, `catalog_categories` 38,
    `catalog_items` 12, `catalog_skus` 16, `changes` 135, `component_costs` 0, `families` 1, `materials` 21, `parts` 43,
    `pieces` 34, `product_revisions` 0, `products` 11, `project_assets` 39, `project_meta` 4, `projects` 24, `quotes` 0.
  - `product_extra_costs` and `product_cost_snapshots` were created empty, and are still empty.
  - `GET /`, `/items`, `/quotes`, `/families` and `/boms` are byte-identical before and after. `GET /` is what the
    designer and quotes price the 237 placements from.
  - `/costs` differs in one field: the hardware kit's BOM unit is now `set` (section 1). That is identical to the
    result of the same comparison on a copy.
  - There are no confirmed quotes on live (`quotes` 0), and no component cost records.
- **Frontend:** built with `BASE_PATH=/officein/plan`, then rsynced with the old `_app/immutable` chunks protected,
  `chown www-data`, and `openplan3d-office` restarted and active.
  - `/`, `/costing`, `/parts`, `/configurations` and `/library` return 200 on the service.
  - Through nginx, without the login, the pages and `/officein/api/catalog/costing` return 401.
  - No new npm dependency, and no nginx change.
- **Live check:** read-only, in a browser through an SSH tunnel, with every request other than GET blocked (none was
  attempted):
  - Product Costing is in the navigation and lists the 11 configurations, all "No BOM" ("11 without a bill of
    materials").
  - A product page says there is no BOM and links to Configurations.
  - No page errors.
- **Not done on live:** no BOM was generated, and no cost, additional cost or calculation was recorded.

## 10. Rollback

The previous code ignores the two new tables, so rolling back the code alone loses nothing:

```sh
systemctl stop officein-catalog
cp /root/p82b-<stamp>/officein_catalog.py /opt/officein-catalog/officein_catalog.py
systemctl start officein-catalog
# frontend: copy /opt/openplan3d-office/build.bak-<stamp> back to build, restart openplan3d-office
```

- **Removing the tables** (this deletes the saved calculations and additional costs, so export them first:
  `sqlite3 -json catalog.db "select * from product_cost_snapshots"`):
  `DROP TRIGGER product_extra_costs_kept; DROP TRIGGER product_extra_costs_not_deleted; DROP TRIGGER
  product_cost_snapshots_kept; DROP TRIGGER product_cost_snapshots_not_deleted; DROP TABLE product_extra_costs; DROP
  TABLE product_cost_snapshots;` The test `test_older_database_gains_the_tables_and_nothing_else_changes` shows that
  the rest of the catalogue is unaffected.
- **Returning to the exact pre-deployment database:** restore `catalog.db` from the backup. That loses anything saved
  since.

## 11. Limitations and decisions for later

- **No product has a BOM on live**, so nothing can be costed until BOMs are generated (Configurations page, Phase 7).
  Generating a BOM is a normal Phase 7 action; it was not done on live as part of this step.
- **All 43 components are still pending**, so any calculation today is incomplete. No cost was invented or copied from
  designer or Parts Library prices.
- **No live product is in a family**, so the family comparison shows nothing until configurations are linked to a
  family.
- **Workstation configurations only.** Furniture Library products have no BOM, so they are not costed.
- **One shared login** (section 7). `COST_EDITORS` is unset, so any login may save calculations and additional costs.
- **Additional costs are per product and entered by hand.** There is no overhead percentage, machine-hour rate,
  factory rate or allocation rule; Rockworth's methodology is to be confirmed. "Fixed amount" adds once per product
  until quantity costing exists.
- **Processes** (scallop cutting) are costed like components when they have a cost record. A process done in house
  can be marked non-costed and its cost entered as a machine or processing line, which avoids counting it twice.
- **Mixed currencies** are only reported. There is no conversion or exchange rate.
- **Not in this step:** selling price, margin, pricing approval, customer prices, discounts, GST, transport and
  installation, supplier integration, cost from material dimensions, any change to quotes or BOM generation.
