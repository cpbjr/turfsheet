#!/usr/bin/env bash
#
# SQL tests for card 1d: the license kept on the record (license_number_on_record
# and license_status_on_record, filled once by the trigger), the expired-license
# flag, and course settings editing restricted to Administrator and
# Superintendent (the Phase 0 D9 item, named D10 in the Phase 1 plan).
#
#   bash scripts/course/test-1d-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside a
# transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of staff, pesticide_applications and
# applicator_licenses before and after. A change in any of them is a failure.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a database where the card 1d
# migration has not been applied yet.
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

MIGRATION="$REPO_ROOT/supabase/migrations/20261221000300_license_on_record_settings.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261221000300_license_on_record_settings.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-1d-sql: FAIL: %s\n' "$*" >&2; exit 1; }

PASSED=0
CASE_FAILURES=0

[ -s "$CONF_DIR/db-password" ] || fail "missing $CONF_DIR/db-password"
DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"

# --------------------------------------------------------------------------
# psql helpers
# --------------------------------------------------------------------------

psql_tuples() {
  # psql_tuples <sql>: one value per line, no header, no padding
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -A -t -f -
}

psql_run() {
  # psql_run <sql>: normal output
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -f -
}

# A case is a here-doc fed to psql_run. It raises an exception (non-zero psql
# exit) when an expectation is not met, so a failure is loud, not silent.
expect_ok() {
  # expect_ok <name> <sql>
  local name="$1" sql="$2" out
  if out="$(printf '%s\n' "$sql" | psql_run 2>&1)"; then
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
  psql_tuples <<'SQL'
SELECT
    (SELECT count(*) FROM turfsheet.staff) || '|' ||
    (SELECT count(*) FROM turfsheet.pesticide_applications) || '|' ||
    (SELECT count(*) FROM turfsheet.applicator_licenses);
SQL
}

say "TurfSheet 1d SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: staff|pesticide_applications|applicator_licenses = ${BEFORE:-unavailable}"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_LICENSES="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
say ""

# --------------------------------------------------------------------------
# 0. the files themselves
# --------------------------------------------------------------------------

say "migration files"

[ -s "$MIGRATION" ] || fail "missing $MIGRATION"
[ -s "$ROLLBACK" ] || fail "missing $ROLLBACK"

# The runner owns the transaction, so a top-level BEGIN, COMMIT, ROLLBACK or END
# in the file would let a dry run keep its change. This asks the runner itself,
# through find_transaction_control, so the check is the real rule and not a guess
# about which lines are inside a dollar-quoted function body.
FILE_CONTROL="$(PYTHONPATH="$REPO_ROOT/scripts/course" python3 - "$MIGRATION" <<'PY'
import sys
from pathlib import Path

import migrate

body = Path(sys.argv[1]).read_text(encoding="utf-8")
print(migrate.find_transaction_control(body) or "")
PY
)"
if [ -z "$FILE_CONTROL" ]; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the runner finds no transaction control in the migration file"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the runner finds a top-level $FILE_CONTROL in the migration file"
fi

ROLLBACK_CONTROL="$(PYTHONPATH="$REPO_ROOT/scripts/course" python3 - "$ROLLBACK" <<'PY'
import sys
from pathlib import Path

import migrate

body = Path(sys.argv[1]).read_text(encoding="utf-8")
print(migrate.find_transaction_control(body) or "")
PY
)"
if [ -z "$ROLLBACK_CONTROL" ]; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the runner finds no transaction control in the undo file"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the runner finds a top-level $ROLLBACK_CONTROL in the undo file"
fi

# D10's undo restores card 0b's policy shape: one permissive FOR ALL policy named
# course_settings_authenticated_all, USING true. The check is by eye on the file
# first, then by policy shape below.
if grep -q 'CREATE POLICY course_settings_authenticated_all' "$ROLLBACK" \
   && grep -q 'FOR ALL' "$ROLLBACK" \
   && grep -q 'USING (true)' "$ROLLBACK" \
   && grep -q 'DROP COLUMN IF EXISTS license_status_on_record' "$ROLLBACK" \
   && grep -q 'DROP FUNCTION IF EXISTS turfsheet.copy_license_on_record' "$ROLLBACK"; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the undo restores card 0b's course_settings policy and drops the record objects"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the undo is not the 0b policy shape plus the record drops"
