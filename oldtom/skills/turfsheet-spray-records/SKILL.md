---
name: turfsheet-spray-records
description: Import Banbury spray mixes and pesticide applications into TurfSheet from notebook photos, labels, or verbal reports — chemical_products, spray_mix_templates, pesticide_applications via Supabase REST.
version: 1.3.5
author: Old Tom Morris
license: MIT
metadata:
  hermes:
    tags: [golf-operations, turfsheet, pesticide, spray, granular, supabase, compliance]
    related_skills: [chemical-application-calculator, golf-application-fieldwork, turfsheet-release, turf-granular-spreader-application]
---

# TurfSheet Spray Records

Use when Christopher/Darryl share a **spray mix notebook page**, product label, **verbal field report** (“spread X lbs of … along pond N”), or ask to **log/import** a tank mix, granular, or pesticide application into TurfSheet — or to **prove the application log is accurate** after a print/UI screenshot.

## When to use
- Handwritten qty/tank mixes (e.g. “qty/50 gal”)
- **Photos of jugs / labels / what is being sprayed** (crew or Christopher) — even if they do not say “import”
- “Import this spray into TurfSheet” / “Please record this application”
- **Verbal single-product jobs** — e.g. granular algaecide along a pond, hand-spread lbs total
- Adding missing products to the library before logging
- Multi-product tank mixes → application log + reusable template
- User supplies operator / weather / equipment after import (“I am operator”, current conditions, sprayer model)
- Empty Print Log / “0 Applications” vs expected rows
- **Print Log / Download PDF** UI or export column drift on the application log page

Do **not** use for pure rate math without DB write (use `chemical-application-calculator`), spreader dial calibration coaching without a log write (use `turf-granular-spreader-application`), or sprayer hardware faults (use `toro-multi-pro-5800-ops`).

## Spray photo / “what’s being sprayed” checklist (Christopher 2026-07-29)

**Whenever anyone sends a picture of product(s) being sprayed** (jugs, labels, mix sheet, tank-side photo), do **at least** the following in the reply — before or as part of any full import:

### 1. Confirm every product is in `chemical_products`
- Vision-transcribe brand/product name, formulation, EPA Reg. # if readable, type clues.
- `GET chemical_products?select=id,name,type,active_ingredient,manufacturer,...` — live column is **not** `epa_reg_number` (`42703`). Probe `select=*` or known columns first.
- Resolve aliases (`references/product-name-aliases.md`); prefer existing rows over duplicates.
- **In DB:** state match (id + catalog name) for each product.
- **Not in DB:**
  - **Admin (Christopher/Darryl) or explicit “add it”:** insert a library row with what the label shows; mark notes `Brand/EPA TBD from label` only for fields you cannot read. Never invent EPA numbers.
  - **Crew / cannot write / label unreadable:** list missing products and **ask** for name + EPA (or a clearer label photo) so it can be added.
- Do not skip this step even if the user only wanted a quick ID.

### 2. Print back **tank mix order** (chemicals in the order they should go in the tank)
Always reply with a numbered **Mix order** list for the products in the photo/mix. Use label order when the label states a sequence. Otherwise use this default turf/ag tank order (W-A-L-E-S style), and **say it is general guidance — label beats this list**:

1. **Fill** tank ~½ with clean water; start agitation and keep it running.
2. **W** — Wettable powders / water-dispersible granules / dry flowables (WG, WDG, DF, WP) — slurry first if label says.
3. **A** — Agitate; next **suspension concentrates / flowables** (SC, F, L liquids that are suspensions).
4. **L** — **Liquid** solutions and soluble concentrates (SL, EC often here per label; some put EC after AMS—follow jug).
5. **E** — **Emulsifiable concentrates** (EC) if not already placed by label.
6. **S** — **Surfactants / stickers / crop oils / other adjuvants** last (unless label says adjuvant earlier).
7. **Top off** with water to final volume; maintain agitation.

