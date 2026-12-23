#!/usr/bin/env bash
#
# SQL tests for card 0b: state rules, course settings retention, staff logins.
#
#   bash scripts/course/test-0b-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# a transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of course_settings, staff and
# pesticide_applications before and after and fails when they differ.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a scratch database built from the
# baseline only, where none of the card 0b objects exist yet.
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

say() { printf '%s\n' "$*"; }
fail() { printf 'test-0b-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    [ -n "$out" ] && printf '%s\n' "$out" | sed 's/^/       /'
  else
    CASE_FAILURES=$((CASE_FAILURES + 1))
    say "  FAIL - $name"
    printf '%s\n' "$out" | sed 's/^/       /'
  fi
}

count_rows() {
  psql_tuples <<'SQL'
SELECT
    (SELECT count(*) FROM turfsheet.course_settings) || '|' ||
    (SELECT count(*) FROM turfsheet.staff) || '|' ||
    (SELECT count(*) FROM turfsheet.pesticide_applications);
SQL
}

say "TurfSheet 0b SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: course_settings|staff|pesticide_applications = ${BEFORE:-unavailable}"
say ""

# --------------------------------------------------------------------------
# 1. state rules read back
# --------------------------------------------------------------------------

say "state rules (Idaho)"

expect_ok "state_rules holds one Idaho row, retention 2, wind 10" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.state_rules WHERE state = 'ID';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'no ID row in state_rules';
    END IF;
    IF r.state_name <> 'Idaho' THEN
        RAISE EXCEPTION 'state_name is %, want Idaho', r.state_name;
    END IF;
    IF r.retention_min_years <> 2 THEN
        RAISE EXCEPTION 'retention_min_years is %, want 2', r.retention_min_years;
    END IF;
    IF r.default_wind_limit_mph <> 10 THEN
        RAISE EXCEPTION 'default_wind_limit_mph is %, want 10', r.default_wind_limit_mph;
    END IF;
    IF (SELECT count(*) FROM turfsheet.state_rules) <> 1 THEN
        RAISE EXCEPTION 'state_rules holds % rows, want 1',
            (SELECT count(*) FROM turfsheet.state_rules);
    END IF;
    RAISE NOTICE 'ID % retention % wind limit % verified %',
        r.state_name, r.retention_min_years, r.default_wind_limit_mph, r.verified_on;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "state_record_elements holds 15 rows for ID, (a) to (o)" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
    codes text;
BEGIN
    SELECT count(*), string_agg(element_code, '' ORDER BY element_code)
      INTO n, codes
      FROM turfsheet.state_record_elements WHERE state = 'ID';
    IF n <> 15 THEN
        RAISE EXCEPTION 'state_record_elements holds % rows for ID, want 15', n;
    END IF;
    IF codes <> 'abcdefghijklmno' THEN
        RAISE EXCEPTION 'element codes are %, want abcdefghijklmno', codes;
    END IF;
    RAISE NOTICE '% elements: %', n, codes;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "state_license_terms holds 3 rows for ID (professional, private, apprentice)" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
    kinds text;
BEGIN
    SELECT count(*), string_agg(license_type, ',' ORDER BY license_type)
      INTO n, kinds
      FROM turfsheet.state_license_terms WHERE state = 'ID';
    IF n <> 3 THEN
        RAISE EXCEPTION 'state_license_terms holds % rows for ID, want 3', n;
    END IF;
    IF kinds <> 'apprentice,private,professional' THEN
        RAISE EXCEPTION 'license types are %, want apprentice,private,professional', kinds;
    END IF;
    RAISE NOTICE '% license types: %', n, kinds;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as authenticated, INSERT into state_rules is denied" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.state_rules (state, state_name, retention_min_years,
            default_wind_limit_mph, citation, verified_on)
        VALUES ('ZZ', 'Test', 1, 1, 'test', CURRENT_DATE);
        RAISE EXCEPTION 'the insert was allowed: authenticated may write state_rules';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as authenticated, SELECT on state_rules returns the Idaho row" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    SELECT count(*) INTO n FROM turfsheet.state_rules;
    IF n <> 1 THEN
        RAISE EXCEPTION 'authenticated saw % rows, want 1', n;
    END IF;
    RAISE NOTICE 'authenticated read % state rule row', n;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as anon, state_rules is denied (no grant, no policy)" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE anon;
