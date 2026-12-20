# Courses

One database per course. This folder holds the course-independent parts: the
baseline schema every course starts from, the demo course, the course registry,
and the tooling that builds and migrates a course database.

## Build the demo, one command

```bash
bash scripts/course/build-demo.sh
```

That is the whole thing. It stops and deletes any previous demo stack, starts a
fresh one, builds the schema, seeds it, creates the demo logins and prints the
row counts. Running it twice from scratch gives the same counts.

Then check it still matches the baseline:

```bash
bash scripts/course/verify-baseline.sh
```

After card 0b the demo is intentionally ahead of the baseline, so that script no
longer compares the demo to the baseline. It builds a throwaway database inside
the same Postgres, applies only the baseline to it, dumps that, and compares the
dump to the baseline. The scratch database is dropped on exit, including on
failure. The checks for the objects outside the `turfsheet` schema (extensions,
buckets, storage policies) still run against the real demo database, and a final
check confirms the demo's runner ledger holds exactly the migration files above
the baseline.

## The app's runtime config

The app reads its Supabase URL and publishable key from `course-config.json`
beside the built `index.html`, at run time. One build, one file per deploy.

```bash
cp turfsheet-app/public/course-config.example.json turfsheet-app/public/course-config.json
# then put the course's real URL and publishable key in that file
```

- `turfsheet-app/public/course-config.example.json` is committed and holds
  placeholder values.
- `turfsheet-app/public/course-config.json` is git-ignored. Never commit it.
- A missing file, a body that is not JSON, or a bad field renders a plain error
  page that names `course-config.json`. The app mounts nothing else.
- No `VITE_SUPABASE_*` variable is read anywhere: `src/lib/supabase.ts` exports
  `initSupabase(config)` and the live `supabase` binding, and `src/main.tsx`
  fetches and validates the file before it imports the app.
- The Google Maps key is still a build-time env var. It is not a course
  credential.

## Migrations above the baseline

| File | What it adds |
|---|---|
| `20261220000100_noop_runner_test.sql` | Proves the runner and the ledger: a comment change only |
| `20261220100000_course_settings_logins_retention_rules.sql` | `state_rules`, `state_record_elements`, `state_license_terms` with the Idaho rows, the new `course_settings` columns and their state retention trigger, `staff.login_email` with `current_staff_id()`, and `enforce_pesticide_retention()` reading `retention_years` from the setting |
| `20261220200000_notifications_outbox.sql` | `notifications` (the outbox) and `notification_preferences`, `staff.email`, `notification_channels()`, and the two functions the sender calls: `claim_notifications()` and `finish_notification()` |

Its undo is `supabase/rollback/20261220100000_course_settings_logins_retention_rules.down.sql`,
run by hand, one statement set at a time. The 0c migration's undo is
`supabase/rollback/20261220200000_notifications_outbox.down.sql`, the same way.

## SQL tests for the retention and login rules

```bash
bash scripts/course/test-0b-sql.sh
```

- Runs against the demo database, every case inside a transaction that ends in
  `ROLLBACK`, so the demo is unchanged afterwards. It prints the row counts of
  `course_settings`, `staff` and `pesticide_applications` before and after and
  fails if they differ.
- Cases: the Idaho state rows read back, `retention_years` below 2 or below the
  state minimum is refused, the delete trigger follows the setting, staff with
  no login email are fine but duplicates are refused, `current_staff_id()`
  resolves each demo login and returns null for an unknown email, and `anon` can
  neither read nor write the state tables.
- `DB_NAME=<database>` runs the same cases against another database in the demo
  Postgres. Used once to show them failing against a baseline-only database,
  where none of these objects exist.

## The notification outbox, its SQL tests, and the sender

The 0c migration adds the outbox (`notifications`), the per-person channel
preferences (`notification_preferences`), `staff.email`, and three functions.
The app may read only its own outbox rows and may edit only its own preferences.
Nothing but `service_role` writes an outbox row, through `claim_notifications()`
and `finish_notification()`.

```bash
bash scripts/course/test-0c-sql.sh
```

