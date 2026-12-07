# TurfSheet pass: export, REI clock + notice sign, history (plan v2)

Base commit: 1b39b8f. Branch: feature/turfsheet-export-rei-clock.
Source order: /srv/obsidian/Bob/WPA-Work/projects/03-turfsheet-spray/2026-12-05-oscar-work-order-rei-clock.md
Approved by Christopher 2026-12-05, with Paul's review folded in. Tests: node only, mocked data. No test Supabase project exists.
No deploy, no merge, no `supabase db push`, no migration in this pass.

## Changes from the order
- NO REI SQL view and NO migration. clear_at is a pure function in app code (America/Boise, regex guard on time, zero or missing REI = no clear time).
- Storage sign (order item 4) is HELD. Christopher parked it. Do not build it.
- Paged fetch orders by id as the final tie-breaker. Log page also uses the paged fetch.
- CSV row count = product lines + childless events. CSV uses raw values (ISO dates, empty cells), headers from PESTICIDE_LOG_COLUMNS only, plus staff names.
- buildPesticideLogFilename gets an extension parameter. No second builder.
- New logic lives in import-free modules so node tests import the real code (node 22 strips .ts types; verify with `node --version` and one import before relying on it).
- History hides entries whose diff is empty after dropping updated_at.
- REI notice sign is PORTRAIT letter. Labeled "label re-entry notice", never a WPS posting.
- Item 5 retention stays 2 years, no change. Item 6 course two is not a build.

## Cards, in order
1. Paged fetch (pesticidePaging, pesticideData, PesticidePage switches both calls). Test: node src/lib/pesticidePaging.test.mjs.
2. CSV + archive export, two buttons, respects the date filter.
3. REI clock (lib/reiClock) + open-areas banner. Test: node src/lib/pesticideApplication.test.mjs plus DST case.
4. REI notice sign, printable from a record and a banner row.
5. History panel (lib/auditDiff, read-only fetch).

## Christopher's own checks (not agent-doable)
Excel screenshot, REI library populated (`rei_hours` count), real-spray screen check on live data.