DO $case$
BEGIN
    BEGIN
        PERFORM count(*) FROM turfsheet.state_rules;
        RAISE EXCEPTION 'anon read state_rules; it must be denied';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. retention_years floor in course_settings
# --------------------------------------------------------------------------

say ""
say "course_settings retention"

expect_ok "course_settings column defaults are in place" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT timezone, retention_years, eod_nudge_time, equipment_defaults
      INTO r FROM turfsheet.course_settings WHERE id = 1;
    IF r.timezone IS NULL OR r.retention_years IS NULL
       OR r.eod_nudge_time IS NULL OR r.equipment_defaults IS NULL THEN
        RAISE EXCEPTION 'a new column is null: %', r;
    END IF;
    RAISE NOTICE 'timezone % retention % eod % equipment %',
        r.timezone, r.retention_years, r.eod_nudge_time, r.equipment_defaults;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "UPDATE course_settings SET retention_years = 1 is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        UPDATE turfsheet.course_settings SET retention_years = 1 WHERE id = 1;
        RAISE EXCEPTION 'retention_years = 1 was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "UPDATE course_settings SET retention_years = 2 works" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    got integer;
BEGIN
    UPDATE turfsheet.course_settings SET retention_years = 2 WHERE id = 1;
    SELECT retention_years INTO got FROM turfsheet.course_settings WHERE id = 1;
    IF got <> 2 THEN
        RAISE EXCEPTION 'retention_years read back as %, want 2', got;
    END IF;
    RAISE NOTICE 'retention_years is now %', got;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. the deletion trigger reads retention_years
# --------------------------------------------------------------------------

say ""
say "retention trigger"

expect_ok "retention 3: a 4-year-old record can be deleted, a 1-year-old one cannot" "$(cat <<'SQL'
BEGIN;
UPDATE turfsheet.course_settings SET retention_years = 3 WHERE id = 1;
DO $case$
DECLARE
    old_id uuid;
    recent_id uuid;
BEGIN
    INSERT INTO turfsheet.pesticide_applications (application_date, area_applied)
    VALUES (CURRENT_DATE - INTERVAL '4 years', 'test green')
    RETURNING id INTO old_id;
    INSERT INTO turfsheet.pesticide_applications (application_date, area_applied)
    VALUES (CURRENT_DATE - INTERVAL '1 year', 'test green')
    RETURNING id INTO recent_id;

    DELETE FROM turfsheet.pesticide_applications WHERE id = old_id;
    RAISE NOTICE '4-year-old record deleted under retention 3';

    BEGIN
        DELETE FROM turfsheet.pesticide_applications WHERE id = recent_id;
        RAISE EXCEPTION 'the 1-year-old record was deleted under retention 3';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "retention 5: the same 4-year-old record is now refused" "$(cat <<'SQL'
BEGIN;
UPDATE turfsheet.course_settings SET retention_years = 5 WHERE id = 1;
DO $case$
DECLARE
    old_id uuid;
