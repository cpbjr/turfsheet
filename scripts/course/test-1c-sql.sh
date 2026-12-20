#!/usr/bin/env bash
#
# SQL tests for card 1c: turfsheet.license_photo_drafts, the trigger that keeps a
# draft on its own person's license, the RLS rules, the grants and the private
# license-photos bucket.
#
#   bash scripts/course/test-1c-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside a
# transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of staff, pesticide_applications and
# license_photo_drafts before and after. A change in any of them is a failure.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a database where the card 1c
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

MIGRATION="$REPO_ROOT/supabase/migrations/20261221000200_license_photo_drafts.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261221000200_license_photo_drafts.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-1c-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    (SELECT count(*) FROM turfsheet.license_photo_drafts);
SQL
}

say "TurfSheet 1c SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: staff|pesticide_applications|license_photo_drafts = ${BEFORE:-unavailable}"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_DRAFTS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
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

if grep -q 'DROP TABLE IF EXISTS turfsheet.license_photo_drafts' "$ROLLBACK" \
   && grep -q 'DROP FUNCTION IF EXISTS turfsheet.enforce_license_photo_draft_target' "$ROLLBACK" \
   && grep -q "DELETE FROM storage.buckets WHERE id = 'license-photos'" "$ROLLBACK"; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the undo drops the table, the function and the bucket"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the undo drops the table, the function and the bucket"
fi

say ""

# --------------------------------------------------------------------------
# 1. shape: columns, the two CHECK rules on kind and license_id, comments
# --------------------------------------------------------------------------

say "table shape"

expect_ok "the six columns are the ones the card names, in order" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_cols text;
BEGIN
    SELECT string_agg(column_name || ':' || data_type || ':' || is_nullable,
                      ', ' ORDER BY ordinal_position)
      INTO v_cols
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet'
       AND table_name = 'license_photo_drafts';

    IF v_cols IS DISTINCT FROM
       'id:integer:NO, staff_id:integer:NO, license_id:integer:YES, ' ||
       'kind:text:NO, photo_path:text:NO, created_at:timestamp with time zone:NO' THEN
        RAISE EXCEPTION 'columns are %', v_cols;
    END IF;
    RAISE NOTICE 'columns: %', v_cols;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "every column and the table itself carry a comment" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_missing text;
    v_table   text;
BEGIN
    SELECT obj_description('turfsheet.license_photo_drafts'::regclass) INTO v_table;
    IF coalesce(btrim(v_table), '') = '' THEN
        RAISE EXCEPTION 'the table has no comment';
    END IF;

    SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_missing
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'turfsheet'
       AND c.relname = 'license_photo_drafts'
       AND a.attnum > 0
       AND coalesce(btrim(col_description(c.oid, a.attnum)), '') = '';
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'columns without a comment: %', v_missing;
    END IF;
    RAISE NOTICE 'table and six columns commented';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the kind CHECK takes card, certificate and training_sheet and nothing else" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_kind text;
    v_id   integer;
BEGIN
    SELECT id INTO v_id FROM turfsheet.applicator_licenses WHERE staff_id = 4 ORDER BY id LIMIT 1;

    FOREACH v_kind IN ARRAY ARRAY['card', 'certificate', 'training_sheet'] LOOP
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, CASE WHEN v_kind = 'training_sheet' THEN NULL ELSE v_id END,
                v_kind, '4/' || v_kind || '.jpg');
    END LOOP;

    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, v_id, 'passport', '4/passport.jpg');
        RAISE EXCEPTION 'the kind passport was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused an unknown kind: %', SQLERRM;
    END;

    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, v_id, 'training_sheet', '4/training.jpg');
        RAISE EXCEPTION 'a training_sheet draft with a license id was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused a training sheet with a license id: %', SQLERRM;
    END;

    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, NULL, 'card', '4/card-null.jpg');
        RAISE EXCEPTION 'a card draft with no license id was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused a card with no license id: %', SQLERRM;
    END;

    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, v_id, 'card', '   ');
        RAISE EXCEPTION 'a blank photo path was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused a blank photo path: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. the trigger: a draft stays on its own person's license
# --------------------------------------------------------------------------

say ""
say "the draft target rule"

expect_ok "a card draft on the drafter's own license is accepted" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_id integer;
    v_n  integer;