**Banbury-oriented notes:**
- Multi-herbicide pond/creek burn-downs (e.g. Glyphosate + 2,4-D Amine + Tribune/diquat + sticker): typically water → glyphosate → 2,4-D amine → diquat (Tribune) → sticker/surfactant last, unless a jug says otherwise. Ammonium sulfate (if used with glyphosate) goes in early with water before herbicides.
- **Never** mix concentrates together undiluted. One product at a time; wait until dispersed before the next.
- Incompatible or unknown combo: say so and recommend a jar test / label compatibility section — do not invent “safe to mix.”
- Single-product photo: still confirm DB + print a one-line mix order (water → product → adjuvant if any → top off).
- **Granular broadcast / pond toss:** mix order is **N/A** — one line “granular broadcast, no tank mix.” Do not invent W-A-L-E-S for dry product.

### 3. Then continue normal workflow if they want a log
Transcribe rates/area if visible; offer or perform template + `pesticide_applications` import per Workflow below when they are logging the job (or clearly reporting an application).

## Authority and caution
- Christopher (admin) and Darryl: full write OK when they explicitly ask to import/log.
- Prefer **conservative** writes: transcribe first, state assumptions, leave blanks for operator/weather/lots/total gallons rather than inventing.
- Never invent EPA numbers, lot numbers, or total product used if not on the source.

## Target tables (schema `turfsheet`)
| Table | Role |
|-------|------|
| `chemical_products` | Product library (SERIAL id) |
| `spray_mix_templates` | Reusable tank mixes (`products` JSONB) |
| `pesticide_applications` | Compliance **header** (UUID id): date, area, weather, operator, equipment, notes |
| `pesticide_application_products` | Mix lines (UUID id, FK `application_id`): product_name, rates, EPA/AI, amount_per_tank |

