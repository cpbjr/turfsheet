# Baseline reconciliation

`courses/baseline/20261220000000_baseline.sql` is the shape of the live
`turfsheet` schema as it stood on 2026-12-19. The 77 files in
`supabase/migrations/` are history: they are not a build path, and only four of
their versions ever appear in the live migration ledger.

This file records the three differences that matter, so nobody later assumes the
migrations folder can rebuild the database.

Every count and every row below came from a script run over the files, not from
memory. The script is reproduced at the bottom.

Source files, both read only, both outside the repo:

- `/home/wpauser/src/turfsheet-staging/phase0/live-turfsheet-schema.sql`
  (`pg_dump --schema-only --schema=turfsheet --no-owner`, 3,233 lines)
- `/home/wpauser/src/turfsheet-staging/phase0/live-versions.txt` and
  `repo-versions.txt`

---

## (a) In the baseline, created by no migration file

Objects that exist in the live schema and in the baseline, but that no file in
`supabase/migrations/` creates. Name matching accepts quoted identifiers, and
treats `<table>_id_seq` as created when a file creates `<table>`, because a
`SERIAL` column makes that sequence implicitly.

| object | type | created by the 77 files |
|---|---|---|
| `memory_chunks` | table | no |
| `memory_documents` | table | no |
| `memory_events` | table | no |
| `match_memory_chunks` | function | no |
| `idx_memory_chunks_category` | index | no |
| `idx_memory_chunks_doc` | index | no |
| `idx_memory_chunks_embedding` | index | no |
| `idx_memory_chunks_tenant` | index | no |
| `idx_memory_docs_category` | index | no |
| `idx_memory_docs_source_hash` | index | no |
| `idx_memory_docs_tenant` | index | no |
| `idx_memory_events_created` | index | no |
| `memory_chunks_service_all` | policy | no |
| `memory_docs_service_all` | policy | no |
| `memory_events_service_all` | policy | no |
| `maintenance_issues_issue_number_seq` | sequence | no |

Baseline objects total: 137. Baseline objects with no creating statement: 16.

Two more differences that are not objects of their own but are equally
unreproducible from the repo:

- **Extension placement.** The live project has `vector` (pgvector) installed in
  the `turfsheet` schema, not in `extensions`, and `postgis` in `extensions`. The
  memory tables store `turfsheet.vector(384)` and the ivfflat index is built on
  `turfsheet.vector_cosine_ops`. The baseline creates both extensions in those
  schemas, in a block marked as outside the turfsheet schema.
- **`maintenance_issues_issue_number_seq`.** The baseline has it in `turfsheet`.
  `20260224200000_create_maintenance_schema.sql` created
  `maintenance.issues_issue_number_seq` instead, back when the table lived in the
  `maintenance` schema. The consolidation into `turfsheet` carried the sequence
  across, and no file records that.

## (b) In a migration file, missing from the baseline

Objects a migration file creates that the built schema does not have. Every one
of these was dropped, renamed, or moved into a schema the baseline does not
include (`maintenance`, `public`).

| object | first file that creates it | in the baseline |
|---|---|---|
| `execute_sql` | `20260204080400_add_sql_execution_function.sql` | no |
| `second_job_assignments` | `20260211142821_create_second_job_assignments.sql` | no |
| `idx_pesticide_app_product` | `20260224000000_create_pesticide_applications.sql` | no |
| `idx_issues_created_at` | `20260224200000_create_maintenance_schema.sql` | no |
| `idx_issues_issue_number` | `20260224200000_create_maintenance_schema.sql` | no |
| `idx_issues_priority` | `20260224200000_create_maintenance_schema.sql` | no |
| `idx_issues_reporter` | `20260224200000_create_maintenance_schema.sql` | no |
| `idx_issues_status` | `20260224200000_create_maintenance_schema.sql` | no |
| `banbury_pin_sets_anon_all` | `20260728140000_create_banbury_pin_sets.sql` | no |

Objects a migration file creates that the baseline lacks: 9.

`execute_sql` is the one that deserves attention: it is a function the repo
believes it created, and the live database does not have it. Nothing in the
baseline calls it.

## (c) Migration versions: repo files against the live ledger

| measure | count |
|---|---|
| ledger versions read from the live project | 76 |
| migration files in `supabase/migrations/` | 77 |
| versions in both | 4 |
| repo versions missing from the ledger | 73 |
| ledger versions with no repo file | 72 |

The four versions in both: `20260728120000`, `20260728140000`,
`20260728140100`, `20261219000000`.

Read that as: the repo's files and the live ledger are two unrelated histories
that happen to touch at four points. Seventy-three repo files were never applied
to the live project under those version numbers, and seventy-two ledger rows
were produced by files that are not in the repo. Applying the migrations folder
to a fresh database would produce something that is not today's schema, which is
why the baseline exists and why the runner only applies versions above
`20261220000000`.

The 73 repo versions missing from the ledger (printed by the script, five per
line, 73 numbers in all):

```
20260204080000 20260204080100 20260204080200 20260204080300 20260204080400
20260204151044 20260204214907 20260204215327 20260204215328 20260205
20260206 20260207 20260208 20260209 20260211142728
20260211142801 20260211142821 20260211163800 20260211170000 20260211170100
20260211170200 20260211170300 20260211180000 20260211180100 20260213004141
20260213020313 20260214213817 20260214214606 20260215034951 20260216000000
20260216145434 20260216150449 20260216150604 20260216150709 20260216153226
20260224000000 20260224100000 20260224100001 20260224200000 20260224233440
20260224233903 20260225000333 20260225040700 20260225041632 20260225045013
20260225053426 20260225060000 20260225125534 20260225125849 20260225131413
20260225133232 20260225135135 20260225140129 20260225142135 20260225222126
20260225222127 20260226000000 20260226000100 20260226100000 20260301000000
20260309000000 20260321145300 20260531000000 20260728120100 20260807200000
20260808030000 20260810000000 20260812000000 20260812100000 20260812100100
20260812100200 20260812100300 20260915114937
```

## What this means for later cards

- Never point `supabase db push`, `supabase db reset`, or `supabase db diff` at
  this repo's `supabase/migrations/`.
- New schema changes go in a new file with a version above `20261220000000` and
  are applied with `scripts/course/migrate.py`.
- The baseline is the reference shape. `scripts/course/verify-baseline.sh`
  proves a built database still matches it.

## The script behind these numbers

Saved outside the repo at
`/home/wpauser/.hermes/profiles/cody/cache/scratch/reconcile.py`. It reads the
baseline, the 77 migration files and the two version lists, then prints the three
tables above. Run it with `python3 reconcile.py`.
