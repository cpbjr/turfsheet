# Cutrine Plus Granular — verbal pond insert (known-good)

Product library: **id 1** · `Cutrine Plus Granular` · ALGAECIDE · EPA **67690-94** (SePRO; bag 2026-09-19; formerly 8959-11 Applied Biochemists) · AI Copper Ethanolamine Complex · default_rate **60** `lbs/acre` · signal DANGER · `warnings` → WPS text.

## When
Discord/Telegram verbal: “applied/spread X lbs of Cutrine/citrine to/along Pond N [, side]”.

## Area labels
- `Pond 10`
- `Pond 8, East` / `Pond 8, West` (comma + capitalized side)

## Required / preferred fields on POST
| Field | Value |
|-------|--------|
| `application_date` | America/Boise local date |
| `application_time` | Message local time `HH:MM` (not blank on verbal “applied…”) |
| `product_name` | `Cutrine Plus Granular` |
| `method` | `granular` |
| `total_amount_used` | e.g. `6.3 lbs` / `17 lbs` (user total) |
| `application_rate` | `60 lbs/acre` (catalog label context) |
| `rate_unit` | `lbs/acre` |
| `area_applied` | distinct pond label |
| `target_pest` | `Algae` |
| `operator_id` | `11` if Christopher applied/reported self |
| `equipment_used` | `By Hand` unless stated otherwise |
| `manufacturer` | `SePRO Corporation` |
| `epa_registration_number` | `67690-94` |
| `active_ingredient` | `Copper Ethanolamine Complex` |
| `worker_protection_exchange` | **`true`** (NOT NULL — DB `23502`) |
| `worker_protection_requirements` | copy product `warnings` |
| `rei_hours` | `0` |
| `supervisor_name` | `Darryl` (always) |
| `weather_*` | Open-Meteo Banbury; **strings** for temp/wind/humidity; compass for direction |
| `epa_lot_number` / `applicator_license` / `area_size` | null until known |

## Notes template
Include spoken phrasing, name resolution (citrine→Cutrine Plus Granular id 1), total lbs vs label rate, equipment, report-time vs field clock, weather source.

## Example UUIDs (history only)
- Pond 10 17 lbs 2026-07-29 ~10:11 — `94742352-4ace-474e-8523-a749ce2bbd2a`
- Pond 8 West 6.3 lbs 2026-07-29 ~11:19 — `c9c07008-ed36-46c3-90b8-ad09a7ffa45f`

## REST tip
Load env from `~/.hermes/.env` in a one-off Python `urllib` script; single-row POST with `Accept-Profile`/`Content-Profile: turfsheet` and `Prefer: return=representation`. On 400, print body before retrying.
