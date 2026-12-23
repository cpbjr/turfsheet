---
name: turfsheet-spray-records
description: Import Banbury spray mixes and pesticide applications into TurfSheet from notebook photos, labels, or verbal reports — chemical_products, spray_mix_templates, pesticide_applications via Supabase REST.
version: 1.5.6
author: Old Tom Morris
license: MIT
metadata:
  hermes:
    tags: [golf-operations, turfsheet, pesticide, spray, granular, supabase, compliance]
    related_skills: [chemical-application-calculator, golf-application-fieldwork, turfsheet-release, turf-granular-spreader-application]
---

> **Source of truth is the turfsheet repo. Changes go through the repo, not `skill_manage`.**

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
- Match against the lookup's `library` rows (Workflow step 2). Do not GET `chemical_products` or probe its schema during a lookup: the script already selects the real columns. For writes and patches, the library's EPA column is **`epa_registration`**. `epa_registration_number` is the **line** table's column, and `epa_reg_number` exists on neither: asking the library for either of those returns `42703` and looks like a missing table.
- Resolve aliases (`references/product-name-aliases.md`); prefer existing rows over duplicates.
- **In DB:** state match (id + catalog name) for each product.
- **Not in DB:**
  - **Any staff member with access may add it.** Access means the sender's Telegram id matches a row in `staff.telegram_id`. Today that is Casey (13), Heath (6) and Christopher (11). Insert the row with what the label shows; mark notes `Brand/EPA TBD from label` only for fields you cannot read. Never invent EPA numbers.
  - **Label unreadable:** ask for a clearer photo rather than guessing a name or an EPA number.
  - **Sender has no staff match:** they write nothing, library row included. Ask Christopher to add their Telegram ID to their staff record.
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
- **A spray record is only for the person who sprayed it.** A crew member logs their own. Christopher (admin, staff id 11) and the superintendent may log anyone's. See Whose spray it is.
- **Any staff member with a Telegram ID on their staff record may add a product to the library.** A sender with no staff match writes nothing.
- **A spray record is never written without a confirm** (v1.4.0). See Confirm before you save, next.
- Prefer **conservative** writes: transcribe first, state assumptions, leave blanks for weather/lots/total gallons rather than inventing. The operator is never a blank: it is the sender.
- Never invent EPA numbers, lot numbers, or total product used if not on the source.

## Confirm before you save (v1.4.0)

Transcribe, match products and do the math exactly as this skill says. Then send a card and wait. Nothing goes into the spray log until the applicator says yes.

**Library rows and `spray_mix_templates` are not spray records.** They are written without a confirm. A library row needs a staff match, and a template is a recipe, so it follows the library rule.

### The confirm card
One card per draft. It lists the date and time, the area, the method, every product with its amount, rate and REI, and the operator (the sender, or the applicator an admin or the superintendent names). It names every field left blank. It ends with exactly:

```
Reply YES to save, or tell me what to fix.
```

Example:

```
Spray record, Fri Dec 19, 7:30 AM
Area: Greens 1-18 · Method: spray
Operator: Casey

1. Heritage — 2 oz/1000, 4 h REI
2. Primo — 0.5 oz/1000, 0 h REI

Blank: total used, lots, applicator license
Reply YES to save, or tell me what to fix.
```

### The pending file
Write the draft to `~/.hermes/course-docs/pending-sprays/<chat_id>-<message_id>.json` before sending the card — and when the inbound message id is not in context, use `<chat_id>-<ISO timestamp>.json`. Recovery is by the newest file for that sender, so the name only has to sort by time. The conversation resets daily at 4 AM and after 24 idle hours. The file does not. Delete it once the record saves. When a "yes" arrives with no card in context, read the newest pending file for that sender and confirm against that.

### Whose spray it is (2026-12-18)

Nobody records someone else's spray, except the admin or the superintendent.

