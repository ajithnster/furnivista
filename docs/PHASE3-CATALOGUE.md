# OfficeIn Phase 3: Furniture Catalogue and Product Management

What the catalogue is built on, what it stores, how the editor uses it, and what it does not do yet.

## What already existed (architecture discovery)

| Source | Where it is defined | Where it is stored | 3D |
|---|---|---|---|
| Built-in furniture (incl. the Rockworth chairs) | `openPlan3D/src/lib/utils/furnitureCatalog.ts` (code) | in the app bundle; prices and finishes in the site's `products.json` | procedural or `static/models/*.glb` |
| Workstation products | the workstation designer | catalogue service, SQLite table `products` (a workstation *build*, not a general product) | drawn from the build |
| AI workstations | aigen service | aigen's own product list | GLB from aigen |
| Imported GLB models | the editor (Imported Models) | **in each plan** (`project.customModels` + `projectPackage.assets`) | GLB, checked by `customModelImport.ts` |

The existing model pipeline accepts GLB only (static glTF 2.0 binary, embedded resources, up to 16 MiB, WebP textures
converted). It is unchanged; the catalogue uses it for checking, previewing and placing. Before Phase 3 there was no
shared product record with SKU, brand, category, sizes, finishes and variants, so one was added. It is the smallest
backward-compatible change: new tables in the existing service and one optional field in the plan format.

## Data model

Catalogue service (`server/officein_catalog.py`, the same SQLite file, the same change log):

- `catalog_categories (id, name, parent, sort, created_at, updated_at)`: categories and subcategories (one level).
  A new database starts with the twelve suggested categories as editable data (renamed, removed or added to in
  *Manage catalogue › Categories*). They are not hard-coded in the app.
- `catalog_items (id, sku_key, data, status, created_at, updated_at)`. `data` is the product as JSON:
  `name, sku, brand, category, subcategory, type, description, symbol, unit (mm|cm|m|in), width, depth, height,
  weight (kg), material, finish, colour, swatch (#rrggbb), price, listPrice, currency (ISO code), url (shop link),
  image (asset hash), model {hash, filename, bytes, width, depth, height}`,
  `variants: [{id, name, sku, colour, finish, material, upholstery, swatch, width, depth, height, price, listPrice,
  image, model}]`. Prices are for reference only (shown in the library and details; no quotation yet); a variant
  without its own price uses the product's, and prices need a currency. Older records read these fields as empty.
  `status` is `active` or `archived`.
- `catalog_skus (sku_key, item)`: every product and variant SKU, case ignored, so a code is never used twice.

Pictures (shrunk to at most 1600 px) and GLBs are uploaded to the existing plan asset store
(`/officein/api/projects/assets`, content-addressed) and named by hash. Product records stay small
(`/officein/api/catalog`, 1 MB limit), so no nginx change was needed.

## API (behind the existing /officein login)

| Method and path | Does |
|---|---|
| `GET /items` | `{items, categories}`: every product (archived ones too) and the categories |
| `POST /items` `{item}` | add; 400 with a field message, 409 when a SKU (the product's or a variant's) is taken |
| `PUT /items/<id>` `{item, updatedAt}` | change; 409 if the product changed elsewhere since it was opened |
| `POST /items/<id>/archive`, `/restore` | take out of the library and editor / bring back |
| `DELETE /items/<id>` | delete; 409 while any saved plan (the bin included) uses the product: archive it instead |
| `GET/POST /categories`, `PUT/DELETE /categories/<id>` | manage categories; deleting one that is used or has subcategories is refused (409) |

Every change is written to `changes` with what it was and what it became, as the parts and products are.

## Editor integration and the link to placed furniture

Furniture › Products lists *Catalogue products* (active ones with their model). The panel's search finds them by
name, SKU or code, and a category narrows the list. ⓘ opens the details (variants, 3D) with **Place in plan**.
Click-to-place and drag-and-drop work as on every other card.

Placing goes through `catalogueProductInPlan` → `attachCustomModel` (the checked import). The plan gets its own
copy of the GLB, scaled to the product's (or variant's) width with its proportions kept. One exception
(`placementWidth`): a model already near real size (every side within half to twice the listed one) whose shape
differs from the listed size by over 10% keeps its own size, because a manufacturer's real-scale model stretched to a
width measured differently (often without the armrests) would come out too small or too large. Its model definition carries:

```ts
catalogProduct?: { id: string; sku: string; name?: string; variantId?: string }   // CustomModelDef
```

Each placed piece (`FurnitureItem.customModelId`) therefore leads to exactly one catalogue product and variant. This
is the mapping a future bill of materials reads; the inspector shows it ("Catalogue product · SKU"). The same GLB
used by two products (or imported directly) stays two definitions sharing one attachment, so the link is never mixed
up. The product's *Plan symbol* (one of the editor's furniture types) decides what the 2D plan draws; the 3D view shows
the GLB.

Backward compatibility: the field is optional and validated only when present, so older plans and older furniture
objects load as before. Plans keep their copy of the model, so a plan opens the same after its product is edited,
archived or its model replaced.