BEGIN
    SELECT id INTO v_id FROM turfsheet.applicator_licenses WHERE staff_id = 4 ORDER BY id LIMIT 1;
    INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
    VALUES (4, v_id, 'card', '4/' || v_id || '/card-1.jpg');

    SELECT count(*) INTO v_n FROM turfsheet.license_photo_drafts
     WHERE staff_id = 4 AND license_id = v_id AND kind = 'card';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'the card draft is not there after the insert';
    END IF;
    RAISE NOTICE 'license % of staff 4 took a card draft', v_id;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a card draft naming someone else's license is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_other integer;
BEGIN
    SELECT id INTO v_other FROM turfsheet.applicator_licenses
     WHERE staff_id <> 4 ORDER BY id LIMIT 1;
    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, v_other, 'card', '4/' || v_other || '/card-x.jpg');
        RAISE EXCEPTION 'a draft on staff 4 pointed at license % of another staff row', v_other;
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a draft naming a license that does not exist is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (4, 999999, 'card', '4/999999/card.jpg');
        RAISE EXCEPTION 'a draft on a missing license was accepted';
    EXCEPTION
        WHEN foreign_key_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. RLS through the authenticated role
# --------------------------------------------------------------------------

say ""
say "authenticated role"

expect_ok "Gideon drafts his own card and reads it back" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"gideon.marsh@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    v_id integer;
    v_n  integer;
BEGIN
    SELECT id INTO v_id FROM turfsheet.applicator_licenses WHERE staff_id = 5 ORDER BY id LIMIT 1;
    INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
    VALUES (5, v_id, 'card', '5/' || v_id || '/card-g.jpg');

    SELECT count(*) INTO v_n FROM turfsheet.license_photo_drafts
     WHERE staff_id = 5 AND kind = 'card';
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'Gideon cannot see his own draft (rows: %)', v_n;
    END IF;
    RAISE NOTICE 'Gideon wrote and read one draft';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Gideon cannot draft a photo for another staff member" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"gideon.marsh@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
        VALUES (6, NULL, 'training_sheet', '6/training-x.jpg');
        RAISE EXCEPTION 'Gideon wrote a draft for staff 6';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'refused by RLS: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "Gideon sees only his own drafts, Dale the Superintendent sees every draft" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_gideon integer;
    v_priya  integer;
    v_n      integer;