## Credentials and REST
- Env: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` in `~/.hermes/.env`
- Headers required:
  - `apikey` + `Authorization: Bearer <service_key>`
  - `Accept-Profile: turfsheet`
  - `Content-Profile: turfsheet`
  - `Prefer: return=representation` on writes
- Path: `{SUPABASE_URL}/rest/v1/<table>`

See `references/supabase-rest-spray-import.md` for working request patterns and PGRST pitfalls.
See `references/tank-mix-shared-fields.md` for sibling cascade (app + agent).

## Workflow
1. **Transcribe** the source (vision on photo). Capture target area, tank basis (e.g. 50 gal), each product + amount + unit.
2. **Lookup products** — `GET chemical_products?select=id,name,type,...` (**required on every spray photo** — see Spray photo checklist).
3. **Upsert library** — add missing products one-at-a-time with shared key sets; mark notes “Brand/EPA TBD from label” when unknown. Match near-names and **spoken aliases** (see Product name aliases below and `references/product-name-aliases.md`). Prefer existing catalog rows over duplicates. If you cannot add, **ask** for the product to be included.
3b. **Print mix order** — numbered tank-add sequence for every product in the photo/mix (see Spray photo checklist §2). Do this even when not importing a full application yet.
4. **Save template** if the mix is reusable — `spray_mix_templates`:
   - `name`, `description`, `tank_size_gal`, `area_sqft` (optional)
   - `products` JSONB items: `{productId, rate, rateUnit, productName?, amount?}`
   - App calculator expects at least `productId`, `rate`, `rateUnit`
   - Skip templates for one-off granular pond tosses unless the user wants a recipe saved
5. **Log application** when it was actually applied:
   - Date from context (course local America/Boise / stated “this morning”)
   - **`application_time` (Christopher rule 2026-07-29):** For verbal/Discord reports that state an application was made (“spread…”, “sprayed…”, “made an application of…”, “applied…”), set `application_time` to the **message arrival time in America/Boise** (`HH:MM`, 24h or as stored historically) unless the user gives a different clock time. Do **not** leave time blank on that pattern. Prefer the inbound message timestamp; if unavailable, use insert time in Boise. Note in `notes` when time is report-time vs field-stated.
   - **Later field-clock correction (2026-09-03):** If they then say “it was at 7am this morning” (or any field clock), PATCH the **header** `application_time` to that time (`07:00`). Also **re-fetch Open-Meteo Banbury hourly** for that date/hour and PATCH header weather (`temperature`, `wind_speed`, `wind_direction`, `humidity`, `weather_conditions`) — do not leave report-time weather on a field-time row. Note both clocks in `notes`.
   - **Header + lines (live 2026-09):** POST one `pesticide_applications` header (ops/weather live here). Then POST **one `pesticide_application_products` row per product** with `application_id` + `line_number`. Do **not** select/insert `product_name` on the header (`42703`).
   - **“Same mix as yesterday” / “same mix as others this week” (verbal):** GET latest matching FWYS+APP (or stated area) from the window; copy **every** mix line unless the user explicitly dropped a product. Partial restatement (“75 lb iron and 100 lb the other”) confirms amounts, not a two-product mix — 2026-09-01 still included Rely III 32 oz from 2026-08-31.
   - Iron 75 lb + KNO3 100 lb / 300 gal FWYS+APP (Aug 31–Sep 4 window) = Extreme Green 20 + Multi-K GG + Rely III 32 oz.
   - **Partial tank + remaining holes (2026-09-03):** “Sprayed fairway 10, 6 … same mix … about 110 gallons” → **new header** (`area_applied` = `Fairways 10, 6`, distinct from the 8/31–9/1 rows). Keep `amount_per_tank` / `application_rate` as the 300 gal recipe. Set `area_size` to gallons used (`~110 gal of 300 gal mix`). Scale `total_amount_used` as gallons/300 of each line (110/300 → ~36.7 lbs Multi-K, ~27.5 lbs Extreme Green 20, ~11.7 oz Rely III) and say **about / not metered**. Header example `abd5f6d0-e854-4895-8f8b-74ef87f4e9cb`.
   - Ops (operator, weather, equipment, time, WPS, license) live on the **header**. Product-specific rates live on **line** rows.
   - **Supervisor is always Darryl** (`supervisor_name=Darryl`, staff id 1) on every header insert. Leave `supervisor_license` null until staff.applicator_license is populated.
   - `method`: `spray` for tank mixes; **`granular`** for bag/hand granular (e.g. Cutrine Plus Granular). Do not force `spray` on dry product.
   - **Two dry products same pond/job:** one header + one line per product, both `method=granular`, spoken totals on each line. Skip a spray_mix template unless they ask to save a recipe.
   - **Label EPA later:** PATCH `chemical_products.epa_registration` + manufacturer from **EPA Reg. No.**, then PATCH recent **lines** of that product still on the old number. Do not store **EPA Est. No.** or unlabeled bag print as lot. A trademark footer does not identify the product — use EPA Reg. No. + panel product name.
   - Tank mixes: `amount_per_tank` + `application_rate` from notebook (product-specific)
   - Granular verbal jobs: put **total product in `total_amount_used`** (e.g. `"17 lbs"`); set `application_rate` / `rate_unit` from catalog defaults when the user did not give a per-acre rate (note that in `notes` — do not invent acreage)
   - Copy EPA/AI/manufacturer/WPS text from `chemical_products` when present
   - Put full tank recipe or spoken source phrasing in `notes`; list missing fields (operator, weather, equipment, lots)
6. **When user later supplies operator / weather / equipment / field time**: PATCH the **header** UUID (ops live on header as of 2026-09). If the app still duplicates ops on lines, also PATCH mix sibling ids (same `application_date` + `area_applied`). Live Open-Meteo Banbury (43.671829, -116.367059): use **hourly at field time** when a clock is given, else current at report. Map operator name → `staff.id` (Christopher = 11). Single-product granular: PATCH that one UUID.
7. **Verify** with GET by date/id; confirm **every** product row has the same ops fields. Report ids and remaining blanks (EPA/lots).

## Product type enum
`FERTILIZER | HERBICIDE | FUNGICIDE | INSECTICIDE | PGR | ALGAECIDE | IRON_SUPPLEMENT | SURFACTANT | OTHER`

## Notebook patterns (Banbury)
- Header often target + tank basis: `CREEKS + POND 18` with `qty/50 gal`
- Columns: PRODUCT / RATE amounts in gal or oz per tank
- Generic “Sticker” = SURFACTANT adjuvant; brand TBD
- Tribune = diquat burn-down HERBICIDE (Syngenta); confirm EPA from jug when available
- Glyphosate = non-selective HERBICIDE; brand/EPA from jug
- `TEES (THU)` + qty/300 + `SPRAY @ 40 gal/A` + verbal “tees and approaches” → area `Tees + Approaches`, tank 300 gal, carrier 40 gal/A; leave `total_amount_used` blank until tanks known. FeSO4 → Extreme Green 20 unless they name another iron. Notebook “Tebuconazole” → add/upgrade **Quali-Pro Tebuconazole 3.6F** when the jug arrives — do not create a second generic row.
- Dry ferts (FeSO4, KNO3) before **F** flowables (Tebuconazole 3.6F) before Rely III; label beats W-A-L-E-S.

## Verbal granular / pond patterns (Banbury)
- Example: “spread 17 lbs of citrine along pond 10” → log **Cutrine Plus Granular**, `method=granular`, `total_amount_used=17 lbs`, `area_applied=Pond 10`, date = course-local today unless stated otherwise
- Example: “applied 6.3 lbs of Cutrine to Pond 8, west” → same product, `area_applied=Pond 8, West`, `total_amount_used=6.3 lbs`, `application_time` = message local America/Boise
- Example: “applied 9.5 lbs Mini Eagle Perfection to the PPG” → **Perfection Mini Eagle 25-0-15** (id 18), `method=granular`, `total_amount_used=9.5 lbs`, **`area_applied=Practice Putting Green`** (spell out — do not store `PPG`), `equipment_used=Lesco 80# SS walk-behind` when that unit is confirmed, catalog `application_rate` `2.0 lbs/1000sqft` as label context only. Fertilizer: EPA often null — do not invent.
- Prior rows: Pond 8 East 7.5 lbs (2026-07-28); Pond 10 17 lbs and Pond 8 West 6.3 lbs (2026-07-29) — all `method=granular`, often `equipment_used=By Hand`, catalog rate 60 lbs/acre as label context; Mini Eagle PPG 9.5 lbs 2026-09-02 header `a7336f9a-624a-4301-8ca9-f2e7309ac929`
- On insert always set: `worker_protection_exchange=true`, EPA/AI/manufacturer/WPS text from catalog, operator when reporter is staff (Christopher = **11**), weather from Open-Meteo Banbury as **strings**
- Leave blank only when truly unknown: lot, applicator license, area_size/acres
- Always state the name resolution in the reply (“citrine”/“Cutrine” → Cutrine Plus Granular id 1) so bad aliases can be corrected
- Known-good payload sketch: `references/cutrine-granular-verbal-insert.md`

