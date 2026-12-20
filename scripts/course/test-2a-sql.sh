#!/usr/bin/env bash
#
# SQL tests for card 2a: turfsheet.spray_plans, the close function,
# entry_source 'email' and chemical_products.ppe_text.
#
#   bash scripts/course/test-2a-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside a
# transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# script prints the row counts of spray_plans, chemical_products,
# pesticide_applications and staff before and after. A change in any of them is
# a failure.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a database where the card 2a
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

MIGRATION="$REPO_ROOT/supabase/migrations/20261222000000_spray_plans.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261222000000_spray_plans.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-2a-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    (SELECT count(*) FROM turfsheet.spray_plans) || '|' ||
    (SELECT count(*) FROM turfsheet.chemical_products) || '|' ||
    (SELECT count(*) FROM turfsheet.pesticide_applications) || '|' ||
    (SELECT count(*) FROM turfsheet.staff);
SQL
}

say "TurfSheet 2a SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: spray_plans|chemical_products|pesticide_applications|staff = ${BEFORE:-unavailable}"
BEFORE_PLANS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_PRODUCTS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f4)"
say ""

# --------------------------------------------------------------------------
# 0. the files themselves
# --------------------------------------------------------------------------

say "migration files"

[ -s "$MIGRATION" ] || fail "missing $MIGRATION"
[ -s "$ROLLBACK" ] || fail "missing $ROLLBACK"

# The runner owns the transaction, so a top-level BEGIN, COMMIT, ROLLBACK or END
# in either file would let a dry run keep its change. This asks the runner
# itself, through find_transaction_control, so the check is the real rule and
# not a guess about which lines are inside a dollar-quoted function body.
for pair in "migration:$MIGRATION" "undo:$ROLLBACK"; do
  label="${pair%%:*}"
  path="${pair#*:}"
  control="$(PYTHONPATH="$REPO_ROOT/scripts/course" python3 - "$path" <<'PY'
import sys
from pathlib import Path

import migrate

body = Path(sys.argv[1]).read_text(encoding="utf-8")
print(migrate.find_transaction_control(body) or "")
PY
)"
  if [ -z "$control" ]; then
    PASSED=$((PASSED + 1))
    say "  ok $PASSED - the runner finds no transaction control in the $label file"
  else
    CASE_FAILURES=$((CASE_FAILURES + 1))
    say "  FAIL - the runner finds a top-level $control in the $label file"
  fi
done

# The undo has to name every object the migration creates or changes, or a
# rollback would leave the schema half-way.
UNDO_MISSING=""
for needle in \
  'DROP FUNCTION IF EXISTS turfsheet.close_tom_plan' \
  'DROP TABLE IF EXISTS turfsheet.spray_plans' \
  'DROP FUNCTION IF EXISTS turfsheet.spray_plan_license_check' \
  'DROP FUNCTION IF EXISTS turfsheet.check_spray_plan_license' \
  'DROP COLUMN IF EXISTS ppe_text' \
  'pesticide_applications_entry_source_check' \
  'pesticide_applications_confirmed_via_check' \
  'CREATE OR REPLACE FUNCTION turfsheet.log_tom_application'; do
  grep -q "$needle" "$ROLLBACK" || UNDO_MISSING="$UNDO_MISSING; $needle"
done
if [ -z "$UNDO_MISSING" ]; then
  PASSED=$((PASSED + 1))
  say "  ok $PASSED - the undo names every object this card creates, drops or restores"
else
  CASE_FAILURES=$((CASE_FAILURES + 1))
  say "  FAIL - the undo is missing:$UNDO_MISSING"
fi

say ""

# --------------------------------------------------------------------------
# 1. shape: the table, its comments, its constraints
# --------------------------------------------------------------------------

say "spray_plans shape"

