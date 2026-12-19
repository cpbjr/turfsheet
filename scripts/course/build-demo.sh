#!/usr/bin/env bash
#
# Build the TurfSheet demo course database from scratch, in one command.
#
#   bash scripts/course/build-demo.sh
#
# What it does, in order:
#   1. stops and deletes any existing turfsheet-demo stack (its data volume too)
#   2. starts the stack from courses/demo/supabase, using a generated JWT secret
#      from /home/wpauser/.config/turfsheet-demo/jwt-secret
#   3. applies courses/baseline/20261220000000_baseline.sql
#   4. changes the postgres role password to the generated one in
#      /home/wpauser/.config/turfsheet-demo/db-password
#   5. applies every file in supabase/migrations/ whose version is above the
#      baseline, through scripts/course/migrate.py
#   6. runs the seed in courses/demo/seed/ in filename order
#   7. creates one GoTrue user per demo staff row
#   8. waits for the API to serve the turfsheet schema
#   9. prints the demo URL, a read-only row summary, and where the keys live
#
# It never prints a key or a password. Nothing it writes lands in the repo.
#
# Running it twice from scratch gives the same row counts, because step 1
# deletes the data volume every time.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONF_DIR="/home/wpauser/.config/turfsheet-demo"
DEMO_DIR="$REPO_ROOT/courses/demo/supabase"
SEED_DIR="$REPO_ROOT/courses/demo/seed"
BASELINE_DIR="$REPO_ROOT/courses/baseline"
BASELINE_VERSION="20261220000000"
PROJECT_ID="turfsheet-demo"

DEMO_HOST="10.0.1.77"
API_PORT="54331"
DB_PORT="54332"

SUPABASE_BIN="${SUPABASE_BIN:-$HOME/.local/bin/supabase}"
PSQL_IMAGE="${PSQL_IMAGE:-postgres:17}"
# The password the Supabase CLI gives the postgres role when it creates the
# stack. It is a published constant of the CLI, not a secret, and this script
# replaces it in step 4.
CLI_DEFAULT_DB_PASSWORD="postgres"

say() { printf '%s\n' "$*"; }
die() { printf 'build-demo: %s\n' "$*" >&2; exit 1; }

# --------------------------------------------------------------------------
# 0. Preconditions
# --------------------------------------------------------------------------

[ -x "$SUPABASE_BIN" ] || die "Supabase CLI not found at $SUPABASE_BIN"
[ -f "$DEMO_DIR/config.toml" ] || die "missing $DEMO_DIR/config.toml"
[ -f "$BASELINE_DIR/20261220000000_baseline.sql" ] || die "missing baseline SQL"
[ -d "$SEED_DIR" ] || die "missing seed directory"
command -v docker >/dev/null || die "docker is not on PATH"

mkdir -p "$CONF_DIR"
chmod 700 "$CONF_DIR"

# Generate the two secrets once, keep them outside the repo, never print them.
if [ ! -s "$CONF_DIR/db-password" ]; then
  openssl rand -base64 32 | tr -d '\n' > "$CONF_DIR/db-password"
fi
chmod 600 "$CONF_DIR/db-password"

if [ ! -s "$CONF_DIR/jwt-secret" ]; then
  openssl rand -hex 32 > "$CONF_DIR/jwt-secret"
fi
chmod 600 "$CONF_DIR/jwt-secret"

DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"
JWT_SECRET="$(tr -d '\n' < "$CONF_DIR/jwt-secret")"
export TURFSHEET_DEMO_JWT_SECRET="$JWT_SECRET"

say "TurfSheet demo build"
say "  repo        $REPO_ROOT"
say "  supabase    $("$SUPABASE_BIN" --version 2>/dev/null || echo unknown)"
say "  secrets in  $CONF_DIR (mode 600)"
say ""

# --------------------------------------------------------------------------
# psql helpers. The password travels in PGPASSWORD, never in argv.
# --------------------------------------------------------------------------