## Product name aliases
| Spoken / notebook | Catalog name | Notes |
|-------------------|--------------|--------|
| citrine, cutrine, cutrine granular | **Cutrine Plus Granular** (id 1) | ALGAECIDE; EPA 67690-94 SePRO (copper ethanolamine); `method=granular` |
| Secor+, secor, seclear | **SeClear G** (id 25) | ALGAECIDE; EPA 67690-72 SePRO (copper sulfate); not Cutrine |
| 2,4-D, 2 4 d | 2,4-D Amine / 2,4-D Amine 4 | Prefer existing ids 2 or 12; do not duplicate |
| sticker | Sticker | SURFACTANT; brand TBD |
| mini eagle, mini eagle perfection | **Perfection Mini Eagle 25-0-15** (id 18) | FERTILIZER; no EPA typical; Lesco 80# SS walk-behind |
| tebuconazole, tebu 3.6, quali-pro tebu | **Quali-Pro Tebuconazole 3.6F** (id 26) | FUNGICIDE Group 3 F; EPA 66222-117; 38.7% / 3.6 lb/gal; specimen REI 12h; do not invent EPA before the jug |

Full list: `references/product-name-aliases.md` — extend when new speech/spellings appear.

## Response shape (after import)
- Transcription table
- What was written (product ids, template id, application UUIDs)
- Explicit **still blank** list
- Offer to patch when operator / tanks / lots arrive

