# Tank-mix shared fields (sibling cascade)

> **Scope (v1.4.0):** this file is about records created **before 2026-08-10**, when `turfsheet.pesticide_applications` stored one product per row. New records are one header plus `pesticide_application_products` lines, written by `log_tom_application`, and their ops live on the header. Use this cascade only when PATCHing an old row.

## Why
A pre-split multi-product tank mix is N rows that share the same spray event. Users fill operator/weather/equipment once and expect the whole mix log to show it. Writing ops on only the first product makes other products look “not saved.”

## Sibling identity
Match rows where:
- `application_date` equal (normalize trim/lowercase)
- `area_applied` equal (normalize trim/lowercase/collapse spaces)
- `id` different
- **Reject** if either area is empty (do not cascade course-wide)

Optional future: `mix_group_id` UUID — not in schema yet.

## Shared ops fields (cascade these)
```
operator_id, applicator_license,
weather_conditions, temperature, wind_speed, wind_direction, humidity,
equipment_used, application_time,
worker_protection_exchange, worker_protection_requirements, recommended_by,
method, area_applied, application_date, area_size
```

`worker_protection_exchange` is in that list because old rows carry it. **Never set it to true** when cascading: on a Banbury record it stays false (Q2).

## Product-specific (never cascade)
```
product_name, epa_registration_number, active_ingredient,
application_rate, rate_unit, total_amount_used, amount_per_tank,
manufacturer, epa_lot_number, rei_hours, target_pest, notes*
```
\*Notes often hold the full tank recipe — prefer not overwriting sibling notes with product-specific edits. Agent may append the same ops sentence to all notes carefully.

## App implementation (TurfSheet)
| Piece | Path / behavior |
|-------|-----------------|
| Helpers | `turfsheet-app/src/lib/pesticideMix.ts` — `isSameTankMix`, `pickSharedMixFields`, `findMixSiblingIds` |
| Tests | `turfsheet-app/src/lib/pesticideMix.test.mjs` — `node src/lib/pesticideMix.test.mjs` |
| Edit/save cascade | `PesticidePage.tsx` — after update/insert, PATCH siblings with shared fields only |
| Calculator multi-record | `SprayCalculator` → `{ shared, mixProducts[] }` → multi-row insert with identical ops |

## Agent REST pattern
1. Find siblings:  
   `GET pesticide_applications?application_date=eq.YYYY-MM-DD&area_applied=eq.<Area>&select=id,product_name,operator_id,weather_conditions,equipment_used`
2. PATCH each id (or `.in=(id1,id2)`) with the **same** shared ops body.
3. Re-GET all siblings; assert operator/weather/equipment match before telling the user it stuck.

### Current weather (Banbury)
Open-Meteo: lat `43.671829`, lon `-116.367059`, timezone `America/Boise`, units °F / mph.  
Map weather_code → Clear / Partly Cloudy / Overcast / Rain / …  
Wind degrees → N/NE/E/SE/S/SW/W/NW.

### Known staff ids (sample)
- Darryl = 1 (often `recommended_by`)
- Christopher = 11

## Diagnosis checklist (“weather/applicator did not persist”)
1. GET all products for that date+area — are ops only on one product?
2. If yes: incomplete fan-out (agent or pre-cascade app). PATCH siblings.
3. If all rows blank: form submit failed or columns not in payload — check insert error.
4. If UI shows Unknown operator: staff id missing or `sameId` mismatch (string vs number) — confirm `operator_id` is integer staff.id.

## Example mix (2026-07-29)
Creeks + Pond 18 @ 50 gal: Glyphosate, 2,4-D Amine, Tribune, Sticker — four UUIDs, one event.  
Equipment used in field: Toro Pond Sprayer (Workman 4200).
