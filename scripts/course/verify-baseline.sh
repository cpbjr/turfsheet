#!/usr/bin/env bash
#
# Prove the built demo database still has the baseline's shape.
#
#   bash scripts/course/verify-baseline.sh
#
# What it does:
#   1. dumps the demo database's turfsheet schema the same way the live dump was
#      taken: pg_dump --schema-only --schema=turfsheet --no-owner
#   2. normalizes both that dump and courses/baseline/20261220000000_baseline.sql
#      so the comparison is about schema, not formatting
#   3. diffs them and fails on any difference, showing the diff
#   4. checks the objects the baseline adds outside the turfsheet schema (the
#      extensions, the three storage buckets, the eleven storage.objects
#      policies) with their own queries, because a turfsheet-only dump cannot
#      see them
#
# Normalization, all of it mechanical and applied to both sides:
#   - drop \restrict and \unrestrict guard lines
#   - drop comment lines (-- ...), which pg_dump writes as object headers
#   - drop SET statements and the pg_catalog.set_config line
#   - drop blank lines
#   - drop the baseline's marked blocks that sit outside the turfsheet schema
#     (-- >>> wpa-baseline:outside-turfsheet-schema ... -- <<< ...)
#   - drop " IF NOT EXISTS", which the baseline uses and a dump never emits
#   - collapse all whitespace, then split on semicolons, one statement per line
#
# Live dump for reference (read only, outside the repo):
#   /home/wpauser/src/turfsheet-staging/phase0/live-turfsheet-schema.sql

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONF_DIR="/home/wpauser/.config/turfsheet-demo"
BASELINE="$REPO_ROOT/courses/baseline/20261220000000_baseline.sql"
REGISTRY="$REPO_ROOT/courses/registry.json"

DEMO_HOST="10.0.1.77"
DB_PORT="54332"
PSQL_IMAGE="${PSQL_IMAGE:-postgres:17}"

say() { printf '%s\n' "$*"; }
die() { printf 'verify-baseline: %s\n' "$*" >&2; exit 1; }

[ -f "$BASELINE" ] || die "missing $BASELINE"
[ -s "$CONF_DIR/db-password" ] || die "missing $CONF_DIR/db-password"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

psql_run() {
  # psql_run <sql> [tuples_only]
  local sql="$1" tuples="${2:-}"
  local flags=(-X -q -A -t)
  if [ -z "$tuples" ]; then
    flags=(-X -q)
  fi
  PGPASSWORD="$DB_PASSWORD" docker run --rm --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d postgres \
    -v ON_ERROR_STOP=1 "${flags[@]}" -c "$sql"
}

DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"

# --------------------------------------------------------------------------
# 1. Dump the demo schema the same way the live dump was taken
# --------------------------------------------------------------------------

say "dumping turfsheet from $DEMO_HOST:$DB_PORT"
PGPASSWORD="$DB_PASSWORD" docker run --rm --network host -e PGPASSWORD "$PSQL_IMAGE" \
  pg_dump -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d postgres \
  --schema-only --schema=turfsheet --no-owner > "$WORK/demo.sql" 2> "$WORK/demo.err" \
  || { cat "$WORK/demo.err" >&2; die "pg_dump failed"; }

say "  demo dump:    $(wc -l < "$WORK/demo.sql") lines"
say "  baseline:     $(wc -l < "$BASELINE") lines"

# --------------------------------------------------------------------------
# 2. Normalize both sides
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

say "  demo statements:     $(wc -l < "$WORK/demo.norm")"
say "  baseline statements: $(wc -l < "$WORK/baseline.norm")"

# --------------------------------------------------------------------------
# 3. Diff
# --------------------------------------------------------------------------

if ! diff -u "$WORK/baseline.norm" "$WORK/demo.norm" > "$WORK/diff.txt"; then
  say ""
  say "FAIL: the demo schema differs from the baseline"
  cat "$WORK/diff.txt"
  exit 1
fi
say "  turfsheet schema matches the baseline statement for statement"

# --------------------------------------------------------------------------
# 4. The objects outside the turfsheet schema
# --------------------------------------------------------------------------

say "checking extensions, buckets and storage policies"

result="$(psql_run "SELECT
    (SELECT count(*) FROM pg_extension
      WHERE extname = 'vector' AND extnamespace = 'turfsheet'::regnamespace),
    (SELECT count(*) FROM pg_extension
      WHERE extname = 'postgis' AND extnamespace = 'extensions'::regnamespace);" tuples)"
[ "$result" = "1|1" ] || die "extensions are not where the baseline puts them (got $result, want 1|1)"
say "  vector lives in turfsheet, postgis in extensions"

result="$(psql_run "SELECT
    count(*) FILTER (WHERE id = 'attachments' AND public AND file_size_limit IS NULL),
    count(*) FILTER (WHERE id = 'maintenance-photos' AND public AND file_size_limit = 20971520),
    count(*) FILTER (WHERE id = 'spray-sources' AND NOT public),
    count(*)
  FROM storage.buckets;" tuples)"
[ "$result" = "1|1|1|3" ] \
  || die "storage buckets do not match the baseline (got $result, want 1|1|1|3)"
say "  3 buckets: attachments public, maintenance-photos public 20 MiB, spray-sources private"

result="$(psql_run "SELECT count(*) FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects';" tuples)"
[ "$result" = "11" ] || die "storage.objects has $result policies, want 11"
say "  11 storage.objects policies"

result="$(psql_run "SELECT count(*) FROM pg_policies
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

say ""
say "PASS: the demo database matches the baseline"
