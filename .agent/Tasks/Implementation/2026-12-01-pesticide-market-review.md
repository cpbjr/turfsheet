# TurfSheet Pesticide Module — Market Review

**Date:** 2026-12-01
**Project:** Command Center project **14 — Improve TurfSheet** (active, owner Christopher, due 2026-12-31, next milestone "Integrate version 1 changes")
**Scope:** pesticide/chemical part only. Code read at commit `eae5051`.
**Method:** full read of the pesticide module plus desk research on 20 competing products and on federal, Idaho, CA, NY, FL, WA recordkeeping rules.
**Status:** review only. No code change proposed for approval yet. §8 Tier 1 is the candidate "version 1 changes" for the project milestone.

**Copies:** repo `.agent/Tasks/Implementation/2026-12-01-pesticide-market-review.md` · vault `Bob/WPA-Work/projects/03-turfsheet-spray/2026-12-01-pesticide-market-review.md`

---

## 1. Verdict

The compliance record is genuinely good for one Idaho golf course. It is narrow everywhere else.

Two things in this module beat the entire market, and neither is marketed. Four things block a sale to the second customer. The product also carries about a dozen fields that no rule requires and no buyer asked for, and they are making the form long enough to lose a spray tech.

The hard part is done. The sellable part is not.

---

## 2. What TurfSheet already does better than the market

### 2.1 Database-level immutability and audit trail

No competitor researched claims an immutable audit trail. TurfCaddie has an "activity trail." Playbooks cites "audit history." Nobody has what `20260812100300_pesticide_audit_and_retention.sql` does:

- `BEFORE DELETE` trigger that refuses deletion inside the retention window, raising `23514` against the app, a script, a direct query, or the service role.
- `AFTER UPDATE OR DELETE` trigger writing full `old_data`/`new_data` JSONB to `pesticide_application_audit`, read-only to the app, written by a `SECURITY DEFINER` function that bypasses RLS so no insert policy exists to abuse.

This is the answer to Idaho Code § 22-3420(9), the prohibited act of neglecting records or making false ones. It is also the single easiest thing to demo to a superintendent who has ever been inspected. Right now a buyer cannot see it at all. There is no audit view in the UI.

**Action:** surface it. An "Record history" panel on the detail modal showing who changed what and when. Then say it out loud in the pitch.

### 2.2 REI is computed correctly and then thrown away

`maxReiHours()` takes the longest REI across a tank mix, which is the correct safety answer and a real bug in any per-product UI. The research found that **no product in the market demonstrated REI signage or re-entry notification.** Not Playbooks, not GreenKeeper, not TurfCaddie.

TurfSheet already has the hours and the application time. It does nothing with them.

Missing, and all cheap:
- Re-entry clear time computed and shown on the record (`application_time + max REI`).
- A dashboard list of areas currently inside an REI.
- A printable posting sign per application: area, products, re-entry time.
- Mark the REI clock against the area so the crew board does not assign mowing into a closed area.

**This is the differentiator.** It is turf-specific, nobody has it, the data is already stored, and it is the thing a superintendent is actually afraid of — sending a kid out to mow a green four hours early.

---

## 3. The free-competitor problem

Syngenta GreenCast Turf App is **free** and already does: tank-mix plan from sprayer details, cloud-synced application records shared across a team and devices, full product labels including approved states and labelled pests, product search by pest, disease ID, and records exported as PDF to print, email or text.

That is a large fraction of what TurfSheet's pesticide tab does, at zero dollars, from a brand every super already buys chemicals from.

TurfSheet's answer cannot be "we also log sprays." The answer has to be the two items in §2 plus Idaho-specific statutory output. Anything else is a feature GreenCast gives away.

---

## 4. Missing: compliance (blocks the second customer)

### 4.1 No "person for whom the pesticide was applied" — IDAPA 02.03.03.101.01(a)

This is element (a), the first one. The app has no field for it.

At Banbury it is survivable: the course applies to its own property, and the printed header carries `course_settings.course_name` plus address, which reads as both (a) and (c).

It stops working the instant the buyer is a lawn-care or spray contractor applying for customers — which is the larger market and the one where SprayLog, Service Autopilot, RealGreen, Aspire and Turf Guru all live. Those products are all customer-keyed. TurfSheet is property-keyed with one property.

### 4.2 Retention is hardcoded to 2 years, and 2 may be wrong

`enforce_pesticide_retention()` and `isWithinRetention()` both hardcode 2 years.

- Current IDAPA 02.03.03.101.01 text says two (2) years.
- ISDA's own 2017 Applicator Training Manual and a University of Idaho Extension publication say **three (3)** for professional applicators.
- New York: not less than three years.
- Washington: **seven (7)** years.
- California: two, three for structural.

