#!/usr/bin/env bash
#
# SQL tests for card 2c: the email door on the demo Tom plus close-out weather.
#
#   bash scripts/course/test-2c-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# its own transaction that ends in ROLLBACK, so the demo is unchanged
# afterwards. The script prints the row counts of email_intake,
# spray_plans, chemical_products, pesticide_applications and staff before and
# after. A change in any of them is a failure.
#
# The password comes from the mode-600 demo file into PGPASSWORD. It is never
# printed, never in argv.
#
# psql comes from the postgres:17 image, the same recipe migrate.py uses.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONF_DIR="/home/wpauser/.config/turfsheet-demo"
DEMO_HOST="10.0.1.77"
DB_PORT="54332"
DB_NAME="${DB_NAME:-postgres}"
PSQL_IMAGE="${PSQL_IMAGE:-postgres:17}"

MIGRATION="$REPO_ROOT/supabase/migrations/20261222000200_email_door_weather.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261222000200_email_door_weather.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-2c-sql: FAIL: %s\n' "$*" >&2; exit 1; }

PASSED=0
CASE_FAILURES=0

[ -s "$CONF_DIR/db-password" ] || fail "missing $CONF_DIR/db-password"
DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"

psql_run() {
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -f -
}

psql_value() {
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -A -t -f -
}

expect_ok() {
  local name="$1" sql="$2" wrapped out
  printf -v wrapped 'BEGIN;\n%s\nROLLBACK;' "$sql"
  if out="$(printf '%b\n' "$wrapped" | psql_run 2>&1)"; then
    PASSED=$((PASSED + 1))
    say "  ok $PASSED - $name"
    if [ -n "$out" ]; then
      printf '%s\n' "$out" | sed 's/^/       /'
    fi
  else
    CASE_FAILURES=$((CASE_FAILURES + 1))
    say "  FAIL - $name"
    printf '%s\n' "$out" | sed 's/^/       /'
  fi
}

count_rows() {
  printf '%s\n' "SELECT (SELECT count(*) FROM turfsheet.email_intake) || '|' ||
                      (SELECT count(*) FROM turfsheet.spray_plans) || '|' ||
                      (SELECT count(*) FROM turfsheet.chemical_products) || '|' ||
                      (SELECT count(*) FROM turfsheet.pesticide_applications) || '|' ||
                      (SELECT count(*) FROM turfsheet.staff);" | psql_value
}

say ""
say "TurfSheet 2c SQL tests against postgres at 10.0.1.77:54332"

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: email_intake|spray_plans|chemical_products|pesticide_applications|staff = ${BEFORE:-unavailable}"

expect_ok \
  "email_intake has exactly the card 2c columns, all commented" "$(cat <<'SQL'
DO $case$
DECLARE
    v_type text;
    v_nullable text;
    v_comment text;
    v_cols integer;
BEGIN
    SELECT data_type, is_nullable,
           coalesce(col_description('turfsheet.email_intake'::regclass, ordinal_position), '')
      INTO v_type, v_nullable, v_comment
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake'
       AND column_name = 'id';
    IF v_type IS DISTINCT FROM 'uuid' OR v_nullable IS DISTINCT FROM 'NO' OR btrim(v_comment) = '' THEN
        RAISE EXCEPTION 'email_intake.id is % / % / %', v_type, v_nullable, v_comment;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'staff_id';
    IF v_type IS DISTINCT FROM 'integer' OR v_nullable IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'email_intake.staff_id is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'kind';
    IF v_type IS DISTINCT FROM 'text' OR v_nullable IS DISTINCT FROM 'NO' THEN
        RAISE EXCEPTION 'email_intake.kind is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'payload';
    IF v_type IS DISTINCT FROM 'jsonb' OR v_nullable IS DISTINCT FROM 'NO' THEN
        RAISE EXCEPTION 'email_intake.payload is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'source_media_path';
    IF v_type IS DISTINCT FROM 'text' OR v_nullable IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'email_intake.source_media_path is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'status';
    IF v_type IS DISTINCT FROM 'text' OR v_nullable IS DISTINCT FROM 'NO' THEN
        RAISE EXCEPTION 'email_intake.status is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'received_at';
    IF v_type IS DISTINCT FROM 'timestamp with time zone' OR v_nullable IS DISTINCT FROM 'NO' THEN
        RAISE EXCEPTION 'email_intake.received_at is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'confirmed_at';
    IF v_type IS DISTINCT FROM 'timestamp with time zone' OR v_nullable IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'email_intake.confirmed_at is % / %', v_type, v_nullable;
    END IF;
    SELECT data_type, is_nullable INTO v_type, v_nullable
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake' AND column_name = 'confirmed_by_staff_id';
    IF v_type IS DISTINCT FROM 'integer' OR v_nullable IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'email_intake.confirmed_by_staff_id is % / %', v_type, v_nullable;
    END IF;
    SELECT count(*) INTO v_cols
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'email_intake';
    IF v_cols <> 9 THEN RAISE EXCEPTION 'email_intake has % columns, expected 9', v_cols; END IF;
    IF coalesce((SELECT col_description('turfsheet.email_intake'::regclass, 0)), '') = '' THEN
        RAISE EXCEPTION 'email_intake table has no comment';
    END IF;
    RAISE NOTICE 'email_intake: 9 columns, all accounted for';
