#!/usr/bin/env bash
#
# SQL tests for card 1a: license tables, period and status functions, the
# apprentice supervision cap, RLS, grants and the demo seed rows.
#
#   bash scripts/course/test-1a-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# a transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of applicator_licenses, license_credits,
# applicator_training, staff and pesticide_applications before and after, and
# fails when they differ.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a database where none of the card
# 1a objects exist yet.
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
fail() { printf 'test-1a-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    (SELECT count(*) FROM turfsheet.applicator_licenses) || '|' ||
    (SELECT count(*) FROM turfsheet.license_credits) || '|' ||
    (SELECT count(*) FROM turfsheet.applicator_training) || '|' ||
    (SELECT count(*) FROM turfsheet.staff) || '|' ||
    (SELECT count(*) FROM turfsheet.pesticide_applications);
SQL
}

say "TurfSheet 1a SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: licenses|credits|training|staff|pesticide_applications = ${BEFORE:-unavailable}"
say ""

# --------------------------------------------------------------------------
# 1. license_period()
# --------------------------------------------------------------------------

say "license_period()"

expect_ok "professional issued 2024-06-15: 2025-01-01 to 2029-12-31, 40 credits" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('professional', DATE '2024-06-15');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'license_period returned no row';
    END IF;
    IF r.period_start <> DATE '2025-01-01' THEN
        RAISE EXCEPTION 'period_start is %, want 2025-01-01', r.period_start;
    END IF;
    IF r.period_end <> DATE '2029-12-31' THEN
        RAISE EXCEPTION 'period_end is %, want 2029-12-31', r.period_end;
    END IF;
    IF r.credits_required <> 40 THEN
        RAISE EXCEPTION 'credits_required is %, want 40', r.credits_required;
    END IF;
    RAISE NOTICE 'professional: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "professional issued 2023-03-10: 2024-01-01 to 2028-12-31, 40 credits" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('professional', DATE '2023-03-10');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2024-01-01', DATE '2028-12-31', 40) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'professional: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "professional issued 2025-11-01: 2026-01-01 to 2030-12-31, 40 credits" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('professional', DATE '2025-11-01');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2026-01-01', DATE '2030-12-31', 40) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'professional: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "private issued 2024-06-15: 2025-04-01 to 2030-03-31, 15 credits" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('private', DATE '2024-06-15');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2025-04-01', DATE '2030-03-31', 15) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'private: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "private issued on April 1 keeps that April 1 as the start" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('private', DATE '2025-04-01');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2025-04-01', DATE '2030-03-31', 15) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'private on April 1: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "apprentice issued 2026-01-10: 2026-01-10 to 2028-01-10, 0 credits" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('apprentice', DATE '2026-01-10');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2026-01-10', DATE '2028-01-10', 0) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'apprentice: % to %, % credits',
        r.period_start, r.period_end, r.credits_required;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the type is trimmed and case-insensitive" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period(' Professional ', DATE '2024-06-15');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2025-01-01', DATE '2029-12-31', 40) THEN
        RAISE EXCEPTION 'got % to %, % credits', r.period_start, r.period_end, r.credits_required;
    END IF;
    RAISE NOTICE 'mixed-case type resolved to professional dates';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an unknown license type is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        PERFORM * FROM turfsheet.license_period('ornamental', DATE '2024-06-15');
        RAISE EXCEPTION 'an unknown license type was accepted';
    EXCEPTION
        WHEN invalid_parameter_value THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. license_status()
# --------------------------------------------------------------------------

say ""
say "license_status()"

expect_ok "on the period end is valid, before it is valid, after it is expired" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    on_day text := turfsheet.license_status(DATE '2029-12-31', DATE '2029-12-31');
    before text := turfsheet.license_status(DATE '2029-12-31', DATE '2029-01-01');
    after text := turfsheet.license_status(DATE '2029-12-31', DATE '2030-01-01');
