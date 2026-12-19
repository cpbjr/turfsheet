#!/usr/bin/env bash
#
# Prove the baseline still reproduces the turf sheet schema the live database had.
#
#   bash scripts/course/verify-baseline.sh
#
# Why a scratch database: after card 0b the demo database is intentionally
# ahead of the baseline (it carries the migrations applied through the runner).
# Dumping the demo and comparing it to the baseline would fail for a reason that
# has nothing to do with the baseline being wrong. So this script builds a
# throwaway database inside the demo Postgres, applies ONLY the baseline to it,
# dumps that, and compares it to the baseline exactly as before. The demo itself
# is still checked for the objects that live outside the turf sheet schema
# (extensions, buckets, storage policies), because a turf sheet-only dump cannot
# see them.
#
# What it does:
#   1. creates a scratch database in the demo Postgres (dropped on exit,
#      including on failure)
#   2. applies the baseline to the scratch database, prepared the way
#      build-demo.sh prepares the real one: the baseline's own CREATE SCHEMA and
#      CREATE EXTENSION lines run first. Its storage.buckets and
#      storage.objects blocks are skipped, because the storage schema belongs to
#      the Supabase stack and is not part of the turf sheet schema this
#      comparison covers. Those objects are checked in step 5 against the real
#      demo database.
#   3. dumps the scratch database's turf sheet schema the same way the live dump
#      was taken: pg_dump --schema-only --schema=turfsheet --no-owner
#   4. normalizes both that dump and the baseline so the comparison is about
#      schema, not formatting, and diffs them
#   5. checks the objects the baseline adds outside the turf sheet schema (the
#      extensions, the three storage buckets, the eleven storage.objects
#      policies) against the REAL demo database
#   6. checks that every migration file above the baseline version is in the
#      demo's runner ledger, and that every ledger row above the baseline has a
#      file
#
# Normalization, all of it mechanical and applied to both sides:
#   - drop \restrict and \unrestrict guard lines
#   - drop comment lines (-- ...), which pg_dump writes as object headers
#   - drop SET statements and the pg_catalog.set_config line
#   - drop blank lines
#   - drop the baseline's marked blocks that sit outside the turf sheet schema
#     (-- >>> wpa-baseline:outside-turfsheet-schema ... -- <<< ...)
#   - drop " IF NOT EXISTS", which the baseline uses and a dump never emits
#   - collapse all whitespace, then split on semicolons, one statement per line
#
# Env overrides:
#   BASELINE_FILE   compare against a different baseline file (used to prove the
#                   script fails when a statement is added)
#   SCRATCH_DB      name of the throwaway database (default
#                   turfsheet_baseline_scratch)
#   KEEP_SCRATCH_DB set to 1 to leave the scratch database in place after a
#                   successful run (it is always dropped after a failure). Used
#                   to show scripts/course/test-0b-sql.sh failing where the
#                   card 0b objects do not exist yet; drop it by hand afterwards.
#   PSQL_IMAGE      postgres image (default postgres:17)
#
# Live dump for reference (read only, outside the repo):
#   /home/wpauser/src/turfsheet-staging/phase0/live-turfsheet-schema.sql

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONF_DIR="/home/wpauser/.config/turfsheet-demo"
BASELINE="${BASELINE_FILE:-$REPO_ROOT/courses/baseline/20261220000000_baseline.sql}"
BASELINE_VERSION="20261220000000"
MIGRATIONS_DIR="$REPO_ROOT/supabase/migrations"
SCRATCH_DB="${SCRATCH_DB:-turfsheet_baseline_scratch}"
KEEP_SCRATCH_DB="${KEEP_SCRATCH_DB:-0}"

DEMO_HOST="10.0.1.77"
DB_PORT="54332"
PSQL_IMAGE="${PSQL_IMAGE:-postgres:17}"

say() { printf '%s\n' "$*"; }
die() { printf 'verify-baseline: %s\n' "$*" >&2; exit 1; }

[ -f "$BASELINE" ] || die "missing $BASELINE"
[ -s "$CONF_DIR/db-password" ] || die "missing $CONF_DIR/db-password"

WORK="$(mktemp -d)"
DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"

psql_db() {
  # psql_db <database> <sql> [tuples_only]
  local db="$1" sql="$2" tuples="${3:-}"
  local flags=(-X -q -A -t)
  if [ -z "$tuples" ]; then
    flags=(-X -q)
  fi
  PGPASSWORD="$DB_PASSWORD" docker run --rm --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$db" \
    -v ON_ERROR_STOP=1 "${flags[@]}" -c "$sql"
}