expect_ok "the table has exactly the 21 columns the plan lists, with the stated nullability" "$(cat <<'SQL'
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
       AND table_name = 'spray_plans';

    IF v_cols IS DISTINCT FROM
       'id:uuid:NO, status:text:NO, planned_for:date:YES, area:text:YES, ' ||
       'method:text:YES, operator_id:integer:NO, created_by_staff_id:integer:NO, ' ||
       'supervisor_id:integer:YES, tank_size_gal:numeric:YES, carrier_rate:text:YES, ' ||
       'lines:jsonb:NO, entry_source:text:NO, instructions:text:YES, chat_id:text:YES, ' ||
       'message_id:text:YES, notes:text:YES, application_id:uuid:YES, ' ||
       'closed_by_staff_id:integer:YES, closed_at:timestamp with time zone:YES, ' ||
       'void_reason:text:YES, created_at:timestamp with time zone:NO' THEN
        RAISE EXCEPTION 'the columns are %', v_cols;
    END IF;
    RAISE NOTICE 'columns: %', v_cols;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the table and all 21 columns carry a comment" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_table_comment text;
    v_columns integer;
    v_commented integer;
BEGIN
    SELECT obj_description('turfsheet.spray_plans'::regclass, 'pg_class') INTO v_table_comment;
    IF coalesce(btrim(v_table_comment), '') = '' THEN
        RAISE EXCEPTION 'the table has no comment';
    END IF;

    SELECT count(*) INTO v_columns
      FROM pg_attribute a
     WHERE a.attrelid = 'turfsheet.spray_plans'::regclass
       AND a.attnum > 0 AND NOT a.attisdropped;

    SELECT count(*) INTO v_commented
      FROM pg_attribute a
     WHERE a.attrelid = 'turfsheet.spray_plans'::regclass
       AND a.attnum > 0 AND NOT a.attisdropped
       AND coalesce(btrim(col_description(a.attrelid, a.attnum)), '') <> '';

    IF v_columns <> 21 OR v_commented <> 21 THEN
        RAISE EXCEPTION 'the table has % columns and % comments', v_columns, v_commented;
    END IF;
    RAISE NOTICE 'table and % columns commented', v_commented;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "status applied means a record exists, void needs a reason, planned needs neither" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_record uuid;
    v_lines  jsonb := '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb;
BEGIN
    -- applied with no record is refused.
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source, status)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, v_lines, 'form', 'applied');
        RAISE EXCEPTION 'a plan was applied with no record';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'applied with no record refused: %', SQLERRM;
    END;

    -- void with no reason is refused.
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source, status)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, v_lines, 'form', 'void');
        RAISE EXCEPTION 'a plan was voided with no reason';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'void with no reason refused: %', SQLERRM;
    END;

    -- void with a reason is accepted.
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source,
         status, void_reason)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, v_lines, 'form', 'void', 'Rain all day');

    -- a record exists, so applied is accepted.
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 'form')
    RETURNING id INTO v_record;

    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source,
         status, application_id)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, v_lines, 'form', 'applied', v_record);

    RAISE NOTICE 'void needs a reason, applied needs a record';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the lines check refuses an empty array and a non-array, and accepts one line" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, '[]'::jsonb, 'form');
        RAISE EXCEPTION 'an empty line list was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'empty lines refused: %', SQLERRM;
    END;

    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 1, '{"product_name":"Cutrine"}'::jsonb, 'form');
        RAISE EXCEPTION 'a non-array lines value was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'non-array lines refused: %', SQLERRM;
    END;

    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
    RAISE NOTICE 'one line accepted';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a plan source is form or email, and nothing else" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'email');

    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'tom_text');
        RAISE EXCEPTION 'the plan source tom_text was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'tom_text refused on a plan: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "RLS is on with no policy, and anon and authenticated hold nothing" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_rls     boolean;
    v_policy  integer;
BEGIN
    SELECT relrowsecurity INTO v_rls
      FROM pg_class WHERE oid = 'turfsheet.spray_plans'::regclass;
    IF NOT v_rls THEN
        RAISE EXCEPTION 'row level security is off on spray_plans';
    END IF;

    SELECT count(*) INTO v_policy
      FROM pg_policies
     WHERE schemaname = 'turfsheet' AND tablename = 'spray_plans';
    IF v_policy <> 0 THEN
        RAISE EXCEPTION 'spray_plans carries % policy(ies), want none', v_policy;
    END IF;

    IF has_table_privilege('anon', 'turfsheet.spray_plans', 'SELECT')
       OR has_table_privilege('anon', 'turfsheet.spray_plans', 'INSERT')
       OR has_table_privilege('anon', 'turfsheet.spray_plans', 'UPDATE')
       OR has_table_privilege('anon', 'turfsheet.spray_plans', 'DELETE') THEN
        RAISE EXCEPTION 'anon holds a privilege on spray_plans';
    END IF;

    IF has_table_privilege('authenticated', 'turfsheet.spray_plans', 'SELECT')
       OR has_table_privilege('authenticated', 'turfsheet.spray_plans', 'INSERT')
       OR has_table_privilege('authenticated', 'turfsheet.spray_plans', 'UPDATE')
       OR has_table_privilege('authenticated', 'turfsheet.spray_plans', 'DELETE') THEN
        RAISE EXCEPTION 'authenticated holds a privilege on spray_plans';
    END IF;

    IF NOT has_table_privilege('service_role', 'turfsheet.spray_plans', 'SELECT') THEN
        RAISE EXCEPTION 'service_role cannot read spray_plans';
    END IF;

    RAISE NOTICE 'RLS on, no policies, service_role only';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "anon is refused a read of spray_plans and an authenticated applicator too" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE anon;