BEGIN
    IF on_day <> 'valid' THEN
        RAISE EXCEPTION 'on the period end returned %, want valid', on_day;
    END IF;
    IF before <> 'valid' THEN
        RAISE EXCEPTION 'before the period end returned %, want valid', before;
    END IF;
    IF after <> 'expired' THEN
        RAISE EXCEPTION 'after the period end returned %, want expired', after;
    END IF;
    RAISE NOTICE 'valid, valid, expired';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a null period end is unlicensed whatever the check date" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    today_got text := turfsheet.license_status(NULL, CURRENT_DATE);
    old_got text := turfsheet.license_status(NULL, DATE '2001-01-01');
BEGIN
    IF today_got <> 'unlicensed' OR old_got <> 'unlicensed' THEN
        RAISE EXCEPTION 'got % and %, want unlicensed both times', today_got, old_got;
    END IF;
    RAISE NOTICE 'unlicensed both times';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a null check date means today, and the check date can be left out" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    future_got text := turfsheet.license_status(
        (CURRENT_DATE + 1)::date, NULL);
    past_got text := turfsheet.license_status(
        (CURRENT_DATE - 1)::date, NULL);
    default_got text := turfsheet.license_status((CURRENT_DATE + 1)::date);
    default_past text := turfsheet.license_status((CURRENT_DATE - 1)::date);
BEGIN
    IF future_got <> 'valid' THEN
        RAISE EXCEPTION 'a period ending tomorrow returned %, want valid', future_got;
    END IF;
    IF past_got <> 'expired' THEN
        RAISE EXCEPTION 'a period ending yesterday returned %, want expired', past_got;
    END IF;
    IF default_got <> 'valid' OR default_past <> 'expired' THEN
        RAISE EXCEPTION 'the one argument call returned % and %, want valid and expired',
            default_got, default_past;
    END IF;
    RAISE NOTICE 'null check date and the one argument call both used today';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. the seeded rows match the function
# --------------------------------------------------------------------------

say ""
say "demo seed rows"

expect_ok "the five seeded licenses match license_period() and the card" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    expected text[][] := ARRAY[
        ['1', '1', 'professional', 'ID-PA-1001', '2025-01-01', '2029-12-31', '40', ''],
        ['2', '2', 'professional', 'ID-PA-1042', '2024-01-01', '2028-12-31', '40', ''],
        ['3', '4', 'professional', 'ID-PA-2277', '2026-01-01', '2030-12-31', '40', ''],
        ['4', '5', 'professional', 'ID-PA-2381', '2026-01-01', '2030-12-31', '40', ''],
        ['5', '6', 'apprentice',   'ID-AP-3015', '2026-01-10', '2028-01-10', '0',  '5']
    ];
    i integer;
    r record;
BEGIN
    IF (SELECT count(*) FROM turfsheet.applicator_licenses) <> 5 THEN
        RAISE EXCEPTION 'there are % license rows, want 5',
            (SELECT count(*) FROM turfsheet.applicator_licenses);
    END IF;
    FOR i IN 1..array_length(expected, 1) LOOP
        SELECT id, staff_id, license_type, license_number, period_start,
               period_end, credits_required,
               coalesce(supervising_professional_id::text, '') AS supervisor
          INTO r
          FROM turfsheet.applicator_licenses
         WHERE id = expected[i][1]::integer;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'no license row %', expected[i][1];
        END IF;
        IF (r.staff_id::text, r.license_type, r.license_number,
            r.period_start::text, r.period_end::text,
            r.credits_required::text, r.supervisor)
           IS DISTINCT FROM
           (expected[i][2], expected[i][3], expected[i][4],
            expected[i][5], expected[i][6], expected[i][7], expected[i][8]) THEN
            RAISE EXCEPTION 'license % is % % % % to % % credits supervisor [%], want % % % % to % % credits supervisor [%]',
                expected[i][1], r.staff_id, r.license_type, r.license_number,
                r.period_start, r.period_end, r.credits_required, r.supervisor,
                expected[i][2], expected[i][3], expected[i][4], expected[i][5],
                expected[i][6], expected[i][7], expected[i][8];
        END IF;
    END LOOP;

    -- Every stored period equals the function's answer for its own issue date.
    IF EXISTS (
        SELECT 1
          FROM turfsheet.applicator_licenses l
          CROSS JOIN LATERAL turfsheet.license_period(l.license_type, l.issue_date) p
         WHERE (l.period_start, l.period_end, l.credits_required)
               IS DISTINCT FROM (p.period_start, p.period_end, p.credits_required)
    ) THEN
        RAISE EXCEPTION 'a stored period does not match license_period()';
    END IF;

    -- Tobias Alder (Administrator) and Emmett Doyle (Crew Member) hold none.
    IF EXISTS (SELECT 1 FROM turfsheet.applicator_licenses WHERE staff_id IN (3, 7)) THEN
        RAISE EXCEPTION 'a staff row that should hold no license holds one';
    END IF;

    RAISE NOTICE '5 licenses match the function; Tobias and Emmett hold none';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "4 credit rows and 1 training row, training expires 3 years after the date" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n_credits integer;
    n_training integer;
    r record;