- **Your own spray.** A crew member's card always has them as the operator. `operator_id` is the sender's own staff id, and `confirmed_by_staff_id` is the same id.
- **Someone else's spray, sent by a crew member.** Do not draft it. Reply that only the person who sprayed it, the superintendent, or Christopher can log it.
- **Admin:** Christopher, staff id 11.
- **Superintendent:** the staff row whose `role` is exactly `Superintendent`. Today that is Darryl, id 1. Assistant superintendents are not the superintendent: Andy (3, role `Assistant Superintendent`) and Heath (6, role spelled `Assistant Superintendant`).
- **Resolve it from the lookup's `staff` rows** (Workflow step 2): the row whose `role` is exactly `Superintendent`. Do not GET `staff`. Widening later means matching more role strings, for example `Superintendent`, `Assistant Superintendent` and `Assistant Superintendant`. Heath's role is misspelled in the staff table, so a widened match has to name both spellings or his record gets fixed first: one spelling alone silently leaves him out.
- **Admin or superintendent relaying:** `operator_id` is the applicator they name, and `confirmed_by_staff_id` is the admin or superintendent who said yes. The card names both.
- **The named applicator:** look the name up in `staff`. If it matches nobody, or more than one person, ask which one. Never guess, and never save on a guess.

### Who can say yes (D3)
- A yes counts only from the person who sent the draft, matched to `staff.telegram_id`. An admin or superintendent relaying is the sender of that card, so their yes is the one that counts.
- A yes from anyone else in a group is ignored. Do not save. Do not argue about it in the thread.
- No staff row for the sender's Telegram id: no draft and no save. Tell them to ask Christopher to add their Telegram ID to their staff record.

### On yes
1. Upload the photo or voice file to `spray-sources/<yyyy>/<mm>/<uuid>.<ext>` with the service key. Skip the upload when the source was text with no file, and leave `source_media_path` null.
2. Call `turfsheet.log_tom_application` **once** with the header and the lines. The exact payload is in `references/supabase-rest-spray-import.md`. Never POST the tables directly for a new record.
3. Reply with the saved record id.
4. On an error, reply with the database message **word for word** and save nothing. Do not retry with the refused fields quietly dropped.

### On a correction
Apply it and send a fresh card. Only the newest card can be confirmed, and a yes after a correction confirms the corrected draft.

### REI
If the library has no REI for a product, ask for it or ask for a label photo. Never send a null REI. `0` is a real answer meaning the label sets no restriction, and it saves.

### Worker protection exchange (D8, Q2)
Always send `worker_protection_exchange: false`. Banbury staff spray only their own course, so no exchange under IDAPA 02.03.03.101.01(o) applies, and the record must not claim one. Do not ask about it on the card. This is a Banbury rule: a course that hires an applicator needs it revisited deliberately, not flipped by accident.

### Crew sprays
A crew member who sprays a job sends it, gets the card, and confirms it themselves. That yes is what authorises the write, and the card is always them as operator. They cannot log a spray someone else did. They can add a product to the library when the label is not in it.

## Target tables (schema `turfsheet`)
| Table | Role |
|-------|------|
| `chemical_products` | Product library (SERIAL id) |
| `spray_mix_templates` | Reusable tank mixes (`products` JSONB) |
| `pesticide_applications` | Compliance **header** (UUID id): date, area, weather, operator, equipment, notes |
| `pesticide_application_products` | Mix lines (UUID id, FK `application_id`): product_name, rates, EPA/AI, amount_per_tank |
| `turfsheet.log_tom_application(p_header, p_lines)` | **The only write path for a new spray record.** One call, one transaction |

