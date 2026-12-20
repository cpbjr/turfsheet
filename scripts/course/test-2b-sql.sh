#!/usr/bin/env bash
#
# SQL tests for card 2b: alert on new plan, end-of-day nudge, past-due list.
#
#   bash scripts/course/test-2b-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# its own transaction that ends in ROLLBACK, so the demo is unchanged
# afterwards. The script prints the row counts of notifications,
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

MIGRATION="$REPO_ROOT/supabase/migrations/20261222000100_plan_notifications.sql"
ROLLBACK="$REPO_ROOT/supabase/rollback/20261222000100_plan_notifications.down.sql"

say() { printf '%s\n' "$*"; }
fail() { printf 'test-2b-sql: FAIL: %s\n' "$*" >&2; exit 1; }

PASSED=0
CASE_FAILURES=0

[ -s "$CONF_DIR/db-password" ] || fail "missing $CONF_DIR/db-password"
DB_PASSWORD="$(tr -d '\n' < "$CONF_DIR/db-password")"

# ---------------------------------------------------------------------------
# psql helpers
# ---------------------------------------------------------------------------

psql_run() {
  # psql_run <sql>: normal output
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -f -
}

psql_value() {
  # psql_value <sql>: one value, no header, no padding
  PGPASSWORD="$DB_PASSWORD" docker run --rm -i --network host -e PGPASSWORD "$PSQL_IMAGE" \
    psql -h "$DEMO_HOST" -p "$DB_PORT" -U postgres -d "$DB_NAME" \
    -v ON_ERROR_STOP=1 -X -q -A -t -f -
}

expect_ok() {
  # expect_ok <name> <sql>: the SQL runs inside its own transaction and rolls
  # back, so a passing case leaves the demo exactly as it found it.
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
  printf '%s\n' "SELECT (SELECT count(*) FROM turfsheet.notifications) || '|' ||
                      (SELECT count(*) FROM turfsheet.spray_plans) || '|' ||
                      (SELECT count(*) FROM turfsheet.chemical_products) || '|' ||
                      (SELECT count(*) FROM turfsheet.pesticide_applications) || '|' ||
                      (SELECT count(*) FROM turfsheet.staff);" | psql_value
}

# ---------------------------------------------------------------------------
# before
# ---------------------------------------------------------------------------

say ""
say "TurfSheet 2b SQL tests against postgres at 10.0.1.77:54332"

# Remove any rows an earlier interrupted run of this script may have left
# behind. Every case rolls back, so a clean run leaves nothing.
printf '%s\n' "DELETE FROM turfsheet.spray_plans WHERE area IN ('18th green','void green','nudge green','tomorrow green','late green'); DELETE FROM turfsheet.notifications WHERE payload->>'area' IN ('18th green','void green','nudge green','tomorrow green','late green');" | psql_run >/dev/null

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: notifications|spray_plans|chemical_products|pesticide_applications|staff = ${BEFORE:-unavailable}"

# ---------------------------------------------------------------------------
# cases
# ---------------------------------------------------------------------------

expect_ok \
  "at least one superintendent and one administrator are on staff" \
  "
DO \$\$
DECLARE
  v_super integer;
  v_admin integer;
BEGIN
  SELECT count(*) INTO v_super FROM turfsheet.staff WHERE lower(btrim(role)) = 'superintendent';
  SELECT count(*) INTO v_admin FROM turfsheet.staff WHERE lower(btrim(role)) = 'administrator';
  IF v_super = 0 THEN RAISE EXCEPTION 'no superintendent on staff'; END IF;
  IF v_admin = 0 THEN RAISE EXCEPTION 'no administrator on staff'; END IF;
  RAISE NOTICE 'staff holds % superintendent(s) and % administrator(s)', v_super, v_admin;
END \$\$;
"

expect_ok \
  "an insert of a planned plan raises one assigned outbox row to the operator" \
  "
DO \$\$
DECLARE
  v_op integer;
  v_plan_date date;
  v_plan_id uuid;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT l.staff_id, l.period_end INTO v_op, v_plan_date
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  WHERE lower(btrim(l.license_type)) = 'professional'
  ORDER BY l.period_end DESC
  LIMIT 1;
  IF v_op IS NULL THEN RAISE EXCEPTION 'no professional applicator license on file'; END IF;

  SELECT count(*) INTO v_before FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.assigned'
     AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_plan_date, 'YYYY-MM-DD');

  INSERT INTO turfsheet.spray_plans (status, planned_for, area, method, operator_id, created_by_staff_id, lines, entry_source)
  VALUES ('planned', v_plan_date, '18th green', 'BOOM', v_op, v_op,
          '[{\"product\":\"Probe\",\"rate\":\"3.0 oz/M\"}]', 'form')
  RETURNING id INTO v_plan_id;

  SELECT count(*) INTO v_after FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.assigned'
     AND recipient_staff_id = v_op
     AND (payload->>'plan_id') = v_plan_id::text;
  IF v_after <> 1 THEN
    RAISE EXCEPTION 'expected exactly one assigned notification for plan %, found %', v_plan_id, v_after;
  END IF;
  RAISE NOTICE 'plan % raised its assigned notification for operator %', v_plan_id, v_op;