DO $case$
BEGIN
    BEGIN
        PERFORM count(*) FROM turfsheet.spray_plans;
        RAISE EXCEPTION 'anon read spray_plans';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'anon denied: %', SQLERRM;
    END;
END
$case$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        PERFORM count(*) FROM turfsheet.spray_plans;
        RAISE EXCEPTION 'authenticated read spray_plans';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'authenticated denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

say ""

# --------------------------------------------------------------------------
# 2. ppe_text and entry_source 'email'
# --------------------------------------------------------------------------

say "chemical_products.ppe_text and pesticide_applications.entry_source"

expect_ok "chemical_products gains ppe_text, nullable, commented, and it holds a label line" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_type     text;
    v_nullable text;
    v_comment  text;
    v_got      text;
BEGIN
    SELECT data_type, is_nullable, coalesce(col_description(
               'turfsheet.chemical_products'::regclass, ordinal_position), '')
      INTO v_type, v_nullable, v_comment
      FROM information_schema.columns
     WHERE table_schema = 'turfsheet'
       AND table_name = 'chemical_products'
       AND column_name = 'ppe_text';

    IF v_type IS DISTINCT FROM 'text' OR v_nullable IS DISTINCT FROM 'YES' THEN
        RAISE EXCEPTION 'ppe_text is % / %', v_type, v_nullable;
    END IF;
    IF coalesce(btrim(v_comment), '') = '' THEN
        RAISE EXCEPTION 'ppe_text has no comment';
    END IF;

    INSERT INTO turfsheet.chemical_products (name, type, ppe_text)
    VALUES ('Test product 2a', 'HERBICIDE', 'Long-sleeved shirt, chemical-resistant gloves')
    RETURNING ppe_text INTO v_got;
    IF v_got IS DISTINCT FROM 'Long-sleeved shirt, chemical-resistant gloves' THEN
        RAISE EXCEPTION 'ppe_text read back as %', v_got;
    END IF;

    RAISE NOTICE 'ppe_text: % (%), commented', v_type, v_nullable;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the entry_source check takes email and refuses a value it never had" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_id uuid;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 'email')
    RETURNING id INTO v_id;

    BEGIN
        INSERT INTO turfsheet.pesticide_applications
            (application_date, area_applied, operator_id, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 5, 'carrier_pigeon');
        RAISE EXCEPTION 'the source carrier_pigeon was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'carrier_pigeon refused: %', SQLERRM;
    END;

    RAISE NOTICE 'email accepted on a record: %', v_id;
END
$case$;
ROLLBACK;
SQL
)"

say ""

# --------------------------------------------------------------------------
# 3. the license law at plan time
# --------------------------------------------------------------------------

say "the license trigger"

expect_ok "an apprentice with no supervisor is refused with the reason, and no row lands" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_rows integer;
BEGIN
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 6, 1, NULL,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'an apprentice plan with no supervisor was accepted';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%needs a supervising professional%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;

    SELECT count(*) INTO v_rows FROM turfsheet.spray_plans;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION '% plan row(s) landed despite the refusal', v_rows;
    END IF;
    RAISE NOTICE 'no plan row was written';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a professional whose license expired before the planned day is refused, supervisor or not" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_rows integer;
