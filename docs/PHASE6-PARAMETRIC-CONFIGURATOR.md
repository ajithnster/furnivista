# OfficeIn Phase 6: Parametric Workstation Configuration and Product Variants

Branch `phase-6-parametric-configurator`, from `main` after the Phase 5 merge (794c649). Not merged.

This phase extends the existing Workstation Designer. It adds no new configurator, no second Parts Library and
no duplicate component records. In Options mode, a standard build gains parameters:
- tabletop width and depth
- work-surface height
- divider height
- pedestal side

It also gains a component choice per kind of part, a product family with presets and permitted ranges, and
checks that explain every problem they find. Every part that depends on a parameter follows it. A component
meets a new size in one of three ways: it is generated at that size, it is scaled within a permitted range,
or a variant of that size is taken from the Parts Library. A component's 3D model is never distorted to fit.

Saved configurations keep everything they need to reopen exactly as they were:
- the family reference, a configuration id and its lineage
- component ids and model versions
- dimensions, finishes and positions
- the price

## 1. Architecture assessment

| Area | What existed after Phase 5 | Phase 6 change |
|---|---|---|
| Standard build | `assemblyToFree(config)` placed every part in a slot (`slotRect`, `spineY`) with fixed 120 × 60 cm seats and the cost sheet's parts. | It reads `config.dims` and `config.components`. Without them it gives the same output as before; a unit test checks this for every side and seat count. |
| Part sizes | `STRETCH`/`STRETCH_LIMITS` let a Parts-mode part be lengthened along some axes; a stretched size became a part of its own (`addParts`). | New `SIZE_RULES` say what size each kind takes from the parameters. `PARAM_AXES` adds height for end panels and legs, so the frame can reach a different work surface. |
| Components | Parts Library components with `connection`, `mounting`, `modelFit` (`fixed`/`uniform`/`stretch`) and model versions (Phase 5). | New optional `resize` (`parametric`/`variants`/`scale`), `scaleRange` and `finishSlots` fields in the component's `info`, all checked by the server. No new tables for components. |
| 3D | `createWorkstationModel` plus `attachComponentModels`. A model is drawn only at its own size; otherwise the part is drawn generic and the reason is given. | Unchanged policy. Heights come from the parts themselves (`surfaceHeight`), not a constant. Finishes are applied to copies of a model's named materials. |
| Pricing | Standard builds are priced from the cost sheet by seat count. Parts mode is priced part by part (`freeLines`). | A parametric build is priced part by part from its own parts. A standard build is priced exactly as before. |
| Catalogue DB | Parts, pieces, products, categories. | New `families` table, seeded once with the B1 linear workstation family. Products accept the new build fields; the server checks them. |
| Saved designs | `WorkstationBuild` (sides, seats, options, or a free `parts` list). | Optional `dims`, `components`, `config` fields. Older designs have none and open unchanged. |

The smallest workable change was to make the existing slot layout read its sizes from parameters, instead of
writing a second layout engine. Everything is additive: a design, component or catalogue without the new
fields behaves as in Phase 5.

**Which components are parametric where.** The strategy comes from the component itself (section 2). On the
live catalogue no component has a 3D model yet, so every component is parametric there: any size inside the
family's range can be built and priced. Once a fixed-size model is attached to a component (the default fit
for models), that component takes variants instead. The configurator says which strategy each component uses
next to its name.

## 2. Parametric strategy

`workstationParams.ts` (pure: no DOM, no three.js).

### Parameters (`WorkstationDims`, cm internally, mm in the UI)

| Parameter | Standard | Drives |
|---|---|---|
| `seatW` tabletop width | 120 | tops; screens, modesty panels and wire trays along the run; frame positions along the run |
| `seatD` tabletop depth | 60 | tops; end panels, B1 legs and mid legs across the depth; screen and pedestal positions |
| `height` work surface | 75 | end panels and legs (their height); level of every part on or under the top |
| `screenH` divider | 35 double / 30 single | glass and fabric screens |
| `pedestal` | right | which back corner of each seat a pedestal stands in (front and back rows mirrored) |

### Size rules (`SIZE_RULES`)