## Credentials and REST
- Env: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` in `~/.hermes/.env`
- Headers required:
  - `apikey` + `Authorization: Bearer <service_key>`
  - `Accept-Profile: turfsheet`
  - `Content-Profile: turfsheet`
  - `Prefer: return=representation` on writes
- Path: `{SUPABASE_URL}/rest/v1/<table>`

If REST is refusing on auth, say so plainly and keep going with the transcription and mix order — never dress a blocked lookup up as an empty library or a missing table. Diagnosis and the swap decision: `references/supabase-rest-spray-import.md` → Credential failures.

See `references/supabase-rest-spray-import.md` for working request patterns and PGRST pitfalls.
See `references/tank-mix-shared-fields.md` for sibling cascade (app + agent).

## Workflow
1. **Transcribe** the source (one `vision_analyze` on the full photo; crops only as the Illegible product name note says). Capture target area, tank basis (e.g. 50 gal), each product + amount + unit. **Cross-check the numbers before they go any further:** `tank gal ÷ carrier gal/A` = acres covered, and `rate/A × acres` should land on the qty-per-tank figure (300 gal ÷ 40 gal/A = 7.5 A; 1.2 gal/A × 7.5 = 9 gal, written as 10 — consistent). Figures that agree with each other were read right; a mismatch means a misread digit, so re-read the page before asking the user anything. If the re-read still leaves the figure mismatched or unclear, ask with both readings named.
2. **Lookup, one call.** Run `python3 ~/.hermes/skills/golf-operations/turfsheet-spray-records/scripts/spray_lookup.py --brief` once per turn, from `execute_code` with `subprocess`, and print its stdout whole. Never slice or truncate it. On a photo turn, send it in the same response as the full-photo `vision_analyze`: it does not need the page. If you crop and the lookup has not run yet, run it in the crop `execute_code`.
   - Use the output for product matching (`library`, by `name` and `notes`), the sender's staff match and the superintendent (`staff`), templates (`templates`) and current weather (`weather`). A photo that carries the full mix needs no prior records.
   - A verbal "same mix as yesterday / as others this week" adds `--area "<area>" --last` to this same call. `last_application` is the latest record on that area, with its lines (step 5).
   - Equipment comes from Equipment defaults, not from the lookup.
   - This is the only read in the turn. No `read_file` or `cat` of `~/.hermes/.env`, no direct Supabase GET, no schema probe. Direct REST is only for the write (step 5), patches (step 6) and the verify GET (step 7).
   - If the script exits non-zero, report its stderr line as the blocker (Credentials and REST) and keep going with the transcription and mix order.
   - The brief leaves out the label `warnings` text. On the yes turn, run the script once without `--brief` (with `--no-weather`) for the fields the write copies.
   - Add `--no-weather` when the job is not being logged now. A field-clock correction still fetches Open-Meteo hourly for that hour, as step 5 says.
   - **Photo turn budget:** skill load, then the photo read and the lookup together, then at most one crop sheet and one read of it, then the pending file, then the card. That is 4 to 6 model calls. A turn that needs more has read outside this step.
3. **Upsert library** — add missing products one-at-a-time with shared key sets; mark notes “Brand/EPA TBD from label” when unknown. Match near-names and **spoken aliases** (see Product name aliases below and `references/product-name-aliases.md`). Prefer existing catalog rows over duplicates. Any staff member with a Telegram ID on their record can add a row; a sender with no staff match cannot, so ask them to have Christopher attach their Telegram ID.
3b. **Print mix order** — numbered tank-add sequence for every product in the photo/mix (see Spray photo checklist §2). Do this even when not importing a full application yet.
4. **Save template** if the mix is reusable — `spray_mix_templates`:
   - `name`, `description`, `tank_size_gal` (the tank the amounts are written for), `gallons_per_acre` (gallons of carrier per acre), `area_sqft` and `carrier_rate` left NULL
   - `products` JSONB items, new shape since 2026-12-23: `{productId, amount, unit, basis}`, where `unit` is `lbs`/`oz`/`gal`/`qt`/`pt`/`fl oz` and `basis` is `per_tank`/`per_acre`/`per_1000sqft`
   - A recipe is written per tank. `per_tank` goes in every tank of that size, `per_acre` goes on every acre the tank covers, `per_1000sqft` on every 1,000 sq ft it covers.
   - The old `{productId, rate, rateUnit}` shape cannot be read (it does not say per tank or per acre). The calculator refuses it with a visible error and never reads it as 0. Rewrite a row in the new shape when you touch it.
   - Skip templates for one-off granular pond tosses unless the user wants a recipe saved
5. **Log application when it was actually applied** — and only after the confirm card comes back with a yes:
   - Date from context (course local America/Boise / stated “this morning”)
   - **`application_time` (Christopher rule 2026-07-29):** For verbal/Discord reports that state an application was made (“spread…”, “sprayed…”, “made an application of…”, “applied…”), set `application_time` to the **message arrival time in America/Boise** (`HH:MM`, 24h or as stored historically) unless the user gives a different clock time. Do **not** leave time blank on that pattern. Prefer the inbound message timestamp; if unavailable, use insert time in Boise. Note in `notes` when time is report-time vs field-stated.
   - **Later field-clock correction (2026-09-03):** If they then say “it was at 7am this morning” (or any field clock), PATCH the **header** `application_time` to that time (`07:00`). Also **re-fetch Open-Meteo Banbury hourly** for that date/hour and PATCH header weather (`temperature`, `wind_speed`, `wind_direction`, `humidity`, `weather_conditions`) — do not leave report-time weather on a field-time row. Note both clocks in `notes`.
   - **One call writes the record (v1.4.0):** `POST {SUPABASE_URL}/rest/v1/rpc/log_tom_application` with `Content-Profile: turfsheet` and body `{"p_header": {...}, "p_lines": [...]}`. The function writes the header and every line in one transaction, so a refusal leaves nothing behind, and the 2-year retention rule cannot lock in a half-record. `line_number` is the array position, so send the lines in label order. Do **not** POST `pesticide_applications` or `pesticide_application_products` directly for a new record. Key sets: `references/supabase-rest-spray-import.md`.
   - The function requires `entry_source` (`tom_photo` / `tom_voice` / `tom_text`), `confirmed_by_staff_id` and `confirmed_at`, and it refuses an empty line list, a null REI, and a blank product name. Do **not** select/insert `product_name` on the header (`42703`).
   - **Optional since 2026-12-23:** header keys `holes`, `surfaces`, `acres`, `gallons_mixed`, `gallons_sprayed`, `tank_count`, and line keys `product_id`, `total_used`, `total_used_unit`. Send what the job gives you. An absent key stores NULL, so a payload with only the older keys still saves exactly as before. `leftover` is never sent: it is `gallons_mixed - gallons_sprayed`.
   - **“Same mix as yesterday” / “same mix as others this week” (verbal):** use `last_application` from the lookup run with `--area "<stated area>" --last` (step 2), not a direct GET. If it is null or plainly not the job they mean, ask which day's mix. Copy **every** mix line unless the user explicitly dropped a product. Partial restatement (“75 lb iron and 100 lb the other”) confirms amounts, not a two-product mix — 2026-09-01 still included Rely III 32 oz from 2026-08-31.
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
   - Put full tank recipe or spoken source phrasing in `notes`; list missing fields (weather, lots). The operator is never listed as missing: it is the sender. Equipment is never missing: it comes from Equipment defaults.
6. **When user later supplies operator / weather / equipment / field time**: PATCH the **header** UUID (ops live on the header as of 2026-09). This is for records that already exist; a new record is never created by POSTing the tables. Records created **before** the 2026-08-10 header/lines split are one row per product, so for those also PATCH the mix sibling ids (same `application_date` + `area_applied`). A record with product lines needs the header only. Live Open-Meteo Banbury (43.671829, -116.367059): use **hourly at field time** when a clock is given, else current at report. Map operator name → `staff.id` (Christopher = 11). Single-product granular: PATCH that one UUID.
7. **Verify** with GET by id: the header, every line in `line_number` order, and the provenance fields (`entry_source`, `confirmed_by_staff_id`, `confirmed_at`, `source_media_path`). Ops live on the header now, so check them there rather than on each line; pre-2026-08-10 rows are the exception. Report ids and remaining blanks (EPA/lots).

## Product type enum
`FERTILIZER | HERBICIDE | FUNGICIDE | INSECTICIDE | PGR | ALGAECIDE | IRON_SUPPLEMENT | SURFACTANT | OTHER`

## Notebook patterns (Banbury)
- Header often target + tank basis: `CREEKS + POND 18` with `qty/50 gal`
- Columns: PRODUCT / RATE amounts in gal or oz per tank
- Generic “Sticker” = SURFACTANT adjuvant; brand TBD
- Tribune = diquat burn-down HERBICIDE (Syngenta); confirm EPA from jug when available
- Glyphosate = non-selective HERBICIDE; brand/EPA from jug
- `TEES (THU)` + qty/300 + `SPRAY @ 40 gal/A` + verbal “tees and approaches” → area `Tees + Approaches`, tank 300 gal, carrier 40 gal/A; leave `total_amount_used` blank until tanks known. FeSO4 → Extreme Green 20 unless they name another iron. Notebook “Tebuconazole” → add/upgrade **Quali-Pro Tebuconazole 3.6F** when the jug arrives — do not create a second generic row.
- Dry ferts (urea, FeSO4, KNO3, Rapture) before flowables and liquid phosphites (DuraPhite 12) before Rely III; label beats W-A-L-E-S. A `FUNGS`-headed page carrying urea/Rapture/Rely III is the FWYS+APP disease/feed family — drys go in first, Rely III last.
- **Illegible product name:** read the full photo once first. Crop only the words still unreadable after that look — `PIL` crop, greyscale, `resize(..., Image.LANCZOS)` at 5–6× — and paste every crop into one stacked image in a single `execute_code`. Read that one image with one `vision_analyze`. If a word is still not certain, ask them to name it. Never put a guessed name on a card, in `p_lines`, or in a library row: a wrong name is a wrong compliance record.
- **Search the library by the readable fragment before you ask.** Search the lookup's `library` rows, `name` and `notes`, case-insensitive. Do not GET `chemical_products` for this. A short piece such as `dura`, `rapt` or `phite` matches the row even when several letters are lost to handwriting. The library `notes` frequently record prior misreads of the same word, which is what settles which row the page means. Ask only when the fragment matches nothing plausible or several rows equally well.
- **Ambiguous row unit (gal vs qt): settle it against the column header, not by eye.** Crop the row's unit and the `QTY/300 gal` header unit into ONE stacked image and read them side by side (`PIL` crop, greyscale, `resize(..., Image.LANCZOS)` at 6–7×). The notebook `gal` glyph has a descending loop and a tall `l` that reads as `qt` at normal zoom, and the two differ 4× on a compliance record. Matching glyphs plus rate math that lands = use the header's unit; if either check fails, ask.
- **A cell that stays unreadable after one crop is asked, not guessed.** Any value — quantity, tank size, carrier rate, area, date — not just product names. If the stacked-crop read leaves two plausible readings, or the number fails the step 1 rate math (rate/A x acres != qty per tank), ask the operator which it is and name both readings ("5.0 or 50?"). Never settle a doubtful digit by the usual rate, by earlier rows, or by continuity. One re-read after a crop; after that, ask.
- **A job-class word above the table is not an area.** A header like `FUNGS` (or `INSECTS`, `FERT`, `PGR`) says what the mix is *for*, not where it went. Never store it in `area_applied` — area comes from the page header, the sender, or stays blank while you ask.
- **Page edges are not part of the mix.** A notebook photo usually catches the row above (page rolled over at the top) and the facing page's margin. A cut-off row repeating the last product, or marginal notes on the adjoining page (e.g. a different product/fungicide note), is not an extra line. Count only the rows under this page's `PRODUCT / RATE / QTY` headers, and say so when reporting.
- **`SPRAY @ 40 gal/A` + a `QTY/300 gal` column** is a 300 gal tank at 40 gal/A carrier = 7.5 acres per tank. The qty column is per **full tank**, so it feeds `amount_per_tank`; `total_amount_used` stays blank until tanks applied are known.

## Equipment defaults (Christopher 2026-12-18)

Set the header's `equipment_used` from this rule. Do not look it up in prior records and do not ask the operator, unless the message names a different unit. If it does, use the unit it names.

- Spray on a pond or creek area (the area names a pond or a creek): `Toro Pond Sprayer (Workman 4200)`
- Spray on greens (an area of greens only, including the Practice Putting Green): `Greens Sprayer`
- Any other turf spray: `Toro Multi Pro 5800-G`
- Granular on turf, such as the Practice Putting Green: `Lesco 80# SS walk-behind`
- Granular pond toss: `By Hand`