cleanup() {
  # The scratch database goes away however this script ends, unless the caller
  # asked to keep it after a successful run for a follow-up check. A failure
  # always drops it.
  if [ "$KEEP_SCRATCH_DB" != "1" ] || [ "${SCRATCH_OK:-0}" != "1" ]; then
    psql_db postgres "DROP DATABASE IF EXISTS \"$SCRATCH_DB\" WITH (FORCE);" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT

# --------------------------------------------------------------------------
# 1. A scratch database, empty
# --------------------------------------------------------------------------

say "building a scratch database ($SCRATCH_DB) from the baseline only"
psql_db postgres "DROP DATABASE IF EXISTS \"$SCRATCH_DB\" WITH (FORCE);" >/dev/null
psql_db postgres "CREATE DATABASE \"$SCRATCH_DB\";" >/dev/null

# The baseline's own CREATE SCHEMA and CREATE EXTENSION lines are kept, so the
# scratch database is prepared the same way build-demo.sh prepares the real
# one. Its storage blocks are dropped: that schema belongs to the Supabase stack
# and is not what the turf sheet dump compares.
python3 - "$BASELINE" "$WORK/baseline.scratch.sql" <<'PY'
import sys

source, destination = sys.argv[1], sys.argv[2]
lines = open(source, encoding="utf-8").read().splitlines()
out = []
block_number = 0
dropping = False
for line in lines:
    stripped = line.strip()
    if stripped.startswith("-- >>> wpa-baseline:outside-turfsheet-schema"):
        block_number += 1
        # Keep the first block (the extensions). Drop the rest (storage).
        dropping = block_number > 1
        if dropping:
            continue
    if stripped.startswith("-- <<< wpa-baseline:outside-turfsheet-schema"):
        if dropping:
            dropping = False
            continue
    if dropping:
        continue
    out.append(line)

with open(destination, "w", encoding="utf-8") as handle:
    handle.write("\n".join(out) + "\n")
PY

if ! PGPASSWORD="$DB_PASSWORD" docker run --rm --network host -e PGPASSWORD \
    -v "$WORK:/work:ro" "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$SCRATCH_DB" \
    -v ON_ERROR_STOP=1 -X -q -f /work/baseline.scratch.sql \
    > "$WORK/apply.log" 2>&1; then
  cat "$WORK/apply.log" >&2
  die "the baseline did not apply to the scratch database $SCRATCH_DB"
fi
say "  applied: $(grep -c '^' "$WORK/baseline.scratch.sql") lines into $SCRATCH_DB"

# --------------------------------------------------------------------------
# 2. Dump the scratch schema the same way the live dump was taken
# --------------------------------------------------------------------------

say "dumping turf sheet from $SCRATCH_DB"
PGPASSWORD="$DB_PASSWORD" docker run --rm --network host -e PGPASSWORD "$PSQL_IMAGE" \
  pg_dump -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$SCRATCH_DB" \
  --schema-only --schema=turfsheet --no-owner > "$WORK/demo.sql" 2> "$WORK/demo.err" \
  || { cat "$WORK/demo.err" >&2; die "pg_dump failed"; }

say "  scratch dump: $(
  wc -l < "$WORK/demo.sql"
) lines"
say "  baseline:     $(
  wc -l < "$BASELINE"
) lines"

# --------------------------------------------------------------------------
# 3. Normalize both sides
# --------------------------------------------------------------------------

NORMALIZER="$WORK/normalize.py"
cat > "$NORMALIZER" <<'PY'
"""Turn a pg_dump file into one canonical statement per line."""
import sys


def normalize(path):
    lines = open(path, encoding="utf-8").read().splitlines()
    kept = []
    outside_block = False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("-- >>> wpa-baseline:outside-turfsheet-schema"):
            outside_block = True
            continue
        if stripped.startswith("-- <<< wpa-baseline:outside-turfsheet-schema"):
            outside_block = False
            continue
        if outside_block:
            continue
        if not stripped:
            continue
        if stripped.startswith("--"):
            continue
        if stripped.startswith("\\restrict") or stripped.startswith("\\unrestrict"):
            continue
        if stripped.startswith("SET "):
            continue
        if stripped.startswith("SELECT pg_catalog.set_config"):
            continue
        kept.append(stripped)

    joined = " ".join(kept).replace(" IF NOT EXISTS", "")
    statements = [" ".join(part.split()) for part in joined.split(";")]
    return [statement for statement in statements if statement]