BEGIN
    -- Emmett holds no license in the seed. One that ran out in 2020 stands in
    -- for an expired card, the same fixture card 1d uses.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, categories, issue_date,
         period_start, period_end, credits_required)
    SELECT 7, 'professional', 'ID-PA-0007', ARRAY['turf'::text],
           DATE '2015-03-01', p.period_start, p.period_end, p.credits_required
      FROM turfsheet.license_period('professional', DATE '2015-03-01') AS p;

    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 7, 1, 5,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'a plan on an expired license was accepted, supervisor named';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%no license valid on%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;

    SELECT count(*) INTO v_rows FROM turfsheet.spray_plans;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION '% plan row(s) landed despite the refusal', v_rows;
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a professional planned for a day after the license ends is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    -- Gideon's professional period ends 2030-12-31.
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
        VALUES (DATE '2031-06-01', 'Test green 2a', 5, 1,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'a plan past the end of the license was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "someone holding no license at all is refused, supervisor or not" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 3, 1, 5,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'a plan for an unlicensed person was accepted';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%holds no applicator license%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a valid professional plan is accepted and lands as planned" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, method, operator_id, created_by_staff_id,
         tank_size_gal, carrier_rate, lines, entry_source, instructions)
    VALUES (CURRENT_DATE, 'Test green 2a', 'Foliar', 5, 1, 100,
            '2 gal per 1000 sq ft',
            '[{"product_id":1,"product_name":"Cutrine Plus","amount_per_tank":"32 fl oz","application_rate":"1.0","rate_unit":"fl oz per 1000 sq ft","rei_hours":12}]'::jsonb,
            'form', 'Cutrine first, then the surfactant')
    RETURNING id, status, application_id INTO r;

    IF r.status IS DISTINCT FROM 'planned' OR r.application_id IS NOT NULL THEN
        RAISE EXCEPTION 'the plan landed as % / %', r.status, r.application_id;
    END IF;
    RAISE NOTICE 'plan % accepted as %', r.id, r.status;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a valid apprentice plan with a named supervisor under the cap is accepted" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
BEGIN
    -- Priya holds apprentice ID-AP-3015 to 2028-01-10 and Gideon supervises her.
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 6, 1, 5,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id, status, supervisor_id INTO r;

    IF r.status IS DISTINCT FROM 'planned' OR r.supervisor_id IS DISTINCT FROM 5 THEN
        RAISE EXCEPTION 'the apprentice plan landed as % / %', r.status, r.supervisor_id;
    END IF;
    RAISE NOTICE 'apprentice plan % accepted under supervisor %', r.id, r.supervisor_id;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an apprentice plan naming a supervisor with no valid professional license is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', 6, 1, 3,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'a supervisor holding no license was accepted';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%holds no professional license valid on%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a supervisor already at two apprentices is refused with the cap named" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_apprentice_id integer;
BEGIN
    -- Gideon already supervises Priya. A second apprentice is allowed by the
    -- Phase 1 cap (at most two), and a third body is put under the
    -- Superintendent so the plan can name Gideon and still be over the cap.
    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, categories, issue_date,
         period_start, period_end, credits_required, supervising_professional_id)
    SELECT 7, 'apprentice', 'ID-AP-0007', ARRAY['turf'::text],
           DATE '2026-02-01', p.period_start, p.period_end, p.credits_required, 5
      FROM turfsheet.license_period('apprentice', DATE '2026-02-01') AS p;

    INSERT INTO turfsheet.staff (role, name)
    VALUES ('Apprentice Applicator', 'Test Apprentice Two')
    RETURNING id INTO v_apprentice_id;

    INSERT INTO turfsheet.applicator_licenses
        (staff_id, license_type, license_number, categories, issue_date,
         period_start, period_end, credits_required, supervising_professional_id)
    SELECT v_apprentice_id, 'apprentice', 'ID-AP-0099', ARRAY['turf'::text],
           DATE '2026-02-01', p.period_start, p.period_end, p.credits_required, 1
      FROM turfsheet.license_period('apprentice', DATE '2026-02-01') AS p;

    BEGIN
        INSERT INTO turfsheet.spray_plans
            (planned_for, area, operator_id, created_by_staff_id, supervisor_id, lines, entry_source)
        VALUES (CURRENT_DATE, 'Test green 2a', v_apprentice_id, 1, 5,
                '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form');
        RAISE EXCEPTION 'a plan under a supervisor at the cap was accepted';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%the cap is 2%' THEN
                RAISE EXCEPTION 'the refusal does not name the cap: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the trigger is BEFORE INSERT on spray_plans and the check function is service_role only" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_def text;
    v_oid oid := 'turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid)'::regprocedure;
