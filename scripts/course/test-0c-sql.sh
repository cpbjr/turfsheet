#!/usr/bin/env bash
#
# SQL tests for card 0c: the notifications outbox, channel preferences, and the
# two functions the sender calls.
#
#   bash scripts/course/test-0c-sql.sh
#
# Runs against the DEMO database only (10.0.1.77:54332). Every case runs inside
# a transaction that ends in ROLLBACK, so the demo is unchanged afterwards. The
# one case that needs two sessions (SKIP LOCKED) commits two rows with a
# distinctive event type and deletes them at the end of that case.
#
# The script prints the row counts of notifications, notification_preferences,
# staff and pesticide_applications before and after and fails when they differ.
#
# DB_NAME overrides the database name (default postgres, the demo). It exists so
# the same cases can be shown failing against a scratch database built from the
# baseline only, where none of the card 0c objects exist yet.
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
fail() { printf 'test-0c-sql: FAIL: %s\n' "$*" >&2; exit 1; }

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
    (SELECT count(*) FROM turfsheet.notifications) || '|' ||
    (SELECT count(*) FROM turfsheet.notification_preferences) || '|' ||
    (SELECT count(*) FROM turfsheet.staff) || '|' ||
    (SELECT count(*) FROM turfsheet.pesticide_applications);
SQL
}

say "TurfSheet 0c SQL tests against $DB_NAME at $DEMO_HOST:$DB_PORT"
say ""

BEFORE="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts before: notifications|notification_preferences|staff|pesticide_applications = ${BEFORE:-unavailable}"
say ""

# --------------------------------------------------------------------------
# 1. notification_channels()
# --------------------------------------------------------------------------

say "notification_channels()"

expect_ok "no preference row returns {email}" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    got text[];
BEGIN
    got := turfsheet.notification_channels(1, 'spray.record.due');
    IF got IS DISTINCT FROM ARRAY['email']::text[] THEN
        RAISE EXCEPTION 'got %, want {email}', got;
    END IF;
    RAISE NOTICE 'no row returns %', got;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a preference row returns its own channels" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
VALUES (1, 'spray.record.due', ARRAY['in_app']);
DO $case$
DECLARE
    got text[];
BEGIN
    got := turfsheet.notification_channels(1, 'spray.record.due');
    IF got IS DISTINCT FROM ARRAY['in_app']::text[] THEN
        RAISE EXCEPTION 'got %, want {in_app}', got;
    END IF;
    RAISE NOTICE 'the row returns %', got;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a two-channel row returns {telegram,email}" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
VALUES (2, 'spray.record.due', ARRAY['telegram', 'email']);
DO $case$
DECLARE
    got text[];
BEGIN
    got := turfsheet.notification_channels(2, 'spray.record.due');
    IF got IS DISTINCT FROM ARRAY['telegram', 'email']::text[] THEN
        RAISE EXCEPTION 'got %, want {telegram,email}', got;
    END IF;
    RAISE NOTICE 'the row returns %', got;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 2. the channels check
# --------------------------------------------------------------------------

say ""
say "notification_preferences checks"

expect_ok "an empty channels array is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
        VALUES (1, 'test.empty', ARRAY[]::text[]);
        RAISE EXCEPTION 'an empty channels array was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "the value sms is refused" "$(cat <<'SQL'
BEGIN;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
        VALUES (1, 'test.sms', ARRAY['sms']);
        RAISE EXCEPTION 'channels = {sms} was accepted';
    EXCEPTION
        WHEN check_violation THEN
            RAISE NOTICE 'refused: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 3. claim_notifications()
# --------------------------------------------------------------------------

say ""
say "claim_notifications()"

expect_ok "a due pending row is claimed: sending, attempts 1, owed {email}, staff.email used when set" "$(cat <<'SQL'
BEGIN;
UPDATE turfsheet.staff SET email = 'contact.dale@example.test', telegram_id = 'test-telegram-1'
 WHERE id = 1;