BEGIN
    SELECT count(*) INTO n_credits FROM turfsheet.license_credits;
    IF n_credits <> 4 THEN
        RAISE EXCEPTION '% credit rows, want 4', n_credits;
    END IF;
    SELECT count(*) INTO n_training FROM turfsheet.applicator_training;
    IF n_training <> 1 THEN
        RAISE EXCEPTION '% training rows, want 1', n_training;
    END IF;
    SELECT staff_id, training_type, training_date, expires_at INTO r
      FROM turfsheet.applicator_training;
    IF r.staff_id <> 6 OR r.training_type <> 'noncertified' THEN
        RAISE EXCEPTION 'training row is staff % type %', r.staff_id, r.training_type;
    END IF;
    IF r.expires_at <> DATE '2029-01-08' THEN
        RAISE EXCEPTION 'expires_at is %, want 2029-01-08', r.expires_at;
    END IF;
    RAISE NOTICE '4 credits; 1 training for staff 6, expires %', r.expires_at;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "one identity sequence per table, each moved past the seeded ids" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    next_license integer;
    next_credit integer;
    next_training integer;
BEGIN
    -- A rolled back insert still advances a sequence, so the property is "past
    -- the seeded ids", not "exactly the next id".
    SELECT last_value + 1 INTO next_license
      FROM turfsheet.applicator_licenses_id_seq;
    SELECT last_value + 1 INTO next_credit
      FROM turfsheet.license_credits_id_seq;
    SELECT last_value + 1 INTO next_training
      FROM turfsheet.applicator_training_id_seq;
    IF next_license < 6 OR next_credit < 5 OR next_training < 2 THEN
        RAISE EXCEPTION 'next ids are %, %, %, want at least 6, 5, 2',
            next_license, next_credit, next_training;
    END IF;
    RAISE NOTICE 'next ids %, %, %, all past the seeded ids',
        next_license, next_credit, next_training;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. the apprentice supervision cap
# --------------------------------------------------------------------------

say ""
say "enforce_apprentice_cap()"

expect_ok "two unexpired apprentices under one professional are allowed, a third is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (4, 'apprentice', 'ID-AP-9001', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (7, 'apprentice', 'ID-AP-9002', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
    RAISE NOTICE 'two apprentices accepted under staff 2';

    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date, period_start,
             period_end, supervising_professional_id)
        VALUES
            (3, 'apprentice', 'ID-AP-9003', CURRENT_DATE,
             CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
        RAISE EXCEPTION 'a third apprentice was accepted under one professional';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'third refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an expired apprentice does not count toward the cap" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    -- Two unexpired, then an expired third: all three are accepted.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (4, 'apprentice', 'ID-AP-9101', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (7, 'apprentice', 'ID-AP-9102', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (3, 'apprentice', 'ID-AP-9103', (CURRENT_DATE - 800)::date,
         (CURRENT_DATE - 800)::date, (CURRENT_DATE - 1)::date, 2);
    RAISE NOTICE 'the expired apprentice was accepted alongside two unexpired ones';

    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date, period_start,
             period_end, supervising_professional_id)
        VALUES
            (1, 'apprentice', 'ID-AP-9104', CURRENT_DATE,
             CURRENT_DATE, (CURRENT_DATE + 400)::date, 2);
        RAISE EXCEPTION 'a third unexpired apprentice was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'third unexpired refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "updating a row does not count itself, so an edit of a full supervisor is allowed" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    first_id integer;
    second_id integer;
    expired_id integer;
