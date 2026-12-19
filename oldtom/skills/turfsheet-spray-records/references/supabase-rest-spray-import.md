# Supabase REST — TurfSheet spray import

## Env
Load `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` from `~/.hermes/.env` (this host: `/home/tomuser/.hermes/.env`). Prefer Python `Path.read_text()` over sourcing a hardcoded old username path.

## Headers (all requests)
```
apikey: <SERVICE_KEY>
Authorization: Bearer <SERVICE_KEY>
Accept-Profile: turfsheet
Content-Profile: turfsheet
Content-Type: application/json
Prefer: return=representation   # writes only
```

## chemical_products — stable insert key set
Use the **same keys every row** (null where unknown):

```
name, type, manufacturer, epa_registration, active_ingredient,
concentration_pct, default_rate, rate_unit, carrier_volume_gal,
signal_word, notes, is_active
```

Prefer **one POST per product** to avoid PGRST102.

## spray_mix_templates
```json
{
  "name": "Creeks + Pond 18",
  "description": "...",
  "area_sqft": null,
  "tank_size_gal": 50,
  "carrier_rate": null,
  "products": [
    {
      "productId": 15,
      "rate": "1.5",
      "rateUnit": "gal/50gal",
      "productName": "Glyphosate",
      "amount": "1.5 gal"
    }
  ]
}
```

App save path expects at least `productId`, `rate`, `rateUnit`. Extra `productName`/`amount` are fine for human-readable JSONB.

**`carrier_rate` is NUMERIC** — send `40`, never `"40 gal/A"`, or Postgres rejects the insert with `22P02 invalid input syntax for type numeric`. Put the unit text in `description` instead. (`products[].rate` / `rateUnit` are free text and do accept `"40 oz/A"`.)

## pesticide_applications — header insert key set (live 2026-09)
```
application_date, area_applied, area_size, method, operator_id,
wind_speed, temperature, weather_conditions, notes, application_time,
applicator_license, wind_direction, humidity, worker_protection_exchange,
worker_protection_requirements, recommended_by, equipment_used,
wps_contact_name, wps_contact_date, wps_contact_time, supervisor_name,
supervisor_license
```
Header has **no** `product_name` / `amount_per_tank` (`42703` if selected).

## pesticide_application_products — line insert key set
```
application_id, line_number, product_name, epa_registration_number,
active_ingredient, manufacturer, epa_lot_number, application_rate,
rate_unit, total_amount_used, amount_per_tank, rei_hours, target_pest,
method, legacy_source_id
```
POST header first, then one POST per line with `application_id`.

- `method`: `spray` for tank mixes; **`granular`** for Cutrine/hand bag jobs
- Multi-product tank: **1 header + N line rows**
- **Shared ops live on the header** (operator, weather, equipment, time, license, WPS). Lines hold rates/AI.
- When patching ops after import: PATCH the **header** id. When patching rates: PATCH the line UUIDs. See `tank-mix-shared-fields.md`.
- Leave `total_amount_used` null until tanks applied are known (tank mixes). Granular verbal: put user **total lbs** in `total_amount_used`.
- **`worker_protection_exchange`**: NOT NULL on live DB — use `true` for logged field reports (`23502` if omitted/null).
- Copy **EPA / AI / manufacturer / worker_protection_requirements / rei_hours** from `chemical_products` when present.
- Weather numerics: store `temperature`, `wind_speed`, `humidity` as **strings**; `wind_direction` as compass (`NW`), not degrees.
- Cutrine label context rate text: `application_rate` = `"60 lbs/acre"`, `rate_unit` = `"lbs/acre"`. See `cutrine-granular-verbal-insert.md`.

## Agent REST transport
Prefer a short Python script that loads `~/.hermes/.env` and uses `urllib` with turfsheet profile headers (one row per POST). On HTTPError, always print `e.read()` body before adjusting the payload.

## Verify
```
GET chemical_products?select=id,name&order=name
GET spray_mix_templates?id=eq.<id>
GET pesticide_applications?application_date=eq.YYYY-MM-DD&select=id,area_applied,operator_id,weather_conditions,equipment_used
GET pesticide_application_products?application_id=eq.<uuid>&select=id,line_number,product_name,amount_per_tank,application_rate&order=line_number
```
Confirm header ops + every mix line. Do not trust `updated_at` alone (may not bump on PATCH).

## Known failure
- **PGRST102** `All object keys must match` — array elements had different key sets. Fix: identical keys or single-row inserts.
- **Ops look missing in UI** — often only one of N mix rows was patched. Re-GET siblings before debugging the form.
- **23502** `worker_protection_exchange` null — set `true` (do not omit).
- **22P02** `invalid input syntax for type numeric` on `spray_mix_templates` — `carrier_rate` was given a unit string. Send a bare number; keep units in the description.
- **`InvalidURL: URL can't contain control characters`** — a raw space in a hand-built PostgREST query string. Filter values with spaces (`area_applied=ilike.*Pond 8*`) must be percent-encoded; `urllib` does not encode a URL you assemble yourself. Encode the value with `urllib.parse.quote`, or query on a narrower key and filter in Python.

## Example session (2026-07-29)
Notebook: Creeks + Pond 18 @ qty/50 gal — Glyphosate 1.5 gal, 2,4-D 1.0 gal, Tribune 16 oz, Sticker 24 oz.
- Added products 15/16/17 (Glyphosate, Tribune, Sticker); 2,4-D → existing id 12
- Template id 1
- Four application rows dated 2026-07-29
- Ops fan-out required after first import (operator Christopher/11, weather, Toro Pond Sprayer Workman 4200)