Which ISDA inspectors apply is unverified. Build to three to satisfy both readings, and make the window a `course_settings` column rather than a constant in a trigger. A hardcoded 2 is a Washington blocker on day one.

### 4.3 No restricted-use pesticide flag

Federal 7 CFR 110 RUP recordkeeping was **rescinded effective 2025-07-11** (90 FR 20083), so the old nine-element federal duty is gone. But IDAPA 02.03.03.101.02 still requires the professional applicator to give the person for whom an RUP was applied a copy of the record **within 30 days**.

With no RUP flag on `chemical_products`, the app cannot tell you which records trigger that duty, and cannot produce an RUP-only report.

Playbooks is the only product found that goes further: it cross-references EPA data and blocks or warns when an uncertified or expired worker is assigned a restricted mix. That is the premium version of this. The flag plus a 30-day reminder is the cheap version.

### 4.4 No applicator license expiry or category tracking

`staff.applicator_license` is one free-text column. No category, no expiry, no CEU count.

Idaho professional licenses run a **5-year term** ending December 31 of the fifth year, and require **40 recertification credits** per cycle (15 for private). Turf and ornamental work is category **OP**; course ponds need **AP**; **CO** core competency is mandatory on every professional license. Chemigation is a **separate license**, and Idaho Code § 22-3401(5) expressly names golf course sites.

Turf Guru stores multiple licenses per person with state, number, kind, category and expiry, and warns before expiry. SprayLog does 30/60/90-day alerts. TurfCaddie flags WPS training 60 days out. TurfSheet does nothing — and the PRD asked for it in Phase 5.

An expired license does not just fail an audit. It voids the record.

### 4.5 No state report generation beyond a generic PDF

This is the clearest line between the compliance products and the logging products.

| State | What is actually owed | TurfSheet |
|---|---|---|
| Idaho | 15 elements, inspect on request, RUP copy in 30 days | log + PDF, no RUP report |
| California | **Golf is reportable non-production ag.** OIN required. Monthly Summary PUR to the County Ag Commissioner by the 10th | nothing |
| New York | Annual electronic report to DEC by **Feb 1**, paper not accepted | nothing |
| Florida | Record within 2 working days, customer copy in 30 days. BMAP courses owe UF/IFAS BMP certification and an annual STAR nutrient report | nothing |
| Washington | **Same-day** completion, 7-year retention, plus apparatus license plate, rate per acre, concentration | nothing |

RealGreen ships named statutory layouts (NY, CA monthly, WA, TX). Agworld submits CalAg NOIs and PURs. SprayLog auto-configures required fields for 15 states. TurfCaddie ships NJ/PA/DE/NY field sets.

TurfSheet's PDF is a good Idaho inspection printout. It is not a filing.

### 4.6 Federal WPS does not apply here, and the form implies it does

40 CFR 170.103 exempts pesticide use on plants in ornamental gardens, parks, **golf courses** and public or private lawns intended only for aesthetic purposes. So federal central posting and WPS records are not triggered by fairway, tee or green applications — unless the property grows sod or nursery stock for sale.

The form's amber "Worker Protection Exchange" block is correctly cited to the Idaho element (o), not to the federal rule, so the code is right. But it is the second block on the form, it is highlighted in amber, and by the code's own comment it "only applies when treating property you do not operate" — meaning never, at Banbury. Prime screen real estate spent on a field that is always false.

---

## 5. Missing: operational (what supers actually buy)

Ranked by how often the market has it.