DO $case$
DECLARE
    r record;
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload)
    VALUES ('test.claim', 1, '{"subject":"hello"}'::jsonb);

    SELECT * INTO r FROM turfsheet.claim_notifications(20) WHERE event_type = 'test.claim';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'the due row was not claimed';
    END IF;
    IF r.attempts <> 1 THEN
        RAISE EXCEPTION 'attempts is %, want 1', r.attempts;
    END IF;
    IF r.channels_owed IS DISTINCT FROM ARRAY['email']::text[] THEN
        RAISE EXCEPTION 'channels_owed is %, want {email}', r.channels_owed;
    END IF;
    IF r.email IS DISTINCT FROM 'contact.dale@example.test' THEN
        RAISE EXCEPTION 'email is %, want the staff.email value', r.email;
    END IF;
    IF r.telegram_id IS DISTINCT FROM 'test-telegram-1' THEN
        RAISE EXCEPTION 'telegram_id is %, want the staff.telegram_id value', r.telegram_id;
    END IF;
    IF r.payload ->> 'subject' <> 'hello' THEN
        RAISE EXCEPTION 'payload did not come back: %', r.payload;
    END IF;

    SELECT status, claimed_at, attempts INTO st
      FROM turfsheet.notifications WHERE id = r.id;
    IF st.status <> 'sending' OR st.claimed_at IS NULL THEN
        RAISE EXCEPTION 'the row reads back as status % claimed_at %', st.status, st.claimed_at;
    END IF;
    RAISE NOTICE 'claimed attempts % owed % address source staff.email, telegram id present',
        r.attempts, r.channels_owed;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "with no staff.email the claim returns login_email" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
    want text;
BEGIN
    UPDATE turfsheet.staff SET email = NULL WHERE id = 7;
    SELECT login_email INTO want FROM turfsheet.staff WHERE id = 7;
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.claim.fallback', 7);

    SELECT * INTO r FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.claim.fallback';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'the row was not claimed';
    END IF;
    IF r.email IS DISTINCT FROM want THEN
        RAISE EXCEPTION 'email is %, want the login_email', r.email;
    END IF;
    RAISE NOTICE 'claimed address came from staff.login_email';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a row whose next_attempt_at is in the future is not claimed" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    n integer;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, next_attempt_at)
    VALUES ('test.future', 1, now() + interval '1 hour');

    SELECT count(*) INTO n FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.future';
    IF n <> 0 THEN
        RAISE EXCEPTION 'a row due in an hour was claimed';
    END IF;
    RAISE NOTICE 'the future row stayed pending';
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a sending row claimed 11 minutes ago is reclaimed, one claimed 2 minutes ago is not" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    stale_id uuid;
    fresh_id uuid;
    n integer;
BEGIN
    INSERT INTO turfsheet.notifications
        (event_type, recipient_staff_id, status, attempts, claimed_at)
    VALUES ('test.stale', 1, 'sending', 1, now() - interval '11 minutes')
    RETURNING id INTO stale_id;

    INSERT INTO turfsheet.notifications
        (event_type, recipient_staff_id, status, attempts, claimed_at)
    VALUES ('test.fresh', 2, 'sending', 1, now() - interval '2 minutes')
    RETURNING id INTO fresh_id;

    SELECT count(*) INTO n FROM turfsheet.claim_notifications(20)
     WHERE id = stale_id;
    IF n <> 1 THEN
        RAISE EXCEPTION 'the 11-minute-old sending row was not reclaimed';
    END IF;

    SELECT count(*) INTO n FROM turfsheet.claim_notifications(20)
     WHERE id = fresh_id;
    IF n <> 0 THEN
        RAISE EXCEPTION 'a 2-minute-old sending row was reclaimed too early';
    END IF;

    IF (SELECT attempts FROM turfsheet.notifications WHERE id = stale_id) <> 2 THEN
        RAISE EXCEPTION 'the reclaimed row reads back with attempts %, want 2',
            (SELECT attempts FROM turfsheet.notifications WHERE id = stale_id);
    END IF;
    RAISE NOTICE 'stale row reclaimed, fresh row left alone';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 4. two sessions: SKIP LOCKED
# --------------------------------------------------------------------------
#
# Method: two separate psql connections. The first opens a transaction, takes a
# row lock with SELECT ... FOR UPDATE, and holds it for four seconds. The second
# calls claim_notifications() while that lock is held. With SKIP LOCKED the call
# returns at once with only the other row; without it the call would block until
# the first transaction ends. Both rows are committed so the second connection
# can see them, and both are deleted at the end of the case.