| Kind | Size taken from the parameters |
|---|---|
| top | seatW × seatD |
| endPanel | depth = workstation depth, height = work surface |
| b1Leg | depth − 12, height − 2.5 (under the top) |
| midLeg | depth − 10 |
| glass, fabric | seatW long, screenH high |
| modesty, wireTray | seatW − 8 |
| pedestal, flipbox, namePlate | unchanged (their own product size) |

Positions follow from these sizes in `workstationGeometry.ts`:
- the frame stands at the ends and joints of the run
- screens stay centred on their tops (a single-sided screen at the back edge)
- pedestals stand in the back corner of each seat, on the chosen side

### Three ways a component meets a size (`resizeStrategy`, `resolvePiece`)

| Strategy | When | What happens |
|---|---|---|
| A. Parametric geometry | The component has no 3D model, or `resize: 'parametric'`. | Generated at the size, along the kind's stretching axes and within the kind's limits. Priced per piece at that size. |
| B. Predefined variants | The component has a fixed-size model (`modelFit` unset or `fixed`), or `resize: 'variants'`. | The Parts Library is searched for a piece of that kind at that size, in this order: the component's own pieces, then components with the same connection, then the others. Archived components are never offered. |
| C. Controlled scaling | `modelFit: 'uniform'/'stretch'`, or `resize: 'scale'`. | Scaled only within `scaleRange` (default 0.5 to 2 times its own size). Outside that range it is treated as having no fit. |

If nothing meets the size, the chosen component is kept at the requested size and the build reports an
**error** that names the size and the components that would fit (`no-variant`). Nothing is swapped or
resized silently. When a variant is swapped in, an info note says so (`variant`).

## 3. Dependency rules

- **Options mode.** Every change re-runs `assemblyToFree(config)`. Each slot's part is sized by the rules
  above and resolved by its component's strategy, and the result is placed at its slot. The 3D preview, plan,
  parts list, price and checks all read that one result, so they can't disagree.
- **Identity.** A part keeps its component's id, model version and SKU unless a variant was swapped in; then
  it carries the variant's identity and the swap is listed. The slot ids (`top:f:0`, …) are unchanged.
- **Parts mode.** A resized top takes the parts attached to it along (`followTops`). Screens, modesty panels
  and trays take its new length; legs and end panels take its new depth; all stay attached. This happens only
  for an edit made by hand (canvas or inspector), never for a move or a part on its own.
- **Validation.** `buildIssues(config, family)` combines the family checks (`checkConfiguration`), the Phase
  5 assembly checks (`checkAssembly`), and notes for library changes and re-pricing. A problem found by both
  is reported once.

## 4. Product families and variants

A **product family** (DB table `families`; `ProductFamily`) holds:
- id, name, description, status (active/archived), version
- rules: the sides and seat counts offered; ranges with steps for width, depth, height and screen height
  (mm); presets (name, width, depth)

It is data, not code. The seeded `B1 linear workstation` family is an example the business can edit; no
manufacturer's family is hard-coded. Families are managed under **Parts Library → Product families**:
- add, edit, archive, restore
- an edit made against an older version is refused (409), so two people can't overwrite each other

The B1 seed:
- presets 1200 × 600, 1400 × 700 and 1600 × 750
- width 900–1800 (step 100), depth 600–800 (50), height 720–760 (10), screen 300–450 (50)

Outside any family, hard limits still apply (`HARD_LIMITS`): width 600–2400, depth 450–1200, height
600–1250, screen 0–1000 mm. The server checks families against the same limits.

The five kinds of record are kept apart:

| Record | Where | Notes |
|---|---|---|
| Reusable component | Parts Library (`parts` and `pieces`) | One record per component, as in Phase 4/5; variants are just its pieces or other components of that kind. |
| Template | Product family (`families`) | Rules and presets; versioned. |
| Configured workstation | The designer's working build (`WorkstationConfig` with `dims`, `components`, `config`) | Not stored until saved. |
| Approved catalogue product | A saved product with `config.use = 'standard'` | Listed in the Furniture Library. |
| Customer design | A saved product with `config.use = 'customer'` and a customer name | Not published: kept out of the Furniture Library (`/library`), tagged "Customer" in the designer's list and the Products stage. |

