# Implementation Plan: Let the superintendent define the course

Date: 2026-12-28
Card: TurfSheet demo: let the superintendent define the course (hole count, par per hole, water rate)
Base: `fix/mixes-tab-no-stock-badge` at `ff96e62`. New branch `feature/course-definition`.
App: `/home/wpauser/src/turfsheet/turfsheet-app` (Node v22.24.0).
Demo: shared checkout served at http://10.0.1.77:5179/turfsheet/, runtime config `public/course-config.json` points at the demo API `http://10.0.1.77:54331`.
Demo DB: `supabase_db_turfsheet-demo` on `10.0.1.77:54332`; course `Pinecrest Hills Golf Club`.
Spec: Rulings table of `/srv/obsidian/Bob/WPA-Work/projects/03-turfsheet-spray/2026-12-23-mixes-calculator-inventory-plan.md` (2026-12-28 ruling). Out of scope: Step 4, precise acreage, map geometry/geo files, mix editor, calculator stock comparison.

## Baseline (recorded at ff96e62, 2026-12-28)

- `npx tsc -b` -> exit 0, no output.
- `npx eslint .` -> exit 0, 5 pre-existing `react-hooks/exhaustive-deps` warnings (0 errors).
- `node --test src/lib/*.test.mjs` -> `# tests 53`, `# pass 53`, `# fail 0`.
- Demo `turfsheet.course_settings`: `id=1`, `Pinecrest Hills Golf Club`, `hole_count=18`, `water_rate_gal_per_acre=40.00`.
- Demo ledger tip: `20261228000000|spray_mix_retire`. No `turfsheet.holes` table.
- Demo `turfsheet.course_features`: 90 acreage rows, 18 holes x 5 surfaces, source `estimated`.
- `turfsheet.course_settings` RLS: SELECT for every authenticated user; INSERT/UPDATE/DELETE only when `current_staff_id()` has role `administrator` or `superintendent` (20261221000300). Grants: SELECT, INSERT, UPDATE, DELETE to authenticated and service_role; anon nothing.

## Item 1: Migration `turfsheet.holes`

New `supabase/migrations/20261228010000_course_holes.sql` (header comment: purpose, date, rollback path, no BEGIN/COMMIT because `migrate.py` owns the transaction):

- `CREATE TABLE IF NOT EXISTS turfsheet.holes (hole_number INTEGER PRIMARY KEY, par SMALLINT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), CHECK (hole_number BETWEEN 1 AND 27), CHECK (par IS NULL OR par BETWEEN 3 AND 6))`.
- Comments on table and both columns.
- `ENABLE ROW LEVEL SECURITY`; policies for authenticated matching `course_settings`: SELECT `USING (true)` for every signed-in user; INSERT/UPDATE/DELETE only for `lower(btrim(s.role))` in administrator/superintendent via `turfsheet.current_staff_id()`.
- Grants: SELECT, INSERT, UPDATE, DELETE to authenticated and service_role; `REVOKE ALL ... FROM anon` (the baseline default privileges would otherwise hand anon the table).
- `updated_at` trigger using `turfsheet.update_updated_at_column()`.
- Seed `generate_series(1, COALESCE((SELECT hole_count FROM turfsheet.course_settings WHERE id = 1), 18))` with par NULL, `ON CONFLICT (hole_number) DO NOTHING`. No par card is seeded; no BanBury name or par appears.

New `supabase/rollback/20261228010000_course_holes.down.sql`: drop the table (policies, grants and trigger go with it), `NOTIFY pgrst, 'reload schema'`. Note that every par entered is lost; hole acreage in `course_features` and `course_settings.hole_count` are untouched.

Apply to the demo course with `python3 scripts/course/migrate.py supabase/migrations/20261228010000_course_holes.sql --course demo --dry-run` first, then without `--dry-run`. The runner writes the ledger row `supabase_migrations.schema_migrations(20261228010000, course_holes, ...)`. Read it back. Do not rebuild the demo stack and do not run `supabase db push`.

### Unplanned second migration: course_settings check grants

Applying the hole migration exposed a pre-existing demo bug: `20261224000000_inventory_stock.sql` added two CHECK constraints to `course_settings` calling `turfsheet.stock_role_list_ok(TEXT[])` and `turfsheet.leftover_destinations_ok(TEXT[])`, and revoked EXECUTE on both from PUBLIC without granting it back. CHECK constraints run as the signed-in role, so every signed-in INSERT or UPDATE on `course_settings` failed with `42501 permission denied for function stock_role_list_ok`; the Settings page could not save `hole_count`, `water_rate_gal_per_acre` or anything else. Item 1 is impossible without this grant.