say ""
say "claim_notifications() with two sessions"

TAG="test-0c-skip-locked-$$"

skip_locked_case() {
  local holder_pid got elapsed_ms rc
  local holder_out
  holder_out="$(mktemp)"

  if ! psql_run <<SQL >/dev/null 2>&1
INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, status, next_attempt_at)
VALUES ('$TAG', 1, 'pending', now()), ('$TAG', 2, 'pending', now());
SQL
  then
    say "  FAIL - two sessions: SKIP LOCKED (could not seed the two rows)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
    rm -f "$holder_out"
    return
  fi

  (
    psql_run <<SQL >"$holder_out" 2>&1
BEGIN;
SELECT id FROM turfsheet.notifications
 WHERE event_type = '$TAG'
 ORDER BY created_at, id
 LIMIT 1
 FOR UPDATE;
SELECT pg_sleep(4);
COMMIT;
SQL
  ) &
  holder_pid=$!

  sleep 1
  local started finished
  started="$(date +%s%N)"
  set +e
  got="$(psql_tuples <<SQL
SELECT coalesce(string_agg(id::text, ','), '')
  FROM turfsheet.claim_notifications(10)
 WHERE event_type = '$TAG';
SQL
)"
  rc=$?
  set -e
  finished="$(date +%s%N)"
  wait "$holder_pid" || true
  elapsed_ms=$(( (finished - started) / 1000000 ))

  local total held
  total="$(psql_tuples <<SQL
SELECT count(*) FROM turfsheet.notifications WHERE event_type = '$TAG';
SQL
)"
  held="$(psql_tuples <<SQL
SELECT count(*) FROM turfsheet.notifications
 WHERE event_type = '$TAG' AND status = 'sending';
SQL
)"

  if [ "$rc" -ne 0 ]; then
    say "  FAIL - two sessions: SKIP LOCKED (the claim call failed)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
  elif [ "$total" != "2" ]; then
    say "  FAIL - two sessions: SKIP LOCKED (expected 2 rows, saw $total)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
  elif [ "$got" = "" ]; then
    say "  FAIL - two sessions: SKIP LOCKED (the claim returned no row, it should return the unlocked one)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
  elif [ "$(printf '%s' "$got" | tr -cd ',' | wc -c)" != "0" ]; then
    say "  FAIL - two sessions: SKIP LOCKED (the claim returned more than one row: $got)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
  elif [ "$elapsed_ms" -gt 3000 ]; then
    say "  FAIL - two sessions: SKIP LOCKED (the claim took ${elapsed_ms}ms, it waited on the lock)"
    CASE_FAILURES=$((CASE_FAILURES + 1))
  else
    PASSED=$((PASSED + 1))
    say "  ok $PASSED - two sessions: SKIP LOCKED (one row locked, the claim returned the other in ${elapsed_ms}ms)"
  fi

  psql_run <<SQL >/dev/null 2>&1
DELETE FROM turfsheet.notifications WHERE event_type = '$TAG';
SQL
  rm -f "$holder_out"
}

skip_locked_case

# --------------------------------------------------------------------------
# 5. finish_notification()
# --------------------------------------------------------------------------

say ""
say "finish_notification()"