run_psql() {
  # run_psql <sql> [tuples_only]
  local sql="$1" tuples="${2:-}"
  local flags=(-X -q -A -t)
  if [ -z "$tuples" ]; then
    flags=(-X -q)
    set +e
    PGPASSWORD="$PGPW" docker run --rm --network host -e PGPASSWORD \
      -v "$BASELINE_DIR:/baseline:ro" -v "$SEED_DIR:/seed:ro" \
      "$PSQL_IMAGE" psql -h "$DEMO_HOST" -p "$DB_PORT" -U "$PGUSER_ROLE" -d postgres \
      -v ON_ERROR_STOP=1 "${flags[@]}" -c "$sql"
    local rc=$?
    set -e
    return $rc
  fi
  PGPASSWORD="$PGPW" docker run --rm --network host -e PGPASSWORD \
    -v "$BASELINE_DIR:/baseline:ro" -v "$SEED_DIR:/seed:ro" \
    "$PSQL_IMAGE" psql -h "$DEMO_HOST" -p "$DB_PORT" -U "$PGUSER_ROLE" -d postgres \
    -v ON_ERROR_STOP=1 "${flags[@]}" -c "$sql"
}

run_psql_file() {
  # run_psql_file <path inside the container>
  PGPASSWORD="$PGPW" docker run --rm --network host -e PGPASSWORD \
    -v "$BASELINE_DIR:/baseline:ro" -v "$SEED_DIR:/seed:ro" \
    "$PSQL_IMAGE" psql -h "$DEMO_HOST" -p "$DB_PORT" -U "$PGUSER_ROLE" -d postgres \
    -v ON_ERROR_STOP=1 -X -q -f "$1"
}

run_psql_stdin() {
  PGPASSWORD="$PGPW" docker run --rm -i --network host -e PGPASSWORD \
    -v "$BASELINE_DIR:/baseline:ro" -v "$SEED_DIR:/seed:ro" \
    "$PSQL_IMAGE" psql -h "$DEMO_HOST" -p "$DB_PORT" -U "$PGUSER_ROLE" -d postgres \
    -v ON_ERROR_STOP=1 -X -q -f -
}

# --------------------------------------------------------------------------
# 1. Tear down any previous demo stack, including its data
# --------------------------------------------------------------------------

say "[1/9] stopping and removing any existing $PROJECT_ID stack"
"$SUPABASE_BIN" stop --no-backup --project-id "$PROJECT_ID" >/dev/null 2>&1 || true

# --------------------------------------------------------------------------
# 2. Start the stack
# --------------------------------------------------------------------------

say "[2/9] starting the stack on API $DEMO_HOST:$API_PORT, DB $DEMO_HOST:$DB_PORT"
START_LOG="$(mktemp)"
set +e
( cd "$DEMO_DIR" && "$SUPABASE_BIN" start --ignore-health-check ) > "$START_LOG" 2>&1
START_RC=$?
set -e
if [ $START_RC -ne 0 ]; then
  tail -30 "$START_LOG" >&2
  rm -f "$START_LOG"
  die "supabase start failed"
fi
# The API is unhealthy at this point on purpose: PostgREST is configured to
# serve the turfsheet schema, and that schema only appears in step 3. It reloads
# itself once the schema exists; step 8 waits for that.
rm -f "$START_LOG"

PGPW="$CLI_DEFAULT_DB_PASSWORD"
PGUSER_ROLE="supabase_admin"
say "      waiting for the database to accept connections"
for _ in $(seq 1 60); do
  if run_psql "SELECT 1;" "tuples" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
run_psql "SELECT 'database ready';" "tuples" >/dev/null 2>&1 \
  || die "the database never accepted a connection on $DEMO_HOST:$DB_PORT"

# --------------------------------------------------------------------------
# 3. Make postgres a superuser, the way it is on the live project
# --------------------------------------------------------------------------