The operator stays the sender's own staff row (Whose spray it is).

## Verbal granular / pond patterns (Banbury)
- Example: “spread 17 lbs of citrine along pond 10” → log **Cutrine Plus Granular**, `method=granular`, `total_amount_used=17 lbs`, `area_applied=Pond 10`, date = course-local today unless stated otherwise
- Example: “applied 6.3 lbs of Cutrine to Pond 8, west” → same product, `area_applied=Pond 8, West`, `total_amount_used=6.3 lbs`, `application_time` = message local America/Boise
- Example: “applied 9.5 lbs Mini Eagle Perfection to the PPG” → **Perfection Mini Eagle 25-0-15** (id 18), `method=granular`, `total_amount_used=9.5 lbs`, **`area_applied=Practice Putting Green`** (spell out — do not store `PPG`), `equipment_used=Lesco 80# SS walk-behind` per Equipment defaults, catalog `application_rate` `2.0 lbs/1000sqft` as label context only. Fertilizer: EPA often null — do not invent.
- Prior rows: Pond 8 East 7.5 lbs (2026-07-28); Pond 10 17 lbs and Pond 8 West 6.3 lbs (2026-07-29) — all `method=granular`, often `equipment_used=By Hand`, catalog rate 60 lbs/acre as label context; Mini Eagle PPG 9.5 lbs 2026-09-02 header `a7336f9a-624a-4301-8ca9-f2e7309ac929`
- On insert always set: `worker_protection_exchange=false` (v1.4.0, Q2), EPA/AI/manufacturer/WPS text from catalog, operator when reporter is staff (Christopher = **11**), weather from Open-Meteo Banbury as **strings**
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