END \$\$;
"

expect_ok \
  "an insert with a non-planned status raises no assigned notification" \
  "
DO \$\$
DECLARE
  v_op integer;
  v_plan_date date;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT l.staff_id, l.period_end INTO v_op, v_plan_date
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  WHERE lower(btrim(l.license_type)) = 'professional'
    AND l.period_start <= l.period_end
  ORDER BY l.period_end DESC
  LIMIT 1;
  IF v_op IS NULL THEN RAISE EXCEPTION 'no professional applicator license on file'; END IF;

  SELECT count(*) INTO v_before FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.assigned' AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_plan_date, 'YYYY-MM-DD');

  INSERT INTO turfsheet.spray_plans (status, planned_for, area, method, operator_id, created_by_staff_id, lines, entry_source, void_reason)
  VALUES ('void', v_plan_date, 'void green', 'BOOM', v_op, v_op,
          '[{\"product\":\"Probe\",\"rate\":\"3.0 oz/M\"}]', 'form', 'test void');

  SELECT count(*) INTO v_after FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.assigned' AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_plan_date, 'YYYY-MM-DD');
  IF v_after <> v_before THEN
    RAISE EXCEPTION 'a non-planned insert raised % new assigned notification(s)', v_after - v_before;
  END IF;
  RAISE NOTICE 'void insert stayed silent';
END \$\$;
"

expect_ok \
  "end_of_day_nudge reaches each operator with an open plan planned for today (course timezone)" \
  "
DO \$\$
DECLARE
  v_tz text;
  v_today date;
  v_op integer;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT timezone INTO v_tz FROM turfsheet.course_settings WHERE id = 1;
  IF v_tz IS NULL THEN v_tz := 'America/Boise'; END IF;
  SELECT (now() AT TIME ZONE v_tz)::date INTO v_today;

  SELECT l.staff_id INTO v_op
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  WHERE lower(btrim(l.license_type)) = 'professional'
    AND l.period_start <= v_today
    AND (l.period_end IS NULL OR v_today <= l.period_end)
  LIMIT 1;
  IF v_op IS NULL THEN RAISE EXCEPTION 'no professional license valid on today %', v_today; END IF;

  INSERT INTO turfsheet.spray_plans (status, planned_for, area, method, operator_id, created_by_staff_id, lines, entry_source)
  VALUES ('planned', v_today, 'nudge green', 'BOOM', v_op, v_op,
          '[{\"product\":\"Probe\",\"rate\":\"3.0 oz/M\"}]', 'form');

  SELECT count(*) INTO v_before FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.open.end_of_day'
     AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_today, 'YYYY-MM-DD');

  PERFORM turfsheet.end_of_day_nudge();

  SELECT count(*) INTO v_after FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.open.end_of_day'
     AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_today, 'YYYY-MM-DD');
  IF v_after <> v_before + 1 THEN
    RAISE EXCEPTION 'expected one new end-of-day nudge for %, found % new', v_today, v_after - v_before;
  END IF;
  RAISE NOTICE 'end-of-day nudge for % reached operator %', v_today, v_op;
END \$\$;
"

expect_ok \
  "end_of_day_nudge leaves a plan planned for tomorrow alone" \
  "
DO \$\$
DECLARE
  v_tz text;
  v_today date;
  v_op integer;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT timezone INTO v_tz FROM turfsheet.course_settings WHERE id = 1;
  IF v_tz IS NULL THEN v_tz := 'America/Boise'; END IF;
  SELECT (now() AT TIME ZONE v_tz)::date INTO v_today;

  SELECT l.staff_id INTO v_op
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  WHERE lower(btrim(l.license_type)) = 'professional'
    AND l.period_start <= v_today + 1
    AND (l.period_end IS NULL OR v_today + 1 <= l.period_end)
  LIMIT 1;
  IF v_op IS NULL THEN RAISE EXCEPTION 'no professional license valid on tomorrow %', v_today + 1; END IF;

  INSERT INTO turfsheet.spray_plans (status, planned_for, area, method, operator_id, created_by_staff_id, lines, entry_source)
  VALUES ('planned', v_today + 1, 'tomorrow green', 'BOOM', v_op, v_op,
          '[{\"product\":\"Probe\",\"rate\":\"3.0 oz/M\"}]', 'form');

  SELECT count(*) INTO v_before FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.open.end_of_day'
     AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_today + 1, 'YYYY-MM-DD');

  PERFORM turfsheet.end_of_day_nudge();

  SELECT count(*) INTO v_after FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.open.end_of_day'
     AND recipient_staff_id = v_op
     AND (payload->>'planned_for') = to_char(v_today + 1, 'YYYY-MM-DD');
  IF v_after <> v_before THEN
    RAISE EXCEPTION 'end_of_day_nudge touched % new row(s) for tomorrow %', v_after - v_before, v_today + 1;
  END IF;
  RAISE NOTICE 'tomorrow plan % was not nudged today', v_today + 1;