`supabase/migrations/20261228020000_course_settings_check_grants.sql` grants EXECUTE on both pure validation functions to `authenticated` (the role the course_settings write policy already allows for Administrator and Superintendent). Its rollback revokes them. Ledger row `20261228020000 course_settings_check_grants`.

## Item 2: Pure module `turfsheet-app/src/lib/holeSurfaces.ts`

No runtime imports beyond `import type { SpraySurface }`.

- `SPRAY_SURFACES: SpraySurface[]` = fairway, approach, tee, green, collar.
- `MIN_PAR = 3`, `MAX_PAR = 6`, `HOLE_COUNT_OPTIONS = [9, 18, 27]`.
- `surfacesForHole(par)` — all five when `par` is null/undefined/not 3; everything except `fairway` when `par === 3`.
- `surfacesForHoles(holes, parByHole)` — union of `surfacesForHole` over the selected holes, in `SPRAY_SURFACES` order; no selected holes returns all five, so the screen is exactly as it is today.
- `parTotal(parByHole, holeCount?)` — sum of pars that are set (integers 3..6) among holes 1..holeCount; blank adds nothing.
- `parsSetCount(parByHole, holeCount)` — how many of 1..holeCount have a par set.
- `holeCountChange(newHoleCount, existingHoleNumbers)` -> `{ add: number[], hide: number[] }` — `add` is every number in 1..newHoleCount with no existing row (growing adds the missing rows); `hide` is existing row numbers above newHoleCount (shrinking hides them). It never deletes: there is no remove/delete field and the function returns numbers only. A hole row and its acreage rows stay when the count shrinks, so a typo fix loses nothing.
- `visibleHoleNumbers(holeCount)` — 1..holeCount.

New `turfsheet-app/src/lib/holeSurfaces.test.mjs`, plain assert style like `courseSettings.test.mjs`, covering: a par 3 hides fairway; a null par changes nothing (all five; `surfacesForHoles([7], {})` all five); a par 3 among mixed holes still offers fairway; par total 71 over 18 holes (4 par 3s, 11 par 4s, 3 par 5s = 12 + 44 + 15 = 71) and blank pars ignored; growing 9 to 18 adds 10..18; shrinking 18 to 9 hides 10..18 and returns no delete list, with a hole 18 acreage row still present in the caller's array.

## Item 3: Settings writers for `hole_count` and `water_rate_gal_per_acre`

`src/lib/courseSettings.ts`:

- `CourseSettingsForm` gains `hole_count: string` and `water_rate_gal_per_acre: string`; row-like gains both columns; `CourseSettingsUpdate` gains both as numbers.
- Defaults 18 and 40 fill a missing row, matching the column defaults.
- `validateCourseSettings`: hole count must be 9, 18 or 27 (`Hole count must be 9, 18 or 27.`); water rate must be a number from 0.01 to 9999.99 (`Water rate must be a number from 0.01 to 9999.99 gallons per acre.`). Same plain message list as the rest of the form.
- `formToCourseSettingsUpdate` sends both numbers.
- `courseSettingsErrorMessage`: a `23514` whose message names `hole_count` or `water_rate_gal_per_acre` gets a plain range sentence; the existing retention message stays for every other `23514`.

`src/pages/Settings.tsx`: add a Hole Count select (9 / 18 / 27) and a Water Rate (gal/acre) number input inside the Course form, beside each other in a two-column grid, with a one-line note. On a saved course row, run `holeCountChange` with the stored hole row numbers and insert the missing rows (`hole_number`, par null) before re-reading `turfsheet.holes`.

`src/lib/pesticideData.ts`: `fetchHoles()` (ordered by `hole_number`), `insertHoles(holeNumbers)` and `saveHolePars(rows)` upserting on `hole_number`.

`src/types/index.ts`: `CourseHole { hole_number: number; par: number | null }`.

Tests in `courseSettings.test.mjs`: valid 9/18/27 accepted; 10 and empty refused; water rate 0, negative, blank and non-numeric refused; 40 and 12.5 accepted; row to form and form to update map both fields.

## Item 4: Par editor on Settings