fi

say ""

# --------------------------------------------------------------------------
# 1. shape: the two columns, the check, the comments, the trigger
# --------------------------------------------------------------------------

say "record shape"

expect_ok "pesticide_applications carries the two text columns, both nullable" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_cols text;
BEGIN
    SELECT string_agg(column_name || ':' || data_type || ':' || is_nullable, ', ' ORDER BY ordinal_position)
      INTO v_cols
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet'
       AND table_name = 'pesticide_applications'
       AND column_name IN ('license_number_on_record', 'license_status_on_record');

    IF v_cols IS DISTINCT FROM
       'license_number_on_record:text:YES, license_status_on_record:text:YES' THEN
        RAISE EXCEPTION 'the two columns are %', v_cols;
    END IF;
    RAISE NOTICE 'columns: %', v_cols;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "both new columns carry a comment" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_n integer;
BEGIN
    SELECT count(*) INTO v_n
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'turfsheet'
       AND c.relname = 'pesticide_applications'
       AND a.attname IN ('license_number_on_record', 'license_status_on_record')
       AND coalesce(btrim(col_description(c.oid, a.attnum)), '') <> '';
    IF v_n <> 2 THEN
        RAISE EXCEPTION '% of the 2 new columns carry a comment', v_n;
    END IF;
    RAISE NOTICE 'both new columns commented';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the status check takes valid, expired and unlicensed and refuses anything else" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_status text;
BEGIN
    FOREACH v_status IN ARRAY ARRAY['valid', 'expired', 'unlicensed'] LOOP
        INSERT INTO turfsheet.pesticide_applications
            (application_date, area_applied, license_status_on_record)
        VALUES (CURRENT_DATE, 'test green', v_status);
    END LOOP;

    BEGIN
        INSERT INTO turfsheet.pesticide_applications
            (application_date, area_applied, license_status_on_record)
        VALUES (CURRENT_DATE, 'test green', 'lapsed');
        RAISE EXCEPTION 'the status lapsed was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused an unknown status: %', SQLERRM;
    END;

    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, license_status_on_record)
    VALUES (CURRENT_DATE, 'test green', NULL);
    RAISE NOTICE 'null is allowed, which is what every record written before card 1d holds';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the trigger fires BEFORE INSERT OR UPDATE and the function is service_role only" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_def   text;
    v_oid   oid := 'turfsheet.copy_license_on_record()'::regprocedure;
BEGIN
    SELECT pg_get_triggerdef(t.oid) INTO v_def
      FROM pg_trigger t
     WHERE t.tgname = 'trg_pesticide_applications_license_on_record'
       AND t.tgrelid = 'turfsheet.pesticide_applications'::regclass
       AND NOT t.tgisinternal;
    IF v_def IS NULL THEN
        RAISE EXCEPTION 'the record trigger is missing';
    END IF;
    IF v_def NOT LIKE 'CREATE TRIGGER% BEFORE INSERT OR UPDATE%' THEN
        RAISE EXCEPTION 'the trigger is not BEFORE INSERT OR UPDATE: %', v_def;
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'anon or authenticated may execute copy_license_on_record()';
    END IF;
    IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'service_role may not execute copy_license_on_record()';
    END IF;

    RAISE NOTICE 'BEFORE INSERT OR UPDATE, service_role only';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. a licensed operator's save copies the number and the status
# --------------------------------------------------------------------------

say ""
say "a licensed operator"

