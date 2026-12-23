#!/usr/bin/env bash
#
# SQL tests for card 1b: turfsheet.create_license_reminders(), the expiry and
# credits reminders it queues into the card 0c notification outbox.
#
#   bash scripts/course/test-1b-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# a transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of staff, pesticide_applications and
# notifications before and after. A change in staff or pesticide_applications is
# a failure; the notifications delta is reported, not failed on, because the
# outbox is what this card writes.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a database where the card 1b
# function has not been applied yet.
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

MIGRATION="$REPO_ROOT/supabase/migrations/20261221000100_license_reminders.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261221000100_license_reminders.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-1b-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    (SELECT count(*) FROM turfsheet.notifications);
SQL
}

say "TurfSheet 1b SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: staff|pesticide_applications|notifications = ${BEFORE:-unavailable}"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_NOTIFY="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
say ""

# --------------------------------------------------------------------------
# 0. the files themselves
# --------------------------------------------------------------------------

say "migration files"

[ -s "$MIGRATION" ] || fail "missing $MIGRATION"
[ -s "$ROLLBACK" ] || fail "missing $ROLLBACK"

# The runner owns the transaction, so a top-level BEGIN, COMMIT, ROLLBACK or END
# in the file would let a dry run keep its change. This asks the runner itself,
# through detect_transaction_control, so the check is the real rule and not a
# guess about which lines are inside a dollar-quoted function body.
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

if grep -q 'DROP FUNCTION IF EXISTS turfsheet.create_license_reminders()' "$ROLLBACK" \
   && grep -q 'DROP INDEX IF EXISTS turfsheet.idx_notifications_license_event' "$ROLLBACK"; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the undo drops the function and the index"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the undo drops the function and the index"
fi

say ""

# --------------------------------------------------------------------------
# 1. an expiry 30 days out: the holder and the Superintendent
# --------------------------------------------------------------------------

say "expiry at 30 days"

expect_ok "a license expiring in 30 days queues a holder row and a Superintendent row" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_license  integer;
    v_holder   integer;
    v_sup      integer;
    v_rows     integer;
    v_got      integer[];
    v_payload  jsonb;
    v_status   text;
BEGIN
    SELECT id INTO v_sup
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'superintendent'
     ORDER BY id
     LIMIT 1;
    IF v_sup IS NULL THEN
        RAISE EXCEPTION 'the demo has no Superintendent row';
    END IF;

    SELECT id INTO v_holder
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'applicator'
     ORDER BY id
     LIMIT 1;

    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required)
    VALUES (v_holder, 'professional', 'ID-TEST-0030',
            CURRENT_DATE - 500, CURRENT_DATE - 500, CURRENT_DATE + 30, 0)
    RETURNING id INTO v_license;

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_rows <> 2 THEN
        RAISE EXCEPTION '% expiry rows for the license, want 2', v_rows;
    END IF;

    SELECT array_agg(DISTINCT n.recipient_staff_id ORDER BY n.recipient_staff_id)
      INTO v_got
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_got IS DISTINCT FROM (
        SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[v_holder, v_sup]) AS x
    ) THEN
        RAISE EXCEPTION 'recipients are %, want the holder % and the superintendent %',
            v_got, v_holder, v_sup;
    END IF;

    SELECT n.payload, n.status INTO v_payload, v_status
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text
       AND n.recipient_staff_id = v_holder;

    IF v_payload ->> 'staff_id' <> v_holder::text THEN
        RAISE EXCEPTION 'payload staff_id is %, want the holder %',
            v_payload ->> 'staff_id', v_holder;
    END IF;
    IF v_payload ->> 'license_number' <> 'ID-TEST-0030' THEN
        RAISE EXCEPTION 'payload license_number is %', v_payload ->> 'license_number';
    END IF;
    IF (v_payload ->> 'period_end')::date <> CURRENT_DATE + 30 THEN
        RAISE EXCEPTION 'payload period_end is %, want %',
            v_payload ->> 'period_end', CURRENT_DATE + 30;
    END IF;
    IF (v_payload ->> 'days_until_expiry')::integer <> 30 THEN
        RAISE EXCEPTION 'payload days_until_expiry is %, want 30',
            v_payload ->> 'days_until_expiry';
    END IF;
    IF coalesce((v_payload ->> 'apprentice_no_renewal')::boolean, true) THEN
        RAISE EXCEPTION 'a professional license is marked apprentice_no_renewal';
    END IF;
    IF coalesce(v_payload ->> 'subject', '') = '' THEN
        RAISE EXCEPTION 'the payload carries no subject for the sender';
    END IF;
    IF v_status <> 'pending' THEN
        RAISE EXCEPTION 'the row status is %, want pending', v_status;
    END IF;

    RAISE NOTICE 'holder % and superintendent % queued for license %, 30 days out',
        v_holder, v_sup, v_license;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. every threshold fires once, and only the thresholds