expect_ok "delivering email for an email-only row marks it sent with sent_at" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.finish.sent', 1);
    SELECT * INTO r FROM turfsheet.claim_notifications(20) WHERE event_type = 'test.finish.sent';

    PERFORM turfsheet.finish_notification(r.id, ARRAY['email'], NULL);

    SELECT status, sent_at, last_error, delivered_channels INTO st
      FROM turfsheet.notifications WHERE id = r.id;
    IF st.status <> 'sent' THEN
        RAISE EXCEPTION 'status is %, want sent', st.status;
    END IF;
    IF st.sent_at IS NULL THEN
        RAISE EXCEPTION 'sent_at is null on a sent row';
    END IF;
    IF st.delivered_channels IS DISTINCT FROM ARRAY['email']::text[] THEN
        RAISE EXCEPTION 'delivered_channels is %, want {email}', st.delivered_channels;
    END IF;
    RAISE NOTICE 'sent with sent_at %', st.sent_at;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "retry delays: 1 minute after attempt 1, 5 after 2, 15 after 3, failed at 5" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
    st record;
    i integer;
    want_lo interval;
    want_hi interval;
    delta interval;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.finish.retry', 1);

    FOR i IN 1..4 LOOP
        SELECT * INTO r FROM turfsheet.claim_notifications(20)
         WHERE event_type = 'test.finish.retry';
        IF NOT FOUND THEN
            RAISE EXCEPTION 'attempt % could not claim the row', i;
        END IF;
        IF r.attempts <> i THEN
            RAISE EXCEPTION 'attempt number is %, want %', r.attempts, i;
        END IF;

        PERFORM turfsheet.finish_notification(r.id, ARRAY[]::text[], 'smtp_error');

        SELECT status, next_attempt_at INTO st
          FROM turfsheet.notifications WHERE id = r.id;
        IF st.status <> 'pending' THEN
            RAISE EXCEPTION 'after attempt % the status is %, want pending', i, st.status;
        END IF;

        delta := st.next_attempt_at - now();
        IF i = 1 THEN want_lo := interval '30 seconds';   want_hi := interval '90 seconds';
        ELSIF i = 2 THEN want_lo := interval '3 minutes 30 seconds'; want_hi := interval '6 minutes 30 seconds';
        ELSE want_lo := interval '13 minutes'; want_hi := interval '17 minutes';
        END IF;
        IF delta < want_lo OR delta > want_hi THEN
            RAISE EXCEPTION 'after attempt % the retry is % away, want about %',
                i, delta, CASE WHEN i = 1 THEN '1 minute'
                               WHEN i = 2 THEN '5 minutes' ELSE '15 minutes' END;
        END IF;
        RAISE NOTICE 'attempt % retry in %', i, date_trunc('second', delta);

        UPDATE turfsheet.notifications SET next_attempt_at = now() WHERE id = r.id;
    END LOOP;

    SELECT * INTO r FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.finish.retry';
    IF NOT FOUND OR r.attempts <> 5 THEN
        RAISE EXCEPTION 'the fifth attempt did not claim the row';
    END IF;
    PERFORM turfsheet.finish_notification(r.id, ARRAY[]::text[], 'smtp_error');

    SELECT status, last_error INTO st FROM turfsheet.notifications WHERE id = r.id;
    IF st.status <> 'failed' THEN
        RAISE EXCEPTION 'after attempt 5 the status is %, want failed', st.status;
    END IF;
    RAISE NOTICE 'attempt 5 ended % with last_error %', st.status, st.last_error;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "a two-channel row with telegram delivered stays pending and owes only email next" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
VALUES (2, 'test.two.channel', ARRAY['telegram', 'email']);
DO $case$
DECLARE
    r record;
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.two.channel', 2);

    SELECT * INTO r FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.two.channel';
    IF r.channels_owed IS DISTINCT FROM ARRAY['email', 'telegram']::text[] THEN
        RAISE EXCEPTION 'channels_owed is %, want {email,telegram} in that order', r.channels_owed;
    END IF;

    PERFORM turfsheet.finish_notification(r.id, ARRAY['telegram'], 'smtp_error');

    SELECT status, delivered_channels, last_error INTO st
      FROM turfsheet.notifications WHERE id = r.id;
    IF st.status <> 'pending' THEN
        RAISE EXCEPTION 'status is %, want pending', st.status;
    END IF;
    IF st.delivered_channels IS DISTINCT FROM ARRAY['telegram']::text[] THEN
        RAISE EXCEPTION 'delivered_channels is %, want {telegram}', st.delivered_channels;
    END IF;
    IF st.last_error <> 'smtp_error' THEN
        RAISE EXCEPTION 'last_error is %, want smtp_error', st.last_error;
    END IF;

    UPDATE turfsheet.notifications SET next_attempt_at = now() WHERE id = r.id;
    SELECT * INTO r FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.two.channel';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'the row was not claimable for its second attempt';
    END IF;
    IF r.channels_owed IS DISTINCT FROM ARRAY['email']::text[] THEN
        RAISE EXCEPTION 'the second claim owes %, want {email} only', r.channels_owed;
    END IF;
    RAISE NOTICE 'telegram was delivered once, the retry owes % only', r.channels_owed;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "finish on a row that is not sending changes nothing" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    pending_id uuid;
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.finish.notsending', 1)
    RETURNING id INTO pending_id;

    PERFORM turfsheet.finish_notification(pending_id, ARRAY['email'], 'smtp_error');

    SELECT status, delivered_channels, last_error, sent_at INTO st
      FROM turfsheet.notifications WHERE id = pending_id;
    IF st.status <> 'pending' THEN
        RAISE EXCEPTION 'status changed to %', st.status;
    END IF;
    IF cardinality(st.delivered_channels) <> 0 THEN
        RAISE EXCEPTION 'delivered_channels changed to %', st.delivered_channels;
    END IF;
    IF st.last_error IS NOT NULL OR st.sent_at IS NOT NULL THEN
        RAISE EXCEPTION 'last_error or sent_at changed';
    END IF;
    RAISE NOTICE 'the pending row was left exactly as it was';

    BEGIN
        PERFORM turfsheet.finish_notification('00000000-0000-0000-0000-000000000000'::uuid,
            ARRAY['email'], 'smtp_error');
        RAISE NOTICE 'an unknown id returned without error';
    EXCEPTION
        WHEN others THEN
            RAISE EXCEPTION 'finishing an unknown id raised %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "last_error is cut to 200 characters" "$(cat <<'SQL'
