#!/usr/bin/env bash
#
# SQL tests for card 2d: the D6 Tom/email photo intake door.
#
#   bash scripts/course/test-2d-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# its own transaction that ends in ROLLBACK, so the demo is unchanged
# afterwards. Row counts of license_photo_drafts, applicator_licenses and staff
# are printed before and after; a change is a failure.
#
# psql comes from the postgres:17 image; the password comes from the mode-600
# demo file into PGPASSWORD and is never printed or in argv.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONF_DIR="/home/wpauser/.config/turfsheet-demo"
DEMO_HOST="10.0.1.77"
DB_PORT="54332"
DB_NAME="${DB_NAME:-postgres}"
PSQL_IMAGE="${PSQL_IMAGE:-postgres:17}"

MIGRATION="$REPO_ROOT/supabase/migrations/20261222000300_license_photo_intake.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261222000300_license_photo_intake.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-2d-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
  printf '%s\n' "SELECT (SELECT count(*) FROM turfsheet.license_photo_drafts) || '|' ||
                      (SELECT count(*) FROM turfsheet.applicator_licenses) || '|' ||
                      (SELECT count(*) FROM turfsheet.staff);" | psql_value
}

say ""
say "TurfSheet 2d SQL tests against postgres at 10.0.1.77:54332"

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: license_photo_drafts|applicator_licenses|staff = ${BEFORE:-unavailable}"

expect_ok \
  "receive_license_photo writes a draft for a licensed staff member and returns its id" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
    v_draft_id integer;
    v_row_staff integer;
    v_row_license integer;
    v_kind text;
    v_path text;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SELECT turfsheet.receive_license_photo(v_staff_id, v_license_id, 'card', '/licenses/5/12/card-1.jpg')
      INTO v_draft_id;
    IF v_draft_id IS NULL THEN
        RAISE EXCEPTION 'receive_license_photo returned no id';
    END IF;
    SELECT staff_id, license_id, kind, photo_path INTO v_row_staff, v_row_license, v_kind, v_path
      FROM turfsheet.license_photo_drafts
     WHERE id = v_draft_id;
    IF v_row_staff IS DISTINCT FROM v_staff_id OR v_row_license IS DISTINCT FROM v_license_id THEN
        RAISE EXCEPTION 'draft staff_id or license_id does not match the call';
    END IF;
    IF v_kind <> 'card' OR v_path <> '/licenses/5/12/card-1.jpg' THEN
        RAISE EXCEPTION 'draft kind or photo_path wrong: % %', v_kind, v_path;
    END IF;
    RAISE NOTICE 'draft % written for staff % license %', v_draft_id, v_staff_id, v_license_id;
END
$case$;
SQL
)"

expect_ok \
  "the kind check refuses anything but card, certificate, training_sheet" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SELECT turfsheet.receive_license_photo(v_staff_id, v_license_id, 'notebook_photo', '/x.jpg');
    RAISE EXCEPTION 'bogus kind was accepted';
EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%license_photo_drafts_kind_check%' THEN
            RAISE EXCEPTION 'the kind refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'bogus kind refused: %', SQLERRM;
END
$case$;
SQL
)"

expect_ok \
  "card and certificate kinds require a license_id" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SELECT turfsheet.receive_license_photo(v_staff_id, NULL, 'card', '/x.jpg');
    RAISE EXCEPTION 'card draft without a license was accepted';
EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%license_photo_drafts_license_kind_check%' THEN
            RAISE EXCEPTION 'the card-without-license refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'card without license refused: %', SQLERRM;
END
$case$;
SQL
)"

expect_ok \
  "a training_sheet draft must not name a license" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SELECT turfsheet.receive_license_photo(v_staff_id, v_license_id, 'training_sheet', '/x.jpg');
    RAISE EXCEPTION 'training sheet draft naming a license was accepted';
EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%license_photo_drafts_license_kind_check%' THEN
            RAISE EXCEPTION 'the training-sheet-with-license refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'training sheet with license refused: %', SQLERRM;
END
$case$;
SQL
)"

expect_ok \
  "a blank photo_path is refused" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SELECT turfsheet.receive_license_photo(v_staff_id, v_license_id, 'card', '   ');
    RAISE EXCEPTION 'blank photo_path was accepted';
EXCEPTION
    WHEN check_violation THEN
        IF SQLERRM NOT LIKE '%license_photo_drafts_photo_path_check%' THEN
            RAISE EXCEPTION 'the photo_path refusal does not name the check: %', SQLERRM;
        END IF;
        RAISE NOTICE 'blank photo_path refused: %', SQLERRM;
END
$case$;
SQL
)"

expect_ok \
  "service_role can execute receive_license_photo; anon cannot" "$(cat <<'SQL'
DO $case$
DECLARE
    v_staff_id integer;
    v_license_id integer;
BEGIN
    SELECT s.id, l.id INTO v_staff_id, v_license_id
      FROM turfsheet.staff s
      JOIN turfsheet.applicator_licenses l ON l.staff_id = s.id
     LIMIT 1;
    IF v_staff_id IS NULL THEN
        RAISE EXCEPTION 'no licensed staff member in the demo';
    END IF;
    SET ROLE service_role;
    PERFORM turfsheet.receive_license_photo(v_staff_id, v_license_id, 'card', '/licenses/5/12/card-2.jpg');
    RESET ROLE;
    SET ROLE anon;
    BEGIN
        SELECT turfsheet.receive_license_photo(v_staff_id, v_license_id, 'card', '/licenses/5/12/card-3.jpg');
        RAISE EXCEPTION 'anon executed receive_license_photo';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'anon denied execute: %', SQLERRM;
    END;
    RESET ROLE;
END
$case$;
SQL
)"

expect_ok \
  "the draft target trigger exists on license_photo_drafts" "$(cat <<'SQL'
DO $case$
DECLARE
    v_triggers integer;
BEGIN
    SELECT count(*) INTO v_triggers
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'turfsheet'
       AND c.relname = 'license_photo_drafts'
       AND t.tgname = 'trg_license_photo_drafts_target'
       AND NOT t.tgisinternal;
    IF v_triggers <> 1 THEN
        RAISE EXCEPTION 'expected 1 trg_license_photo_drafts_target trigger, found %', v_triggers;
    END IF;
    RAISE NOTICE 'draft target trigger present';
END
$case$;
SQL
)"

say ""
AFTER="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts after:  license_photo_drafts|applicator_licenses|staff = ${AFTER:-unavailable}"

BEFORE_DRAFTS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_LICENSES="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
AFTER_DRAFTS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_LICENSES="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"

[ "$BEFORE_DRAFTS" = "$AFTER_DRAFTS" ] || fail "license_photo_drafts changed: before $BEFORE_DRAFTS, after $AFTER_DRAFTS"
[ "$BEFORE_LICENSES" = "$AFTER_LICENSES" ] || fail "applicator_licenses changed: before $BEFORE_LICENSES, after $AFTER_LICENSES"
[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
say "license_photo_drafts, applicator_licenses and staff are unchanged ($AFTER_DRAFTS, $AFTER_LICENSES, $AFTER_STAFF rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 2d"
