# Implementation Plan: Demo two pages (Staff, Chemicals), BanBury name out of the app

## Task Overview

Pare the TurfSheet demo to the chemicals product: a per-course page allowlist read
from `course-config.json`, hardcoded BanBury names replaced with the course's own
`course_settings.course_name` (or a neutral string), and the pop-up blocked
messages naming the actual host.

Owner ruling (Christopher, 2026-12-23, via Bob): demo only. The allowlist lives in
the demo's gitignored `course-config.json`. BanBury's deploy keeps its config
(no `pages` key, full nav) and its app still reads BanBury on those surfaces
because the names come from `course_settings.course_name`. Do not commit a
`course-config.json` and do not push `main`.

## Baseline

- Repo: `/home/wpauser/src/turfsheet`, branch `phase2/2d-deferred-due` at `f834c00`.
- App: `/home/wpauser/src/turfsheet/turfsheet-app`.
- Node v22.24.0.
- Tests: `for f in src/lib/*.test.mjs; do node "$f" || echo FAIL $f; done` -> 20 files pass,
  `courseConfig.test.mjs` 13 checks.
- `npx tsc -b` clean; `npx eslint .` 0 errors, 5 existing hook warnings.
- Demo dev server: `http://10.0.1.77:5179/turfsheet/`, serving this checkout.

## Change 1: page allowlist in course-config.json

### `src/lib/courseConfig.ts`

- Export `KNOWN_PAGE_IDS = ['dashboard','calendar','staff','jobs','equipment','pesticide','irrigation','maintenance','projects','maps','pins','docs','training','settings'] as const`.
- Add `pages?: string[]` to `CourseConfig`.
- `parseCourseConfig(input)`:
  - `pages` absent: do not include a `pages` key in the result (existing shape test stays green).
  - `pages: []`: treated as full nav; do not include a `pages` key.
  - `pages` not an array: throw Error naming `course-config.json` and `pages`.
  - entry not a string or not in `KNOWN_PAGE_IDS`: throw Error naming
    `course-config.json` and the bad id (e.g. `course-config.json: pages contains unknown page id "foo".`).
  - valid non-empty array: return `pages: [...entries]` in the given order.
- Export `pageAllowed(pages: string[] | undefined, id: string): boolean`:
  true when `pages` is absent or empty, otherwise `pages.includes(id)`.
- Existing extra-field stripping stays: keys in result are `supabaseUrl`,
  `supabasePublishableKey`, and `pages` only when non-empty.

### `src/lib/courseConfig.test.mjs`

Add checks (keep all 13 existing):
- field absent: parsed object has no `pages` key; `pageAllowed(undefined, 'maps')` true.
- empty array: parsed object has no `pages` key; `pageAllowed([], 'maps')` true.
- good list `['staff','pesticide']`: returned in order; `pageAllowed` true for staff/pesticide, false for maps.
- unknown id: throws and names `course-config.json` and the bad id.
- non-array `pages`: throws and names `course-config.json` and `pages`.
- empty string entry: throws and names the file.

### `src/main.tsx`

Pass the parsed allowlist to the app: `<App pages={config.pages} />`.

### `src/components/layout/Sidebar.tsx`

- Add prop `allowedPages?: string[]`.
- Filter `topNav` and `bottomNav` by `pageAllowed(allowedPages, item.id)`.
- `logoutItem` is always rendered, never filtered.
- With `['staff','pesticide']`: Staff and Chemicals in top nav only; bottom nav empty; Logout stays.

### `src/App.tsx`

- Add prop `pages?: string[]`.
- Build the route table keyed by page id so ids match the nav ids. Canonical paths:
  `dashboard` -> `/`, `calendar` -> `/calendar`, `staff` -> `/staff`,
  `jobs` -> `/jobs`, `equipment` -> `/equipment`, `pesticide` -> `/pesticide`,
  `irrigation` -> `/irrigation`, `maintenance` -> `/maintenance`,
  `projects` -> `/projects`, `maps` -> `/maps`, `pins` -> `/pins`,
  `docs` -> `/docs`, `training` -> `/training`, `settings` -> `/settings`.
- When `pages` is absent or empty: render exactly today's routes
  (`/`, `/whiteboard`, `/classic`, all pages, `/logout`, `*` -> DashboardPage).
- When `pages` is non-empty:
  - Only allowed page routes, plus `/logout`, are rendered.
  - `/` and `*` land on the first allowed id in the order given:
    `<Navigate to={firstPath} replace />`. `['staff','pesticide']` -> `/staff`.
    A direct load of a hidden path (`/maps`) hits `*` and lands on `/staff`.
  - If the first allowed id is `dashboard`, `/` renders DashboardPage (no redirect loop).
    If `dashboard` is allowed but not first, `/` redirects to the first id as above.
  - `/logout` stays reachable.

### Demo `course-config.json`

- Oscar edits the gitignored `/home/wpauser/src/turfsheet/turfsheet-app/public/course-config.json`
  after the code lands to add `"pages": ["staff","pesticide"]`.