BEGIN;
DO $case$
DECLARE
    r record;
    long_text text := repeat('smtp_error,', 40);
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.finish.longerror', 1);
    SELECT * INTO r FROM turfsheet.claim_notifications(20)
     WHERE event_type = 'test.finish.longerror';

    PERFORM turfsheet.finish_notification(r.id, ARRAY[]::text[], long_text);

    SELECT length(last_error) AS len, last_error INTO st
      FROM turfsheet.notifications WHERE id = r.id;
    IF st.len <> 200 THEN
        RAISE EXCEPTION 'last_error is % characters, want 200', st.len;
    END IF;
    RAISE NOTICE 'last_error is % characters, cut from %', st.len, length(long_text);
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "delivered channels are a union with no duplicates" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
VALUES (2, 'test.union', ARRAY['email', 'telegram', 'in_app']);
DO $case$
DECLARE
    r record;
    st record;
BEGIN
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.union', 2);
    SELECT * INTO r FROM turfsheet.claim_notifications(20) WHERE event_type = 'test.union';

    PERFORM turfsheet.finish_notification(r.id, ARRAY['telegram', 'telegram'], 'smtp_error');
    SELECT status, delivered_channels INTO st FROM turfsheet.notifications WHERE id = r.id;
    IF st.delivered_channels IS DISTINCT FROM ARRAY['telegram']::text[] THEN
        RAISE EXCEPTION 'delivered_channels is %, want {telegram}', st.delivered_channels;
    END IF;

    -- The next attempt is claimed before it can be finished, the way the
    -- sender does it: one finish per claim.
    UPDATE turfsheet.notifications SET next_attempt_at = now() WHERE id = r.id;
    SELECT * INTO r FROM turfsheet.claim_notifications(20) WHERE event_type = 'test.union';
    IF r.channels_owed IS DISTINCT FROM ARRAY['email', 'in_app']::text[] THEN
        RAISE EXCEPTION 'the second claim owes %, want {email,in_app}', r.channels_owed;
    END IF;

    PERFORM turfsheet.finish_notification(r.id, ARRAY['email', 'in_app'], NULL);
    SELECT status, delivered_channels INTO st FROM turfsheet.notifications WHERE id = r.id;
    IF st.status <> 'sent' THEN
        RAISE EXCEPTION 'status is %, want sent once all three are delivered', st.status;
    END IF;
    IF cardinality(st.delivered_channels) <> 3 THEN
        RAISE EXCEPTION 'delivered_channels holds % entries, want 3', cardinality(st.delivered_channels);
    END IF;
    RAISE NOTICE 'union kept 3 distinct channels and the row is %', st.status;
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 6. access: authenticated, anon, service_role
# --------------------------------------------------------------------------

say ""
say "access control"