BEGIN
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (4, 'apprentice', 'ID-AP-9201', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2)
    RETURNING id INTO first_id;
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (7, 'apprentice', 'ID-AP-9202', CURRENT_DATE,
         CURRENT_DATE, (CURRENT_DATE + 400)::date, 2)
    RETURNING id INTO second_id;
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES
        (3, 'apprentice', 'ID-AP-9203', (CURRENT_DATE - 800)::date,
         (CURRENT_DATE - 800)::date, (CURRENT_DATE - 1)::date, 2)
    RETURNING id INTO expired_id;

    UPDATE turfsheet.applicator_licenses
       SET categories = ARRAY['turf'::text]
     WHERE id = first_id;
    UPDATE turfsheet.applicator_licenses
       SET period_end = (CURRENT_DATE + 500)::date
     WHERE id = second_id;
    RAISE NOTICE 'both edits under a full supervisor were accepted';

    BEGIN
        UPDATE turfsheet.applicator_licenses
           SET period_end = (CURRENT_DATE + 600)::date
         WHERE id = expired_id;
        RAISE EXCEPTION 'an expired apprentice was moved to unexpired over the cap';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'reviving an expired apprentice over the cap refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a professional or private row cannot carry a supervisor" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date,
             supervising_professional_id)
        VALUES (4, 'professional', 'ID-PA-9999', CURRENT_DATE, 5);
        RAISE EXCEPTION 'a professional row with a supervisor was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;

    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date)
        VALUES (4, 'ornamental', 'ID-XX-9999', CURRENT_DATE);
        RAISE EXCEPTION 'an unknown license type was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "expires_at cannot be written by hand" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.applicator_training
            (staff_id, training_type, name, training_date, expires_at)
        VALUES (6, 'mixer_loader', 'Hand written expiry', CURRENT_DATE,
                DATE '2099-01-01');
        RAISE EXCEPTION 'a hand written expires_at was accepted';
    EXCEPTION
        WHEN sqlstate '428C9' THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 5. RLS and grants through the authenticated role
# --------------------------------------------------------------------------

say ""
say "authenticated role"

expect_ok "Dale the Superintendent inserts his own private license row" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start, period_end)
    VALUES (1, 'private', 'ID-PR-9501', CURRENT_DATE,
            CURRENT_DATE, (CURRENT_DATE + 700)::date);
    SELECT count(*) INTO n
      FROM turfsheet.applicator_licenses WHERE license_number = 'ID-PR-9501';
    IF n <> 1 THEN
        RAISE EXCEPTION 'the row was not there after the insert';
    END IF;
    RAISE NOTICE 'Dale inserted his own private license row';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Gideon cannot insert a license row for someone else" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"gideon.marsh@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date)
        VALUES (4, 'private', 'ID-PR-9502', CURRENT_DATE);
        RAISE EXCEPTION 'Gideon inserted a row for staff 4';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'refused by RLS: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Priya inserts her own apprentice row under Gideon, who has room for one more" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"priya.ashdown@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, credits_required, supervising_professional_id)
    VALUES (6, 'apprentice', 'ID-AP-9503', CURRENT_DATE,
            CURRENT_DATE, (CURRENT_DATE + 400)::date, 0, 5);
    SELECT count(*) INTO n
      FROM turfsheet.applicator_licenses
     WHERE license_number = 'ID-AP-9503' AND supervising_professional_id = 5;
    IF n <> 1 THEN
        RAISE EXCEPTION 'the apprentice row was not there after the insert';
    END IF;
    RAISE NOTICE 'the apprentice row with a valid supervisor was accepted';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the cap still applies to an authenticated insert, even though RLS hides the other rows" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    -- As the owner: fill Marisol (staff 2) with two unexpired apprentices.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES (4, 'apprentice', 'ID-AP-9601', CURRENT_DATE, CURRENT_DATE,
            (CURRENT_DATE + 400)::date, 2);
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date, period_start,
         period_end, supervising_professional_id)
    VALUES (7, 'apprentice', 'ID-AP-9602', CURRENT_DATE, CURRENT_DATE,
            (CURRENT_DATE + 400)::date, 2);

    -- Priya can only see her own rows through RLS, so an invoker count would
    -- see zero apprentices under Marisol and let this through.
    PERFORM set_config('request.jwt.claims',
        '{"email":"priya.ashdown@example.test"}', true);
    SET LOCAL ROLE authenticated;
    BEGIN
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date, period_start,
             period_end, supervising_professional_id)
        VALUES (6, 'apprentice', 'ID-AP-9603', CURRENT_DATE, CURRENT_DATE,
                (CURRENT_DATE + 400)::date, 2);
        RAISE EXCEPTION 'a third apprentice was accepted under Marisol';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'third refused through RLS: %', SQLERRM;
    END;
    RESET ROLE;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an applicator sees one license row, a Superintendent and an Administrator see all five" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    gideon_sees integer;
    marisol_sees integer;
    dale_sees integer;
    tobias_sees integer;
