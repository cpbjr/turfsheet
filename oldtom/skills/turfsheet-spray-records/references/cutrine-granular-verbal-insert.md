# Cutrine Plus Granular — verbal pond insert (known-good)

Product library: **id 1** · `Cutrine Plus Granular` · ALGAECIDE · EPA **67690-94** (SePRO; bag 2026-09-19; formerly 8959-11 Applied Biochemists) · AI Copper Ethanolamine Complex · default_rate **60** `lbs/acre` · signal DANGER · `warnings` → WPS text.

## When
Discord/Telegram verbal: “applied/spread X lbs of Cutrine/citrine to/along Pond N [, side]”.

## Area labels
- `Pond 10`
- `Pond 8, East` / `Pond 8, West` (comma + capitalized side)

## Required / preferred fields in the `log_tom_application` payload
Header keys go in `p_header`, product keys in the one `p_lines` object.

| Field | Goes in | Value |
|-------|---------|--------|
| `application_date` | header | America/Boise local date |
| `application_time` | header | Message local time `HH:MM` (not blank on verbal “applied…”) |
| `area_applied` | header | distinct pond label |
| `method` | header (also fine on the line) | `granular` |
| `operator_id` | header | `11` if Christopher applied/reported self |
| `equipment_used` | header | `By Hand` unless stated otherwise |
| `worker_protection_exchange` | header | **`false`** (Q2 — Banbury staff spray their own course; never true) |
| `worker_protection_requirements` | header | copy product `warnings` |
| `supervisor_name` | header | `Darryl` (always) |
| `weather_*` | header | Open-Meteo Banbury; **strings** for temp/wind/humidity; compass for direction |
| `epa_lot_number` / `applicator_license` / `area_size` | line (lot), header (license, size) | null until known |
| `product_name` | line | `Cutrine Plus Granular` |
| `total_amount_used` | line | e.g. `6.3 lbs` / `17 lbs` (user total) |
| `application_rate` | line | `60 lbs/acre` (catalog label context) |
| `rate_unit` | line | `lbs/acre` |
| `target_pest` | line | `Algae` |
| `manufacturer` | line | `SePRO Corporation` |
| `epa_registration_number` | line | `67690-94` |
| `active_ingredient` | line | `Copper Ethanolamine Complex` |
| `rei_hours` | line | `0` (required by the function, 0 is valid) |
| `entry_source` | header | `tom_photo` / `tom_voice` / `tom_text` |
| `source_media_path` | header | object path if a photo or voice file was sent |
| `confirmed_by_staff_id` | header | staff.id of whoever said yes |
| `confirmed_at` | header | ISO timestamp with offset |

## Notes template
Include spoken phrasing, name resolution (citrine→Cutrine Plus Granular id 1), total lbs vs label rate, equipment, report-time vs field clock, weather source.

## Example UUIDs (history only)
- Pond 10 17 lbs 2026-07-29 ~10:11 — `94742352-4ace-474e-8523-a749ce2bbd2a`
- Pond 8 West 6.3 lbs 2026-07-29 ~11:19 — `c9c07008-ed36-46c3-90b8-ad09a7ffa45f`

## REST tip
Load env from `~/.hermes/.env` in a one-off Python `urllib` script, then make the single `POST /rest/v1/rpc/log_tom_application` call with `Content-Profile: turfsheet`. On 400, print the body before retrying: the function names the problem (missing REI, missing confirm, blank product name) and nothing was written. Upload the photo or voice file to `spray-sources/` first when there is one.