## Pitfalls
1. **PGRST102 “All object keys must match”** — bulk POST arrays require identical keys on every object. Insert products/apps **one row at a time** or normalize keys (including nulls) before bulk.
2. **Do not bulk-insert sparse dicts** — missing keys ≠ null keys for PostgREST.
3. **Schema profile headers** — without `Accept-Profile` / `Content-Profile: turfsheet`, requests hit the wrong schema.
4. **Multi-product mixes** — products are **`pesticide_application_products` lines**, not `product_name` on the header. Never collapse a tank mix into one line without listing co-products in header `notes` (prefer one line each).
5. **Shared ops fields on every mix row** — operator/weather/equipment/time must be copied to **all** product rows. Bug seen 2026-07-29: only Glyphosate got operator+weather; 2,4-D/Tribune/Sticker stayed null so the log looked empty depending which row you opened.
6. **Template vs log** — template = recipe for reuse; application rows = that day’s compliance record. Do both when user says they sprayed it this morning.
7. **Ops look missing in the log** — usually only one of N mix rows got operator/weather. PATCH all siblings (same date + area_applied). App cascade lives in `pesticideMix.ts` / `PesticidePage` (deploy may lag); agent REST must still fan out. See `references/tank-mix-shared-fields.md`.
8. **Rate units** — notebook tank mixes are often `gal/50gal` or `oz/50gal`, not `oz/1000sqft`. Store what was written; do not silently convert without area/carrier data.
9. **2,4-D / Cutrine matching** — prefer existing catalog entries over duplicates. “Citrine” is almost always Cutrine Plus Granular, not a new product.
10. **Area label collisions** — sibling match is date+area only (no mix_group_id). Distinct sprays same day need distinct `area_applied` labels.
15. **Granular vs spray method** — dry pond algaecide and bag fertilizer-as-pesticide log rows use `method=granular` (live value seen on Cutrine). Do not invent `total_amount_used` from catalog rate alone when the user gave total lbs.
16. **Catalog rate ≠ job rate** — default_rate 60 lbs/acre on Cutrine is label guidance; verbal “17 lbs along Pond 10” / “6.3 lbs Pond 8 west” is a total, not proof of acres treated. Store total used; keep catalog rate only as secondary/label context and say so.
17. **`worker_protection_exchange` is NOT NULL** — live DB rejects null (`23502`). Set `true` on verbal/admin field reports when logging compliance rows (same as Pond 10/8 West Cutrine 2026-07-29). Leave lot/license null if unknown.
18. **Copy catalog fields onto granular app rows** — on insert, populate from `chemical_products`: `epa_registration_number`, `active_ingredient`, `manufacturer`, `worker_protection_requirements` (from product `warnings` when present), `rei_hours` (0 is valid). Do not leave AI/EPA null when the library already has them.
19. **Weather/ops types match prior rows** — `temperature`, `wind_speed`, `humidity` are stored as **strings** (e.g. `"80"`, `"7"`, `"39"`); `wind_direction` as compass text (`NW`), not degrees. Open-Meteo numbers must be stringified before POST.
20. **`application_rate` text shape** — successful Cutrine rows use `application_rate` like `"60 lbs/acre"` with `rate_unit` `"lbs/acre"` (not bare `"60"` alone). Mirror the latest same-product row when unsure.
21. **Area labels for pond sides** — use distinct `area_applied` strings: `Pond 8, East` vs `Pond 8, West` (comma + side). Same-day sibling matching is date+area only.
23. **Spell out PPG** — Christopher: `area_applied` is **Practice Putting Green**, not `PPG`. PATCH if you abbreviated on insert.
24. **Partial gallons vs full tank** — spoken “about 110 gallons” is carrier used, not a new recipe. Do not rewrite `amount_per_tank`. Scale totals; leave lots/EPA blank; assume Multi Pro 5800-G only if prior FWYS+APP rows used it and say confirm.
22. **REST via env-loaded Python** — preferred agent pattern: short throwaway script that reads `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` from `~/.hermes/.env`, sets Accept/Content-Profile `turfsheet`, one-row POST, print representation; delete script after. On HTTP 400, print response body (`23502` / PGRST). See `references/supabase-rest-spray-import.md` and `references/cutrine-granular-verbal-insert.md`.
11. **`updated_at` may not bump** on PATCH — verify by re-GET of field values, not timestamps alone.
12. **Print Log “0 Applications” with rows in DB** — Print uses in-memory `filteredApplications`, not a fresh query. Empty sheet ≠ empty database. Prove with service **and** anon REST (`Accept-Profile: turfsheet`). See `references/application-log-accuracy.md`.
13. **OpenAPI without profile** — default `/rest/v1/` may omit turfsheet tables; not proof the table is missing.
14. **REI 0 vs null** — product library often has `rei_hours: 0`; UI/print should use `!= null` so zero hours display.
25. **EPA Reg vs Est vs lot** — store Reg. No. on catalog/lines. Est. No. is plant, not registration. Unlabeled numeric print on a bag is not `epa_lot_number`.
26. **SePRO pond bags** — Cutrine Plus Granular is 67690-94 (ethanolamine); SeClear G is 67690-72 (sulfate). Spoken “Secor+” → SeClear G. Do not merge them because both bags mention Cutrine or SePRO.