Same shape and safety as the 0b tests: the demo database only, every case in a
transaction that ends in `ROLLBACK`, the row counts of `notifications`,
`notification_preferences`, `staff` and `pesticide_applications` printed before
and after and required equal. The one case that needs two connections, the
`SKIP LOCKED` proof, commits two rows with a test-only event type and deletes
them at the end of that case. `DB_NAME=<database>` overrides the database, so the
cases can be shown red against a database without the migration.

The sender and its tests live in `oldtom/notify/`:

```bash
python3 -m unittest oldtom/notify/test_send_notifications.py -v
oldtom/notify/install.sh <profile-name> --dry-run
```

`oldtom/notify/README.md` has the environment names, the install step, what the
sender prints, and the `NOTIFY_ALLOWED_RECIPIENTS` safety switch. The tests use a
fake PostgREST, a fake SMTP server on 127.0.0.1 and a fake `hermes` on PATH, so
they need no database and no network.

## Where things live

| Path | What it is |
|---|---|
| `courses/baseline/20261220000000_baseline.sql` | The live `turfsheet` schema, once, as the shape every course starts from |
| `courses/baseline/RECONCILE.md` | How the baseline differs from the 77 files in `supabase/migrations/` |
| `courses/demo/supabase/config.toml` | The demo course's own Supabase project (not the repo's `supabase/` folder) |
| `courses/demo/seed/` | Demo data, plus `chemical_products.csv` |
| `courses/registry.json` | Every course the tooling knows: host, port, database, user, kind |
| `scripts/course/build-demo.sh` | Build the demo from scratch |
| `scripts/course/verify-baseline.sh` | Prove the baseline still reproduces the schema, in a scratch database |
| `scripts/course/migrate.py` | Apply one migration file to one course |
| `scripts/course/test_migrate.py` | Unit tests for the runner, no database needed |
| `scripts/course/test-0b-sql.sh` | The retention, login and state-rule SQL cases |

## The course registry

`courses/registry.json` is a JSON array. One object per course.

```json
[
  {
    "slug": "demo",
    "name": "Pinecrest Hills Golf Club (demo)",
    "db_host": "10.0.1.77",
    "db_port": 54332,
    "db_name": "postgres",
    "db_user": "postgres",
    "vault_item": "TurfSheet Demo DB",
    "kind": "demo",
    "runner_enabled": true,
    "password_file": "/home/wpauser/.config/turfsheet-demo/db-password"
  },
  {
    "slug": "banbury",
    "name": "Banbury Golf Club (live)",
    "db_host": "set in phase 3",
    "db_port": 5432,
    "db_name": "postgres",
    "db_user": "postgres",
    "vault_item": "TurfSheet Banbury DB",
    "kind": "live",
    "runner_enabled": false
  }
]
```

| Field | Meaning |
|---|---|
| `slug` | The name you pass to `migrate.py --course` |
| `name` | Human label |
| `db_host`, `db_port`, `db_name`, `db_user` | How to reach the database |
| `vault_item` | The Vaultwarden item name that holds the password. A name, never a value |
| `kind` | `demo` or `live` |
| `runner_enabled` | `false` means the runner refuses the course and touches nothing |
| `password_file` | Optional. A path to a mode-600 file holding the password. A path, never a value |

The live course carries `runner_enabled: false` and a placeholder host on
purpose: nothing in this repo can connect to it by accident until Phase 3 turns
it on.

## The migration runner

```bash
python3 scripts/course/migrate.py <migration.sql> --course <slug>
python3 scripts/course/migrate.py <migration.sql> --all
python3 scripts/course/migrate.py <migration.sql> --course demo --dry-run
```

- Version comes from the filename's leading digits, name from the rest:
  `20261220000100_noop_runner_test.sql` is version `20261220000100`, name
  `noop_runner_test`.
- A course whose registry entry has `runner_enabled` false is refused, by name,
  before anything connects.
- The password comes from `COURSE_DB_PASSWORD_<SLUG>` (upper-cased, dashes to
  underscores), then from the registry's `password_file` if that file exists,
  then from `bw get password "<vault_item>"`. If none of those work it stops with
  a plain message. The password travels to psql in `PGPASSWORD` and is never in
  argv, in output, or in a log line.
- A real run: the file and the ledger row go in one transaction, then commit,
  then the runner reads the row back and prints it.
- A dry run: the file runs inside a transaction and is rolled back. No ledger
  row, and nothing else changes, because the ledger table is created inside that
  same transaction.