## Tests

- Server: `python3 -m unittest tests.test_officein_furniture_catalogue tests.test_officein_catalog` (11 tests:
  validation messages, SKU clashes including variants and case, stale edits, archive/restore, delete refused while a
  plan uses the product, categories).
- Unit: `openPlan3D/tests/furniture-catalogue.test.ts` (search incl. variant SKUs, filters, sorting, units, form
  checks, the plan link, two products sharing a GLB, validation).
- Browser (local dev server against a throwaway catalogue database): 32 workflow checks covering opening the
  library, search by name, SKU and variant code, category, model filters, grid and list, details with the 3D view,
  picture upload, GLB upload and preview, an invalid file refused, create, edit (model, picture and variant kept),
  duplicate SKU, duplicate, archive, delete, categories, the editor panel, click-to-place a variant, drag-and-drop, the
  inspector link, 3D, saving and reopening, delete refused for a used product, an archived product's plan still
  opening, and an older plan. Also the 27 Phase 2 editor workflows, and the house site.

## Known limitations

- **Who may manage**: everyone behind the /officein login can open *Manage catalogue*; there are no roles yet (the
  site has one login). The administration page is kept apart from browsing, but it is not access-controlled
  separately.
- **3D formats**: GLB only, as before (no OBJ/FBX/STEP conversion was added).
- **Variants** are recorded (SKU, colour, finish, material, upholstery, size, their own picture and model). A variant
  without its own model shows the product's model unchanged: its colour or finish is not applied to the 3D model. A
  variant with a different size scales the model proportionally (the width decides).
- **Scaling**: placing scales to the width and keeps the model's proportions (or keeps a near-real-size model's own
  size, see above); the form warns when the model's proportions differ from the entered size by more than 10%.
- **Model size per plan**: a plan keeps its own copy of each model in every one of its last 10 saved versions, within
  128 MB in all, so a plan holds roughly 9 MB of distinct models. Catalogue models should stay near 1.5–2 MB (the
  imported Rockworth models are 1.4–2.0 MB); larger ones are refused when placed ("saved versions too large").
- **Model optimisation**: a GLB over 3 MB (up to 128 MB), or one the import refuses, is optimised in the browser
  when chosen in the product form (`modelOptimizer.ts`: unsupported extensions removed, texture tiling baked in,
  textures at most 512 px, about 50k triangles). Simplification can soften fine details; the form shows the result
  and the preview before saving. A model the optimiser cannot fix is refused with the import's own message.
- **Prices** are entered by hand (or imported) and are not refreshed from any shop.
- **Built-in products replaced by catalogue products**: a built-in product (e.g. a built-in Rockworth chair) is hidden
  from the library and the editor's Products list once an active catalogue product with a 3D model has one of its
  shop SKUs (from the site's `products.json`). Plans already using the built-in piece are unchanged. Clutch GT and
  Ergion Mid Back keep their built-in pieces, because their catalogue products have no 3D model yet.
- **Existing sources stay where they are**: built-in furniture (including the Rockworth chairs already in the code),
  designer workstations and AI workstations are listed in the library but still managed where they were. They
  are not catalogue records.
- A product changed after it was placed does not update plans already using it (by design: plans keep their copy).
- Categories have one level of subcategories.

## Recommendations for Phase 4

- **BOM**: group placed pieces by `customModels[].catalogProduct` (id + variantId → SKU), with workstations from their
  builds and built-in products from `products.json`.
- Prices are now recorded (product and variant, with list price and currency); a BOM can total them. Decide how
  they are kept current (a periodic re-import from the manufacturer's shop, or dealer price lists).
- Reference catalogue models from the plan instead of copying them into every saved version, so a plan can hold any
  number of products; keep the copy only for export and backups.
- Roles (catalogue admin vs. designer) when the site gets user accounts.
- Optionally move the built-in office products (the Rockworth chairs) into catalogue records, so all products of
  every manufacturer are managed in one place, and offer per-manufacturer catalogues (`brand` is already a filter).
- Apply a variant's colour or finish to the model's materials (the editor's part colours could carry this).

## Rockworth import (2026-12-20)

The 12 products on Rockworth's online shop (shop.rockworthindia.com: 17 colour SKUs, 10 GLB models) were imported as
catalogue data, through the app's own upload path, not added to the code. Each product's SKU is its default colour's;
the other colours are variants with their own SKU, swatch, price, list price, picture and model. Sizes, prices and the
one-line description come from each product page, with a link back to it. The shop's GLBs (15–27 MB, using material
extensions the editor does not accept) were made importable with gltf-transform: unsupported extensions removed,
fabric tiling (`KHR_texture_transform`) baked into a second texture-coordinate set, textures limited to 512 px
(JPEG where opaque), meshes simplified to about 50k triangles (1.4–2.0 MB each). Two oddities are the shop's own: the
Aurex "White" colour uses the burgundy picture and model, and Poise Grey's SKU (RW-LC-04-GRY) follows Aurex's codes.
