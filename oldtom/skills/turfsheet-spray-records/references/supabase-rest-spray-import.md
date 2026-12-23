# Supabase REST — TurfSheet spray import

## Env
Load `SUPABASE_URL` / `SUPABASE_SERVICE_KEY` from `~/.hermes/.env`. Prefer Python `Path.read_text()` over sourcing a hardcoded old username path.

## Headers (all requests)
```
apikey: <SERVICE_KEY>
Authorization: Bearer <SERVICE_KEY>
Accept-Profile: turfsheet
Content-Profile: turfsheet
Content-Type: application/json
Prefer: return=representation   # table writes only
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

A recipe is written **per tank**. `tank_size_gal` is the tank its amounts are
written for and `gallons_per_acre` is the carrier rate that tank covers. Since
2026-12-23 each product row carries `amount`, `unit` and `basis`:

```json
{
  "name": "Creeks + Pond 18",
  "description": "...",
  "area_sqft": null,
  "tank_size_gal": 50,
  "carrier_rate": null,
  "gallons_per_acre": 40,
  "products": [
    {
      "productId": 15,
      "amount": 1.5,
      "unit": "gal",
      "basis": "per_tank"
    }
  ]
}
```

- `unit` is one of `lbs`, `oz`, `gal`, `qt`, `pt`, `fl oz`.
- `basis` is one of `per_tank` (goes in every tank), `per_acre` (goes on every
  acre the tank covers) or `per_1000sqft` (every 1,000 sq ft the tank covers).
- `area_sqft` and `carrier_rate` stay NULL on a new template: no area belongs to
  a mix, and `carrier_rate` was the ambiguous column `gallons_per_acre`
  replaces.

Older templates still hold `{productId, rate, rateUnit}`. That shape cannot be
read (it says what the rate is per, not whether it is per tank or per acre), so
the app shows an error naming the row and computes nothing for it. It never
reads one as zero. Rewrite the row in the new shape when you touch it.

The app save path reads `amount`, `unit` and `basis`. A `productName` key is
still harmless as human-readable JSONB.

**`carrier_rate` and `gallons_per_acre` are NUMERIC** — send `40`, never
`"40 gal/A"`, or Postgres rejects the insert with `22P02 invalid input syntax
for type numeric`. Put the unit text in `description` instead.

## New spray record — one function call (v1.4.0)

A spray record is written by **one** call. Do not POST `pesticide_applications` or `pesticide_application_products` for a new record: those paths skip the confirm and the REI check, and a failure halfway leaves a header the 2-year retention trigger will not let you delete.

```
POST {SUPABASE_URL}/rest/v1/rpc/log_tom_application
```
Body:
```json
{ "p_header": { ... }, "p_lines": [ { ... }, { ... } ] }
```

The function returns the new application id. It writes the header and all lines in one transaction, so a refusal writes nothing.

### `p_header` keys

**Required.** The function refuses without these.

| Key | Type | Notes |
|-----|------|-------|
| `application_date` | `YYYY-MM-DD` | America/Boise date |
| `area_applied` | text | non-blank |
| `entry_source` | text | `tom_photo`, `tom_voice` or `tom_text` only. `form` is refused. |
| `confirmed_by_staff_id` | int | staff.id of the person who said yes |
| `confirmed_at` | timestamptz | **with offset**, e.g. `2026-12-19T07:42:00-07:00` |

**Optional.** Send what you have, omit the rest. An omitted key becomes NULL, which is correct for these. Do not send `""` for an unknown value.

```
application_time, area_size, method, operator_id, applicator_license,
recommended_by, equipment_used, temperature, wind_speed, wind_direction,
humidity, weather_conditions, worker_protection_requirements,
wps_contact_name, wps_contact_date, wps_contact_time, supervisor_name,
supervisor_license, notes, source_media_path, source_transcript,
holes, surfaces, acres, gallons_mixed, gallons_sprayed, tank_count
```

The six mix keys were added 2026-12-23 and are optional in the same way: an
absent key stores NULL, so a payload with only the older keys saves exactly as
it did before. Send `holes` and `surfaces` as JSON arrays of numbers and text
(`[1, 2, 3]`, `["fairway"]`). Send `acres`, `gallons_mixed`, `gallons_sprayed`
and `tank_count` as numbers. `leftover` is not a key: it is
`gallons_mixed - gallons_sprayed`, and the record computes it.

`worker_protection_exchange` is optional too and **must be sent as `false`** (Q2). Omitting it also stores false, but send it so the payload states the fact.

`confirmed_via` defaults to `telegram` when omitted. Send it explicitly when the confirmation came from an admin or superintendent relay.

### `p_lines` keys

One object per product, **in label order**. `line_number` is the array position and is assigned by the function; do not send `line_number` or `application_id`, they would be ignored.

**Required per line:**

| Key | Type | Notes |
|-----|------|-------|
| `product_name` | text | non-blank, catalog name |
| `application_rate` | text | non-blank, e.g. `2 oz/1000sqft`, `60 lbs/acre` |
| `rei_hours` | int | required. `0` is a real answer meaning no restriction. A missing key or a JSON null is refused. |

**Optional per line:**

```
epa_registration_number, active_ingredient, manufacturer, epa_lot_number,
rate_unit, total_amount_used, amount_per_tank, target_pest, method,
product_id, total_used, total_used_unit
```

`product_id`, `total_used` and `total_used_unit` were added 2026-12-23 and are
optional: an absent key stores NULL, so an older payload saves as it did.
`product_id` is the library row the line came from, `total_used` is the number
of units actually used and `total_used_unit` is one of `lbs`, `oz`, `gal`, `qt`,
`pt`, `fl oz`. `total_amount_used` stays the printed text (`36.67 lbs`) and the
log still reads it; `total_used` is the same fact as a number.

### Full example

```json
{
  "p_header": {
    "application_date": "2026-12-19",
    "application_time": "07:30",
    "area_applied": "Greens 1-18",
    "area_size": "2.1 acres",
    "method": "spray",
    "operator_id": 3,
    "equipment_used": "Multi Pro 5800-G",
    "temperature": "48",
    "wind_speed": "3",
    "wind_direction": "NW",
    "humidity": "70",
    "weather_conditions": "Clear",
    "worker_protection_exchange": false,
    "supervisor_name": "Darryl",
    "notes": "Photo of notebook page, confirmed by Casey 7:42 AM.",
    "entry_source": "tom_photo",
    "source_media_path": "2026/12/6f1c2d9b-photo.jpg",
    "source_transcript": "Heritage 2 oz per 1000 sqft greens 1-18, Primo half oz",
    "confirmed_by_staff_id": 3,
    "confirmed_at": "2026-12-19T07:42:00-07:00",
    "confirmed_via": "telegram"
  },
  "p_lines": [
    {
      "product_name": "Heritage",
      "epa_registration_number": "100-1093",
      "active_ingredient": "Azoxystrobin 50%",
      "manufacturer": "Syngenta",
      "application_rate": "2 oz/1000sqft",
      "rate_unit": "oz/1000sqft",
      "total_amount_used": "4.2 oz",
      "amount_per_tank": "2 oz",
      "rei_hours": 4,
      "target_pest": "Dollar spot",
      "method": "spray"
    },
    {
      "product_name": "Primo",
      "application_rate": "0.5 oz/1000sqft",
      "rate_unit": "oz/1000sqft",
      "rei_hours": 0,
      "method": "spray"
    }
  ]
}
```

### What the function refuses, word for word

The reply to the user must quote these, not paraphrase them.

- `entry_source must be tom_photo, tom_voice or tom_text, got <value>.`
- `A Tom record needs confirmed_by_staff_id. Nothing is saved without a confirmation.`
- `A Tom record needs confirmed_at. Nothing is saved without a confirmation.`
- `application_date is required.`
- `area_applied is required.`
- `p_lines must be a jsonb array of product lines.`
- `A Tom record needs at least one product line.`
- `Product line N has no REI. Ask for it or for a label photo; never save a null REI.`
- `Product line N has no product name.`

Any of these means nothing was written. Fix the payload and, for a content problem, send a corrected card. Do not silently drop the field that was refused.

### Source file upload

Before the call, when the source was a photo or a voice note:

```
POST {SUPABASE_URL}/storage/v1/object/spray-sources/<yyyy>/<mm>/<uuid>.<ext>
Content-Type: <the file's type, e.g. image/jpeg>
<body: the raw file bytes>
```

The bucket is private and only the service key writes. `source_media_path` on the header is the object path **without** the bucket name: `2026/12/6f1c2d9b-photo.jpg`. The app reads it through a 5-minute signed URL.

## Existing records — PATCH by header id

A record that already exists is corrected with a PATCH, never rewritten by a second call.

```
PATCH pesticide_applications?id=eq.<uuid>                { "application_time": "07:00", ... }
PATCH pesticide_application_products?id=eq.<line-uuid>   { "rei_hours": 12, ... }
```

- Ops live on the **header** (operator, weather, equipment, time, license, WPS). Lines hold rates/AI.
- `notes` on the header is where a correction and its reason are recorded.
- **Rows created before the 2026-08-10 header/lines split are one product per row.** For those only, fan the shared ops out to every sibling (same `application_date` + `area_applied`). See `tank-mix-shared-fields.md`.
- Leave `total_amount_used` null until tanks applied are known (tank mixes). Granular verbal: put the user's **total lbs** in `total_amount_used`.
- Copy **EPA / AI / manufacturer / worker_protection_requirements / rei_hours** from `chemical_products` when present.
- Weather numerics: store `temperature`, `wind_speed`, `humidity` as **strings**; `wind_direction` as compass (`NW`), not degrees.
- Cutrine label context rate text: `application_rate` = `"60 lbs/acre"`, `rate_unit` = `"lbs/acre"`. See `cutrine-granular-verbal-insert.md`.

**Never PATCH `worker_protection_exchange` to true.** It is false on new records by rule (Q2).

## Agent REST transport
Prefer a short Python script that loads `~/.hermes/.env` and uses `urllib` with turfsheet profile headers. One request per call: a library row, a template, the storage upload, then the one RPC. On HTTPError, always print `e.read()` body before adjusting the payload.

## Verify
```
GET chemical_products?select=id,name&order=name
GET spray_mix_templates?id=eq.<id>
GET pesticide_applications?select=id,application_date,area_applied,operator_id,entry_source,confirmed_by_staff_id,confirmed_at,source_media_path,worker_protection_exchange&order=application_date.desc&limit=1
GET pesticide_application_products?application_id=eq.<uuid>&select=id,line_number,product_name,amount_per_tank,application_rate,rei_hours&order=line_number
```
Confirm the header, every line, and that `entry_source`, `confirmed_by_staff_id`, `confirmed_at` and `worker_protection_exchange = false` are what the card said. Do not trust `updated_at` alone (may not bump on PATCH).

## Credential failures (401 on every request)

Symptom: every table and RPC request is refused with a message saying the legacy keys are disabled and to use the project's current publishable and secret keys. The stored value is a legacy service-role JWT; the project has moved on.

- **The publishable value is not a substitute.** `turfsheet` refuses it with `42501 permission denied`, and the `public` profile answers `PGRST205` — so it cannot read the product library or call `log_tom_application`.
- **An existing secret value cannot be read back.** The Management API (`GET /v1/projects/<ref>/api-keys`) lists keys but masks the secret. So the secret must come from the user's dashboard or be regenerated, and that swap is the user's decision: propose it, wait, and never mint credentials on your own initiative.
- With the current secret stored as `SUPABASE_SERVICE_KEY`, everything else in this document applies unchanged — no code change, just the env value.
- Three failures look identical at a glance: a retired key (401 plus the legacy message), a missing grant (`42501`), and a missing schema profile (`PGRST205` / `PGRST202`). Always print `e.read()` before touching the payload.
- Do not report this as "the database is down" or "the table is missing": the deployed app authenticates its own users and can be perfectly healthy while agent REST is locked out.

## Known failure
- **PGRST102** `All object keys must match` — array elements had different key sets. Fix: identical keys or single-row inserts. This is a table-insert problem (library, templates), not an RPC one.
- **Ops look missing in UI** — on a pre-2026-08-10 row, often only one of N mix rows was patched. Re-GET siblings before debugging the form.
- **23502** `worker_protection_exchange` null — do not "fix" this by sending true. The column has a default and the function supplies false. If this appears, the write went around the function.
- **22P02** `invalid input syntax for type numeric` on `spray_mix_templates` — `carrier_rate` was given a unit string. Send a bare number; keep units in the description.
- **PGRST202** `Could not find the function` — the schema profile is missing. `log_tom_application` lives in `turfsheet`, so `Content-Profile: turfsheet` must be on the request.
- **42501 / permission denied for function** — execute is granted to `service_role` only. The anon key cannot call it and must not be used.
- **`InvalidURL: URL can't contain control characters`** — a raw space in a hand-built PostgREST query string. Filter values with spaces (`area_applied=ilike.*Pond 8*`) must be percent-encoded; `urllib` does not encode a URL you assemble yourself. Encode the value with `urllib.parse.quote`, or query on a narrower key and filter in Python.

## Example session (2026-07-29, before the function existed)
Notebook: Creeks + Pond 18 @ qty/50 gal — Glyphosate 1.5 gal, 2,4-D 1.0 gal, Tribune 16 oz, Sticker 24 oz.
- Added products 15/16/17 (Glyphosate, Tribune, Sticker); 2,4-D → existing id 12
- Template id 1
- Four application rows dated 2026-07-29, one per product (that was the shape then)
- Ops fan-out required after first import (operator Christopher/11, weather, Toro Pond Sprayer Workman 4200)

Today the same mix is **one** `log_tom_application` call with four `p_lines`.
