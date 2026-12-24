# Implementation Plan: Vigil seed rate and course-timezone date

Date: 2026-12-24
Card: TurfSheet demo: Vigil seed rate and course-timezone date
Base: `feature/leftover-destination` at `b44ba3e` (PR #43). New branch `feature/vigil-rate-course-date`.
App: `/home/wpauser/src/turfsheet/turfsheet-app` (Node v22.24.0).
Demo: shared checkout served at http://10.0.1.77:5179/turfsheet/ (page allowlist: staff, pesticide, maps).
Demo DB: `supabase_db_turfsheet-demo` on `10.0.1.77:54332`; course `Pinecrest Hills Golf Club`, `course_settings.timezone = 'America/Boise'`.

## Baseline (recorded at b44ba3e, 2026-12-24)

- `npx tsc -b` -> exit 0, no output.
- `npx eslint .` -> exit 0, 5 pre-existing `react-hooks/exhaustive-deps` warnings (0 errors).
- `for f in src/lib/*.test.mjs; do node "$f" || echo FAIL $f; done` -> 27 files pass, 0 fail.
- `node --test src/lib/*.test.mjs` -> 27 tests, 27 pass, 0 fail.
- Live demo row today: `Vigil` `default_rate = 1.0000`, `rate_unit = oz/1000sqft`, `tank_hold_kind = same_day`, `tank_hold_wording = Mix and apply them the same day`, `tank_hold_source_url = https://www.fbn.com/api/store/market/documents/specimen-label/vigil.pdf`.

## Item 1: Vigil default seed rate

The Vigil row in `courses/demo/seed/chemical_products.csv` gives a default rate of `1.0000` oz/1,000 sq ft. Vigil is propiconazole 41.8% (3.6 lb/gal, EPA 3.6 EC family). The EPA-accepted propiconazole 3.6 EC turfgrass label tops the per-application rate at **0.73 fl oz per 1,000 sq ft** (0.37-0.73 range for dollar spot, anthracnose, brown patch; 5.8 fl oz/1,000 sq ft per calendar year cap). Checked 2026-12-24 against EPA labels 069361-40, 62719-346 and 89442-3. The stored `tank_hold_source_url` on the demo row now returns 404 (FBN specimen-label link is gone); the rate itself is confirmed against the EPA propiconazole labels above. `rate/1000sqft` unit stays the app's closed `RateUnit` value `oz/1000sqft` (RATE_UNITS in `ProductForm.tsx:26`); the label's "fl oz" is the same ounce measure used by every other liquid row.

Changes:
- `courses/demo/seed/chemical_products.csv` line 22 (Vigil): `default_rate` `1.0000` -> `0.7300`. No other column changes.
- `courses/demo/seed/03_chemical_products.sql`: add one comment sentence to the header noting Vigil's default rate was corrected to 0.73 (label top) on 2026-12-24.
- `courses/demo/seed/10_tank_hold_seed.sql`: NOT changed. Tank hold values stay as they are.
- Live demo row: fixed by the demo rebuild (`scripts/course/build-demo.sh`), which reloads the seed from the checkout. Proof: query after rebuild reads `0.73` / `0.7300`.

## Item 2: Today's date from the course timezone

Today's date is read from the browser clock in three places: `DateSelector` (header), `PesticideForm.blankEvent` (new spray record's default `application_date`, via `toISOString()`, i.e. the UTC date), and `InventoryTab.todayInput` (new stock move's default date, browser-local parts). A browser set to UTC or UTC+10 therefore shows tomorrow's date after 5 PM Mountain (and on any UTC+10 morning), while the course is still on its own day.

Source of the zone: `turfsheet.course_settings.timezone` for row id 1 (the demo row is `America/Boise`). Fallback when the row, column or zone is missing or not a valid IANA name: `America/Boise`, the same default as `courseSettings.ts:14` `DEFAULT_TIMEZONE` and `weatherUrl.ts:17` `FALLBACK_TIMEZONE`. Not the Supabase session timezone, not the browser clock.

### New module `turfsheet-app/src/lib/courseDate.ts` (no runtime imports)

- `export const DEFAULT_COURSE_TIME_ZONE = 'America/Boise'`
- `export function courseTimeZone(value?: string | null): string` — trimmed value when it is accepted by `Intl.DateTimeFormat` (try/catch), otherwise `DEFAULT_COURSE_TIME_ZONE`.
- `export function todayInCourseTimeZone(timeZone?: string | null, now: Date = new Date()): string` — `YYYY-MM-DD` for the zone's calendar day, built from `Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)`. Never `toISOString`, never local `getFullYear`/`getMonth`/`getDate`.
- `export function headerDateLabel(timeZone?: string | null, now: Date = new Date()): string` — the header string in the same shape the header shows today (`format(today, 'EEE MMM d, yyyy')` from date-fns), e.g. `Wed Dec 23, 2026`, `Thu Jan 1, 2026` (unpadded day). Built from `formatToParts` with `weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'` composed as `${weekday} ${month} ${day}, ${year}` (no comma between weekday and month).

### New hook `turfsheet-app/src/lib/useCourseTimeZone.ts`

- Module-cached read of `supabase.from('course_settings').select('timezone').eq('id', 1).maybeSingle()`; one request shared by every component.
- `export function useCourseTimeZone(): string` — starts on the cached value or `DEFAULT_COURSE_TIME_ZONE`, returns `courseTimeZone(row?.timezone)` once the read lands. A failed request or a null row leaves the fallback; it never throws and never blocks rendering.

### Consumers (only these)

- `src/components/DateSelector.tsx`: drop the `format` / `new Date()` label; render `headerDateLabel(timeZone)` from the hook. Workday pill and `useSettings()` stay.
- `src/components/pesticide/PesticideForm.tsx`: `blankEvent(darrylId, today)` takes the date string; the component calls `todayInCourseTimeZone(timeZone)` from the hook for the new-record default `application_date`. `application_time` stays as it is (browser clock HH:MM). Covers both the manual new record and the calculator prefill (which does not set `application_date`).
- `src/components/pesticide/InventoryTab.tsx`: delete the local `todayInput()` helper; the received/corrected default date is `todayInCourseTimeZone(timeZone)` (initial state, reset after save, and the save fallback `formDate || ...`).
- `src/pages/PesticidePage.tsx`: the kept-mix fallback `applicationDate: draft.event.application_date || localDateString()` (3 places) uses `todayInCourseTimeZone(courseTimeZone(courseSettings?.timezone))`; drop the `localDateString` import when unused.
- `src/components/pesticide/SprayCalculator.tsx`: the two `localDateString()` calls (kept-age warning, `closeKeptMix` dump date) use `todayInCourseTimeZone(timeZone)` from the hook; drop the `localDateString` import when unused.

### Left alone, with a reason

- `src/lib/tankHold.ts` `localDateString` and its tests: stays exported and unchanged; it is the browser-local helper its test pins.
- `src/lib/licenses.ts` `todayIso` and `StaffPage.tsx:141` printed label: staff license status is a local-parts rule with its own tests; not the header date or a new-record default.
- `ManageScheduleModal.tsx`, `RightPanel.tsx`: per-browser schedule day-of-week, not the header date.
- `SprayCalculator.tsx:764-769` print stamp and `PesticidePage.tsx:683` printed label: print timestamps, not record defaults.
- `PesticidePage.tsx:626,759` and `PesticideEventRow.tsx:30`: display formatting of stored `YYYY-MM-DD` strings; they do not read today's date.

## Tests

New `turfsheet-app/src/lib/courseDate.test.mjs` (node:test style like `tankHold.test.mjs`), importing `./courseDate.ts` directly. Run under both `TZ=UTC` and `TZ=Pacific/Kiritimati` (UTC+14) and require the same results.

1. `courseTimeZone('America/Boise')` -> `America/Boise`; trims `' America/Boise '`; `null`, `undefined`, `''`, `'   '` -> `America/Boise`; `'Mars/Phobos'` -> `America/Boise`.
2. Day-boundary defect: instant `2026-12-24T00:30:00Z` (Dec 23, 5:30 PM MST) -> `todayInCourseTimeZone('America/Boise', instant)` is `2026-12-23` while `instant.toISOString().slice(0,10)` is `2026-12-24`.
3. Midday: `2026-12-24T18:00:00Z` -> `2026-12-24`.
4. Summer DST: `2026-07-04T05:30:00Z` -> `2026-07-03` (11:30 PM MDT).
5. A non-Boise zone is followed, not a hardcoded Boise: `todayInCourseTimeZone('Pacific/Guam', new Date('2026-12-23T20:00:00Z'))` -> `2026-12-24`.
6. `headerDateLabel('America/Boise', new Date('2026-12-24T00:30:00Z'))` -> `Wed Dec 23, 2026`; `headerDateLabel('America/Boise', new Date('2026-01-01T18:00:00Z'))` -> `Thu Jan 1, 2026`.
7. An invalid zone falls back the same way in both functions (`Mars/Phobos` at `2026-12-24T00:30:00Z` -> `2026-12-23`, `Wed Dec 23, 2026`).

## Done when

1. `bash scripts/course/build-demo.sh` from the checkout completes and `select name, default_rate from turfsheet.chemical_products where name = 'Vigil'` prints `0.73` (or `0.7300` numeric). Tank hold columns unchanged (`same_day`, wording, source url).
2. Browser (Playwright) with timezone emulated to UTC+10 (`Australia/Brisbane` or `Pacific/Guam`): the header at http://10.0.1.77:5179/turfsheet/ shows the same Mountain date the server clock gives in America/Boise, and a new spray record form's Date default shows that same date.
3. `npx tsc -b` exit 0; `npx eslint .` 0 errors; all `src/lib/*.test.mjs` files pass (27 baseline + `courseDate.test.mjs` = 28), including `courseDate.test.mjs` under `TZ=UTC` and `TZ=Pacific/Kiritimati`.
4. Committed on `feature/vigil-rate-course-date` off `b44ba3e`, pushed, PR opened with base `feature/leftover-destination` (stacked on #43). No push to `main`, no live BanBury write.