## 5. Saved configurations (immutability and variations)

A saved parametric build carries a `config` record:
- `id`, a new one for every save as a new variation, with `basedOn` pointing to the original
- `family` and `familyVersion`; `preset`
- `use` (standard or customer) and `customer`
- `snapshot`: the exact parts laid out when saved (`of` is a key of the parameters and components)
- `priced`: the price when saved and when it was priced

When reopened, the design is drawn from its snapshot while its parameters are unchanged. A later change in the
Parts Library or the family therefore does not silently change a saved design. Instead the checks report:
- **The library changed since this was saved.** An "Update to the current library" button re-resolves the
  parts; nothing changes until it is pressed.
- **The family changed or was archived.** An info note or error; the configuration is not changed.
- **Repriced.** Prices follow the current catalogue (the Phase 4/5 rule). When the current price differs
  from the saved one, both are shown.

**Save as a new variation** makes a new configuration id based on the original; the original is not touched.
**Compare** puts up to four saved configurations and the unsaved draft side by side:
- overall size and the dimensions
- family, standard or customer use
- components with their sizes and quantities
- finishes, pedestal side, price

Rows that differ are highlighted, with an "Only where they differ" filter.

## 6. Finishes

Finishes stay as they were for generic parts. For component models, a component can name which of its
model's materials are finishable and with which finish group (`info.finishSlots: [{material, group}]`,
groups `top`/`metal`/`fabric`/`glass`/`panel`). Only those materials are recoloured, and only with a
finish of that group. They are recoloured on copies (`applyFinish`, disposed with the model), so the GLB and
the shared model template are never modified. Only finishes the person actually chose are applied; the
Finishes panel's **Default** button puts a part back to the model's own finish. A component without
`finishSlots` keeps its model's own finish; no unsupported finish is offered.

## 7. Validation examples

| Situation | Level | Message (en) | Fix offered |
|---|---|---|---|
| Width 2000 in the B1 family | error | Tabletop width 2000 mm: B1 linear workstation is made at 900–1800 mm. | Set 1800 mm |
| Width 3000 (beyond any workstation) | error | Tabletop width 3000 mm: a workstation is 600–2400 mm. | Set 2400 mm |
| Width 1250 (family step 100) | warning | Tabletop width 1250 mm: B1 linear workstation comes in steps of 100 mm. | Set 1300 mm |
| A size the chosen fixed-size model isn't made at | error | Tabletop: Oak tabletop 1200 is not made at 1600 × 750 × 25 mm, and the Parts Library has no variant of that size. Nearest: … | Use {a component that meets the size}, when there is one |
| A variant swapped in | note | Glass screen: {variant} is used at {size} in place of {component} (n). | — |
| Height 650 | error ×2 | Work-surface height 650 mm: B1 linear workstation is made at 720–760 mm. / The pedestal is 650 mm tall: only 615 mm fits under the top. | Set 720 mm |
| Narrow top with pedestals | warning | Only {space} mm of knee space beside the pedestal (at least 600 mm). | — |
| Seats the family does not offer | error | {family} is made with 2, 4, 6 … seats, not 16. | — |
| Family archived | warning | {family} is archived: it is no longer offered. | — |
| Family changed since saving | note | {family} has changed since this configuration was made: it is checked against the family as it is now; the configuration itself is unchanged. | Mark as checked |
| Library changed since saving | note | The Parts Library or this family has changed since this design was saved: it is shown exactly as saved. | Update to the current library |
| Price changed since saving | note | Priced ₹… when saved; ₹… at today's component prices. | — |

Errors block **Save** and **Place in plan**. Warnings and notes don't block. Nothing is changed for the
person: each fix is a button they press.

Screenshots in `docs/phase6-screenshots/`:
- 03 and 08: no variant
- 09: invalid width
- 10: incompatible height
- 05, 06 and 07: dimension changes in 3D and plan
- 13 and 14: compare

## 8. UX (Options mode of the existing designer)