BEGIN
    INSERT INTO turfsheet.pesticide_applications (application_date, area_applied)
    VALUES (CURRENT_DATE - INTERVAL '4 years', 'test green')
    RETURNING id INTO old_id;
    BEGIN
        DELETE FROM turfsheet.pesticide_applications WHERE id = old_id;
        RAISE EXCEPTION 'the 4-year-old record was deleted under retention 5';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as authenticated, deleting a record inside retention is the retention refusal, not a permission error" "$(cat <<'SQL'
BEGIN;
UPDATE turfsheet.course_settings SET retention_years = 3 WHERE id = 1;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    recent_id uuid;
BEGIN
    INSERT INTO turfsheet.pesticide_applications (application_date, area_applied)
    VALUES (CURRENT_DATE - INTERVAL '1 month', 'test green')
    RETURNING id INTO recent_id;
    BEGIN
        DELETE FROM turfsheet.pesticide_applications WHERE id = recent_id;
        RAISE EXCEPTION 'authenticated deleted a record inside retention';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused by the retention trigger: %', SQLERRM;
        WHEN insufficient_privilege THEN
            RAISE EXCEPTION 'RLS blocked the delete before the trigger: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. current_staff_id()
# --------------------------------------------------------------------------

say ""
say "current_staff_id()"

expect_ok "each of the seven demo logins resolves to its own staff id" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    expected text[][] := ARRAY[
        ['dale.prenner@example.test', '1'],
        ['marisol.vega@example.test', '2'],
        ['tobias.alder@example.test', '3'],
        ['renata.coyle@example.test', '4'],
        ['gideon.marsh@example.test', '5'],
        ['priya.ashdown@example.test', '6'],
        ['emmett.doyle@example.test', '7']
    ];
    i integer;
    got integer;
BEGIN
    FOR i IN 1..array_length(expected, 1) LOOP
        PERFORM set_config('request.jwt.claims',
            json_build_object('email', expected[i][1])::text, true);
        got := turfsheet.current_staff_id();
        IF got IS DISTINCT FROM expected[i][2]::integer THEN
            RAISE EXCEPTION 'email % returned %, want %',
                expected[i][1], got, expected[i][2];
        END IF;
    END LOOP;
    RAISE NOTICE '7 logins resolved to staff ids 1 to 7';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an unknown email returns null" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    got integer;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"email":"nobody@example.test"}', true);
    got := turfsheet.current_staff_id();
    IF got IS NOT NULL THEN
        RAISE EXCEPTION 'an unknown email returned %', got;
    END IF;
    RAISE NOTICE 'unknown email returned null';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a missing email claim returns null" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    got integer;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"sub":"0000"}', true);
    got := turfsheet.current_staff_id();
    IF got IS NOT NULL THEN
        RAISE EXCEPTION 'a missing email claim returned %', got;
    END IF;
    RAISE NOTICE 'missing email claim returned null';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a mixed-case claim email still matches" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    got integer;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"email":"Dale.Prenner@Example.TEST"}', true);
    got := turfsheet.current_staff_id();
    IF got IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'mixed-case email returned %, want 1', got;
    END IF;
    RAISE NOTICE 'mixed-case email returned %', got;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "current_staff_id() is callable by authenticated and refused to anon" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
SELECT turfsheet.current_staff_id() AS staff_id;
RESET ROLE;
SET LOCAL ROLE anon;
DO $case$
BEGIN
    BEGIN
        PERFORM turfsheet.current_staff_id();
        RAISE EXCEPTION 'anon could execute current_staff_id()';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'anon denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 5. staff.login_email
# --------------------------------------------------------------------------

say ""
say "staff login email"

expect_ok "all seven demo staff carry a login email" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
BEGIN
    SELECT count(*) INTO n FROM turfsheet.staff WHERE login_email IS NOT NULL;
    IF n <> 7 THEN
        RAISE EXCEPTION '% staff rows carry a login email, want 7', n;
    END IF;
    RAISE NOTICE '% staff rows carry a login email', n;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a second staff row with the same lower-cased login email is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.staff (role, name, login_email)
        VALUES ('Crew Member', 'Duplicate Email', 'DALE.PRENNER@example.test');
        RAISE EXCEPTION 'a duplicate login email was accepted';
    EXCEPTION
        WHEN unique_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "two staff rows with no login email are both allowed (unique index ignores nulls)" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    INSERT INTO turfsheet.staff (role, name) VALUES ('Crew Member', 'No Email One');
    INSERT INTO turfsheet.staff (role, name) VALUES ('Crew Member', 'No Email Two');
    RAISE NOTICE 'both null-email rows accepted';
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
say "row counts after:  course_settings|staff|pesticide_applications = ${AFTER:-unavailable}"
if [ "$BEFORE" != "$AFTER" ]; then
  fail "the database changed: before $BEFORE, after $AFTER"
fi
say "the database is unchanged (every case rolled back)"
say ""

if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED SQL cases for card 0b"
