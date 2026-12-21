# OfficeIn Phase 8, Step 1: Plan-Driven Quotation Engine

Branch `phase-8-quotation`, from `main` after the Phase 7 merge (c565bb5). Not merged.

Before this phase, the office plan's **Get a quote** counted only the six Rockworth chairs. The quote page priced
pieces from the static `products.json`, which lists those chairs and the Verona home products, and ignored
everything else. Now the quote is built from everything in the plan that is a product:
- legacy store products, including the six Rockworth chairs
- workstations, at their saved designer price
- Furniture Library products and variants

The server prices every line from the catalogue and never takes a price from the browser. A product without a price
is shown as **Price on request** and is never counted as zero. A confirmed quote is kept as an immutable snapshot.

The house-plan showrooms (`/showroom`, `/showroomin`) keep their quote page and workflow as they were.

## 1. Architecture assessment

| Existing | Where | Finding |
|---|---|---|
| `quoteItems` | `openPlan3D/src/lib/services/shopQuote.ts` | Counted only plan pieces whose catalog id is in `products.json`. That file has 18 products: 6 Rockworth chairs and 12 Verona home products. Workstations and Furniture Library products were never counted. |
| Quote page | `pipeline/web/quote.html`, served at `/officein/quote/` (same file as the showrooms) | Static page. It re-reads `products.json`, picks a variant (the chosen finish or the cheapest), and confirms through `POST /officein/api/quote`. |
| Quote server | `server/clear_room.py` `make_quote` (showroomin-api, port 8094) | Prices from `products.json` and keeps quotes as JSON files shared with the Indian showroom. **Bug:** a chair placed with a finish (`#items=…:o-White`) could never be confirmed. The page sent `{option: "White"}`, which the server refused as "Invalid finish." |
| Workstations in a plan | `FurnitureItem.workstation` (an inline copy of the build); `products` table | A saved product's build carries `config.id` and `config.priced` (its designer price when saved, Phases 6–7). There is no other link from a placed workstation to its product. |
| Furniture Library products | `catalog_items` table; a placed piece's model names it (`CustomModelDef.catalogProduct {id, sku, variantId}`) | Each has a price, currency, SKU, picture, status (active or archived) and variants with their own prices. |
| Entered prices | `ItemDetails.price` (Properties panel) | A plan statistic with no currency. It is not a catalogue price. |

Decision: put the quotation engine in the OfficeIn catalogue server (`server/officein_catalog.py`). That server
already holds the workstation products, their revisions and the Furniture Library, it sits behind the `/officein`
login, and it can price on the server side. Quotes are kept in a new table in the same database. The office editor
gets its own quote dialog. The static quote page and `clear_room.py` keep serving the showrooms. The only change to
them is the finish fix.

## 2. How it works

```
Plan (every floor) ──collectPlanQuote──► entries by identity, with counts (no prices)
                                          │
                     POST /officein/api/catalog/quotes/preview   (nothing kept)
                     POST /officein/api/catalog/quotes           (priced again, kept)
                                          │
officein_catalog.py price_plan ──► lines {status, name, SKU, picture, qty, unit price, total, price source,
                                          configuration, reason}, notQuoted, subtotals per currency
```

**What the plan sends** (`openPlan3D/src/lib/services/planQuote.ts`). Each piece is sent once, under the first rule
that matches it:

| Piece | Sent as | Grouped by |
|---|---|---|
| A workstation (`workstation_b1` with a build) | `{kind: workstation, build, partColors}`; also `layout` (its laid-out parts) if the build has no configuration id | the build and its part colours |
| A piece whose model names a library product | `{kind: library, productId, variantId}` | product and variant |
| Anything else except 2D symbols | `{kind: plan, catalogId, finish}` | catalog id and finish |

Prices in the build (`config.priced`) or in a piece's details are never used as the price.

**How the server prices it** (`price_plan` in `server/officein_catalog.py`):