# --------------------------------------------------------------------------

say "the four thresholds"

expect_ok "180, 90 and 7 days out each queue their rows once, and 45 days out queues none" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_holder  integer;
    v_days    integer;
    v_license integer;
    v_rows    integer;
BEGIN
    SELECT id INTO v_holder
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'applicator'
     ORDER BY id
     LIMIT 1;

    FOREACH v_days IN ARRAY ARRAY[180, 90, 7] LOOP
        INSERT INTO turfsheet.applicator_licenses
            (staff_id, license_type, license_number, issue_date,
             period_start, period_end, credits_required)
        VALUES (v_holder, 'professional', 'ID-TEST-' || lpad(v_days::text, 4, '0'),
                CURRENT_DATE - 100, CURRENT_DATE - 100,
                CURRENT_DATE + v_days, 0)
        RETURNING id INTO v_license;

        PERFORM turfsheet.create_license_reminders();

        SELECT count(*) INTO v_rows
          FROM turfsheet.notifications n
         WHERE n.event_type = 'license.expires.soon'
           AND n.payload ->> 'license_id' = v_license::text
           AND n.payload ->> 'days_until_expiry' = v_days::text;
        IF v_rows <> 2 THEN
            RAISE EXCEPTION '% days out queued % rows, want 2 (holder and superintendent)',
                v_days, v_rows;
        END IF;
        RAISE NOTICE '% days out: % rows', v_days, v_rows;
    END LOOP;

    -- 45 days is not a threshold, so nothing is queued for it.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required)
    VALUES (v_holder, 'professional', 'ID-TEST-0045',
            CURRENT_DATE - 100, CURRENT_DATE - 100, CURRENT_DATE + 45, 0)
    RETURNING id INTO v_license;

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION '45 days out queued % rows, want 0', v_rows;
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. credits behind the even pace
# --------------------------------------------------------------------------

say "credits behind pace"

expect_ok "a license with no credits in a current period queues one holder row with the pace" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_license  integer;
    v_holder   integer;
    v_rows     integer;
    v_to       integer;
    v_payload  jsonb;
BEGIN
    SELECT id INTO v_holder
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'applicator'
     ORDER BY id DESC
     LIMIT 1;

    -- 200 days into a 300 day period, 40 credits required, none earned.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required)
    VALUES (v_holder, 'professional', 'ID-TEST-CRED',
            CURRENT_DATE - 200, CURRENT_DATE - 200, CURRENT_DATE + 100, 40)
    RETURNING id INTO v_license;

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.event_type = 'credits.behind.pace'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION '% credits rows for the license, want 1', v_rows;
    END IF;

    SELECT n.payload, n.recipient_staff_id INTO v_payload, v_to
      FROM turfsheet.notifications n
     WHERE n.event_type = 'credits.behind.pace'
       AND n.payload ->> 'license_id' = v_license::text;

    IF v_to <> v_holder THEN
        RAISE EXCEPTION 'the credits row went to %, want the holder %', v_to, v_holder;
    END IF;
    IF (v_payload ->> 'credits_required')::integer <> 40 THEN
        RAISE EXCEPTION 'credits_required is %', v_payload ->> 'credits_required';
    END IF;
    IF (v_payload ->> 'credits_earned')::numeric <> 0 THEN
        RAISE EXCEPTION 'credits_earned is %', v_payload ->> 'credits_earned';
    END IF;
    IF (v_payload ->> 'elapsed_days')::integer <> 200 THEN
        RAISE EXCEPTION 'elapsed_days is %', v_payload ->> 'elapsed_days';
    END IF;
    IF (v_payload ->> 'period_days')::integer <> 300 THEN
        RAISE EXCEPTION 'period_days is %', v_payload ->> 'period_days';
    END IF;
    -- round(40 * 200 / 300, 2) = 26.67
    IF (v_payload ->> 'even_pace')::numeric <> 26.67 THEN
        RAISE EXCEPTION 'even_pace is %', v_payload ->> 'even_pace';
    END IF;
    -- 200 elapsed days is window 2, so the window opened at day 180.
    IF (v_payload ->> 'window_start')::date <> CURRENT_DATE - 20 THEN
        RAISE EXCEPTION 'window_start is %, want %',
            v_payload ->> 'window_start', CURRENT_DATE - 20;
    END IF;

    RAISE NOTICE 'license % queued one credits row to the holder %, window %',
        v_license, v_holder, v_payload ->> 'window_start';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a license that has earned its pace queues no credits row" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_license integer;
    v_holder  integer;
    v_rows    integer;
