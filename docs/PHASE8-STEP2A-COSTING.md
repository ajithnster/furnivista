# OfficeIn Phase 8, Step 2A: component costing data model

Branch `phase-8-costing-foundation`, from `dev` at `a528013` (Phase 8 Step 1 merged).

This step records what each component costs the business: its procurement classification, cost, currency, unit,
basis, status, supplier, effective dates and verification, with a history that cannot be rewritten. It is a
foundation only:

- No product cost is calculated from it.
- No price, BOM or quote reads it.
- It is not shown to customers.

## 1. Four kinds of money, kept apart

| What | Where it lives | Changed by this step? |
|---|---|---|
| The designer's part prices (cost sheet: `parts.price_double`, `price_single`, recipe, labour) | `parts` | No |
| A component's supplier unit price (`info.unitPrice`, Phase 4) | `parts.info` | No (still a supplier list price, not a cost) |
| A saved workstation's price (`config.priced`) and Furniture Library prices | `products`, `catalog_items` | No |
| A confirmed quote's lines | `quotes` (never changed; trigger) | No |
| **Component cost (new)** | `component_costs` | New |

The existing designer price is not treated as a cost:

- No record was created from it.
- Every existing component starts **Pending** and **Not classified**.

## 2. Schema

One new table, added with `CREATE TABLE IF NOT EXISTS` when the service starts. No existing table or column is
changed.

```sql
CREATE TABLE component_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part TEXT NOT NULL, size_key TEXT NOT NULL DEFAULT '', size TEXT,
  classification TEXT NOT NULL, basis TEXT, status TEXT NOT NULL, amount REAL, currency TEXT, unit TEXT, per_bom_unit REAL,
  supplier TEXT, supplier_sku TEXT, effective_from TEXT NOT NULL, effective_until TEXT, notes TEXT,
  verified_at TEXT, verified_by TEXT, reason TEXT, changed_by TEXT, created_at REAL NOT NULL,
  replaces INTEGER, prev_amount REAL, prev_currency TEXT, prev_status TEXT);
CREATE INDEX component_costs_part ON component_costs (part, size_key, effective_from);
CREATE TRIGGER component_costs_kept BEFORE UPDATE ON component_costs ... RAISE(ABORT, 'A cost record is never changed ...');
CREATE TRIGGER component_costs_not_deleted BEFORE DELETE ON component_costs ... RAISE(ABORT, 'A cost record is never deleted.');
```

- **One row per change.** A change never edits a row: it adds one. The new row records the previous amount, currency
  and status (`replaces`, `prev_*`), who changed it (`changed_by`), when (`created_at`) and why (`reason`). The
  database refuses `UPDATE` and `DELETE`.
- **Effective dating.** The record that applies on a date is the latest one effective by then, per component size.
  - A later record for the same date corrects an earlier one.
  - A record past its `effective_until` no longer applies, so the component is pending again.
  - A record cannot start before the latest one already kept for that size, so what applied on any past date never
    changes.
  - `GET /parts/<id>/costs?at=YYYY-MM-DD` answers what applied on a date.
  - `costs_at(db, at, parts)` gives the same answer to the Step 2B costing code.
- **Sizes.**
  - `size_key ''` is the whole component.
  - A size-based cost names one of the component's predefined sizes (its `pieces`), and each size has its own
    history.
  - Variants are already separate parts, so each variant has its own cost.
- **Dates** are calendar dates in `COST_TIMEZONE` (default Asia/Kolkata).

## 3. Rules (checked by the service; the form checks the same)

| Rule | Result |
|---|---|
| Classification is one of purchased, manufactured, custom manufactured, assembly, non-costed | Required on every record; never inferred from name or category |
| Status is pending, estimated, verified or not applicable | Required |
| Pending or not applicable | No amount, currency or unit. Sending 0 is refused: pending is not zero |
| Estimated or verified | Amount (0 or more, never negative), ISO 4217 currency, cost unit and basis required |
| Zero | Only with a note saying why |
| Cost unit | pcs, set, pair, m, sqm or kg. If it differs from the component's BOM unit, `perBomUnit` (how many cost units make one BOM unit) is required |
| Basis | fixed, size-based (names one predefined size) or manually quoted. A size is refused on a fixed or quoted cost |
| Non-costed | Status must be not applicable. Not applicable is only for non-costed components and assemblies |
| Verified | Verification date (not in the future) and who verified it. Behind the login, the login name is recorded, not what the form says |
| Only verified has verification | Refused otherwise |
| Currency change | Refused unless confirmed (`currencyChange: true`). Recorded as previous and new currency |
| Dates | Real `YYYY-MM-DD` dates, 2000 to 2100; expiry on or after the start; not before the latest record for that size |
| Concurrent change | The form sends the record it replaces (`replaces`); a newer record kept since gives 409 |
| Records | Never changed or deleted (database triggers) |