- A version already in `supabase_migrations.schema_migrations` is skipped and
  reported.
- With `--all`, the first failure stops the run and names the course.
- Exit codes: 0 success, 1 a migration failed, 2 usage or refusal (no database
  work done).

A migration file must not carry its own `BEGIN`, `COMMIT` or `ROLLBACK`: the
runner owns the transaction.

Test the runner without a database:

```bash
python3 -m unittest scripts/course/test_migrate.py
```

## Demo stack facts

| Fact | Value |
|---|---|
| Supabase CLI | v3.7.0, pinned, installed at `/home/wpauser/.local/bin/supabase` |
| CLI download | `https://github.com/supabase/cli/releases/download/v3.7.0/supabase_3.7.0_linux_amd64.tar.gz` |
| SHA-256 of the binary | `ef599a14cb1fb176fea805def6a55b577c47ab59723717ea91bf81367ca91b3d` |
| Project id | `turfsheet-demo` |
| App API | `http://10.0.1.77:54331` |
| Database | `10.0.1.77:54332`, database `postgres`, user `postgres` |
| Studio | `http://10.0.1.77:54333` |
| Mailpit | `http://10.0.1.77:54335` |
| Analytics | `http://10.0.1.77:54337` |

Ports 54331 to 54339 only. Nothing binds 10.0.1.70: that address is not on this
host, and the stack publishes on `0.0.0.0`, so `ss -ltn` shows
`0.0.0.0:54331`, `:54332`, `:54333`, `:54335` and `:54337` and no `10.0.1.70`
listener at all.

Port map inside `courses/demo/supabase/config.toml`: API 54331, database 54332,
Studio 54333, edge runtime inspector 54334, Mailpit 54335, pooler 54336
(disabled), analytics 54337, 54338 reserved, db diff shadow database 54339.

## Generated files, all outside the repo

Nothing under `/home/wpauser/.config/turfsheet-demo/` is ever committed. All of
it is mode 600 in a mode 700 directory.

| File | What it holds |
|---|---|
| `db-password` | The generated password for the `postgres` and `supabase_admin` roles |
| `jwt-secret` | The generated JWT secret, handed to the CLI through `env(TURFSHEET_DEMO_JWT_SECRET)` |
| `keys.env` | `supabase status -o env` output: anon key, service role key, publishable and secret keys |
| `demo-users.txt` | The seven demo logins: staff id, name, `@example.test` address, generated password |

`build-demo.sh` prints the paths, never the contents.

## Two things that were harder than the plan said

**1. The stack cannot come up healthy on an empty database.** `api.schemas`
includes `turfsheet`, and PostgREST refuses to serve a schema that does not exist
yet. The CLI's health check then fails and stops the whole start. The build starts
the stack with `--ignore-health-check`, applies the baseline, and then waits for
the API to return 200 before it reports success. It is the only reason the build
is not a straight `supabase start`.

**2. Changing the database password breaks Studio's database views.** The card
asks for the CLI's published default password to be replaced with a generated
one, and CLI v3.7.0 has no config field for the database password, so the build
runs `ALTER ROLE`. Two consequences:

- In the local stack `postgres` is not the superuser, `supabase_admin` is. The
  build makes `postgres` a superuser first, which is how the hosted project
  already is, so the baseline is owned by `postgres` and the runner behaves the
  same here as it will in production.
- Studio's `pg-meta` container is created with the CLI default password and
  keeps it. After the password change, Studio loads but its database views fail
  to connect. The app, the API, auth, storage and realtime are unaffected: they
  connect as `authenticator`, `supabase_auth_admin` and `supabase_storage_admin`,
  not as `postgres`.

If you need Studio connected, use `psql` instead (the password is in
`db-password`). There is deliberately no switch to keep the CLI default
password: that would leave a published password open on a LAN-reachable port.

## Rebuilding after a schema change

1. Put the change in a new file whose version is above `20261220000000`.
2. Apply it to the demo: `python3 scripts/course/migrate.py <file> --course demo --dry-run`,
   read the output, then run it again without `--dry-run`.
3. Update `courses/baseline/20261220000000_baseline.sql` only when the baseline
   itself is meant to move, and re-run `verify-baseline.sh`.