1. **Inventory / quantity on hand.** Planned in `2026-08-20-chemical-inventory.md`, not built. GreenKeeper, Playbooks, TurfCaddie, CLIPitc, Agworld, Spray Diary all have it. TurfCaddie auto-deducts as you log. This is table stakes and the plan is already written.
2. **SDS and label attachment.** The PRD asked for `sds_url`. It is not in the schema. Playbooks runs a 15,000-product vendor-managed vault with QR rig labels. TurfCaddie attaches an SDS per inventory product. SprayLog does SDS upload. OSHA HazCom wants the sheet reachable by the crew. TurfSheet has a free-text `warnings` box a human retyped.
3. **Numeric area and amounts.** `area_size` is `TEXT` ("45,000 sq ft"). `total_amount_used` is `TEXT`. Nothing can be summed. That kills: acres treated per year, pounds of active ingredient per acre, cost per application, inventory depletion, and every state summary report. It also blocks the inventory plan's own step 1. **This is the highest-leverage single fix in the module.**
4. **Offline entry.** The form is a desktop modal that fires a weather API on mount. A spray tech on a cart has no signal. Playbooks caches as a PWA, Agworld and SprayLog claim offline, RealGreen claims offline logging with lot numbers and auto-sync.
5. **Cost.** No dollars anywhere. GreenKeeper sorts inventory by cost per acre. Playbooks does POs and budgeting. TurfCaddie reports per-application product cost.
6. **Mode-of-action / resistance rotation.** No FRAC, HRAC or IRAC group on products, so no rotation check. Playbooks tracks all three plus EIQ with a rotation flag. For a superintendent fighting dollar spot this is a daily decision.
7. **Annual rate ceilings.** Products carry weather limits but no seasonal maximum (max applications per year, max lb AI per acre per year). Turf Guru sets label limits per product and flags when a lawn would exceed them. This is a live compliance risk the app cannot see.
8. **Growing degree day timing.** GreenKeeper has 700+ PGR/DMI models and builds next season's program from past records. Playbooks, TurfCaddie and taskTracker all have GDD. This is the agronomic reason a super opens the app on a day he is not spraying.
9. **No scheduling.** The PRD had `status: SCHEDULED | COMPLETED | SKIPPED`. The app only logs after the fact. No spray plan, no recurrence, no program templates. TurfCaddie and Playbooks both do recurring program templates.
10. **Photo and signature.** CLIPitc, SprayLog and Agworld attach photos and capture signatures. The TurfSheet PDF prints a blank signature line for someone to sign with a pen.
11. **No zone model.** `area_applied` is free text, so search is string matching and two spellings are two areas. The PRD had `zone_id`. Playbooks has custom course areas, GreenKeeper CIS has course boundaries and prescription sprayer maps.
12. **No total solution volume on the record.** The calculator computes total water and does not carry it over. Market table stakes is quantity of product **and** solution. Washington requires concentration and rate per acre outright.
13. **No CSV export.** Print HTML and PDF only. SprayLog does one-click PDF **and** CSV filtered by date, tech, customer or chemical. Turf Guru downloads a spreadsheet. A consultant or an accountant wants rows, not a landscape PDF.
14. **Aquatic applications are unmodeled.** The method list has "aquatic treatment" and the seeded catalog ships Cutrine Plus for ponds. No water body record, no acre-feet, no permit reference. Idaho category **AP** covers this and it is a separate license.

---

## 6. Cut list — there and not needed

Ordered by confidence.

### Cut outright

| Item | Why |
|---|---|
| `recommended_by` ("Pesticide Recommendation By") | The **2024 IDAPA amendment dropped** "name of the person recommending the application." Not required. Worse, it default-fills from a staff member matched **by the literal string `'Darryl'`** (`PesticideForm.tsx:82`). That is a hardcoded customer name in product code. |
| `humidity` and `weather_conditions` (sky) | Idaho requires wind velocity, wind direction, date and time. Not humidity, not cloud cover. Washington requires wind direction, velocity and temperature — still not humidity. Agronomic noise on a regulatory record. |
| `epa_lot_number` | Not an element in Idaho, federal (now rescinded), CA, NY, FL or WA. Useful in a recall, and it belongs on a *receive* row in the inventory plan where the jug is identified once — not retyped per application. |
| `amount_per_tank` on the stored record | A mixing instruction, not a record element. It belongs on the printed mix sheet, which already exists. It is currently also a PDF column. |
| `analysis` (N-P-K) on `chemical_products` | Fertilizer analysis on a pesticide catalog. Keep the data, move it when fertilizer separates from the pesticide log (see below). |

### Collapse, do not delete

| Item | Why |
|---|---|
| Worker Protection Exchange block | Always false at Banbury by the code's own comment, and federal WPS exempts golf entirely. Make it a `course_settings` toggle ("we apply for others"). Hidden by default. |
| `supervisor_name` / `supervisor_license` | Element (n) applies **only** to Apprentice Category (CA) holders. The code comment says it is "not known to apply at Banbury." Show it only when the selected operator's license category is CA. |
| Per-line `method` override + `reconcileMethods()` | Real complexity — a whole reconciliation function plus a resolve-on-read path — for the rare mixed granular-plus-spray visit. Keep it if it is genuinely used. Check the data first. |

### Fix, do not cut

| Item | Why |
|---|---|
| `concentration_pct` | Stored, never used in a calculation. It should drive pounds of active ingredient per acre, which is what annual reporting and rate ceilings need. Either wire it up or drop it. |
| `rate_unit` duplicated | Stored as a column **and** embedded in the free-text `application_rate` string ("2 oz/1000 sq ft"). Pick one. The column, so it can be computed against. |
| 25-column landscape PDF | Idaho needs 15 elements. 25 columns across a landscape letter page is not readable by the inspector it was built for. Trim to the statutory set, put the rest on a detail page. |
| `'Darryl'` and `'Banbury'` hardcoded | Staff match by name string in `PesticideForm.tsx:82`. `Banbury-Pesticide-Log_*.pdf` filename in `pesticideLogExport.ts:152-164`. Both read from `course_settings`. |
| No `organization_id` anywhere | The PRD had it on both models. `course_settings` is a singleton with `CHECK (id = 1)`. Single-tenant by construction. This is the sellability blocker behind all the others. |