BEGIN
    SELECT pg_get_triggerdef(t.oid) INTO v_def
      FROM pg_trigger t
     WHERE t.tgname = 'trg_spray_plans_license_check'
       AND t.tgrelid = 'turfsheet.spray_plans'::regclass
       AND NOT t.tgisinternal;
    IF v_def IS NULL THEN
        RAISE EXCEPTION 'the license trigger is missing';
    END IF;
    IF v_def NOT LIKE 'CREATE TRIGGER% BEFORE INSERT%' THEN
        RAISE EXCEPTION 'the trigger is not BEFORE INSERT: %', v_def;
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'anon or authenticated may execute close_tom_plan()';
    END IF;
    IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'service_role may not execute close_tom_plan()';
    END IF;

    RAISE NOTICE 'BEFORE INSERT, close_tom_plan service_role only';
END
$case$;
ROLLBACK;
SQL
)"

say ""

# --------------------------------------------------------------------------
# 4. the close
# --------------------------------------------------------------------------

say "close_tom_plan"

expect_ok "write mode closes a plan, writes the record from the plan, and returns its id" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_record_id uuid;
    r           record;
    v_lines     integer;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, method, operator_id, created_by_staff_id,
         tank_size_gal, carrier_rate, lines, entry_source, instructions)
    VALUES (CURRENT_DATE, 'Test green 2a', 'Foliar', 5, 1, 100,
            '2 gal per 1000 sq ft',
            '[{"product_id":1,"product_name":"Cutrine Plus","amount_per_tank":"32 fl oz","application_rate":"1.0","rate_unit":"fl oz per 1000 sq ft","rei_hours":12}]'::jsonb,
            'form', 'Cutrine first')
    RETURNING id INTO v_plan_id;

    v_record_id := turfsheet.close_tom_plan(v_plan_id, 1);

    IF v_record_id IS NULL THEN
        RAISE EXCEPTION 'the close returned no record id';
    END IF;

    SELECT application_date, area_applied, operator_id, entry_source, confirmed_via,
           confirmed_by_staff_id, method
      INTO r
      FROM turfsheet.pesticide_applications
     WHERE id = v_record_id;

    IF r.application_date IS DISTINCT FROM CURRENT_DATE THEN
        RAISE EXCEPTION 'the record date is %, want today', r.application_date;
    END IF;
    IF r.area_applied IS DISTINCT FROM 'Test green 2a' THEN
        RAISE EXCEPTION 'the record area is %', r.area_applied;
    END IF;
    IF r.operator_id IS DISTINCT FROM 5 THEN
        RAISE EXCEPTION 'the record operator is %', r.operator_id;
    END IF;
    IF r.entry_source IS DISTINCT FROM 'form' OR r.confirmed_via IS DISTINCT FROM 'form' THEN
        RAISE EXCEPTION 'the record reads % / %, want form / form', r.entry_source, r.confirmed_via;
    END IF;
    IF r.confirmed_by_staff_id IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'the record was confirmed by %, want staff 1', r.confirmed_by_staff_id;
    END IF;
    IF r.method IS DISTINCT FROM 'Foliar' THEN
        RAISE EXCEPTION 'the record method is %', r.method;
    END IF;

    SELECT count(*) INTO v_lines
      FROM turfsheet.pesticide_application_products
     WHERE application_id = v_record_id;
    IF v_lines <> 1 THEN
        RAISE EXCEPTION 'the record carries % product line(s), want 1', v_lines;
    END IF;

    SELECT status, application_id, closed_by_staff_id, closed_at
      INTO r
      FROM turfsheet.spray_plans WHERE id = v_plan_id;
    IF r.status IS DISTINCT FROM 'applied'
       OR r.application_id IS DISTINCT FROM v_record_id
       OR r.closed_by_staff_id IS DISTINCT FROM 1
       OR r.closed_at IS NULL THEN
        RAISE EXCEPTION 'the plan reads % / % / %, want applied / % / 1',
            r.status, r.application_id, r.closed_by_staff_id, v_record_id;
    END IF;

    RAISE NOTICE 'closed as %, record %, one product line', r.status, v_record_id;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a plan closed from an emailed plan writes the record with entry_source email" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_record_id uuid;
    v_source    text;
    v_via       text;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_id":1,"product_name":"Cutrine Plus","amount_per_tank":"32 fl oz","application_rate":"1.0","rate_unit":"fl oz per 1000 sq ft","rei_hours":12}]'::jsonb,
            'email')
    RETURNING id INTO v_plan_id;

    v_record_id := turfsheet.close_tom_plan(v_plan_id, 2);

    SELECT entry_source, confirmed_via INTO v_source, v_via
      FROM turfsheet.pesticide_applications WHERE id = v_record_id;

    IF v_source IS DISTINCT FROM 'email' OR v_via IS DISTINCT FROM 'email' THEN
        RAISE EXCEPTION 'the record reads % / %, want email / email', v_source, v_via;
    END IF;
    RAISE NOTICE 'emailed plan closed, record % reads email/email', v_record_id;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "closing twice raises already applied with the record id, and writes no second record" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_first     uuid;
    v_second    uuid;
    v_records   integer;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_id":1,"product_name":"Cutrine Plus","amount_per_tank":"32 fl oz","application_rate":"1.0","rate_unit":"fl oz per 1000 sq ft","rei_hours":12}]'::jsonb,
            'form')
    RETURNING id INTO v_plan_id;

    v_first := turfsheet.close_tom_plan(v_plan_id, 1);

    BEGIN
        v_second := turfsheet.close_tom_plan(v_plan_id, 1);
        RAISE EXCEPTION 'the second close was accepted and returned %', v_second;
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE 'already applied, record ' || v_first::text THEN
                RAISE EXCEPTION 'the refusal reads %, want already applied, record %',
                    SQLERRM, v_first;
            END IF;
            RAISE NOTICE 'second close refused: %', SQLERRM;
    END;

    SELECT count(*) INTO v_records
      FROM turfsheet.pesticide_applications
     WHERE application_date = CURRENT_DATE
       AND operator_id = 5
       AND area_applied = 'Test green 2a';
    IF v_records <> 1 THEN
        RAISE EXCEPTION '% record(s) on the plan day and area, want 1', v_records;
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a plan line with no application rate is refused at close with the reason" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id uuid;
BEGIN
    -- The plan table cannot check every line item, so a plan written without
    -- an application rate is refused by name at close instead of surfacing as
    -- a bare not-null violation from the record's product line.
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id INTO v_plan_id;

    BEGIN
        PERFORM turfsheet.close_tom_plan(v_plan_id, 1);
        RAISE EXCEPTION 'a line with no application rate was written as a record line';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%has no application rate%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;

    IF (SELECT status FROM turfsheet.spray_plans WHERE id = v_plan_id) <> 'planned' THEN
        RAISE EXCEPTION 'the refused close changed the plan';
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "link mode claims the existing record and does not rewrite it" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_record_id uuid;
    v_linked    uuid;
    v_notes     text;
    v_status    text;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, entry_source, notes)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 'form', 'written by the app before the plan')
    RETURNING id INTO v_record_id;

    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id INTO v_plan_id;

    v_linked := turfsheet.close_tom_plan(v_plan_id, 1,
                                         p_link_application_id => v_record_id);

    IF v_linked IS DISTINCT FROM v_record_id THEN
        RAISE EXCEPTION 'the close returned %, want the linked %', v_linked, v_record_id;
    END IF;

    SELECT status, application_id INTO v_status, v_linked
      FROM turfsheet.spray_plans WHERE id = v_plan_id;
    IF v_status IS DISTINCT FROM 'applied' OR v_linked IS DISTINCT FROM v_record_id THEN
        RAISE EXCEPTION 'the plan reads % / %', v_status, v_linked;
    END IF;

    SELECT notes INTO v_notes
      FROM turfsheet.pesticide_applications WHERE id = v_record_id;
    IF v_notes IS DISTINCT FROM 'written by the app before the plan' THEN
        RAISE EXCEPTION 'the linked record was rewritten: notes now %', v_notes;
    END IF;

    RAISE NOTICE 'linked % without rewriting it', v_record_id;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "link mode refuses a record written for another operator" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_record_id uuid;