BEGIN
    SELECT id INTO v_gideon FROM turfsheet.applicator_licenses WHERE staff_id = 5 ORDER BY id LIMIT 1;
    SELECT id INTO v_priya  FROM turfsheet.applicator_licenses WHERE staff_id = 6 ORDER BY id LIMIT 1;

    INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
    VALUES (5, v_gideon, 'card', '5/g/card.jpg'),
           (6, v_priya,  'card', '6/p/card.jpg');

    PERFORM set_config('request.jwt.claims', '{"email":"gideon.marsh@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM turfsheet.license_photo_drafts;
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'Gideon sees % drafts, want 1', v_n;
    END IF;
    RESET ROLE;

    PERFORM set_config('request.jwt.claims', '{"email":"dale.prenner@example.test"}', true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_n FROM turfsheet.license_photo_drafts;
    IF v_n <> 2 THEN
        RAISE EXCEPTION 'Dale the Superintendent sees % drafts, want 2', v_n;
    END IF;
    RESET ROLE;
    RAISE NOTICE 'own rows for the applicator, every row for the Superintendent';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a draft cannot be updated or deleted, and anon can do neither" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_id integer;
    v_db integer;
BEGIN
    SELECT id INTO v_id FROM turfsheet.applicator_licenses WHERE staff_id = 5 ORDER BY id LIMIT 1;
    INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
    VALUES (5, v_id, 'card', '5/upd/card.jpg')
    RETURNING id INTO v_db;

    PERFORM set_config('request.jwt.claims', '{"email":"gideon.marsh@example.test"}', true);
    SET LOCAL ROLE authenticated;
    BEGIN
        UPDATE turfsheet.license_photo_drafts SET photo_path = '5/elsewhere.jpg'
         WHERE id = v_db;
        RAISE EXCEPTION 'authenticated updated a draft';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'update refused: %', SQLERRM;
    END;
    BEGIN
        DELETE FROM turfsheet.license_photo_drafts WHERE id = v_db;
        RAISE EXCEPTION 'authenticated deleted a draft';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'delete refused: %', SQLERRM;
    END;
    RESET ROLE;

    IF has_table_privilege('anon', 'turfsheet.license_photo_drafts', 'SELECT')
       OR has_table_privilege('anon', 'turfsheet.license_photo_drafts', 'INSERT') THEN
        RAISE EXCEPTION 'anon holds a privilege on the draft table';
    END IF;
    RAISE NOTICE 'no update, no delete, nothing for anon';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. grants, the function grant line, and the bucket
# --------------------------------------------------------------------------

say ""
say "grants and bucket"

expect_ok "authenticated holds SELECT and INSERT only, service_role holds all" "$(cat <<'SQL'
DO $case$
DECLARE
    v_auth  text;
    v_svc   integer;
BEGIN
    SELECT string_agg(privilege_type, '+' ORDER BY privilege_type) INTO v_auth
      FROM information_schema.role_table_grants
     WHERE table_schema = 'turfsheet'
       AND table_name = 'license_photo_drafts'
       AND grantee = 'authenticated';
    IF v_auth IS DISTINCT FROM 'INSERT+SELECT' THEN
        RAISE EXCEPTION 'authenticated holds %', v_auth;
    END IF;

    SELECT count(*) INTO v_svc FROM (
        SELECT privilege_type
          FROM information_schema.role_table_grants
         WHERE table_schema = 'turfsheet'
           AND table_name = 'license_photo_drafts'
           AND grantee = 'service_role'
    ) s;
    IF v_svc < 7 THEN
        RAISE EXCEPTION 'service_role holds only % privileges', v_svc;
    END IF;
    IF has_table_privilege('authenticated', 'turfsheet.license_photo_drafts', 'TRUNCATE')
       OR has_table_privilege('authenticated', 'turfsheet.license_photo_drafts', 'REFERENCES')
       OR has_table_privilege('authenticated', 'turfsheet.license_photo_drafts', 'TRIGGER') THEN
        RAISE EXCEPTION 'authenticated still holds TRUNCATE, REFERENCES or TRIGGER';
    END IF;

    RAISE NOTICE 'authenticated: %, service_role: all', v_auth;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the trigger function is service_role only, with no PUBLIC execute" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_oid    oid := 'turfsheet.enforce_license_photo_draft_target()'::regprocedure;
    v_public boolean;
BEGIN
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'anon may execute it';
    END IF;
    IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'authenticated may execute it';
    END IF;
    IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'service_role may not execute it';
    END IF;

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
        SELECT 1 FROM pg_trigger
         WHERE tgname = 'trg_license_photo_drafts_target'
           AND tgrelid = 'turfsheet.license_photo_drafts'::regclass
           AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'the target trigger is missing, so revoking EXECUTE would matter';
    END IF;

    RAISE NOTICE 'service_role only, and the trigger that fires without EXECUTE is present';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the license-photos bucket is private, with read and insert for signed-in users only" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_public  boolean;
    v_pols    text;
BEGIN
    SELECT public INTO v_public FROM storage.buckets WHERE id = 'license-photos';
    IF v_public IS NULL THEN
        RAISE EXCEPTION 'the license-photos bucket is missing';
    END IF;
    IF v_public THEN
        RAISE EXCEPTION 'the license-photos bucket is public';
    END IF;

    SELECT string_agg(policyname || ':' || cmd, ', ' ORDER BY policyname) INTO v_pols
      FROM pg_policies
     WHERE schemaname = 'storage'
       AND policyname IN ('license_photos_authenticated_read',
                          'license_photos_authenticated_insert');
    IF v_pols IS DISTINCT FROM
       'license_photos_authenticated_insert:INSERT, license_photos_authenticated_read:SELECT' THEN
        RAISE EXCEPTION 'bucket policies are %', v_pols;
    END IF;
    RAISE NOTICE 'private bucket, %, no update or delete policy', v_pols;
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
say "row counts after:  staff|pesticide_applications|license_photo_drafts = ${AFTER:-unavailable}"

AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_DRAFTS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"

[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] \
  || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] \
  || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
[ "$BEFORE_DRAFTS" = "$AFTER_DRAFTS" ] \
  || fail "license_photo_drafts changed: before $BEFORE_DRAFTS, after $AFTER_DRAFTS"
say "staff, pesticide_applications and license_photo_drafts are unchanged ($AFTER_STAFF, $AFTER_APPS, $AFTER_DRAFTS rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 1c"