| Source | Price | Shown as Price on request when | Unavailable when |
|---|---|---|---|
| Legacy store product (catalog id in `LEGACY_PRODUCTS_FILE`, default `/var/www/officein/products.json`) | The variant of the chosen finish, or else the cheapest available variant. This is the "from" price the original quote page starts from. | n/a | The finish is not offered, or no variant is available. |
| Workstation | The saved product's `config.priced` (its designer price when saved, in INR). The product is found by exact build: configuration id first, then any product or kept revision whose build is the same. A placement made before configurations were recorded (no configuration id) is also found by its laid-out parts, if exactly one product lays out to them (see section 7). | The build matches no saved product (never saved, or changed in the plan since), or it was saved before prices were kept. | The product is archived. |
| Furniture Library | The variant's price, else the product's price, in the product's currency. | Neither has a price. | The product is archived or deleted, or the variant is gone. |
| Generic piece (desk symbol, plant, drawn table, imported model without a product) | none | n/a | Not a quote line. It is listed under "Not catalogue products". |

Lines with the same key are merged and their quantities added. So the same product placed several times is one line,
and different workstation configurations are separate lines. Each line keeps:
- name, SKU (for a workstation, its configuration id and revision), picture and description
- quantity, unit price, line total and currency
- price source and the date of that price
- configuration (a workstation's full build and colours; a library product's size; a store variant)
- the reason it has no price

The subtotal is calculated per currency over priced lines only.

**Confirmed quotes are snapshots.** `POST /quotes` prices the plan again on the server. It then writes the whole result
as a quote numbered `OQ-yymmdd-XXXX`, valid 30 days, with the customer's details and the plan's id and name. A
database trigger refuses any `UPDATE` of the `quotes` table, and there is no endpoint that changes a quote. Later
price changes, archived products and a new legacy price list therefore leave confirmed quotes as they were.

New endpoints, all behind the existing `/officein` login:

| Endpoint | |
|---|---|
| `POST /quotes/preview {items}` | Priced lines as of now; nothing is kept. |
| `POST /quotes {items, contact, project}` | Confirm and keep. The name and a valid email are required. Rate limit: `QUOTES_PER_IP_HOUR` (default 60). |
| `GET /quotes`, `GET /quotes/<number>` | The kept quotes, newest first, and one quote exactly as confirmed. |

## 3. The quote in the editor

On the office site (Workplace plan with the catalogue server), **Get a quote** opens the quotation dialog
(`PlanQuoteDialog.svelte`) in place of the store page:
- **Priced items:** picture, name, SKU or configuration, description, quantity, unit price, total, and where the
  price came from.