expect_ok "an authenticated user sees only their own notifications" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
VALUES ('test.visible.one', 1), ('test.visible.two', 2);
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    mine integer;
    theirs integer;
BEGIN
    SELECT count(*) INTO mine FROM turfsheet.notifications WHERE recipient_staff_id = 1;
    SELECT count(*) INTO theirs FROM turfsheet.notifications WHERE recipient_staff_id = 2;
    IF mine <> 1 THEN
        RAISE EXCEPTION 'the user saw % of their own rows, want 1', mine;
    END IF;
    IF theirs <> 0 THEN
        RAISE EXCEPTION 'the user saw % rows belonging to someone else', theirs;
    END IF;
    IF (SELECT count(*) FROM turfsheet.notifications) <> 1 THEN
        RAISE EXCEPTION 'the user saw % notifications in total, want 1',
            (SELECT count(*) FROM turfsheet.notifications);
    END IF;
    RAISE NOTICE 'the user saw % row, nobody else''s', mine;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an authenticated user cannot insert, update or delete a notification" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
VALUES ('test.no.write', 1);
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
BEGIN
    BEGIN
        INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
        VALUES ('test.no.write.attempt', 1);
        RAISE EXCEPTION 'authenticated inserted a notification';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'insert denied: %', SQLERRM;
    END;

    BEGIN
        UPDATE turfsheet.notifications SET status = 'sent' WHERE event_type = 'test.no.write';
        RAISE EXCEPTION 'authenticated updated a notification';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'update denied: %', SQLERRM;
    END;

    BEGIN
        DELETE FROM turfsheet.notifications WHERE event_type = 'test.no.write';
        RAISE EXCEPTION 'authenticated deleted a notification';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'delete denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an authenticated user cannot call claim_notifications, finish_notification or notification_channels" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    denied integer := 0;
BEGIN
    BEGIN
        PERFORM turfsheet.claim_notifications(1);
        RAISE EXCEPTION 'authenticated called claim_notifications';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM turfsheet.finish_notification('00000000-0000-0000-0000-000000000000'::uuid,
            ARRAY[]::text[], NULL);
        RAISE EXCEPTION 'authenticated called finish_notification';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM turfsheet.notification_channels(1, 'test.denied');
        RAISE EXCEPTION 'authenticated called notification_channels';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    RAISE NOTICE '% of 3 functions denied to authenticated', denied;
    IF denied <> 3 THEN
        RAISE EXCEPTION 'only % of the 3 functions were denied', denied;
    END IF;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an authenticated user may insert, update and delete their own preference, not someone else's" "$(cat <<'SQL'
BEGIN;
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
    VALUES (1, 'test.own.pref', ARRAY['in_app']);
    RAISE NOTICE 'own insert allowed';

    UPDATE turfsheet.notification_preferences SET channels = ARRAY['telegram']
     WHERE staff_id = 1 AND event_type = 'test.own.pref';
    SELECT count(*) INTO n FROM turfsheet.notification_preferences
     WHERE staff_id = 1 AND event_type = 'test.own.pref' AND channels = ARRAY['telegram'];
    IF n <> 1 THEN
        RAISE EXCEPTION 'the own update did not stick';
    END IF;
    RAISE NOTICE 'own update allowed';

    DELETE FROM turfsheet.notification_preferences
     WHERE staff_id = 1 AND event_type = 'test.own.pref';
    SELECT count(*) INTO n FROM turfsheet.notification_preferences
     WHERE staff_id = 1 AND event_type = 'test.own.pref';
    IF n <> 0 THEN
        RAISE EXCEPTION 'the own delete did not stick';
    END IF;
    RAISE NOTICE 'own delete allowed';

    BEGIN
        INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
        VALUES (2, 'test.other.pref', ARRAY['email']);
        RAISE EXCEPTION 'authenticated inserted a preference for another staff id';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'insert for another staff id denied: %', SQLERRM;
    END;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "an authenticated user sees only their own preferences" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notification_preferences (staff_id, event_type, channels)
VALUES (1, 'test.mine.pref', ARRAY['email']),
       (2, 'test.theirs.pref', ARRAY['email']);
SET LOCAL request.jwt.claims = '{"email":"dale.prenner@example.test"}';
SET LOCAL ROLE authenticated;
DO $case$
DECLARE
    n integer;