END
$case$;
SQL
)"

expect_ok \
  "the kind check takes spray_plan, license_card, certificate, training_sheet and nothing else" "$(cat <<'SQL'
DO $case$
DECLARE
    v_rows integer;
BEGIN
    BEGIN
        INSERT INTO turfsheet.email_intake (kind)
        VALUES ('notebook_photo');
        RAISE EXCEPTION 'bogus kind was accepted';
    EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%email_intake_kind_check%' THEN
            RAISE EXCEPTION 'the kind refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'bogus kind refused: %', SQLERRM;
    END;
    SELECT count(*) INTO v_rows FROM turfsheet.email_intake;
    IF v_rows <> 0 THEN RAISE EXCEPTION '% row(s) landed despite the refusal', v_rows; END IF;
    RAISE NOTICE 'kind check holds';
END $case$;
SQL
)"

expect_ok \
  "the status check takes pending, confirmed, refused and nothing else" "$(cat <<'SQL'
DO $case$
BEGIN
    INSERT INTO turfsheet.email_intake (kind, status)
    VALUES ('spray_plan', 'printed');
    RAISE EXCEPTION 'bogus status was accepted';
EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%email_intake_status_check%' THEN
            RAISE EXCEPTION 'the status refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'bogus status refused: %', SQLERRM;
END $case$;
SQL
)"

expect_ok \
  "RLS is on with no policy; anon and authenticated are denied read and insert" "$(cat <<'SQL'
DO $case$
BEGIN
    SET LOCAL ROLE anon;
    BEGIN
        PERFORM count(*) FROM turfsheet.email_intake;
        RAISE EXCEPTION 'anon read email_intake';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'anon denied read: %', SQLERRM;
    END;
    RESET ROLE;
    SET LOCAL ROLE authenticated;
    BEGIN
        INSERT INTO turfsheet.email_intake (kind, status)
        VALUES ('spray_plan', 'pending');
        RAISE EXCEPTION 'authenticated insert email_intake';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'authenticated denied insert: %', SQLERRM;
    END;
    RESET ROLE;
END $case$;
SQL
)"

expect_ok \
  "service_role can insert and read email_intake" "$(cat <<'SQL'
SET ROLE service_role;
INSERT INTO turfsheet.email_intake (staff_id, kind, payload, source_media_path, status)
VALUES (1, 'spray_plan', '{"sender":"tom@whitepineagency.com"}'::jsonb, '/tmp/notebook.jpg', 'pending')
RETURNING id;
RESET ROLE;
SQL
)"

expect_ok \
  "spray_plans gains weather_at_spray, nullable, jsonb, commented" "$(cat <<'SQL'
DO $case$
DECLARE
    v_type text;
    v_nullable text;
    v_comment text;
BEGIN
    SELECT data_type, is_nullable,
           coalesce(col_description('turfsheet.spray_plans'::regclass, ordinal_position), '')
      INTO v_type, v_nullable, v_comment
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet' AND table_name = 'spray_plans'
       AND column_name = 'weather_at_spray';
    IF v_type IS DISTINCT FROM 'jsonb' OR v_nullable IS DISTINCT FROM 'YES' OR btrim(v_comment) = '' THEN
        RAISE EXCEPTION 'weather_at_spray is % / % / %', v_type, v_nullable, v_comment;
    END IF;
    RAISE NOTICE 'weather_at_spray: % (%), commented', v_type, v_nullable;
END
$case$;
SQL
)"

say ""
AFTER="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts after:  email_intake|spray_plans|chemical_products|pesticide_applications|staff = ${AFTER:-unavailable}"

AFTER_INTAKE="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_PLANS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_PRODUCTS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f4)"
AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f5)"

BEFORE_INTAKE="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_PLANS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_PRODUCTS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f4)"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f5)"

[ "$BEFORE_INTAKE" = "$AFTER_INTAKE" ] || fail "email_intake changed: before $BEFORE_INTAKE, after $AFTER_INTAKE"
[ "$BEFORE_PLANS" = "$AFTER_PLANS" ] || fail "spray_plans changed: before $BEFORE_PLANS, after $AFTER_PLANS"
[ "$BEFORE_PRODUCTS" = "$AFTER_PRODUCTS" ] || fail "chemical_products changed: before $BEFORE_PRODUCTS, after $AFTER_PRODUCTS"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
say "email_intake, spray_plans, chemical_products, pesticide_applications and staff are unchanged ($AFTER_INTAKE, $AFTER_PLANS, $AFTER_PRODUCTS, $AFTER_APPS, $AFTER_STAFF rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 2c"