say "[3/9] making the postgres role a superuser"
# On the hosted project postgres is the database's superuser and owns every
# turfsheet object. In the local stack supabase_admin holds that role instead.
# This restates the hosted arrangement before anything is created, so the
# baseline is owned by postgres and the runner can change schema objects as
# postgres without special cases. It connects as supabase_admin once, with the
# CLI's published default password, which step 5 then replaces.
PGUSER_ROLE="supabase_admin"
printf 'ALTER ROLE postgres WITH SUPERUSER;\n' | run_psql_stdin
PGUSER_ROLE="postgres"

# --------------------------------------------------------------------------
# 4. Baseline
# --------------------------------------------------------------------------

say "[4/9] applying the baseline $BASELINE_VERSION as postgres"
run_psql_file "/baseline/20261220000000_baseline.sql"

# --------------------------------------------------------------------------
# 5. Replace the CLI default password on both roles
# --------------------------------------------------------------------------

say "[5/9] setting the postgres and supabase_admin passwords from $CONF_DIR/db-password"
# The CLI has no config field for the database password in v3.7.0, so the
# password is set here, once, right after the baseline. Both roles get the
# generated value, so the CLI's published default password opens nothing on
# this database. One connection as supabase_admin does both, because changing
# postgres first would lock this connection out of the second statement.
PGUSER_ROLE="supabase_admin"
printf 'ALTER ROLE postgres PASSWORD $wpa$%s$wpa$;\nALTER ROLE supabase_admin PASSWORD $wpa$%s$wpa$;\n' \
  "$DB_PASSWORD" "$DB_PASSWORD" | run_psql_stdin
PGPW="$DB_PASSWORD"
PGUSER_ROLE="postgres"
run_psql "SELECT 'password changed';" "tuples" >/dev/null \
  || die "could not reconnect with the generated postgres password"

# --------------------------------------------------------------------------
# 5. Repo migrations above the baseline, through the runner
# --------------------------------------------------------------------------

