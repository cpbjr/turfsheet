# TurfSheet demo: neutral map file names and no BanBury strings in the served geo files

Date: 2026-12-23
Branch: `turfsheet/t_4497c8ff-turfsheet-demo-neutral-map-files` (cut from `feature/leftover-destination` at `6679349`)

## Why

The demo at http://10.0.1.77:5179/turfsheet/ is shown to other courses under a
fictional course name (Pinecrest Hills Golf Club). The app code and seed data
already use that name. The two geo files the app fetches still carry the real
course name, street address, and the word `banbury` in the URL path, which a
visitor sees in the network tab.

## Base and baseline

- Base: `6679349` (`feature/leftover-destination`, served by the vite dev
  server on port 5179 from the shared checkout).
- Test command: `cd turfsheet-app && for f in src/lib/*.test.mjs; do node "$f"; done`
- Baseline: 24/24 test files pass.
- Full check: `npx tsc -b`, `npx eslint .` (0 errors).

## Changes

1. `turfsheet-app/public/geo/banbury-course-v1.geojson` -> `course-v1.geojson`.
   Drop `properties.course` and `properties.address`. Change top-level
   `name` from `banbury-course-v1` to `course-v1` (it still carried the real
   name, which the parent card's commit `e020479` left in). Keep `center`,
   `source`, `generated`, `accuracy_note`, `version`, `coverage` and all
   geometry byte-for-byte. The clubhouse feature's `properties.name`
   (`Banbury Golf Club`) becomes `Clubhouse`: it is a property, not geometry,
   and the served file must carry no real name.
2. `turfsheet-app/public/geo/banbury-irrigation-v1.geojson` ->
   `irrigation-v1.geojson`. Drop `properties.name` and `properties.course`.
   Keep `version`, `crs`, `note`, `updated`, `feature_count`, `features`.
3. Update URLs and every reference to the old file names:
   - `turfsheet-app/src/lib/courseGeometry.ts` (`GEO_URL`, `IRRIGATION_GEO_URL`)
   - `turfsheet-app/src/lib/courseGeometry.placeYards.test.mjs` (geo path)
   - `turfsheet-app/src/types/courseMap.ts` (doc comment)
   - `scripts/import_irrigation_features.py` (`GEO_OUT`)
   - `scripts/generate-pin-handout-pdfs.mjs` (geo path)

## Done when

1. `curl http://10.0.1.77:5179/turfsheet/geo/course-v1.geojson` -> 200, no
   `course` or `address` in `properties`; same for `irrigation-v1.geojson`.
2. `grep -i` for `banbury` and `marypost` in both served files -> nothing.
3. Maps page loads the course map from `/turfsheet/geo/course-v1.geojson`.
4. All 24 `src/lib/*.test.mjs` pass, `npx tsc -b` clean, `npx eslint .` 0 errors.
5. Committed, pushed, PR stacked on #43.

## Hard stops

- Demo branch only. No push to `main`. No migration, write, or deploy to
  BanBury's live project.
- Geometry unchanged. Only properties and file name.
- Do not commit `turfsheet-app/public/course-config.json`.