### Separate concern, not a cut

The catalog mixes FERTILIZER, IRON_SUPPLEMENT and SURFACTANT into the same table that feeds a regulator-facing **pesticide** log. Operationally defensible — one shed, one list. On a printed compliance record, a fertilizer row and a surfactant row are noise an inspector did not ask for. Keep one catalog, filter the pesticide log to pesticide types, and give fertilizer its own nutrient report (which is what Florida BMAP courses will owe anyway).

---

## 7. Pricing position

| Product | Annual |
|---|---|
| Syngenta GreenCast / Turf Advisor | **free** |
| SprayLog | $948 – $2,988 ($79–$249/mo) |
| Playbooks Core | $795 + $300 setup |
| **TurfSheet (the $99/mo ask)** | **$1,188** |
| GreenKeeper | $1,250 / $1,950 / $2,750 |
| ASB taskTracker Premium | $1,400 + $400 onboarding |
| ASB Elite | $2,550 + $500 |
| Playbooks Pro + compliance | ~$2,790 |
| TurfCaddie | $2,995 + $995 setup |

Two readings.

**The good one, confirmed.** ASB taskTracker has **no native chemical tracking** — its own feature list does not carry it, and Premium bundles Playbooks as a separate application. So an ASB customer who wants spray records pays roughly $1,400 + $795 = **$2,195/yr across two vendors**. TurfSheet at $1,188 doing it natively is a real argument, and it matches what is already in the pitch notes.

**The honest one.** Against GreenKeeper at $1,250 — 700+ GDD models, program builder, inventory with cost per acre, prints records that meet state requirements — TurfSheet at $1,188 is close to price parity with far less surface. And GreenCast gives away tank mix, labels, cloud-synced records and PDF export for nothing.

$99/mo is defensible **only** on the Idaho-specific compliance story plus the two items in §2. It is not defensible as a general turf app. Do not let the pitch drift into feature-counting, because the feature count loses.

---

## 8. What I would do next

Not for approval yet. This is the ordering I would argue for.

**Tier 1 — makes the current ask credible (weeks, not months)**
1. Numeric `area_size` and `total_amount_used`. Unblocks inventory, cost, and every summary. Step 1 of the inventory plan already says this.
2. REI re-entry clock, a currently-closed-areas list, and a printable posting sign. Nobody in the market has it. The data is already there.
3. Audit history visible in the UI. Already built in the database, invisible to the buyer.
4. Retention window to 3 years and move it out of the trigger into `course_settings`.
5. Delete the §6 cut list. The form gets shorter, which is the only thing that makes a spray tech use it.

**Tier 2 — makes a second sale possible**
6. `organization_id` and a `customers` table carrying IDAPA (a). This is the fork in the road: one golf course forever, or a product.
7. RUP flag plus the 30-day customer-copy reminder.
8. License category, expiry and CEU tracking on staff, with expiry warnings.
9. CSV export alongside the PDF.
10. SDS and label URL per product.

**Tier 3 — competitive**
11. Chemical inventory v1 as already planned.
12. FRAC/HRAC/IRAC group and rotation warning.
13. Annual rate ceilings per product with a flag before you exceed one.
14. Offline entry.

**Do not build**
- GDD models. GreenKeeper has 700+ and a decade of validation. Do not race that.
- A chemical database of record. Playbooks has 15,000 products human-audited. Do not race that either.
- California PUR or New York annual filing until a customer in that state has signed.

---

## 9. Caveats

- Competitor features are from vendor pages, help docs and pricing pages read 2026-12-01. Nothing was hands-on tested. Absence from a vendor's own feature list is evidence, not proof.
- Idaho retention is genuinely ambiguous: rule text says 2 years, ISDA's manual and UI Extension say 3. Unresolved.
- Whether ISDA expects same-day record entry is unverified. The rule sets no deadline, and the federal 14-day window died with 7 CFR 110 on 2025-07-11.
- Research corrections worth keeping: GreenKeeper is Bill Kreuser (UNL), not UC Riverside. There is no SiteOne "Site Pro" spray log. "CLIP Golf" is a Canadian government dataset, not software. FieldWatch is a drift registry. Greenius is training only. POGO keeps no spray records.
- I checked and dropped one suspicion: anon access on `pesticide_applications`, `chemical_products` and `spray_mix_templates` is already revoked by `20260807200000_lock_down_anon_access.sql`. Not a finding.