BEGIN
    SELECT id INTO v_holder
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'applicator'
     ORDER BY id DESC
     LIMIT 1;

    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required)
    VALUES (v_holder, 'professional', 'ID-TEST-CRED2',
            CURRENT_DATE - 200, CURRENT_DATE - 200, CURRENT_DATE + 100, 40)
    RETURNING id INTO v_license;

    -- 30 credits earned is well above the 26.67 even pace.
    INSERT INTO turfsheet.license_credits
        (license_id, seminar_date, title, sponsor, credits)
    VALUES (v_license, CURRENT_DATE - 10, 'Pace test seminar', 'Idaho GCSA', 30.00);

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.event_type = 'credits.behind.pace'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'a license ahead of pace queued % credits rows, want 0', v_rows;
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. an apprentice expiry carries the no-renewal note
# --------------------------------------------------------------------------

say "apprentice expiry"

expect_ok "an apprentice license expiring carries the no-renewal text" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_license integer;
    v_holder  integer;
    v_sup     integer;
    v_rows    integer;
    v_missing integer;
BEGIN
    SELECT id INTO v_holder
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'apprentice applicator'
     ORDER BY id
     LIMIT 1;
    IF v_holder IS NULL THEN
        RAISE EXCEPTION 'the demo has no apprentice applicator row';
    END IF;

    SELECT id INTO v_sup
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'applicator'
     ORDER BY id DESC
     LIMIT 1;

    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required,
         supervising_professional_id)
    VALUES (v_holder, 'apprentice', 'ID-TEST-APPR',
            CURRENT_DATE - 100, CURRENT_DATE - 100, CURRENT_DATE + 90, 0, v_sup)
    RETURNING id INTO v_license;

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text;
    IF v_rows <> 2 THEN
        RAISE EXCEPTION '% apprentice expiry rows, want 2', v_rows;
    END IF;

    SELECT count(*) INTO v_missing
      FROM turfsheet.notifications n
     WHERE n.event_type = 'license.expires.soon'
       AND n.payload ->> 'license_id' = v_license::text
       AND (n.payload::text NOT ILIKE '%this license cannot be renewed%'
            OR coalesce((n.payload ->> 'apprentice_no_renewal')::boolean, false) IS NOT TRUE);
    IF v_missing <> 0 THEN
        RAISE EXCEPTION '% apprentice rows carry no no-renewal text', v_missing;
    END IF;

    RAISE NOTICE 'license %: % apprentice rows, every one says this license cannot be renewed',
        v_license, v_rows;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 5. a second run inserts nothing
# --------------------------------------------------------------------------

say "idempotency"

expect_ok "a second run queues nothing and reports zero" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_first  integer;
    v_second integer;
    v_before integer;
    v_after  integer;
BEGIN
    v_first := turfsheet.create_license_reminders();
    SELECT count(*) INTO v_before FROM turfsheet.notifications;

    v_second := turfsheet.create_license_reminders();
    SELECT count(*) INTO v_after FROM turfsheet.notifications;

    IF v_second <> 0 THEN
        RAISE EXCEPTION 'the second run queued % rows, want 0', v_second;
    END IF;
    IF v_after <> v_before THEN
        RAISE EXCEPTION 'the outbox went from % to % rows on the second run',
            v_before, v_after;
    END IF;

    RAISE NOTICE 'first run queued %, second run queued %, outbox stayed at %',
        v_first, v_second, v_after;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 6. a recipient with no deliverable channel gets no row