BEGIN
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 4, 'form')
    RETURNING id INTO v_record_id;

    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id INTO v_plan_id;

    BEGIN
        PERFORM turfsheet.close_tom_plan(v_plan_id, 1,
                                         p_link_application_id => v_record_id);
        RAISE EXCEPTION 'a record for staff 4 was linked to a plan for staff 5';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;

    IF (SELECT status FROM turfsheet.spray_plans WHERE id = v_plan_id) <> 'planned' THEN
        RAISE EXCEPTION 'the refused close changed the plan';
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "write mode refuses a duplicate for the same operator, day and area" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id   uuid;
    v_record_id uuid;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id INTO v_plan_id;

    -- A record lands after the plan, from the pool or the app. created_at is
    -- set explicitly because now() is the transaction start time and two rows
    -- written in one transaction would carry the same instant.
    INSERT INTO turfsheet.pesticide_applications
        (application_date, area_applied, operator_id, entry_source, created_at)
    VALUES (CURRENT_DATE, ' test green 2a ', 5, 'form', now() + interval '5 minutes')
    RETURNING id INTO v_record_id;

    BEGIN
        PERFORM turfsheet.close_tom_plan(v_plan_id, 1);
        RAISE EXCEPTION 'the duplicate close was accepted';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE 'already logged as ' || v_record_id::text THEN
                RAISE EXCEPTION 'the refusal reads %, want already logged as %',
                    SQLERRM, v_record_id;
            END IF;
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the close re-checks the license, so a plan refused after the license lapsed closes nothing" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id uuid;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form')
    RETURNING id INTO v_plan_id;

    -- The card expires between the plan and the work.
    UPDATE turfsheet.applicator_licenses
       SET period_end = CURRENT_DATE - 1
     WHERE staff_id = 5;

    BEGIN
        PERFORM turfsheet.close_tom_plan(v_plan_id, 1);
        RAISE EXCEPTION 'the close was accepted on an expired license';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE '%no license valid on%' THEN
                RAISE EXCEPTION 'the refusal does not name the reason: %', SQLERRM;
            END IF;
            RAISE NOTICE 'refused at close: %', SQLERRM;
    END;

    IF (SELECT status FROM turfsheet.spray_plans WHERE id = v_plan_id) <> 'planned' THEN
        RAISE EXCEPTION 'the refused close changed the plan';
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a void plan cannot be closed, and a missing plan id is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    v_plan_id uuid;
BEGIN
    INSERT INTO turfsheet.spray_plans
        (planned_for, area, operator_id, created_by_staff_id, lines, entry_source,
         status, void_reason)
    VALUES (CURRENT_DATE, 'Test green 2a', 5, 1,
            '[{"product_name":"Cutrine Plus","rei_hours":12}]'::jsonb, 'form',
            'void', 'Course closed for an outing')
    RETURNING id INTO v_plan_id;

    BEGIN
        PERFORM turfsheet.close_tom_plan(v_plan_id, 1);
        RAISE EXCEPTION 'a void plan was closed';
    EXCEPTION
        WHEN check_violation THEN
            IF SQLERRM NOT LIKE 'already void, record none' THEN
                RAISE EXCEPTION 'the refusal reads %', SQLERRM;
            END IF;
            RAISE NOTICE 'void plan refused: %', SQLERRM;
    END;

    BEGIN
        PERFORM turfsheet.close_tom_plan(gen_random_uuid(), 1);
        RAISE EXCEPTION 'a missing plan was closed';
    EXCEPTION
        WHEN no_data_found THEN
            RAISE NOTICE 'missing plan refused: %', SQLERRM;
    END;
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
say "row counts after:  spray_plans|chemical_products|pesticide_applications|staff = ${AFTER:-unavailable}"

AFTER_PLANS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_PRODUCTS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"
AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f4)"

[ "$BEFORE_PLANS" = "$AFTER_PLANS" ] \
  || fail "spray_plans changed: before $BEFORE_PLANS, after $AFTER_PLANS"
[ "$BEFORE_PRODUCTS" = "$AFTER_PRODUCTS" ] \
  || fail "chemical_products changed: before $BEFORE_PRODUCTS, after $AFTER_PRODUCTS"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] \
  || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] \
  || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
say "spray_plans, chemical_products, pesticide_applications and staff are unchanged ($AFTER_PLANS, $AFTER_PRODUCTS, $AFTER_APPS, $AFTER_STAFF rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 2a"