## Verify log accuracy (screenshot / “prove it”)

1. Count rows with service key + turfsheet profile.
2. Same GET with **anon** (live bundle JWT or Vite anon) — must match for the SPA.
3. Tank mixes: shared ops keys identical across siblings; rates match notebook; map `operator_id` → staff name.
4. Separate **data gaps** (EPA, lots, license, bad equipment text) from **plumbing** (anon 0 rows).
5. UI-only bugs: ship print guards via `turfsheet-release`; hard-refresh for new `index-*.js`.

## Print Log + Download PDF (app UI)

Application Log header actions (filtered records):
- **Print Log** — popup HTML → browser print (Save as PDF still available there).
- **Download PDF** — native client PDF (`jspdf` + `jspdf-autotable`).

Shared column/row source: `turfsheet-app/src/lib/pesticideLogExport.ts` (`PESTICIDE_LOG_COLUMNS`, `applicationToLogRow`, `buildPesticideLogPrintHtml`, `downloadPesticideLogPdf`). Extend that module when adding fields — do not fork column lists in `PesticidePage.tsx`.

Details + pitfalls: `references/pesticide-log-print-pdf.md`.

## Related
- `chemical-application-calculator` — amount math before/without DB
- `golf-application-fieldwork` — Multi Pro field execution
- `turfsheet-release` — PR/merge/Hetzner when an app fix must go live
- `references/supabase-rest-spray-import.md` — REST snippets and key lists
- `references/tank-mix-shared-fields.md` — sibling cascade rules (app + agent)
- `references/application-log-accuracy.md` — empty print vs DB proof recipe
- `references/pesticide-log-print-pdf.md` — Print + Download PDF UI, shared export module, filenames
- `references/product-name-aliases.md` — spoken/notebook → chemical_products names
- `references/cutrine-granular-verbal-insert.md` — known-good Cutrine Plus Granular verbal/pond insert fields
- `references/supabase-rest-spray-import.md` — header vs `pesticide_application_products` key sets (updated 2026-09-01)