say "[6/9] applying repo migrations above $BASELINE_VERSION through migrate.py"
applied_any=0
for file in "$REPO_ROOT"/supabase/migrations/*.sql; do
  [ -e "$file" ] || continue
  version="$(basename "$file" | cut -d_ -f1)"
  case "$version" in
    ''|*[!0-9]*) continue ;;
  esac
  if [ "$version" -gt "$BASELINE_VERSION" ]; then
    python3 "$REPO_ROOT/scripts/course/migrate.py" "$file" --course demo
    applied_any=1
  fi
done
[ "$applied_any" -eq 1 ] || say "      no migration file is above the baseline version"

# --------------------------------------------------------------------------
# 6. Seed
# --------------------------------------------------------------------------

say "[7/9] running the seed"
for seed_file in "$SEED_DIR"/*.sql; do
  say "      $(basename "$seed_file")"
  run_psql_file "/seed/$(basename "$seed_file")" >/dev/null
done

# PostgREST loaded its schema cache before the migrations ran, and the DDL
# watch trigger does not fire for these superuser-applied files. Without this
# the app gets "Could not find the table ... in the schema cache".
say "      telling PostgREST to reload its schema cache"
run_psql "NOTIFY pgrst, 'reload schema';" "tuples" >/dev/null

# --------------------------------------------------------------------------
# 7. Demo logins, one GoTrue user per staff row
# --------------------------------------------------------------------------

say "[8/9] creating demo logins on example.test"
KEYS_FILE="$CONF_DIR/keys.env"
( cd "$DEMO_DIR" && "$SUPABASE_BIN" status -o env ) > "$KEYS_FILE" 2>/dev/null
chmod 600 "$KEYS_FILE"

# shellcheck disable=SC1090
. "$KEYS_FILE"
API_URL="${API_URL:-http://$DEMO_HOST:$API_PORT}"
SERVICE_KEY="${SERVICE_ROLE_KEY:-}"

[ -n "$SERVICE_KEY" ] || die "no service role key in $KEYS_FILE"
[ -n "${ANON_KEY:-}" ] || die "no anon key in $KEYS_FILE"

USERS_FILE="$CONF_DIR/demo-users.txt"
umask 077
{
  printf '# TurfSheet demo logins, generated by scripts/course/build-demo.sh on %s\n' \
    "$(date -u '+%Y-%m-%d %H:%M UTC')"
  printf '# Fictional staff at a fictional course. Addresses are example.test only.\n'
  printf '# Mode 600, outside the repo. Never commit this file.\n'
  printf '# staff_id\tname\temail\tpassword\n'
} > "$USERS_FILE"

STAFF_ROWS="$(run_psql "SELECT id, name, login_email FROM turfsheet.staff ORDER BY id;" tuples)"
[ -n "$STAFF_ROWS" ] || die "no staff rows in the seed"

while IFS='|' read -r staff_id staff_name email; do
  [ -n "$staff_id" ] || continue
  [ -n "$email" ] \
    || die "staff row $staff_id has no login_email; the seed must set it (card 0b)"
  password="$(openssl rand -base64 24 | tr '+/' '-_' | tr -d '=' | tr -d '\n')"
  payload="$(printf '{"email":"%s","password":"%s","email_confirm":true}' "$email" "$password")"
  code="$(curl -sS -o /dev/null -w '%{http_code}' \
    -X POST "$API_URL/auth/v1/admin/users" \
    -H "apikey: $SERVICE_KEY" \
    -H "Authorization: Bearer $SERVICE_KEY" \
    -H 'Content-Type: application/json' \
    --data-binary "$payload")"
  [ "$code" = "200" ] || [ "$code" = "201" ] \
    || die "GoTrue refused the demo user $email (HTTP $code)"
  printf '%s	%s	%s	%s\n' "$staff_id" "$staff_name" "$email" "$password" >> "$USERS_FILE"
done <<< "$STAFF_ROWS"
# The email is read from staff.login_email, the column turfsheet.current_staff_id()
# matches, so a login and its staff row cannot drift apart.
chmod 600 "$USERS_FILE"
umask 022

# --------------------------------------------------------------------------
# 8. Wait for the API, then summarize
# --------------------------------------------------------------------------

say "[9/9] waiting for the API to serve the turfsheet schema"
api_ready=0
for _ in $(seq 1 60); do
  code="$(curl -sS -o /dev/null -w '%{http_code}' -H "apikey: ${ANON_KEY}" "$API_URL/rest/v1/" || true)"
  if [ "$code" = "200" ]; then
    api_ready=1
    break
  fi
  sleep 2
done
[ "$api_ready" -eq 1 ] || die "the API never returned 200 on $API_URL/rest/v1/"

say ""
say "demo stack is up"
say "  app API URL      http://$DEMO_HOST:$API_PORT"
say "  database         $DEMO_HOST:$DB_PORT (user postgres, password in $CONF_DIR/db-password)"
say "  studio           http://$DEMO_HOST:54333 (its pg-meta keeps the CLI default password, see courses/README.md)"
say "  keys file        $KEYS_FILE"
say "  logins file      $USERS_FILE"
say ""
say "row counts"
run_psql "SELECT 'tables in turfsheet', count(*) FROM pg_tables WHERE schemaname = 'turfsheet'
    UNION ALL SELECT 'functions (non-extension)', count(*) FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'turfsheet'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    UNION ALL SELECT 'policies in turfsheet', count(*) FROM pg_policies WHERE schemaname = 'turfsheet'
    UNION ALL SELECT 'course_settings', count(*) FROM turfsheet.course_settings
    UNION ALL SELECT 'staff', count(*) FROM turfsheet.staff
    UNION ALL SELECT 'chemical_products', count(*) FROM turfsheet.chemical_products
    UNION ALL SELECT 'spray_mix_templates', count(*) FROM turfsheet.spray_mix_templates
    UNION ALL SELECT 'pesticide_applications', count(*) FROM turfsheet.pesticide_applications
    UNION ALL SELECT 'pesticide_application_products', count(*) FROM turfsheet.pesticide_application_products
    UNION ALL SELECT 'storage buckets', count(*) FROM storage.buckets
    UNION ALL SELECT 'auth users', count(*) FROM auth.users
    UNION ALL SELECT 'ledger rows', count(*) FROM supabase_migrations.schema_migrations;"
say ""