expect_ok "Gideon's spray today copies ID-PA-2381 and valid" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (CURRENT_DATE, 'test green', 5)
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS DISTINCT FROM 'ID-PA-2381' THEN
        RAISE EXCEPTION 'the number copied is %, want ID-PA-2381', r.license_number_on_record;
    END IF;
    IF r.license_status_on_record IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'the status copied is %, want valid', r.license_status_on_record;
    END IF;
    RAISE NOTICE 'copied % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a spray inside the period but years ago still copies that license and valid" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    -- Gideon's period runs 2026-01-01 to 2030-12-31, so a 2026 spray is inside it.
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (DATE '2026-03-01', 'test green', 5)
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS DISTINCT FROM 'ID-PA-2381'
       OR r.license_status_on_record IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'copied % / %, want ID-PA-2381 / valid',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'inside the period: % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Priya's apprentice spray copies ID-AP-3015 and valid" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (CURRENT_DATE, 'test green', 6)
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS DISTINCT FROM 'ID-AP-3015'
       OR r.license_status_on_record IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'copied % / %, want ID-AP-3015 / valid',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'apprentice: % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. an expired applicator's record saves and is flagged (rule 1)
# --------------------------------------------------------------------------

say ""
say "an expired applicator"

expect_ok "an expired license copies the number, marks expired, and the save is never refused" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r    record;
    v_id uuid;
BEGIN
    -- Emmett holds no license in the seed, so this row is his only one: a
    -- professional license issued 2015, whose period ended on 2020-12-31.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, categories, issue_date,
         period_start, period_end, credits_required)
    SELECT 7, 'professional', 'ID-PA-0007', ARRAY['turf'::text],
           DATE '2015-03-01', p.period_start, p.period_end, p.credits_required
      FROM turfsheet.license_period('professional', DATE '2015-03-01') AS p;

    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (CURRENT_DATE, 'test green', 7)
    RETURNING id, license_number_on_record, license_status_on_record INTO r;

    SELECT id INTO v_id FROM turfsheet.pesticide_applications WHERE id = r.id;
    IF v_id IS NULL THEN
        RAISE EXCEPTION 'the record was not saved';
    END IF;
    IF r.license_number_on_record IS DISTINCT FROM 'ID-PA-0007' THEN
        RAISE EXCEPTION 'the number copied is %, want ID-PA-0007', r.license_number_on_record;
    END IF;
    IF r.license_status_on_record IS DISTINCT FROM 'expired' THEN
        RAISE EXCEPTION 'the status copied is %, want expired', r.license_status_on_record;
    END IF;
    RAISE NOTICE 'saved and flagged: % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a spray before every period the person holds is flagged expired, not valid" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    -- Gideon's earliest period starts 2026-01-01, so a 2024 spray is covered by
    -- no license of his. The latest license is copied and marked expired,
    -- because a period that has not started cannot cover the work either.
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (DATE '2024-06-01', 'test green', 5)
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS DISTINCT FROM 'ID-PA-2381'
       OR r.license_status_on_record IS DISTINCT FROM 'expired' THEN
        RAISE EXCEPTION 'copied % / %, want ID-PA-2381 / expired',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'before the period: % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. no license on file is unlicensed
# --------------------------------------------------------------------------

say ""
say "no license on file"

expect_ok "Tobias, who holds no license, saves with the status unlicensed and no number" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (CURRENT_DATE, 'test green', 3)
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_status_on_record IS DISTINCT FROM 'unlicensed' THEN
        RAISE EXCEPTION 'the status copied is %, want unlicensed', r.license_status_on_record;
    END IF;
    IF r.license_number_on_record IS NOT NULL THEN
        RAISE EXCEPTION 'a number was copied for someone with no license: %',
            r.license_number_on_record;
    END IF;
    RAISE NOTICE 'unlicensed, no number';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a record with no operator at all keeps both columns null" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied)
    VALUES (CURRENT_DATE, 'test green')
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS NOT NULL OR r.license_status_on_record IS NOT NULL THEN
        RAISE EXCEPTION 'an operator-less record copied % / %',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'no operator, nothing copied';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 5. the values are set once and never rewritten
# --------------------------------------------------------------------------

say ""
say "the values are written once"