- Cody must not edit or commit `course-config.json` or anything under `public/`.

## Change 2: BanBury's name out of the app

`courseSettings` is not in `SettingsContext`; it is loaded with
`fetchCourseSettings()` from `src/lib/pesticideData.ts` (PesticidePage already
does this at `src/pages/PesticidePage.tsx:66`). MapsPage and PinsPage fetch it
too and fall back to a neutral word when null/unset.

- `src/pages/MapsPage.tsx:169`: load course settings on mount (`fetchCourseSettings`,
  swallow errors to fallback); subtitle reads
  `${courseName || 'Course'} ops map · layers + irrigation · not a survey`.
  Pass `courseName` to `PrintSheet`.
- `src/pages/PinsPage.tsx:124`: load course settings on mount the same way;
  subtitle reads `Plan, set, and deliver ${courseName || 'course'} pin sheets · yards table or map`.
  Pass `courseName` to `PrintSheet`.
- `src/components/maps/PrintSheet.tsx`: add `courseName?: string` prop; `<h1>` renders
  `{courseName || 'Golf Course'}`; pass `courseName` to `openPinSheetPrintWindow`.
- `src/lib/pinSheetPrintHtml.ts`: add `courseName?: string` to `PinSheetPrintInput`;
  `<title>${esc(label)} · ${esc(courseName)} pin sheet</title>` with `courseName = input.courseName?.trim() || 'Golf Course'`;
  `<h1>${esc(courseName)}</h1>`.
- `src/components/maps/CourseMap.tsx:509`: `aria-label="Golf course map"` (neutral; map engine has no settings access).
- Comment-only sweeps: `src/lib/courseGeometry.ts:2`, `src/types/courseMap.ts:1`,
  `src/types/index.ts:533`, `src/components/pesticide/PesticideForm.tsx:571`.
- Leave untouched: `public/geo/banbury-course-v1.geojson`,
  `public/geo/banbury-irrigation-v1.geojson`, their `GEO_URL` / `IRRIGATION_GEO_URL`
  constants and test path, `banbury_pin_sets`, `banbury_pin_draft_v1`,
  `banbury_pin_set_by_token` (live DB names), and test fixtures that use a
  sample course name.

## Change 3: pop-up blocked message

- `src/pages/PesticidePage.tsx:364`:
  `` `Pop-up blocked — allow pop-ups for ${window.location.host} to print the log.` ``
- `src/pages/PesticidePage.tsx:424`:
  `` `Pop-up blocked — allow pop-ups for ${window.location.host} to print the REI notice.` ``
- No `whitepine-tech` remains in `src`.

## Files touched

- `turfsheet-app/src/lib/courseConfig.ts`
- `turfsheet-app/src/lib/courseConfig.test.mjs`
- `turfsheet-app/src/main.tsx`
- `turfsheet-app/src/components/layout/Sidebar.tsx`
- `turfsheet-app/src/App.tsx`
- `turfsheet-app/src/pages/MapsPage.tsx`
- `turfsheet-app/src/pages/PinsPage.tsx`
- `turfsheet-app/src/components/maps/PrintSheet.tsx`
- `turfsheet-app/src/lib/pinSheetPrintHtml.ts`
- `turfsheet-app/src/components/maps/CourseMap.tsx`
- `turfsheet-app/src/lib/courseGeometry.ts`
- `turfsheet-app/src/types/courseMap.ts`
- `turfsheet-app/src/types/index.ts`
- `turfsheet-app/src/components/pesticide/PesticideForm.tsx`
- `turfsheet-app/src/pages/PesticidePage.tsx`

## Testing plan

1. `cd /home/wpauser/src/turfsheet/turfsheet-app && for f in src/lib/*.test.mjs; do node "$f" || echo FAIL $f; done` — all pass; courseConfig covers pages absent, empty, good list, unknown id, non-array.
2. `npx tsc -b` clean; `npx eslint .` 0 errors (5 existing hook warnings fine).
3. Demo with `"pages": ["staff","pesticide"]`: sidebar shows Staff, Chemicals, Logout only; `/` lands on `/staff`; direct `/maps` lands on `/staff`.
4. With no `pages` key: full 15-route nav as today (verify by temporarily removing the key or with a separate config check — remember to restore the demo key afterward).
5. No hardcoded BanBury UI strings remain in `src` (only geo filenames, live DB identifiers, and test fixtures).
6. Pin sheet print header uses the course name (Pinecrest Hills), not BanBury, proved with a test of `buildPinSheetPrintHtml` passing `courseName: 'Pinecrest Hills'` (or direct node check).
7. Ricky reviews the diff (Medium tier, minimax/minimax-m3).

## Done when

- All checks above pass, committed on `phase2/2d-deferred-due` (never `main`), pushed to `origin-https`.
- Demo config on Beelink carries `"pages": ["staff","pesticide"]` (gitignored, uncommitted).
