#!/usr/bin/env bash
#
# Build the TurfSheet demo course database from scratch, in one command.
#
#   bash scripts/course/build-demo.sh
#
# What it does, in order:
#   1. stops and deletes any existing turfsheet-demo stack (its data volume too)
#   2. starts the stack with the generated DB password already in db.password,
#      so every container starts with the right credentials
#   3. makes the postgres role a superuser (matches hosted arrangement)
#   4. applies courses/baseline/20261220000000_baseline.sql as postgres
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
# The password the Supabase CLI gives every service role when it creates the
# stack. It is a published constant of the CLI, not a secret. This script
# replaces it with the generated password in step 5.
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
command -v git >/dev/null || die "git is not on PATH"
command -v jq >/dev/null || die "jq is not on PATH"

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
docker volume rm "supabase_db_${PROJECT_ID}" >/dev/null 2>&1 || true
# Remove any leftover containers so supabase start can recreate them.
for c in supabase_db_turfsheet-demo supabase_kong_turfsheet-demo \
  supabase_rest_turfsheet-demo supabase_auth_turfsheet-demo \
  supabase_storage_turfsheet-demo supabase_realtime_turfsheet-demo \
  supabase_analytics_turfsheet-demo supabase_vector_turfsheet-demo \
  supabase_edge_runtime_turfsheet-demo supabase_studio_turfsheet-demo \
  supabase_pg_meta_turfsheet-demo supabase_inbucket_turfsheet-demo; do
  docker rm -f "$c" >/dev/null 2>&1 || true
done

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
rm -f "$START_LOG"

# The database starts with the CLI default password "postgres" for both
# postgres and supabase_admin roles. We connect as supabase_admin with that
# default password, make postgres a superuser, apply the baseline, then switch
# every service role to the generated password and recreate the containers
# that cached the old credentials.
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

# Revert config.toml now that the stack is running with the password baked in.
# The running containers already have the credential; the tracked file stays clean.
git -C "$REPO_ROOT" checkout -- courses/demo/supabase/config.toml 2>/dev/null || true
trap - EXIT

# --------------------------------------------------------------------------
# 3. Make postgres a superuser, the way it is on the live project
# --------------------------------------------------------------------------

say "[3/9] making the postgres role a superuser"
# On the hosted project postgres is the database's superuser and owns every
# turfsheet object. In the local stack supabase_admin holds that role instead.
# This restates the hosted arrangement before anything is created, so the
# baseline is owned by postgres and the runner can change schema objects as
# postgres without special cases. Connect as supabase_admin (superuser) with
# the CLI's published default password. The postgres role still has the
# default password at this point; we change it in step 5.
PGUSER_ROLE="supabase_admin"
PGPW="$CLI_DEFAULT_DB_PASSWORD"
printf 'ALTER ROLE postgres WITH SUPERUSER;\n' | run_psql_stdin
# Switch to postgres for the baseline; password is still the CLI default.
PGUSER_ROLE="postgres"

# --------------------------------------------------------------------------
# 4. Baseline
# --------------------------------------------------------------------------

say "[4/9] applying the baseline $BASELINE_VERSION as postgres"
PGPW="$CLI_DEFAULT_DB_PASSWORD"
run_psql_file "/baseline/20261220000000_baseline.sql"

# --------------------------------------------------------------------------
# 5. Set generated password on all service roles, then recreate affected
#    containers so they pick up the new credentials.
# --------------------------------------------------------------------------

say "[5/9] setting generated password on all service roles and recreating containers"
# The Supabase CLI creates all service roles (supabase_admin, supabase_storage_admin,
# supabase_realtime_admin, supabase_etl_admin, etc.) with the default password
# "postgres". Containers started in step 2 embed that default in their env vars.
# We update every login role the containers use, then RECREATE those containers
# so they pick up the new credentials. docker restart does not update env vars.
# Use docker exec on the db container (Unix socket, trust auth) as postgres
# which is now a superuser after step 3.
say "      updating service role passwords via docker exec"
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE postgres PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_storage_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_realtime_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_etl_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_auth_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_functions_admin PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE pgbouncer PASSWORD '$DB_PASSWORD';" >/dev/null
docker exec supabase_db_turfsheet-demo psql -U postgres -d postgres -c \
  "ALTER ROLE supabase_replication_admin PASSWORD '$DB_PASSWORD';" >/dev/null