expect_ok "a later re-save keeps the copied number and status even after a newer license is added" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_id     uuid;
    v_number text;
    v_status text;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id)
    VALUES (DATE '2026-03-01', 'test green', 5)
    RETURNING id INTO v_id;

    -- A renewal arrives after the spray: a new license row that spans today.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, categories, issue_date,
         period_start, period_end, credits_required)
    SELECT 5, 'professional', 'ID-PA-9999', ARRAY['turf'::text],
           DATE '2026-12-01', p.period_start, p.period_end, p.credits_required
      FROM turfsheet.license_period('professional', DATE '2026-12-01') AS p;

    UPDATE turfsheet.pesticide_applications
       SET notes = 'edited after the renewal', area_applied = 'test green, edited'
     WHERE id = v_id;

    SELECT license_number_on_record, license_status_on_record
      INTO v_number, v_status
      FROM turfsheet.pesticide_applications WHERE id = v_id;

    IF v_number IS DISTINCT FROM 'ID-PA-2381' OR v_status IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'the re-save rewrote the record to % / %, want ID-PA-2381 / valid',
            v_number, v_status;
    END IF;
    RAISE NOTICE 'the renewal did not touch the old record: % (%)', v_number, v_status;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "values written on the insert are kept, and only a null column is filled" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id,
         license_number_on_record, license_status_on_record)
    VALUES (CURRENT_DATE, 'test green', 5, 'MANUAL-7', 'expired')
    RETURNING license_number_on_record, license_status_on_record INTO r;
    IF r.license_number_on_record IS DISTINCT FROM 'MANUAL-7'
       OR r.license_status_on_record IS DISTINCT FROM 'expired' THEN
        RAISE EXCEPTION 'the trigger overwrote both: % / %',
            r.license_number_on_record, r.license_status_on_record;
    END IF;

    -- Number typed, status left null: the number stays and the status is filled.
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, license_number_on_record)
    VALUES (CURRENT_DATE, 'test green', 5, 'MANUAL-8')
    RETURNING license_number_on_record, license_status_on_record INTO r;
    IF r.license_number_on_record IS DISTINCT FROM 'MANUAL-8'
       OR r.license_status_on_record IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'half-set insert gave % / %, want MANUAL-8 / valid',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'both-set kept, half-set filled only where null';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the operator filled in after the first save fills the two columns on update" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_id     uuid;
    r        record;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied)
    VALUES (CURRENT_DATE, 'test green')
    RETURNING id INTO v_id;

    UPDATE turfsheet.pesticide_applications
       SET operator_id = 6
     WHERE id = v_id
    RETURNING license_number_on_record, license_status_on_record INTO r;

    IF r.license_number_on_record IS DISTINCT FROM 'ID-AP-3015'
       OR r.license_status_on_record IS DISTINCT FROM 'valid' THEN
        RAISE EXCEPTION 'the update copied % / %, want ID-AP-3015 / valid',
            r.license_number_on_record, r.license_status_on_record;
    END IF;
    RAISE NOTICE 'update filled % (%)', r.license_number_on_record, r.license_status_on_record;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 6. D10: course settings, read for everyone, write for two roles
# --------------------------------------------------------------------------

say ""
say "course settings writes (D10)"

expect_ok "the permissive all policy is gone and the four narrow policies are in its place" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_pols text;
BEGIN
    SELECT string_agg(policyname || ':' || cmd, ', ' ORDER BY policyname) INTO v_pols
      FROM pg_policies
     WHERE schemaname = 'turfsheet'
       AND tablename = 'course_settings';

    IF v_pols IS DISTINCT FROM
       'course_settings_authenticated_delete:DELETE, ' ||
       'course_settings_authenticated_insert:INSERT, ' ||
       'course_settings_authenticated_select:SELECT, ' ||
       'course_settings_authenticated_update:UPDATE' THEN
        RAISE EXCEPTION 'the course_settings policies are %', v_pols;
    END IF;
    RAISE NOTICE 'policies: %', v_pols;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the Superintendent (Dale) updates course settings and reads the change back" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    v_rows integer;
    v_got  text;
BEGIN
    UPDATE turfsheet.course_settings SET city = 'Twin Falls' WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'the Superintendent changed % rows, want 1', v_rows;
    END IF;
    SELECT city INTO v_got FROM turfsheet.course_settings WHERE id = 1;
    IF v_got IS DISTINCT FROM 'Twin Falls' THEN
        RAISE EXCEPTION 'the city read back as %', v_got;
    END IF;
    RAISE NOTICE 'Superintendent wrote 1 row: %', v_got;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the Administrator (Tobias) updates course settings too" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"tobias.alder@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    v_rows integer;