No currency is converted. Costs in different currencies stay separate (the list shows each with its own currency).

## 4. API (catalogue service, behind the existing `/officein` login)

| Method and path | What |
|---|---|
| `GET /costs` | Every component with its current cost summary: classification, cost status (a size-based cost is as complete as its least complete size; a size without a cost is pending), whether it is incomplete (not classified, pending or only estimated), the whole-component record and size records. Filters: `?classification=<one>|unclassified`, `?status=<one>`, `?incomplete=1`. Also gives `today`, the login name and whether that login may record costs |
| `GET /parts/<id>/costs?at=` | `current` (applying today or on `at`), `scheduled` (effective later), `history` (every record, newest first), `summary` |
| `POST /parts/<id>/costs` | Record a cost (rules above). 200 → as `GET`; 400 for a rule; 403 not allowed; 404 no such component; 409 changed elsewhere |
| `POST /components` | May carry `cost: {...}`: the first record, in the same transaction (a refused cost refuses the component too) |

- `GET /` (the catalogue read by the designer, BOMs and quotes), `/items`, `/quotes` and `/boms` are unchanged and
  carry no cost data.
- Every cost record is also written to the `changes` log (`action = 'cost'`).

### Access

- The service and every page are already behind the nginx login (`/etc/nginx/officein.htpasswd`). No other user
  system was added.
- nginx now passes the login name to the service: `proxy_set_header X-Remote-User $remote_user;` in
  `/officein/api/catalog/`. The browser's own header of that name is replaced, so it cannot be spoofed.
  - Who changed a record, and who verified it, is that login.
- `COST_EDITORS` (optional, service environment): comma-separated logins allowed to record costs.
  - Unset (as deployed): any login may.
  - Set: anyone else gets 403 and the page hides the buttons.
- Reading follows the login, as for every other admin page.

## 5. Parts Library

- **List:** three new columns: Procurement, Cost (amount per unit, a size range, or "—"; never 0 for a missing cost)
  and Cost status.
  - The status badge colours are pending red, estimated amber, verified green, not applicable grey.
  - Above the table: "N without a cost" and "N estimated, not verified". Each opens that filter.
- **Costing filter:**
  - All components
  - Purchased, Manufactured, Custom manufactured, Assembly, Non-costed
  - Pending cost, Estimated cost, Verified cost
  - Missing or unverified cost
- **Component panel:** a separate Costing section with:
  - The current cost per whole component or per size: amount, unit and conversion; classification; basis; supplier
    and supplier SKU; effective dates; verification; notes.
  - Any cost that applies from a later date.
  - The full history: each record's date, status, amount, what it replaced, the reason, and who and when.
  - "Record a cost" / "Update cost" opens the form. Saving adds a record; nothing is overwritten.
- **New component dialog:** an optional Costing section ("Record its cost now"). Left out, the component starts
  pending.
- To keep the concepts apart, the existing labels for the designer's pricing were renamed:
  - In the New component dialog, "Costing" is now "In the workstation designer".
  - In the details table, "Costing" is now "Designer pricing".
- The Furniture Library, the editor, the quote dialog and PDF, and the BOM pages are unchanged.

## 6. Migration and recovery

**Migration:** automatic and additive. On start, `init()` runs `CREATE TABLE IF NOT EXISTS component_costs` and
creates its index and triggers. Existing rows are not touched, and no records are created for existing components:
they read as pending and not classified.

Checked on a copy of the live database:

- Every row of `parts`, `pieces`, `products`, `families`, `product_revisions`, `boms`, `quotes`, `catalog_items`,
  `projects`, `project_meta` and `materials` is identical before and after.