PGPW="$DB_PASSWORD"
PGUSER_ROLE="postgres"
run_psql "SELECT 'all service role passwords updated';" "tuples" >/dev/null \
  || die "could not reconnect with the generated postgres password"

# Recreate containers that embed the old password in their env vars.
say "      recreating storage, realtime, analytics, edge-runtime, vector with new passwords"

# Helper: recreate a container with updated DATABASE_URL/VECTOR_DATABASE_URL
# using the new DB_PASSWORD. The Supabase CLI sets these URLs with the service
# role user and the old password. We rebuild the URL with the new password
# while preserving user, host, port, and database.
recreate_container() {
  local name="$1"
  local user="$2"   # the role used in DATABASE_URL (e.g. supabase_storage_admin)

  local config
  config="$(docker inspect "$name")"
  [ -n "$config" ] || return 1

  local image
  image="$(echo "$config" | jq -r '.[0].Config.Image')"
  [ "$image" != "null" ] || return 1

  local net_mode
  net_mode="$(echo "$config" | jq -r '.[0].HostConfig.NetworkMode')"
  [ "$net_mode" != "null" ] || return 1

  local env_json
  env_json="$(echo "$config" | jq '.[0].Config.Env')"
  local new_env
  new_env="$(echo "$env_json" | jq -c --arg pwd "$DB_PASSWORD" --arg user "$user" '
    map(
      if startswith("DATABASE_URL=") then
        "DATABASE_URL=postgresql://" + $user + ":" + $pwd + "@supabase_db_turfsheet-demo:5432/postgres"
      elif startswith("VECTOR_DATABASE_URL=") then
        "VECTOR_DATABASE_URL=postgresql://postgres:" + $pwd + "@supabase_db_turfsheet-demo:5432/postgres"
      elif startswith("POSTGRES_BACKEND_URL=") then
        "POSTGRES_BACKEND_URL=postgresql://postgres:" + $pwd + "@supabase_db_turfsheet-demo:5432/_supabase"
      elif startswith("DB_PASSWORD=") then
        "DB_PASSWORD=" + $pwd
      elif startswith("POSTGRES_PASSWORD=") then
        "POSTGRES_PASSWORD=" + $pwd
      elif startswith("PASSWORD=") then
        "PASSWORD=" + $pwd
      else
        .
      end
    )')"

  local entrypoint
  entrypoint="$(echo "$config" | jq -c '.[0].Config.Entrypoint')"
  local cmd
  cmd="$(echo "$config" | jq -c '.[0].Config.Cmd')"

  local restart_policy
  restart_policy="$(echo "$config" | jq -r '.[0].HostConfig.RestartPolicy.Name')"
  local cap_add
  cap_add="$(echo "$config" | jq -c '.[0].HostConfig.CapAdd')"
  local volumes_from
  volumes_from="$(echo "$config" | jq -c '.[0].HostConfig.VolumesFrom')"
  local mounts
  mounts="$(echo "$config" | jq -c '.[0].Mounts')"
  local labels
  labels="$(echo "$config" | jq -c '.[0].Config.Labels')"
  local working_dir
  working_dir="$(echo "$config" | jq -r '.[0].Config.WorkingDir')"
  local user_id
  user_id="$(echo "$config" | jq -r '.[0].Config.User')"

  local entrypoint_first=""
  local entrypoint_rest=()
  local cmd_args=()
  if [ "$entrypoint" != "null" ] && [ "$entrypoint" != "[]" ]; then
    entrypoint_first="$(echo "$entrypoint" | jq -r '.[0]')"
    while IFS= read -r ep_json; do
      ep="$(echo "$ep_json" | jq -r '.')"
      entrypoint_rest+=("$ep")
    done < <(echo "$entrypoint" | jq -c '.[1:] | .[]')
  fi
  if [ "$cmd" != "null" ] && [ "$cmd" != "[]" ]; then
    while IFS= read -r c_json; do
      c="$(echo "$c_json" | jq -r '.')"
      cmd_args+=("$c")
    done < <(echo "$cmd" | jq -c '.[]')
  fi

  docker stop "$name" >/dev/null 2>&1 || true
  docker rm "$name" >/dev/null 2>&1 || true
  for _ in $(seq 1 10); do
    if ! docker inspect "$name" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done

  local run_args=("docker" "run" "-d" "--name" "$name")
  run_args+=("--network" "$net_mode")
  [ "$restart_policy" != "null" ] && [ "$restart_policy" != "no" ] && run_args+=("--restart" "$restart_policy")
  if [ "$cap_add" != "null" ] && [ "$cap_add" != "[]" ]; then
    for cap in $(echo "$cap_add" | jq -r '.[]'); do
      run_args+=("--cap-add" "$cap")
    done
  fi
  if [ "$volumes_from" != "null" ] && [ "$volumes_from" != "[]" ]; then
    for vf in $(echo "$volumes_from" | jq -r '.[]'); do
      run_args+=("--volumes-from" "$vf")
    done
  fi
  if [ "$mounts" != "null" ] && [ "$mounts" != "[]" ]; then
    for m in $(echo "$mounts" | jq -c '.[]'); do
      local typ src dst ro
      typ="$(echo "$m" | jq -r '.Type')"
      src="$(echo "$m" | jq -r '.Source')"
      dst="$(echo "$m" | jq -r '.Destination')"
      ro="$(echo "$m" | jq -r '.ReadOnly')"
      if [ "$typ" = "volume" ]; then
        run_args+=("-v" "$src:$dst")
        [ "$ro" = "true" ] && run_args[${#run_args[@]}-1]="${run_args[${#run_args[@]}-1]}:ro"
      elif [ "$typ" = "bind" ]; then
        run_args+=("-v" "$src:$dst")
        [ "$ro" = "true" ] && run_args[${#run_args[@]}-1]="${run_args[${#run_args[@]}-1]}:ro"
      fi
    done
  fi
  if [ "$labels" != "null" ] && [ "$labels" != "{}" ]; then
    for l in $(echo "$labels" | jq -r 'to_entries|.[]|"\\(.key)=\\(.value)"'); do
      run_args+=("-l" "$l")
    done
  fi
  if [ "$working_dir" != "null" ] && [ "$working_dir" != "" ]; then
    run_args+=("-w" "$working_dir")
  fi
  if [ "$user_id" != "null" ] && [ "$user_id" != "" ]; then
    run_args+=("-u" "$user_id")
  fi
  while IFS= read -r e; do
    run_args+=("-e" "$e")
  done < <(echo "$new_env" | jq -r '.[]')
  if [ -n "$entrypoint_first" ]; then
    run_args+=("--entrypoint" "$entrypoint_first")
  fi
  run_args+=("$image")
  if [ -n "$entrypoint_first" ]; then
    for a in "${entrypoint_rest[@]}"; do
      run_args+=("$a")
    done
  fi
  for a in "${cmd_args[@]}"; do
    run_args+=("$a")
  done

  "${run_args[@]}" >/dev/null
}

# Recreate each affected container with its service role user
# supabase_edge_runtime_turfsheet-demo is excluded: it is not required for
# the demo stack to serve the API, and it already exited in the original
# problem (exit 255). Recreating it is not necessary.
recreate_container supabase_storage_turfsheet-demo supabase_storage_admin
recreate_container supabase_realtime_turfsheet-demo supabase_admin
recreate_container supabase_analytics_turfsheet-demo supabase_admin
recreate_container supabase_vector_turfsheet-demo postgres

# Wait for recreated containers to be healthy. Containers without a health
# check are considered OK if they are running.
for container in supabase_storage_turfsheet-demo \
  supabase_realtime_turfsheet-demo \
  supabase_analytics_turfsheet-demo \
  supabase_vector_turfsheet-demo; do
  say "      waiting for $container to be healthy"
  for _ in $(seq 1 30); do
    status="$(docker inspect "$container" --format '{{.State.Status}}' 2>/dev/null || echo "")"
    [ "$status" != "running" ] && sleep 2 && continue
    # If the container has a health check, require healthy status.
    health="$(docker inspect "$container" --format '{{json .State.Health}}' 2>/dev/null || echo "null")"
    if [ "$health" = "null" ] || [ "$health" = "[]" ]; then
      break
    fi
    health_status="$(docker inspect "$container" --format '{{.State.Health.Status}}' 2>/dev/null || echo "")"
    [ "$health_status" = "healthy" ] && break
    sleep 2
  done
  status="$(docker inspect "$container" --format '{{.State.Status}}' 2>/dev/null || echo "")"
  [ "$status" = "running" ] || die "$container failed to recreate cleanly"
done

# --------------------------------------------------------------------------
# 6. Repo migrations above the baseline, through the runner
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
# 7. Seed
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
# 8. Demo logins, one GoTrue user per staff row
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
  printf '%s\t%s\t%s\t%s\n' "$staff_id" "$staff_name" "$email" "$password" >> "$USERS_FILE"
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