The reply goes to the applicator and carries only the transcription, the library match, the mix order, the missing fields and the confirm card, or after a yes, what was written. Do not compare the mix with earlier sprays, note rate changes or comment on past applications, even when copying a "same mix" from `last_application`: that analysis is for the superintendent or whoever set the mix.

- Transcription table
- What was written (product ids, template id, application UUIDs)
- Explicit **still blank** list
- Offer to patch when weather / tanks / lots arrive

## Pitfalls
1. **PGRST102 “All object keys must match”** — bulk POST arrays require identical keys on every object. Insert library products **one row at a time** or normalize keys (including nulls) before bulk. A spray record is one `log_tom_application` call, not a bulk table insert.
2. **Do not bulk-insert sparse dicts** — missing keys ≠ null keys for PostgREST.
3. **Schema profile headers** — without `Accept-Profile` / `Content-Profile: turfsheet`, requests hit the wrong schema.
4. **Multi-product mixes** — products are **`pesticide_application_products` lines**, not `product_name` on the header. Never collapse a tank mix into one line without listing co-products in header `notes` (prefer one line each).
5. **Shared ops fields on every mix row** — true of records created before the 2026-08-10 split: operator/weather/equipment/time had to be copied to **all** product rows. Bug seen 2026-07-29: only Glyphosate got operator+weather; 2,4-D/Tribune/Sticker stayed null so the log looked empty depending which row you opened. New records keep ops on the header, so write them once.
6. **Template vs log** — template = recipe for reuse; application rows = that day’s compliance record. Do both when user says they sprayed it this morning.
7. **Ops look missing in the log** — on a record created **before** the 2026-08-10 header/lines split, usually only one of N mix rows got operator/weather. PATCH all siblings (same date + area_applied). A record with product lines keeps ops once on the header, so PATCH that id. App cascade lives in `pesticideMix.ts` / `PesticidePage` (deploy may lag); agent REST must still fan out for the old rows. See `references/tank-mix-shared-fields.md`.
8. **Rate units** — notebook tank mixes are often `gal/50gal` or `oz/50gal`, not `oz/1000sqft`. Store what was written; do not silently convert without area/carrier data.
9. **2,4-D / Cutrine matching** — prefer existing catalog entries over duplicates. “Citrine” is almost always Cutrine Plus Granular, not a new product.
10. **Area label collisions** — sibling match is date+area only (no mix_group_id). Distinct sprays same day need distinct `area_applied` labels.
15. **Granular vs spray method** — dry pond algaecide and bag fertilizer-as-pesticide log rows use `method=granular` (live value seen on Cutrine). Do not invent `total_amount_used` from catalog rate alone when the user gave total lbs.
16. **Catalog rate ≠ job rate** — default_rate 60 lbs/acre on Cutrine is label guidance; verbal “17 lbs along Pond 10” / “6.3 lbs Pond 8 west” is a total, not proof of acres treated. Store total used; keep catalog rate only as secondary/label context and say so.
17. **`worker_protection_exchange` is always `false` (v1.4.0, Q2)** — the column is NOT NULL and defaults false. Banbury staff spray only their own course, so no worker protection exchange applies and the record must not claim one. Send `false` and never ask about it on the card. v1.3.5 sent `true` to get past `23502`, which made every printed record state an exchange that never happened: do not do that again. Leave lot/license null if unknown.
18. **Copy catalog fields onto granular app rows** — on insert, populate from `chemical_products`: `epa_registration_number`, `active_ingredient`, `manufacturer`, `worker_protection_requirements` (from product `warnings` when present), `rei_hours` (0 is valid). Do not leave AI/EPA null when the library already has them.
19. **Weather/ops types match prior rows** — `temperature`, `wind_speed`, `humidity` are stored as **strings** (e.g. `"80"`, `"7"`, `"39"`); `wind_direction` as compass text (`NW`), not degrees. Open-Meteo numbers must be stringified before POST.
20. **`application_rate` text shape** — successful Cutrine rows use `application_rate` like `"60 lbs/acre"` with `rate_unit` `"lbs/acre"` (not bare `"60"` alone). Mirror the latest same-product row when unsure.
21. **Area labels for pond sides** — use distinct `area_applied` strings: `Pond 8, East` vs `Pond 8, West` (comma + side). Same-day sibling matching is date+area only.
23. **Spell out PPG** — Christopher: `area_applied` is **Practice Putting Green**, not `PPG`. PATCH if you abbreviated on insert.
24. **Partial gallons vs full tank** — spoken “about 110 gallons” is carrier used, not a new recipe. Do not rewrite `amount_per_tank`. Scale totals; leave lots/EPA blank; equipment per Equipment defaults.
22. **REST via env-loaded Python, for writes, patches and the verify GET only** — reads go through `spray_lookup.py`. Preferred agent pattern: short throwaway script that loads `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` from `~/.hermes/.env` inside Python, the way `spray_lookup.py` does. Never open `.env` with `read_file` or `cat`: that failed twice on 2026-12-18 and cost a call each time. The script sets Accept/Content-Profile `turfsheet`, sends one request at a time (one library row, one template, or the single `log_tom_application` call), prints the response; delete script after. On HTTP 400, print response body (`23502` / PGRST / the function's own message). See `references/supabase-rest-spray-import.md` and `references/cutrine-granular-verbal-insert.md`.
11. **`updated_at` may not bump** on PATCH — verify by re-GET of field values, not timestamps alone.
12. **Print Log “0 Applications” with rows in DB** — Print uses in-memory `filteredApplications`, not a fresh query. Empty sheet ≠ empty database. Prove with service **and** anon REST (`Accept-Profile: turfsheet`). See `references/application-log-accuracy.md`.
13. **OpenAPI without profile** — default `/rest/v1/` may omit turfsheet tables; not proof the table is missing.
14. **REI 0 vs null** — product library often has `rei_hours: 0`; UI/print should use `!= null` so zero hours display.
25. **EPA Reg vs Est vs lot** — store Reg. No. on catalog/lines. Est. No. is plant, not registration. Unlabeled numeric print on a bag is not `epa_lot_number`.
26. **SePRO pond bags** — Cutrine Plus Granular is 67690-94 (ethanolamine); SeClear G is 67690-72 (sulfate). Spoken “Secor+” → SeClear G. Do not merge them because both bags mention Cutrine or SePRO.
27. **Do not POST the tables for a new spray record** — a direct `pesticide_applications` POST skips the confirm and the REI check, and a failure halfway through leaves a header the 2-year retention trigger will not let you delete. `log_tom_application` exists for exactly this. Direct table POSTs are for library rows and templates only.
28. **When the database refuses agent access, that is a setup problem, not an empty library** — read the error body, name the blocker and its fix, and keep delivering the field work (transcription, mix order). Never present a blocked lookup as "no products found" or "table missing", and never fall back to the read-only public values: `turfsheet` refuses them. See the reference's Credential failures section.
29. **A photo with no date and a vague area cannot become a card** — ask for the missing facts in one batch (date, which fairways/holes, any illegible product names) and hold the card until they land. The operator is the sender and is not a missing fact. Ask who applied only when the sender names someone else and the name does not match exactly one staff row. Do not draft with a guessed operator, and do not write a pending file for a draft that cannot be confirmed. Make it one-word answers: propose the area from the page header or the sender ("same `Fairways + Approaches`?"), and take the equipment from Equipment defaults — a proposal in the question, never an assumption in the draft.
30. **`pesticide_applications` has no `total_gallons` column** — carrier gallons used belong in `area_size` as text (e.g. `~110 gal of 300 gal mix`). Naming a column that does not exist in a `select=` or PATCH returns a bare `HTTP 400 Bad Request` with an empty body, so it reads like a broken table. Probe `GET pesticide_applications?select=*&limit=1` and take the real key list before writing one — the same habit that keeps `epa_reg_number` out of a library query.

## Verify log accuracy (screenshot / “prove it”)

1. Count rows with service key + turfsheet profile.
2. Same GET with **anon** (live bundle JWT or Vite anon) — must match for the SPA.
3. Tank mixes: on pre-split rows, shared ops keys identical across siblings; on a record with lines, ops on the header. Rates match notebook; map `operator_id` → staff name.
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
- `references/supabase-rest-spray-import.md` — `log_tom_application` payload key sets and the recipe shape (updated 2026-12-23)