- `GET /costs` lists 43 components, all pending.

**Rollback** (the previous server code ignores the table, so this is only needed to remove it):

```sh
systemctl stop officein-catalog
cp /root/p82a-20261221-044030/officein_catalog.py /opt/officein-catalog/officein_catalog.py   # previous code
sudo -u www-data sqlite3 /var/lib/officein-catalog/catalog.db \
  "DROP TRIGGER IF EXISTS component_costs_kept; DROP TRIGGER IF EXISTS component_costs_not_deleted;
   DROP INDEX IF EXISTS component_costs_part; DROP TABLE IF EXISTS component_costs;"
systemctl start officein-catalog
```

- Dropping the table deletes the cost records. Export them first if any were recorded:
  `sqlite3 -json catalog.db "select * from component_costs"`.
- The previous code works with the table left in place, so the code alone can be rolled back without losing records.
- `tests/test_officein_component_costs.py` checks that dropping the table leaves every other table as it was.
- To return to the exact pre-deployment database, restore `catalog.db` from the backup. That loses anything saved
  since.

## 7. For Step 2B

- Read costs with `costs_at(db, at=<date>, parts=<ids>)`. The result is `{part: {size_key: record}}`.
- A part or size missing from it has no cost on that date. Report it as missing, never as zero.
- A record with status not applicable contributes nothing.
- Estimated and verified must stay distinguishable in any total.
- Multiply by the BOM quantity in the component's BOM unit. Where the record's `unit` differs from the BOM unit,
  `perBomUnit` converts it.
- Group totals by currency. There is no conversion.
- Cost the BOM's own component identity, and record which model version was used. Both are already carried by the
  Phase 7 BOM line.

## 8. Tests

- **Server:** `tests/test_officein_component_costs.py`, 14 tests, all pass. They cover:
  - existing components pending and unclassified
  - the catalogue, designer prices and unit price unchanged
  - creation with a cost (and a refused cost refusing the component)
  - update with history and previous values
  - a stale update refused (409)
  - triggers refusing UPDATE and DELETE
  - amount rules: negative, missing, pending with 0, zero with and without a note
  - currency and unit: ISO code, unit list, conversion, explicit currency change
  - classification and status combinations
  - verification: date, future date, verifier, the login overriding the form
  - effective dates: format, invalid day, expiry before start, back-dating refused, scheduled, `?at=`, expiry
  - size-based costs per predefined size, with completeness across sizes
  - `costs_at`
  - filters and their errors, 404s
  - `COST_EDITORS` permission (403, including on a new component)
  - an older database gaining the table with nothing else changing, and rollback
- **Unit:** `openPlan3D/tests/component-cost.test.ts`, 15 tests, all pass. They cover:
  - the form's classification, basis, status, amount, zero, currency, unit, conversion, date and verification rules
  - the request body
  - the list filters
  - amount display (no amount shows as missing, never 0)
