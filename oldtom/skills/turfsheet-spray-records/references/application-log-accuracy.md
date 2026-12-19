# Application log accuracy proof

## Symptom

Mobile/desktop **Print Log** shows `Generated … | 0 Applications` while imports exist.

## Root cause classes

| Class | Meaning | Action |
|-------|---------|--------|
| Empty in-memory list | Print before `fetchData` finishes, or fetch errored | API proof; harden print to refuse empty/loading |
| Filters | search/dateFrom/dateTo exclude all | Clear filters; null-safe search |
| RLS / wrong schema | Anon cannot read `turfsheet.pesticide_applications` | Fix grants/profiles; compare service vs anon counts |
| Stale bundle | Old JS without cascade/print guards | Ship via Hetzner deploy; confirm new asset hash |

## Proof recipe (agent)

```bash
# Service (hermes .env)
# GET .../pesticide_applications?select=*&order=application_date.desc
# Headers: apikey, Authorization, Accept-Profile: turfsheet, Prefer: count=exact

# Anon = what the SPA uses (schema turfsheet in createClient)
# Extract JWT from live assets/index-*.js or use build secret
# Same GET must return the same count
```

### Tank-mix cascade check

For rows sharing `application_date` + `area_applied`, these must match on every product row:

`operator_id`, `weather_conditions`, `temperature`, `wind_speed`, `wind_direction`, `humidity`, `equipment_used`, `application_time`, `method`, `area_size`, `recommended_by` (and other SHARED_MIX_FIELDS).

Product-specific: `product_name`, `application_rate`, `amount_per_tank`, `total_amount_used`, EPA fields, `active_ingredient`.

### App code pointers

- Fetch/print/filter: `turfsheet-app/src/pages/PesticidePage.tsx`
- Cascade helpers: `turfsheet-app/src/lib/pesticideMix.ts` (+ `pesticideMix.test.mjs`)
- Client schema: `turfsheet-app/src/lib/supabase.ts` → `db.schema: 'turfsheet'`

### Print hardening (expected)

Refuse print when `loading`, `error`, or `filteredApplications.length === 0` with a status message; escape HTML cells; null-safe search on `product_name` / `area_applied`.

## Known Banbury sample (2026-07-29)

Creeks + Pond 18 — 4 rows: Glyphosate 1.5 gal, 2,4-D Amine 1.0 gal, Tribune 16 oz, Sticker 24 oz per 50 gal tank; operator Christopher (staff id 11); equipment Toro Pond Sprayer (Workman 4200). EPA/lots often still blank until jug labels entered.