BEGIN
    UPDATE turfsheet.course_settings SET eod_nudge_time = '17:00' WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'the Administrator changed % rows, want 1', v_rows;
    END IF;
    RAISE NOTICE 'Administrator wrote 1 row';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an applicator (Gideon) changes nothing, and the row is untouched afterwards" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_before text;
    v_after  text;
    v_rows   integer;
BEGIN
    SELECT city INTO v_before FROM turfsheet.course_settings WHERE id = 1;

    PERFORM set_config('request.jwt.claims', '{"email":"gideon.marsh@example.test"}', true);
    SET LOCAL ROLE authenticated;
    UPDATE turfsheet.course_settings SET city = 'Hijacked' WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;

    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'the applicator changed % rows, want 0', v_rows;
    END IF;
    SELECT city INTO v_after FROM turfsheet.course_settings WHERE id = 1;
    IF v_after IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION 'the city changed from % to %', v_before, v_after;
    END IF;
    RAISE NOTICE 'applicator changed 0 rows, city still %', v_after;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an assistant superintendent (Marisol) changes nothing: only the two roles may" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_rows integer;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"email":"marisol.vega@example.test"}', true);
    SET LOCAL ROLE authenticated;
    UPDATE turfsheet.course_settings SET city = 'Hijacked' WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;

    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'the assistant superintendent changed % rows, want 0', v_rows;
    END IF;
    RAISE NOTICE 'assistant superintendent changed 0 rows';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an applicator's INSERT into course_settings is refused, and a SELECT still works" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"gideon.marsh@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    v_n integer;
BEGIN
    BEGIN
        INSERT INTO turfsheet.course_settings (course_name) VALUES ('Hijacked Club');
        RAISE EXCEPTION 'the applicator inserted a course_settings row';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'insert refused: %', SQLERRM;
    END;

    SELECT count(*) INTO v_n FROM turfsheet.course_settings;
    IF v_n < 1 THEN
        RAISE EXCEPTION 'the applicator cannot read course_settings (rows: %)', v_n;
    END IF;
    RAISE NOTICE 'read stays open to every signed-in user (% rows)', v_n;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "anon is still refused course_settings, an applicator cannot DELETE the course row, the Superintendent can" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE anon;
DO $case$
BEGIN
    BEGIN
        PERFORM count(*) FROM turfsheet.course_settings;
        RAISE EXCEPTION 'anon read course_settings';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'anon denied: %', SQLERRM;
    END;
END
$case$;
RESET ROLE;
DO $case$
DECLARE
    v_rows integer;
BEGIN
    -- authenticated holds DELETE from the baseline default grant, so the policy
    -- is what stops this. The sort order of the cases above is not relied on:
    -- the row is still there because every case rolled back.
    PERFORM set_config('request.jwt.claims', '{"email":"gideon.marsh@example.test"}', true);
    SET LOCAL ROLE authenticated;
    DELETE FROM turfsheet.course_settings WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'the applicator deleted % course_settings rows', v_rows;
    END IF;

    PERFORM set_config('request.jwt.claims', '{"email":"dale.prenner@example.test"}', true);
    SET LOCAL ROLE authenticated;
    DELETE FROM turfsheet.course_settings WHERE id = 1;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RESET ROLE;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'the Superintendent deleted % rows, want 1', v_rows;
    END IF;

    RAISE NOTICE 'no anon read, applicator deleted 0 rows, Superintendent deleted 1';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# after
# --------------------------------------------------------------------------

say ""
AFTER="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts after:  staff|pesticide_applications|applicator_licenses = ${AFTER:-unavailable}"

AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_LICENSES="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"

[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] \
  || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] \
  || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
[ "$BEFORE_LICENSES" = "$AFTER_LICENSES" ] \
  || fail "applicator_licenses changed: before $BEFORE_LICENSES, after $AFTER_LICENSES"
say "staff, pesticide_applications and applicator_licenses are unchanged ($AFTER_STAFF, $AFTER_APPS, $AFTER_LICENSES rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 1d"