- Configuration header with a **Standard · 1200 × 600 / Custom** badge.
- Product family select, preset buttons (and Custom).
- Width, depth, work-surface height and divider height in mm, each with its range shown.
- Pedestal side Right/Left.
- Component select per kind, each labelled with its strategy (e.g. "scales within 50–200%", "variants").
- The issues list with its fix buttons, and "Back to standard sizes and components".
- The 3D preview and the plan update immediately.
- Save offers **Standard catalogue product** or **Customer design** (with the customer name), and
  **Save as a new variation**.
- **Compare** opens the comparison dialog.

## 9. Tests

### Unit (vitest): `openPlan3D/tests/workstation-params.test.ts`, 41 tests

They cover:
- a standard build unchanged (every side and seat count)
- width, depth, heights and pedestal side, with their dependents and positions
- the three strategies and variant ranking
- pricing
- families, presets, ranges, steps and hard limits
- saved snapshots and variations
- older designs
- finishes on models
- Parts-mode follow, the combined checks, and one message per problem

### Server (unittest): `tests/test_officein_parametric.py`, 6 tests

- family seeded once
- add, change, archive, and the version conflict
- family rules checked
- products keep parameters and configuration
- bad parameters refused
- component resize and finish fields

### Browser (Playwright, local dev server and a throwaway catalogue DB): 46/46 checks pass

They follow the brief's list:
1. open an existing configuration
2. change the top width
3. frame positions
4. change the depth
5. dependents
6. heights
7. predefined variant
8. finish
9. invalid dimension
10. incompatible combination
11. save
12. reopen
13. clone
14. modify the clone without changing the original
15. several variants saved
16. pricing
17. identities and versions
18. older designs
19. standard build and AI workflow entry points

The run also covers compare, the family manager and the customer-design rules, and found no page errors.

### Regression

| Suite | Result |
|---|---|
| vitest, full | 2030 passed, **2 failed**: `ai-furniture.test.ts` TRELLIS.2 tests. Pre-existing and unchanged; not modified. |
| svelte-check | 0 errors (1 pre-existing warning) |
| Python | catalog, furniture_catalogue, parametric, parts_library, workstation_assembly, replace_furniture, cad_convert, handoff and plan_import_cad pass. `test_officein_aivideo` **fails 1**: the expected prompt wording. Pre-existing and unchanged; not modified. |
| Phase 5 browser (`p5`) | 23/29, and **identical on the Phase 5 code (HEAD)** run on the same starting database. The 6 differences come from the test database (its tabletop already had a model, so expected version numbers are off). They are not regressions. |
| Phase 5 editor and selection-tint scripts | all pass, including placing a workstation in a plan and the 3D tint checks |

## 10. Limitations

- **Live components have no 3D models yet,** so on the live site everything is parametric. Variants and
  controlled scaling take effect once models are attached in the Parts Library.
- **`resize`, `scaleRange` and `finishSlots` have no form fields yet.** They are stored in the component's
  `info` and checked by the server, but are set through the catalogue API, not the Parts Library form.
- **Prices follow the current catalogue.** A saved design's price is recorded and shown when it differs,
  but quotes are not frozen.
- **Archived components still resolve in saved designs** (by design, from Phase 5). They are never offered
  as variants for new sizes.
- **Height changes resize only end panels and legs** (the kinds with a height axis). Other kinds keep their
  height and are placed at the new level.
- **Only linear (B1-style) layouts are parametric.** The family structure allows other layouts (single,
  double, four-seat, L), but an L-shape layout needs its own slot geometry.
- **No server-side rendering of configurations:** the 3D and thumbnails are drawn in the browser.

## 11. Recommendations for Phase 7

1. Add the resize strategy, scale range and finishable materials to the Parts Library form, with a 3D
   preview that shows the named materials.
2. Freeze a quote: store the priced lines with the configuration, and give an explicit "reprice" action
   with a history.
3. L-shaped and cluster layouts as family layouts (their own slot geometry), reusing the same parameters,
   rules and checks.
4. Approval workflow for customer designs becoming catalogue products: review, approve, publish, with
   who did it and when.
5. Per-family default components and finish palettes, so a family fully defines its standard build.
6. Bulk variant creation: generate a component's pieces for a family's presets in one step, for components
   bought at fixed sizes.
7. Server-side validation of a configuration's checks on save, so the API refuses what the designer refuses.