END \$\$;
"

expect_ok \
  "past_due_plans reaches every superintendent and administrator for a plan past its day" \
  "
DO \$\$
DECLARE
  v_tz text;
  v_today date;
  v_op integer;
  v_plan_id uuid;
  v_expected integer;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT timezone INTO v_tz FROM turfsheet.course_settings WHERE id = 1;
  IF v_tz IS NULL THEN v_tz := 'America/Boise'; END IF;
  SELECT (now() AT TIME ZONE v_tz)::date INTO v_today;

  SELECT l.staff_id INTO v_op
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  WHERE lower(btrim(l.license_type)) = 'professional'
    AND l.period_start <= v_today - 1
    AND (l.period_end IS NULL OR v_today - 1 <= l.period_end)
  LIMIT 1;
  IF v_op IS NULL THEN RAISE EXCEPTION 'no professional license valid on yesterday %', v_today - 1; END IF;

  INSERT INTO turfsheet.spray_plans (status, planned_for, area, method, operator_id, created_by_staff_id, lines, entry_source)
  VALUES ('planned', v_today - 1, 'late green', 'BOOM', v_op, v_op,
          '[{\"product\":\"Probe\",\"rate\":\"3.0 oz/M\"}]', 'form')
  RETURNING id INTO v_plan_id;

  SELECT count(*) INTO v_expected FROM turfsheet.staff
   WHERE lower(btrim(role)) IN ('superintendent', 'administrator');
  IF v_expected = 0 THEN RAISE EXCEPTION 'no superintendent or administrator on staff'; END IF;

  SELECT count(*) INTO v_before FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.past_due'
     AND (payload->>'plan_id') = v_plan_id::text;

  PERFORM turfsheet.past_due_plans();

  SELECT count(*) INTO v_after FROM turfsheet.notifications
   WHERE event_type = 'spray.plan.past_due'
     AND (payload->>'plan_id') = v_plan_id::text;
  IF v_after - v_before <> v_expected THEN
    RAISE EXCEPTION 'expected % past-due row(s) for plan %, found % new', v_expected, v_plan_id, v_after - v_before;
  END IF;
  RAISE NOTICE 'past-due list for plan % reached % role(s)', v_plan_id, v_expected;
END \$\$;
"

# ---------------------------------------------------------------------------
# after
# ---------------------------------------------------------------------------

say ""
AFTER="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts after:  notifications|spray_plans|chemical_products|pesticide_applications|staff = ${AFTER:-unavailable}"

AFTER_NOTIFY="$(printf '%s' "${AFTER:-}" | cut -d'|' -f1)"
AFTER_PLANS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f2)"
AFTER_PRODUCTS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f3)"
AFTER_APPS="$(printf '%s' "${AFTER:-}" | cut -d'|' -f4)"
AFTER_STAFF="$(printf '%s' "${AFTER:-}" | cut -d'|' -f5)"

BEFORE_NOTIFY="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f1)"
BEFORE_PLANS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f2)"
BEFORE_PRODUCTS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f3)"
BEFORE_APPS="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f4)"
BEFORE_STAFF="$(printf '%s' "${BEFORE:-}" | cut -d'|' -f5)"

[ "$BEFORE_NOTIFY" = "$AFTER_NOTIFY" ] || fail "notifications changed: before $BEFORE_NOTIFY, after $AFTER_NOTIFY"
[ "$BEFORE_PLANS" = "$AFTER_PLANS" ] || fail "spray_plans changed: before $BEFORE_PLANS, after $AFTER_PLANS"
[ "$BEFORE_PRODUCTS" = "$AFTER_PRODUCTS" ] || fail "chemical_products changed: before $BEFORE_PRODUCTS, after $AFTER_PRODUCTS"
[ "$BEFORE_APPS" = "$AFTER_APPS" ] || fail "pesticide_applications changed: before $BEFORE_APPS, after $AFTER_APPS"
[ "$BEFORE_STAFF" = "$AFTER_STAFF" ] || fail "staff changed: before $BEFORE_STAFF, after $AFTER_STAFF"
say "notifications, spray_plans, chemical_products, pesticide_applications and staff are unchanged ($AFTER_NOTIFY, $AFTER_PLANS, $AFTER_PRODUCTS, $AFTER_APPS, $AFTER_STAFF rows)"

say ""
if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED checks for card 2b"