# --------------------------------------------------------------------------

say "recipient resolution"

expect_ok "a holder with no email and no login gets no row of their own" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_license integer;
    v_staff   integer;
    v_rows    integer;
BEGIN
    SELECT id INTO v_staff
      FROM turfsheet.staff
     WHERE lower(btrim(role)) = 'crew member'
     ORDER BY id
     LIMIT 1;
    IF v_staff IS NULL THEN
        RAISE EXCEPTION 'the demo has no crew member row';
    END IF;

    UPDATE turfsheet.staff SET email = NULL, login_email = NULL WHERE id = v_staff;

    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, issue_date,
         period_start, period_end, credits_required)
    VALUES (v_staff, 'private', 'ID-TEST-NOADDR',
            CURRENT_DATE - 500, CURRENT_DATE - 500, CURRENT_DATE + 30, 0)
    RETURNING id INTO v_license;

    PERFORM turfsheet.create_license_reminders();

    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.payload ->> 'license_id' = v_license::text
       AND n.recipient_staff_id = v_staff;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION '% rows were queued for the holder with no address, want 0', v_rows;
    END IF;

    -- The license itself is in scope, so the Superintendent still hears about it.
    SELECT count(*) INTO v_rows
      FROM turfsheet.notifications n
     WHERE n.payload ->> 'license_id' = v_license::text
       AND n.recipient_staff_id <> v_staff;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'the Superintendent got % rows for the license, want 1', v_rows;
    END IF;

    RAISE NOTICE 'staff % has no address, so the holder row was dropped and the Superintendent row kept',
        v_staff;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 7. only service_role may call the function
# --------------------------------------------------------------------------

say "grants"

expect_ok "the function is SECURITY INVOKER and only service_role may execute it" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_oid     oid;
    v_secdef  boolean;
    v_public  boolean;
BEGIN
    v_oid := to_regprocedure('turfsheet.create_license_reminders()');
    IF v_oid IS NULL THEN
        RAISE EXCEPTION 'turfsheet.create_license_reminders() does not exist';
    END IF;

    SELECT p.prosecdef INTO v_secdef
      FROM pg_proc p
     WHERE p.oid = v_oid;

    IF v_secdef THEN
        RAISE EXCEPTION 'the function is SECURITY DEFINER, want SECURITY INVOKER';
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'anon may execute it';
    END IF;
    IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated may execute it';
    END IF;
    IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'service_role may not execute it';
    END IF;

    -- grantee 0 is PUBLIC. A function carries an EXECUTE grant to PUBLIC until
    -- it is revoked, so this is the check that matters most. A null acl means
    -- the default, which includes PUBLIC.
    SELECT (SELECT p.proacl FROM pg_proc p WHERE p.oid = v_oid) IS NULL
           OR EXISTS (
               SELECT 1
                 FROM aclexplode((SELECT p.proacl FROM pg_proc p WHERE p.oid = v_oid)) a
                WHERE a.grantee = 0
                  AND a.privilege_type = 'EXECUTE'
           )
      INTO v_public;
    IF coalesce(v_public, false) THEN
        RAISE EXCEPTION 'PUBLIC may execute it';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM pg_indexes
         WHERE schemaname = 'turfsheet'
           AND indexname = 'idx_notifications_license_event'
    ) THEN
        RAISE EXCEPTION 'the idempotency index idx_notifications_license_event is missing';
    END IF;

    RAISE NOTICE 'SECURITY INVOKER, service_role only, index present';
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
say "row counts after:  staff|pesticide_applications|notifications = ${AFTER:-unavailable}"

AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_NOTIFY="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"

[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] \
  || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] \
  || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
say "staff and pesticide_applications are unchanged ($AFTER_STAFF and $AFTER_APPS rows)"

if [ "$BEFORE_NOTIFY" = "$AFTER_NOTIFY" ]; then
  say "notifications delta: 0 rows (every case rolled back)"
else
  say "notifications delta: $((AFTER_NOTIFY - BEFORE_NOTIFY)) rows (reported, not failed on)"
fi

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 1b"