source, destination = sys.argv[1], sys.argv[2]
with open(destination, "w", encoding="utf-8") as handle:
    for statement in normalize(source):
        handle.write(statement + "\n")
PY

python3 "$NORMALIZER" "$WORK/demo.sql" "$WORK/demo.norm"
python3 "$NORMALIZER" "$BASELINE" "$WORK/baseline.norm"

say "  scratch statements:  $(
  wc -l < "$WORK/demo.norm"
)"
say "  baseline statements: $(
  wc -l < "$WORK/baseline.norm"
)"

# --------------------------------------------------------------------------
# 4. Diff
# --------------------------------------------------------------------------

if ! diff -u "$WORK/baseline.norm" "$WORK/demo.norm" > "$WORK/diff.txt"; then
  say ""
  say "FAIL: the baseline no longer reproduces the turf sheet schema"
  cat "$WORK/diff.txt"
  exit 1
fi
say "  turf sheet schema matches the baseline statement for statement"

# --------------------------------------------------------------------------
# 5. The objects outside the turf sheet schema, against the real demo database
# --------------------------------------------------------------------------

say "checking extensions, buckets and storage policies on the demo database"

result="$(psql_db postgres "SELECT
    (SELECT count(*) FROM pg_extension
      WHERE extname = 'vector' AND extnamespace = 'turfsheet'::regnamespace),
    (SELECT count(*) FROM pg_extension
      WHERE extname = 'postgis' AND extnamespace = 'extensions'::regnamespace);" tuples)"
[ "$result" = "1|1" ] || die "extensions are not where the baseline puts them (got $result, want 1|1)"
say "  vector lives in turfsheet, postgis in extensions"

result="$(psql_db postgres "SELECT
    count(*) FILTER (WHERE id = 'attachments' AND public AND file_size_limit IS NULL),
    count(*) FILTER (WHERE id = 'maintenance-photos' AND public AND file_size_limit = 20971520),
    count(*) FILTER (WHERE id = 'spray-sources' AND NOT public),
    count(*)
  FROM storage.buckets;" tuples)"
[ "$result" = "1|1|1|3" ] \
  || die "storage buckets do not match the baseline (got $result, want 1|1|1|3)"
say "  3 buckets: attachments public, maintenance-photos public 20 MiB, spray-sources private"

result="$(psql_db postgres "SELECT count(*) FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects';" tuples)"
[ "$result" = "11" ] || die "storage.objects has $result policies, want 11"
say "  11 storage.objects policies"

result="$(psql_db postgres "SELECT count(*) FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname IN ('Allow anon upload maintenance-photos',
                       'Allow authenticated upload maintenance-photos',
                       'Allow public read maintenance-photos',
                       'Allow service_role manage maintenance-photos',
                       'Attachments 1mt4rzk_0',
                       'Attachments 1mt4rzk_1',
                       'Attachments 1mt4rzk_3',
                       'Public can view maintenance photos',
                       'Service role can read maintenance photos',
                       'Service role can upload maintenance photos',
                       'spray_sources_authenticated_read');" tuples)"
[ "$result" = "11" ] || die "only $result of the 11 named storage policies are present"
say "  all 11 carry the live policy names"

# --------------------------------------------------------------------------
# 6. The demo's runner ledger and the migration files agree
# --------------------------------------------------------------------------

say "checking the demo migration ledger against supabase/migrations"

ledger_versions="$(psql_db postgres "SELECT string_agg(version, ',' ORDER BY version)
  FROM supabase_migrations.schema_migrations
  WHERE version > '$BASELINE_VERSION';" tuples)"

file_versions="$(
  for file in "$MIGRATIONS_DIR"/*.sql; do
    [ -e "$file" ] || continue
    version="$(basename "$file" | cut -d_ -f1)"
    case "$version" in
      ''|*[!0-9]*) continue ;;
    esac
    if [ "$version" -gt "$BASELINE_VERSION" ]; then
      printf '%s\n' "$version"
    fi
  done | sort -u | paste -sd, -
)"

[ "$ledger_versions" = "$file_versions" ] \
  || die "the ledger and the migration files disagree (ledger [$ledger_versions], files [$file_versions])"
say "  the ledger holds exactly the files above the baseline: ${ledger_versions:-none}"

say ""
say "PASS: the demo database matches the baseline"
SCRATCH_OK=1