BEGIN
    PERFORM set_config('request.jwt.claims',
        '{"email":"gideon.marsh@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO gideon_sees FROM turfsheet.applicator_licenses;
    RESET ROLE;

    -- Assistant Superintendent is not one of the two overseeing roles.
    PERFORM set_config('request.jwt.claims',
        '{"email":"marisol.vega@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO marisol_sees FROM turfsheet.applicator_licenses;
    RESET ROLE;

    PERFORM set_config('request.jwt.claims',
        '{"email":"dale.prenner@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO dale_sees FROM turfsheet.applicator_licenses;
    RESET ROLE;

    PERFORM set_config('request.jwt.claims',
        '{"email":"tobias.alder@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO tobias_sees FROM turfsheet.applicator_licenses;
    RESET ROLE;

    IF gideon_sees <> 1 THEN
        RAISE EXCEPTION 'Gideon the applicator sees % license rows, want 1', gideon_sees;
    END IF;
    IF marisol_sees <> 1 THEN
        RAISE EXCEPTION 'Marisol the Assistant Superintendent sees %, want 1', marisol_sees;
    END IF;
    IF dale_sees <> 5 THEN
        RAISE EXCEPTION 'Dale the Superintendent sees %, want 5', dale_sees;
    END IF;
    IF tobias_sees <> 5 THEN
        RAISE EXCEPTION 'Tobias the Administrator sees %, want 5', tobias_sees;
    END IF;
    RAISE NOTICE 'applicator %, assistant %, superintendent %, administrator %',
        gideon_sees, marisol_sees, dale_sees, tobias_sees;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Marisol sees her own credit row and none of the other three" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    marisol_sees integer;
    dale_sees integer;
    others integer;
BEGIN
    PERFORM set_config('request.jwt.claims',
        '{"email":"marisol.vega@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO marisol_sees FROM turfsheet.license_credits;
    SELECT count(*) INTO others FROM turfsheet.license_credits WHERE license_id <> 2;
    RESET ROLE;

    PERFORM set_config('request.jwt.claims',
        '{"email":"dale.prenner@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO dale_sees FROM turfsheet.license_credits;
    RESET ROLE;

    IF marisol_sees <> 1 THEN
        RAISE EXCEPTION 'Marisol sees % credit rows, want 1', marisol_sees;
    END IF;
    IF others <> 0 THEN
        RAISE EXCEPTION 'Marisol sees % of the other licenses'' credit rows, want 0', others;
    END IF;
    IF dale_sees <> 4 THEN
        RAISE EXCEPTION 'Dale the Superintendent sees % credit rows, want 4', dale_sees;
    END IF;
    RAISE NOTICE 'Marisol sees her 1 credit row; the Superintendent sees all 4';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Gideon sees no training row and cannot add one for someone else" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"gideon.marsh@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    SELECT count(*) INTO n FROM turfsheet.applicator_training;
    IF n <> 0 THEN
        RAISE EXCEPTION 'Gideon sees % training rows, want 0', n;
    END IF;
    BEGIN
        INSERT INTO turfsheet.applicator_training
            (staff_id, training_type, name, training_date)
        VALUES (6, 'mixer_loader', 'For Priya', CURRENT_DATE);
        RAISE EXCEPTION 'Gideon added a training row for staff 6';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'refused by RLS: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "no DELETE for authenticated: the grant is gone and no policy would allow it" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"tobias.alder@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        DELETE FROM turfsheet.applicator_licenses WHERE id = 1;
        RAISE EXCEPTION 'authenticated deleted a license row';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "anon cannot read any of the three tables" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE anon;
DO $case$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['applicator_licenses', 'license_credits',
                              'applicator_training'] LOOP
        BEGIN
            EXECUTE format('SELECT count(*) FROM turfsheet.%I', t);
            RAISE EXCEPTION 'anon read turfsheet.%', t;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE 'anon denied on %', t;
        END;
    END LOOP;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 6. catalog: policies, grants, function privileges
# --------------------------------------------------------------------------

say ""
say "policies and grants"

expect_ok "nine policies on the three tables, none of them DELETE, RLS is on" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
    n_delete integer;
    n_rls integer;
BEGIN
    SELECT count(*) INTO n
      FROM pg_policies
     WHERE schemaname = 'turfsheet'
       AND tablename IN ('applicator_licenses', 'license_credits',
                         'applicator_training');
    SELECT count(*) INTO n_delete
      FROM pg_policies
     WHERE schemaname = 'turfsheet'
       AND tablename IN ('applicator_licenses', 'license_credits',
                         'applicator_training')
       AND cmd = 'DELETE';
    SELECT count(*) INTO n_rls
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'turfsheet'
       AND c.relname IN ('applicator_licenses', 'license_credits',
                         'applicator_training')
       AND c.relrowsecurity;

    IF n <> 9 THEN
        RAISE EXCEPTION '% policies, want 9', n;
    END IF;
    IF n_delete <> 0 THEN
        RAISE EXCEPTION '% DELETE policies, want 0', n_delete;
    END IF;
    IF n_rls <> 3 THEN
        RAISE EXCEPTION 'RLS is on for % of 3 tables', n_rls;
    END IF;
    RAISE NOTICE '9 policies, 0 DELETE, RLS on all 3';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "authenticated has SELECT, INSERT, UPDATE and no DELETE, TRUNCATE, REFERENCES or TRIGGER" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    t text;
    priv text;
BEGIN
    FOREACH t IN ARRAY ARRAY['applicator_licenses', 'license_credits',
                              'applicator_training'] LOOP
        FOREACH priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
            IF NOT has_table_privilege('authenticated', 'turfsheet.' || t, priv) THEN
                RAISE EXCEPTION 'authenticated lacks % on %', priv, t;
            END IF;
        END LOOP;
        FOREACH priv IN ARRAY ARRAY['DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
            IF has_table_privilege('authenticated', 'turfsheet.' || t, priv) THEN
                RAISE EXCEPTION 'authenticated has % on %', priv, t;
            END IF;
            IF has_table_privilege('anon', 'turfsheet.' || t, priv) THEN
                RAISE EXCEPTION 'anon has % on %', priv, t;
            END IF;
        END LOOP;
        IF has_table_privilege('anon', 'turfsheet.' || t, 'SELECT') THEN
            RAISE EXCEPTION 'anon can select %', t;
        END IF;
        IF NOT has_table_privilege('service_role', 'turfsheet.' || t, 'DELETE') THEN
            RAISE EXCEPTION 'service_role lacks DELETE on %', t;
        END IF;
    END LOOP;
    RAISE NOTICE 'grants match: authenticated rw without delete, anon nothing, service_role all';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the three functions are service_role only" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    sigs text[] := ARRAY[
        'turfsheet.license_period(text,date)',
        'turfsheet.license_status(date,date)',
        'turfsheet.enforce_apprentice_cap()'
    ];
    sig text;
    who text;
BEGIN
    FOREACH sig IN ARRAY sigs LOOP
        FOREACH who IN ARRAY ARRAY['authenticated', 'anon'] LOOP
            IF has_function_privilege(who, sig, 'EXECUTE') THEN
                RAISE EXCEPTION '% can execute %', who, sig;
            END IF;
        END LOOP;
        IF NOT has_function_privilege('service_role', sig, 'EXECUTE') THEN
            RAISE EXCEPTION 'service_role cannot execute %', sig;
        END IF;
    END LOOP;
    RAISE NOTICE 'license_period, license_status and enforce_apprentice_cap are service_role only';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as authenticated, calling license_period is refused" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        PERFORM * FROM turfsheet.license_period('professional', CURRENT_DATE);
        RAISE EXCEPTION 'authenticated executed license_period';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "as service_role, license_period and license_status both work" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE service_role;
DO $case$
DECLARE
    r record;
    got text;
BEGIN
    SELECT * INTO r FROM turfsheet.license_period('apprentice', DATE '2026-01-10');
    IF (r.period_start, r.period_end, r.credits_required)
       IS DISTINCT FROM (DATE '2026-01-10', DATE '2028-01-10', 0) THEN
        RAISE EXCEPTION 'service_role got % to %, % credits',
            r.period_start, r.period_end, r.credits_required;
    END IF;
    got := turfsheet.license_status(DATE '2029-12-31', DATE '2030-01-01');
    IF got <> 'expired' THEN
        RAISE EXCEPTION 'license_status returned %, want expired', got;
    END IF;
    RAISE NOTICE 'service_role called both functions';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the two triggers are attached, and the cap trigger runs as definer" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
    is_definer boolean;
BEGIN
    SELECT count(*) INTO n
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'turfsheet'
       AND c.relname = 'applicator_licenses'
       AND NOT t.tgisinternal;
    IF n <> 2 THEN
        RAISE EXCEPTION '% triggers on applicator_licenses, want 2', n;
    END IF;

    SELECT p.prosecdef INTO is_definer
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE ns.nspname = 'turfsheet'
       AND c.relname = 'applicator_licenses'
       AND t.tgname = 'trg_applicator_licenses_apprentice_cap';
    IF is_definer IS NOT TRUE THEN
        RAISE EXCEPTION 'the cap trigger is not security definer';
    END IF;
    RAISE NOTICE 'cap trigger and updated_at trigger attached; the cap one is definer';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "anon has no privilege on the three identity sequences" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    seq text;
BEGIN
    FOREACH seq IN ARRAY ARRAY['applicator_licenses_id_seq',
                               'license_credits_id_seq',
                               'applicator_training_id_seq'] LOOP
        IF has_sequence_privilege('anon', 'turfsheet.' || seq, 'USAGE') THEN
            RAISE EXCEPTION 'anon has USAGE on %', seq;
        END IF;
        IF has_sequence_privilege('anon', 'turfsheet.' || seq, 'SELECT') THEN
            RAISE EXCEPTION 'anon has SELECT on %', seq;
        END IF;
        IF NOT has_sequence_privilege('authenticated', 'turfsheet.' || seq, 'USAGE') THEN
            RAISE EXCEPTION 'authenticated lacks USAGE on %', seq;
        END IF;
    END LOOP;
    RAISE NOTICE 'anon holds nothing on the three sequences';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "every table and every column of the three tables carries a comment" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n_tables integer;
    n_columns integer;
    missing text;
BEGIN
    SELECT count(*) INTO n_tables
      FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'turfsheet'
       AND c.relname IN ('applicator_licenses', 'license_credits',
                         'applicator_training')
       AND obj_description(c.oid, 'pg_class') IS NOT NULL;
    SELECT count(*), string_agg(c.relname || '.' || a.attname, ', ') INTO n_columns, missing
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'turfsheet'
       AND c.relname IN ('applicator_licenses', 'license_credits',
                         'applicator_training')
       AND a.attnum > 0 AND NOT a.attisdropped
       AND col_description(c.oid, a.attnum) IS NULL;

    IF n_tables <> 3 THEN
        RAISE EXCEPTION '% of 3 tables carry a comment', n_tables;
    END IF;
    IF n_columns <> 0 THEN
        RAISE EXCEPTION '% columns have no comment: %', n_columns, missing;
    END IF;
    RAISE NOTICE '3 tables and all 32 columns carry a comment';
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
say "row counts after:  licenses|credits|training|staff|pesticide_applications = ${AFTER:-unavailable}"
if [ "$BEFORE" != "$AFTER" ]; then
  fail "the database changed: before $BEFORE, after $AFTER"
fi
say "the database is unchanged (every case rolled back)"
say ""

if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED SQL cases for card 1a"