- **Price on request:** amber badge, no amount, and why (for example "Saved before workstation prices were kept:
  save it again in the designer to record its price").
- **Unavailable:** archived or deleted products, with the reason.
- **Summary:** the subtotal of priced lines only, a notice of how many lines await pricing and are not included,
  how many are unavailable, and the price terms. The terms say prices exclude tax and delivery; no discount, tax or
  margin is applied.
- **Not catalogue products:** a collapsed list of the generic pieces.
- **Confirming:** needs customer name and email (company, phone and notes are optional). It numbers and keeps the
  quote and offers a PDF with the priced section and subtotal, then the price-on-request and unavailable sections.
- **Saved quotes tab:** every kept quote with its customer, plan, item count, priced subtotal and how many lines
  await pricing. Each opens read-only, as confirmed.

English and Portuguese texts: 74 new keys.

On the showroom sites (`PUBLIC_TEMPLATE_SET` other than `workplace`), the button still sends store pieces to the
hosting site's quote page, with the same link format as before.

## 4. Legacy quote page fix

`make_quote` in `server/clear_room.py` now accepts `{option}` when it is one of the chosen variant's own option
values, labelled "Finish: White". A chair in a chosen finish can now be confirmed on `/officein/quote/` and on the
showrooms' house-plan quotes. Room-composer finishes (colour and material, photographed fabric) and room handoff
validation are unchanged, because `clean_finish` itself was not changed.

## 5. Tests

| Suite | Result |
|---|---|
| `tests/test_officein_quotes.py` (new, 14 tests) | OK. Covers: an older placement found by its layout (section 7), with no match for moved parts, another component, a placement with its own configuration, malformed layouts, or two products with the same layout; all six Rockworth chairs; a finish selects its variant and an unknown finish is unavailable; generic pieces not quoted; an unavailable variant and a missing price file; a workstation at its saved price; a client-side price ignored; different configurations as separate lines; a workstation never priced, changed or archived; library desks, tables, storage and a variant; unpriced, archived and deleted library products and a deleted variant; a mixed quote kept unchanged after price changes and after an attempted database `UPDATE`; contact and entry validation. |
| `tests/test_showroom_quote.py` (new, 4 tests) | OK: a plain quote, room-composer finishes unchanged, the `o-` finish now confirms, a finish must be the variant's own. Runs in either order with `test_handoff`. |
| `openPlan3D/tests/plan-quote.test.ts` (new, 10 tests) | OK. Covers: collection for the six chairs; workstations (same build counted, different and recoloured builds apart; an older placement also sends its layout); library products over two floors; each piece once and symbols left out; the office-site switch; the showroom link unchanged; the PDF. |
| Full vitest | 2073 passed. 2 failed: the known TRELLIS tests in `ai-furniture.test.ts`, which also fail on `main`. |
| svelte-check | 0 errors, 1 warning (`FloorPlanCanvas`, there before Phase 8). |
| Python suites | All pass except the known `test_officein_aivideo` prompt-wording failure, which also fails on `main`. |
| Browser, Phase 8 (`docs/phase8-samples/browser-results.txt`) | 27/27. Library products placed through the editor; more instances, the six chairs, workstations and generic pieces added to the saved plan; every line checked against the catalogue; subtotal equals priced lines only; confirm, PDF, saved list, snapshot unchanged after price changes, a new quote at the new prices, an empty plan; no page errors. |
| Browser regressions | Phase 7 31/31, Phase 6 46/46, editor 3D and selection tint pass. Phase 5: 23/28, the same 5 environment failures (6, 17a, 18, both 21s) as on `main`. |

Screenshots: `docs/phase8-screenshots/`
- `p8-01`: the dialog
- `p8-02`: price on request, unavailable, not quoted
- `p8-03`: confirmed
- `p8-04`: saved quotes
- `p8-05`: reopened after price changes, unchanged
- `p8-06`: a new quote at today's prices
- `p8-07`: an empty plan

Sample PDF: `docs/phase8-samples/quote-sample.pdf`.

## 6. Known limitations

- **4 live workstation products have no saved price by decision, and 1 is archived** (section 7). Their lines are
  **Price on request** (archived: **Unavailable**): the engine does not recalculate or invent a price.
- A workstation changed in the plan after it was placed (a different build from every saved product and revision) is
  Price on request until it is saved as a product.
- Prices typed into a piece's Properties (`details.price`) are not used. They have no currency and are not catalogue
  prices.
- Different currencies get separate subtotals; nothing is converted.
- Legacy store products without a chosen finish are quoted at their cheapest available variant, as the original quote
  page did.
- Kept quotes cannot be edited, withdrawn or given a sales status (sent, accepted) in the interface. The PDF has no
  pictures.
- The original quote page stays at `/officein/quote/` but the office editor no longer links to it.

## 7. Live workstation prices (review follow-up, 2026-12-21)

All 11 live workstation products were saved before Phase 6, so none had a designer price. No price was bulk-written.
Each product was checked like this:
1. A dry run with the designer's own functions against a copy of the live catalogue. It gave the part lines before and
   after saving, the cost (parts, packing, overhead), the price, whether saving is blocked, and whether saving would add
   new part sizes to the Parts Library.
2. A rehearsal on a copy of the live database: each product was saved through the designer UI ("Update …"), the
   component lines were compared again, and real live plans were quoted.
3. The same on the live site, after deploying the matching fix below.

**Matching fix.** Saving in the designer adds bookkeeping to the stored build:
- part links (`partId`) to the existing Parts Library parts
- a layout snapshot, for a standard build
- for B11, its slot list written out as parts

The parts, quantities and price stay the same. Plans placed before configurations existed hold the old copy, with no
configuration id. Exact-build matching would have turned their 237 live placements from "saved without price" into
"not saved". The placement now also sends what it lays out to, computed in the browser with the plan's own geometry
code. The server matches that against each product's own parts or its saved layout snapshot, and accepts a product
only when exactly one matches:
- The check covers part kind, position, size, rotation and slot.
- A component the placement names must be the product's own.

The line records `ref.matchedBy: "layout"`. Placements that have a configuration id still need the exact build.

| Product | Designer price (INR) | Outcome |
|---|---|---|
| B1 1-seat single, glass (`wsp-a34db7d06452`) | 6,852 | Saved. Lines unchanged. 96 placements in a live plan now priced. |
| B1 4-seat double, glass (`wsp-c9342f7402d4`) | 37,268 | Saved. Lines unchanged. 1 placement priced. |
| B11 Single Seat Glass Top (`wsp-f3c2073dfde8`) | 9,232 | Saved. Lines unchanged. 97 placements priced. |
| B12 seater (`wsp-818a71ad16d5`) | 13,063 | Saved. Lines unchanged. 43 placements priced. |
| new single (`wsp-e9a3ea2ee883`) | 13,328 | Saved. Lines unchanged. |
| B1 1-seat single, fabric (`wsp-765fb5507c6e`) | 10,537 | Saved. Lines unchanged. |
| B1 2-seat single, glass (`wsp-e6714b9fca77`) | (17,716) | **Held, no price.** Saving needs 2 part sizes the Parts Library lacks (below); none added until they are confirmed as real manufacturing sizes. Product and its 9 live placements unchanged. |
| B1 0-seat single, glass (`wsp-dd1135f2ced5`) | (296,323) | **Archived** (not deleted). 0 seats, stretched parts far out of range (a 35,593 cm modesty panel). |
| B1 5-seat double, glass (`wsp-f5e08eaad098`) | (27,628) | **Kept as a draft customer-specific configuration** (`config.use: customer`), not approved or published, no price. |
| B1 6-seat double (`wsp-2d0290a60e0e`) | (31,300) | **Renamed** from "B1 6-seat double, glass" (it has no glass parts). Build untouched; no price. |
| B1 4-seat single (`wsp-4cc7b0c1cc73`) | (28,297) | **Renamed** from "B1 4-seat single, glass" (it has no glass parts). Build untouched; no price. |

The amounts in brackets are what saving would record. They were not written.

Several builds include parts that the Parts Library prices at nothing: tie bar, grommet vertebrae, glass holder, mast
cover, scallop cut, end modesty and fabric privacy. Their designer price leaves these out. This belongs to Phase 8
Step 2 (costing).

Live verification:
- The saved prices are in INR.
- All 11 products have the same component lines and costs as before, and are still draft revision 1.
- The Parts Library is unchanged (43 parts).
- A fresh placement of each of the six is priced by exact build. Every live-plan placement of them is priced by
  layout. All other lines are as before.
- The plans were opened with plan writes blocked, and only previews were run: no quote, plan or project was created.
- The temporary login was removed.

Backup: `/root/p8ws-20261221-064734` (frontend, catalogue server, database, htpasswd).

**`/opt/showroom-api` (the `/showroom` site): not deployed.** It runs `clear_room.py` from commit 24a4ca9
(2026-11-26):
- Its quote page sends `{productId, variantId, qty}` only, never a finish.
- That version of `make_quote` never reads a finish, so the refused-finish bug cannot occur there.
- No quote has ever been stored there.

It is not the same quotation workflow, and the fix would mean replacing the whole service with a month of unrelated
changes, so it was left unchanged.

### Final decisions on the remaining five (2026-12-21)

Applied through the catalogue API, the same calls the designer and the Configurations page make: a status change for
the archive, and an in-place update of the draft (revision 1) with the stored build sent back unchanged for the rest.
Rehearsed first on a copy of the live database. On the live database, a field-by-field comparison before and after
showed:
- Builds and part colours of the four changed products are identical. The only additions are the 5-seat
  configuration record `{id: cfg-mxwm5oyv-tuqwh, use: customer}` and the archived status.
- The six priced products and B1 2-seat are untouched.
- Parts, pieces, families, BOMs, revisions, plans, plan details and quotes are unchanged.
- Only 4 change records were added (121 to 124), each keeping the product as it was before.

| Product | Change | Where it is offered now |
|---|---|---|
| B1 0-seat single, glass | Archived (status only). Name, build and revision 1 are kept. It never had a submitted or approved revision. | Not in the editor's Products list or the Furniture Library. Listed as Archived on the Configurations page. Quoted as **Unavailable – archived**, outside the subtotal. It is in no saved plan. |
| B1 5-seat double, glass | Configuration recorded as a customer design. Still a draft, with no price. | In the editor's Products list (marked Customer design), not in the Furniture Library. Quoted as price on request. It is in no live plan, only in one deleted plan. |
| B1 6-seat double | Renamed | Quote lines carry the new name. 3 placements in 2 live plans ("LAYOUT PLAN -2", "Untitled Project" `ests3r2u`) are still matched, as price on request. |
| B1 4-seat single | Renamed | 2 placements in "Untitled Project" `ests3r2u` are still matched, as price on request. |

The plans keep their own copies of these workstations, so a plan's layout list still shows the name the workstation
had when it was placed. Quotes use the product's current name.

After the changes, all 237 layout-matched placements are still priced, at the same prices. In the 6 live plans
with workstations, every quote line is the same as before apart from the two new names.

Regression runs:
- Phase 8 quotes: server 14/14, unit 10/10, browser 27/27
- Phase 7 BOM: 31/31
- Phase 6 configurator: 46/46
- Editor 3D view and selection tint: pass

Backups are in `/root/p8fin-20261221-070159`: `catalog.db`, `catalog-immediately-before.db`, `catalog-after.db` and
the htpasswd.

#### For review: the two component sizes B1 2-seat single, glass needs

Neither base component has a SKU in the Parts Library. The designer would name the new parts as follows:

| New part (id) | Based on | Base size (standard) | Size in this build | Ratio | Where in the build | Estimated price if added |
|---|---|---|---|---|---|---|
| `flipbox-781x100-791x100` | `flipbox-781x100` "Flipbox" (bought, ₹2,530.44) | 781 × 100 mm (pieces: 250 × 100, 781 × 100, 397 × 117) | 791 × 100 × 12 mm | 1.013 | p10, flip box under the top | ₹2,562.84 |
| `glass300-597x300` | `glass300` "8 mm lacquered glass privacy panel" (bought, ₹1,200 single) | 1200 × 300 mm | 597 × 300 × 8 mm | 0.497 | p14, a side screen turned 270° at the left end | ₹597 |

Affected configurations:
- Only this product.
- Its placements in live plans: 2 in "LAYOUT PLAN -1" (`plan-mxq7xdnq-ig09p`) and 7 in "LAYOUT PLAN -2"
  (`plan-mxq8dh2w-h969k`).
- 1 placement in a deleted plan.

No other product or plan needs either size. The build also has two tabletops in exactly the same place (p1 and p12,
both 1200 × 600) and a second wire tray (p13). These look like duplicates, and they would roughly double the top's
cost in its price.