New `src/components/HoleParEditor.tsx`: takes `holeCount`, the `holes` rows and an `onSaved` callback. Shows holes 1..holeCount (holes above the count stay in the table and are hidden), a select per hole (blank, 3, 4, 5, 6), and the par total beside the title, `Par total 71`, using `parTotal` from the pure module; when some visible holes are blank it also says how many are set (`17 of 18 holes set`), and with none set it shows an em dash. Save validates each value (blank or 3..6) and upserts every visible hole row for the superintendent. A failed save shows a plain message; the role refusal (RLS) reads the same Administrator/Superintendent sentence as course settings.

## Item 5: Par 3 carries no fairway (warn, never block)

`HoleAcreageEditor.tsx`: new `parByHole` prop (default `{}`). For each hole, render only the cells for `surfacesForHole(parByHole[hole])`; a par 3 hole gets a muted "no fairway" cell in place of the Fairway input, and the save loop skips surfaces that are not shown for that hole so an existing fairway acreage row is never deleted by a par change. A blank par leaves every cell exactly as today.

`SprayCalculator.tsx`: load `turfsheet.holes` with the acreage (`fetchHoles`), derive `parByHole`, and compute `offeredSurfaces = surfacesForHoles(selectedHoles, parByHole)`. Surface buttons render from `offeredSurfaces` (Fairways is not offered when every selected hole is a par 3; with no holes selected or all pars blank every surface is offered as today). `effectiveSurfaces = surfaces filtered to offeredSurfaces` drives the acreage filter, the saved group, the area-applied fallback and the recorded `surfaces`. When a selected surface is dropped, a plain warning line names it and says par 3 holes carry no fairway; nothing is refused. Pass `parByHole` to `HoleAcreageEditor`.

## Tests and checks

- `cd /home/wpauser/src/turfsheet/turfsheet-app && node --test src/lib/*.test.mjs` (53 before; new file adds its cases).
- `npx tsc -b`, `npx eslint .`, `npm run build`.
- Demo DB: `select version, name from supabase_migrations.schema_migrations where version = '20261228010000'`, `select count(*), count(par) from turfsheet.holes`, and anon read check `has_table_privilege('anon', 'turfsheet.holes', 'select')` false, plus role write policies read back from `pg_policies`.
- If the dev server on 5179 picks the changes up, open Settings and the calculator (Pesticide) with a demo superintendent login and confirm hole count, water rate, par total and the par 3 fairway rule.

## Do not

- No push to main, no deploy, no demo rebuild, no `npx supabase db push`.
- Nothing written to BanBury's database. No BanBury name, street or par card in demo text or seed.
- Never delete acreage rows on a hole-count change.
- No Step 4 scope.

## Done, verification (2026-12-28, on the demo stack)

- `node --test src/lib/*.test.mjs`: `# tests 54 # pass 54 # fail 0` (53 -> 54 files; `holeSurfaces.test.mjs` has 22 plain assertions, `courseSettings.test.mjs` has 44).
- `npx tsc -b`: exit 0. `npx eslint .`: exit 0, 5 pre-existing warnings, 0 errors. `npm run build`: exit 0 (3.76s).
- Demo ledger: `20261228010000 course_holes` and `20261228020000 course_settings_check_grants` both written by `migrate.py --course demo` after clean dry runs. `turfsheet.holes` holds 18 rows, par NULL on all 18. Policies: SELECT authenticated, INSERT/UPDATE/DELETE authenticated with the Administrator/Superintendent role check. `anon` has no privilege (same as course_settings); `authenticated` has SELECT/INSERT/UPDATE/DELETE. `course_settings` stayed at hole_count 18, water_rate 40.00; `course_features` still 90 rows.
- Signed-in REST checks against the demo API (GoTrue token, schema `turfsheet`): Superintendent Dale reads 18 holes and sets hole 7 par to 3 then back to NULL; par 2 returns `23514`; crew member Emmett reads 18 rows and his PATCH changes nothing. Hole count 9 -> hidden rows 10..18 stay stored; 27 -> `PATCH /rest/v1/course_settings` saves `hole_count` 27, `POST /rest/v1/holes` with rows 19..27 returns 201; back to 18 leaves rows 19..27 stored (deleted again after the check so the demo is at 18). Water rate 45.5 saves as Administrator, 0 returns `23514`. Demo row restored to 18 / 40.00 and pars NULL.
- Could not open the app in a browser from this run: `browser_exec` is blocked in an unattended kanban turn. The running Vite server on 5179 serves this checkout; the signed-in REST checks above cover the read and write paths the Settings page and calculator call.