- **Browser** (Playwright; local dev server; the new server code on a copy of the live catalogue; catalogue requests
  routed to it with `X-Remote-User: admin`, as nginx sets it): 13/13, results in
  `docs/phase8-samples/step2a-browser-results.txt`. Before the run, a mix of costs had been recorded on the copy
  through the API (estimated, verified, manually quoted, non-costed, a justified zero, a per-metre cost with a
  conversion, an explicit pending), and a negative amount and a pending 0 were refused.

  | # | Check |
  |---|---|
  | 1 | The existing Parts Library opens (43 components); a component shows its designer pricing, and its costing reads "pending, not zero" |
  | 2 | A new component is created with an estimated cost and a supplier; a negative cost is refused in the form; its designer price (150) is kept separately |
  | 3 | An existing component (Glass holder) gets a cost (zero refused without a note), then is verified with a date and reason; "verified by" is the login |
  | 4 | The history shows both records, newest first, with "was ₹2,530.44 (Estimated)", the reason and who changed it |
  | 5 | Pending, estimated and verified show in three colours in the list; pending shows "—", not 0 |
  | 6 | Every filter lists what the server's `/costs` says: purchased, manufactured, non-costed, assembly (none), pending, estimated, verified, missing or unverified, all |
  | 7 | "37 without a cost" and "4 estimated, not verified" are shown; one click lists the 37 |
  | 8 | The workstation designer opens each of the six priced workstations and shows its saved price |
  | 9 | After costs were recorded, the catalogue (saved products, every part's prices and recipe, pieces) is unchanged apart from the new component |
  | 10 | Every saved product (11) generates the same Manufacturing BOM from the previous and the new server's catalogue (the BOM generator run on both) |
  | 11 | A confirmed quote is unchanged after another cost is recorded; a new preview prices at the saved designer price; neither carries cost data |
  | 12 | The Furniture Library, Configurations page and editor make no cost requests, and none of their 24 catalogue responses or their text carries supplier, cost or classification |
  | 13 | No page errors |

- **Placements:** every live plan (10) was collected for a quote by the editor's own code (`collectPlanQuote`) and
  priced by the previous server code and by the new code after costs were recorded. Every response is identical. 237
  workstation placements are priced, as in Step 1. The other 15 placements matched by layout stay price on request.
- **Migration:** on a copy of the live database, every row of all 15 existing tables is identical before and after
  the new code started; `GET /`, `/items`, `/products`, `/families` and `/quotes` answer identically on the previous
  and new code.
- **Regressions:** see section 9.

## 9. Results and deployment

Code: commit `f6babb0` on `phase-8-costing-foundation` (from `a528013`). Not merged, not pushed.

| Suite | Result |
|---|---|
| Step 2A server (`tests/test_officein_component_costs.py`) | 14/14 |
| Step 2A unit (`component-cost.test.ts`) | 15/15 |
| Server regressions: catalogue, Parts Library (P4), workstation assembly (P5), parametric (P6), BOM (P7), quotes (P8), Furniture Library, showroom quote | all pass |
| Frontend unit, all files | 2091/2093. The 2 failures are in `ai-furniture.test.ts` and fail the same way without these changes (pre-existing; Hugging Face client mock) |
| svelte-check | 0 errors; 1 warning, pre-existing (`canvas` not declared with `$state`) |
| Browser (section 8) | 13/13 |
| Placements, BOMs, migration (section 8) | 237 priced placements unchanged; 11 BOMs identical; all 15 tables identical |

Deployed 2026-12-21 (04:40 server time) to medharank.com:

- `officein_catalog.py` → `/opt/officein-catalog/`, `officein-catalog` restarted. The table, index and triggers were
  created on start. A row-by-row hash of all 15 existing tables before and after is identical
  (`table-hashes-before.txt`, `table-hashes-after.txt` in the backup). `GET /costs`: 43 components, all pending. No
  cost record was made on the live database.
- nginx: `proxy_set_header X-Remote-User $remote_user;` added to `/officein/api/catalog/` in
  `/etc/nginx/sites-available/medharank`; `nginx -t` passed; reloaded.
- Frontend: `build-officein` → `/opt/openplan3d-office/build` (old `_app/immutable` chunks kept), `openplan3d-office`
  restarted. Editor, Parts Library, Furniture Library, Configurations and designer answer 200; every `/officein` path,
  including the cost API, answers 401 without the login.

Backups: `/root/p82a-20261221-044030` (`catalog.db`, `officein_catalog.py`, `nginx-medharank`, `officein.htpasswd`,
table hashes) and `/opt/openplan3d-office/build.bak-20261221-044030`.

## 10. Known limitations and decisions for later

- **One access level.** Everyone behind the `/officein` login may record costs unless `COST_EDITORS` is set. There
  is no separate viewer role, because there is no user system beyond the nginx logins. Today the only login is
  `admin`, so "verified by" reads `admin` unless more logins are added.
- **No cost for existing components.** All 43 are pending until someone records them. The designer's cost-sheet
  prices were deliberately not copied in.
- **No back-dated corrections.** A cost cannot be recorded before the latest one already kept for that size. A
  mistake is corrected by a new record from the same date or later, so a past date's answer never changes.
- **Size-based costs are per predefined size.** A custom size (a stretched part) is its own component with its own
  cost. Nothing is scaled.
- **Not decided here (Step 2B onwards):** overhead, labour and scrap; how estimated costs count in a product cost;
  margins and selling price; currency conversion.
