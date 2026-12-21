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
| A workstation (`workstation_b1` with a build) | `{kind: workstation, build, partColors}` | the build and its part colours |
| A piece whose model names a library product | `{kind: library, productId, variantId}` | product and variant |
| Anything else except 2D symbols | `{kind: plan, catalogId, finish}` | catalog id and finish |

Prices in the build (`config.priced`) or in a piece's details are never used as the price.

**How the server prices it** (`price_plan` in `server/officein_catalog.py`):

| Source | Price | Shown as Price on request when | Unavailable when |
|---|---|---|---|
| Legacy store product (catalog id in `LEGACY_PRODUCTS_FILE`, default `/var/www/officein/products.json`) | The variant of the chosen finish, or else the cheapest available variant. This is the "from" price the original quote page starts from. | n/a | The finish is not offered, or no variant is available. |
| Workstation | The saved product's `config.priced` (its designer price when saved, in INR). The product is found by exact build: configuration id first, then any product or kept revision whose build is the same. | The build matches no saved product (never saved, or changed in the plan since), or it was saved before prices were kept. | The product is archived. |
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
| `tests/test_officein_quotes.py` (new, 13 tests) | OK. Covers: all six Rockworth chairs; a finish selects its variant and an unknown finish is unavailable; generic pieces not quoted; an unavailable variant and a missing price file; a workstation at its saved price; a client-side price ignored; different configurations as separate lines; a workstation never priced, changed or archived; library desks, tables, storage and a variant; unpriced, archived and deleted library products and a deleted variant; a mixed quote kept unchanged after price changes and after an attempted database `UPDATE`; contact and entry validation. |
| `tests/test_showroom_quote.py` (new, 4 tests) | OK: a plain quote, room-composer finishes unchanged, the `o-` finish now confirms, a finish must be the variant's own. Runs in either order with `test_handoff`. |
| `openPlan3D/tests/plan-quote.test.ts` (new, 9 tests) | OK. Covers: collection for the six chairs; workstations (same build counted, different and recoloured builds apart); library products over two floors; each piece once and symbols left out; the office-site switch; the showroom link unchanged; the PDF. |
| Full vitest | 2072 passed. 2 failed: the known TRELLIS tests in `ai-furniture.test.ts`, which also fail on `main`. |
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

- **No live workstation product has a saved price yet.** Price recording (`config.priced`) was added in Phase 6, and
  the 11 workstation products on the live site were saved before that. Until each is saved again in the designer, its
  lines are **Price on request**. This is by design: the engine does not recalculate or invent a price.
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