BEGIN
    SELECT count(*) INTO n FROM turfsheet.notification_preferences;
    IF n <> 1 THEN
        RAISE EXCEPTION 'the user saw % preference rows, want 1', n;
    END IF;
    RAISE NOTICE 'the user saw % preference row', n;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "anon has no access to either table and no execute on the three functions" "$(cat <<'SQL'
BEGIN;
SET LOCAL ROLE anon;
DO $case$
DECLARE
    denied integer := 0;
BEGIN
    BEGIN
        PERFORM count(*) FROM turfsheet.notifications;
        RAISE EXCEPTION 'anon read notifications';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM count(*) FROM turfsheet.notification_preferences;
        RAISE EXCEPTION 'anon read notification_preferences';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM turfsheet.notification_channels(1, 'test.anon');
        RAISE EXCEPTION 'anon called notification_channels';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM turfsheet.claim_notifications(1);
        RAISE EXCEPTION 'anon called claim_notifications';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    BEGIN
        PERFORM turfsheet.finish_notification('00000000-0000-0000-0000-000000000000'::uuid,
            ARRAY[]::text[], NULL);
        RAISE EXCEPTION 'anon called finish_notification';
    EXCEPTION
        WHEN insufficient_privilege THEN
            denied := denied + 1;
    END;

    IF denied <> 5 THEN
        RAISE EXCEPTION 'only % of the 5 checks were denied to anon', denied;
    END IF;
    RAISE NOTICE 'all % checks denied to anon', denied;
END
$case$;
ROLLBACK;
SQL
)"

expect_ok "service_role may call all three functions and insert a notification" "$(cat <<'SQL'
BEGIN;
INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
VALUES ('test.service.role', 1);
SET LOCAL ROLE service_role;
DO $case$
DECLARE
    r record;
    ch text[];
    n integer;
BEGIN
    ch := turfsheet.notification_channels(1, 'test.service.role');
    IF ch IS DISTINCT FROM ARRAY['email']::text[] THEN
        RAISE EXCEPTION 'notification_channels returned %', ch;
    END IF;

    SELECT * INTO r FROM turfsheet.claim_notifications(20) WHERE event_type = 'test.service.role';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'service_role could not claim its row';
    END IF;

    PERFORM turfsheet.finish_notification(r.id, ARRAY['email'], NULL);

    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id)
    VALUES ('test.service.role.insert', 1);

    SELECT count(*) INTO n FROM turfsheet.notifications;
    IF n < 2 THEN
        RAISE EXCEPTION 'service_role sees % notification rows, want at least 2', n;
    END IF;
    RAISE NOTICE 'service_role called all 3 functions and inserted a row';
END
$case$;
ROLLBACK;
SQL
)"

# --------------------------------------------------------------------------
# 7. the grants as they stand
# --------------------------------------------------------------------------

say ""
say "final privileges"

psql_run <<'SQL' || true
SELECT table_name, grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'turfsheet'
   AND table_name IN ('notifications', 'notification_preferences')
   AND grantee IN ('anon', 'authenticated', 'service_role')
 ORDER BY table_name, grantee, privilege_type;
SELECT routine_name, grantee, privilege_type
  FROM information_schema.routine_privileges
 WHERE routine_schema = 'turfsheet'
   AND routine_name IN ('claim_notifications', 'finish_notification', 'notification_channels')
   AND grantee IN ('anon', 'authenticated', 'service_role')
 ORDER BY routine_name, grantee;
SQL

# --------------------------------------------------------------------------
# after
# --------------------------------------------------------------------------

say ""
AFTER="$(count_rows 2>/dev/null | tr -d '[:space:]' || true)"
say "row counts after:  notifications|notification_preferences|staff|pesticide_applications = ${AFTER:-unavailable}"
if [ "$BEFORE" != "$AFTER" ]; then
  fail "the database changed: before $BEFORE, after $AFTER"
fi
say "the database is unchanged (every case rolled back)"
say ""

if [ "$CASE_FAILURES" -ne 0 ]; then
  fail "$CASE_FAILURES case(s) failed, $PASSED passed"
fi

say "PASS: $PASSED SQL cases for card 0c"
