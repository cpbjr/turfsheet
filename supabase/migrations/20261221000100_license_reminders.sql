--
-- Card 1b: license reminders through the notification outbox.
--
-- One file, applied by scripts/course/migrate.py. The runner owns the
-- transaction, so this file has no BEGIN, COMMIT, ROLLBACK or END of its own.
-- The matching undo is supabase/rollback/
-- 20261221000100_license_reminders.down.sql.
--
-- What this restates (Phase 1 plan decision D7):
--   * turfsheet.create_license_reminders() is the only producer of license
--     events. It writes outbox rows into the table card 0c built and sends
--     nothing itself. Sending stays with the cron sender, which calls
--     claim_notifications() and finish_notification().
--   * Expiry fires at exactly 180, 90, 30 and 7 days before period_end and
--     writes one row for the license holder and one for the Superintendent.
--   * Credits fire for a current period with credits_required > 0 when the
--     earned total is below an even pace, once per 90 day window of the period.
--   * Both halves are idempotent per recipient, license and threshold, so the
--     cron can run as often as it likes. A row that has failed its five send
--     attempts does not block a re-queue: a dead address deserves one more
--     reminder at the next threshold, and the sender stops at five on its own.
--
-- Four choices this file makes, so a later reader does not have to guess:
--   * payload.staff_id is the license holder, the person the message is about.
--     The person being told is the row's recipient_staff_id. For an expiry the
--     two differ for the Superintendent.
--   * payload.days_until_expiry is the threshold key for an expiry row, and
--     payload.window_start is the key for a credit row. The idempotency check
--     reads those two keys, so an already-queued or already-sent reminder is
--     never queued twice.
--   * A 90 day window is a whole block of the period counted from period_start:
--     window_start = period_start + 90 * floor(elapsed_days / 90). Windows are
--     therefore stable across runs and do not drift with the day the cron runs.
--     The first window is days 0 to 89, so a period with credits_required above
--     zero can be reminded early in that window: that is the even pace rule D7
--     asks for, applied literally.
--   * A recipient with no deliverable channel gets no row. Email needs
--     staff.email or staff.login_email, telegram needs staff.telegram_id, and
--     in_app always works. Without this, a person with no address would sit in
--     the outbox collecting no_address retries until the sender gave up.
--     Credits are only raised while the period is current, between period_start
--     and period_end, because an expired period is expiry's business.
--
-- payload.subject and payload.body are filled in because the sender uses them
-- for the message and falls back to the bare event type when they are absent.
-- The apprentice note is worded exactly "this license cannot be renewed", in
-- cannot_renew_note and in the body, because that is what 1b was asked to carry.
--

-- ---------------------------------------------------------------------------
-- 1. turfsheet.create_license_reminders(): queue the reminders that are due
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.create_license_reminders()
    RETURNS integer
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
DECLARE
    v_expiry integer := 0;
    v_credits integer := 0;
BEGIN
    -- -----------------------------------------------------------------------
    -- Expiry: 180, 90, 30 and 7 days before the period ends
    -- -----------------------------------------------------------------------

    WITH thresholds(days_out) AS (
        VALUES (180), (90), (30), (7)
    ),
    recipients AS (
        SELECT l.id            AS license_id,
               l.staff_id      AS holder_id,
               l.license_number,
               l.license_type,
               l.period_end,
               t.days_out,
               r.recipient_id
          FROM turfsheet.applicator_licenses l
          JOIN thresholds t
            ON (l.period_end - CURRENT_DATE) = t.days_out
          CROSS JOIN LATERAL (
              -- The holder, and every Superintendent. UNION (not UNION ALL)
              -- keeps one row when the holder is the Superintendent.
              SELECT l.staff_id AS recipient_id
              UNION
              SELECT sup.id
                FROM turfsheet.staff sup
               WHERE lower(btrim(sup.role)) = 'superintendent'
          ) r
    ),
    resolved AS (
        SELECT rc.license_id,
               rc.holder_id,
               rc.license_number,
               rc.license_type,
               rc.period_end,
               rc.days_out,
               rc.recipient_id,
               h.name AS holder_name,
               turfsheet.notification_channels(rc.recipient_id,
                                               'license.expires.soon') AS channels,
               s.email,
               s.login_email,
               s.telegram_id
          FROM recipients rc
          JOIN turfsheet.staff h ON h.id = rc.holder_id
          JOIN turfsheet.staff s ON s.id = rc.recipient_id
    )
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload)
    SELECT 'license.expires.soon',
           x.recipient_id,
           jsonb_build_object(
               'license_id', x.license_id,
               'staff_id', x.holder_id,
               'license_number', x.license_number,
               'period_end', to_char(x.period_end, 'YYYY-MM-DD'),
               'days_until_expiry', x.days_out,
               'apprentice_no_renewal', (x.license_type = 'apprentice'),
               'cannot_renew_note', CASE WHEN x.license_type = 'apprentice'
                                         THEN 'this license cannot be renewed'
                                         ELSE NULL END,
               'subject', format('License %s expires in %s days',
                                 x.license_number, x.days_out),
               'body', format(
                   '%s''s %s applicator license %s expires on %s, which is %s days from today.%s',
                   x.holder_name,
                   x.license_type,
                   x.license_number,
                   to_char(x.period_end, 'MM/DD/YYYY'),
                   x.days_out,
                   CASE WHEN x.license_type = 'apprentice'
                        THEN ' An apprentice license cannot be renewed, so this one ends for good.'
                        ELSE '' END)
           )
      FROM resolved x
     WHERE (
               'in_app' = ANY (x.channels)
               OR ('email' = ANY (x.channels)
                   AND coalesce(x.email, x.login_email) IS NOT NULL)
               OR ('telegram' = ANY (x.channels) AND x.telegram_id IS NOT NULL)
           )
       AND NOT EXISTS (
               SELECT 1
                 FROM turfsheet.notifications n
                WHERE n.event_type = 'license.expires.soon'
                  AND n.recipient_staff_id = x.recipient_id
                  AND n.payload ->> 'license_id' = x.license_id::text
                  AND n.payload ->> 'days_until_expiry' = x.days_out::text
                  AND n.status IN ('pending', 'sending', 'sent')
           );

    GET DIAGNOSTICS v_expiry = ROW_COUNT;

    -- -----------------------------------------------------------------------
    -- Credits: below an even pace, once per 90 day window of the period
    -- -----------------------------------------------------------------------

    WITH base AS (
        SELECT l.id            AS license_id,
               l.staff_id      AS holder_id,
               l.license_number,
               l.period_start,
               l.period_end,
               l.credits_required,
               (l.period_end - l.period_start) AS period_days,
               (CURRENT_DATE - l.period_start) AS elapsed_days,
               coalesce((
                   SELECT sum(c.credits)
                     FROM turfsheet.license_credits c
                    WHERE c.license_id = l.id
                      AND c.seminar_date BETWEEN l.period_start AND l.period_end
               ), 0)::numeric AS earned_credits
          FROM turfsheet.applicator_licenses l
         WHERE l.credits_required > 0
           AND l.period_start IS NOT NULL
           AND l.period_end IS NOT NULL
           AND l.period_end > l.period_start
           AND CURRENT_DATE >= l.period_start
           AND CURRENT_DATE <= l.period_end
    ),
    paced AS (
        SELECT b.license_id,
               b.holder_id,
               b.license_number,
               b.period_start,
               b.period_end,
               b.credits_required,
               b.period_days,
               b.elapsed_days,
               b.earned_credits,
               round(b.credits_required::numeric * b.elapsed_days / b.period_days,
                     2) AS even_pace,
               (b.period_start + ((b.elapsed_days / 90) * 90)) AS window_start
          FROM base b
    ),
    resolved AS (
        SELECT p.*,
               s.name AS holder_name,
               turfsheet.notification_channels(p.holder_id,
                                               'credits.behind.pace') AS channels,
               s.email,
               s.login_email,
               s.telegram_id
          FROM paced p
          JOIN turfsheet.staff s ON s.id = p.holder_id
    )
    INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload)
    SELECT 'credits.behind.pace',
           x.holder_id,
           jsonb_build_object(
               'license_id', x.license_id,
               'staff_id', x.holder_id,
               'license_number', x.license_number,
               'period_start', to_char(x.period_start, 'YYYY-MM-DD'),
               'period_end', to_char(x.period_end, 'YYYY-MM-DD'),
               'credits_required', x.credits_required,
               'credits_earned', x.earned_credits,
               'even_pace', x.even_pace,
               'elapsed_days', x.elapsed_days,
               'period_days', x.period_days,
               'window_start', to_char(x.window_start, 'YYYY-MM-DD'),
               'subject', format('License %s is behind on credits',
                                 x.license_number),
               'body', format(
                   '%s''s license %s has earned %s of the %s credits this period requires. By an even pace it should have %s by now.',
                   x.holder_name,
                   x.license_number,
                   x.earned_credits,
                   x.credits_required,
                   x.even_pace)
           )
      FROM resolved x
     WHERE x.earned_credits < x.even_pace
       AND (
               'in_app' = ANY (x.channels)
               OR ('email' = ANY (x.channels)
                   AND coalesce(x.email, x.login_email) IS NOT NULL)
               OR ('telegram' = ANY (x.channels) AND x.telegram_id IS NOT NULL)
           )
       AND NOT EXISTS (
               SELECT 1
                 FROM turfsheet.notifications n
                WHERE n.event_type = 'credits.behind.pace'
                  AND n.recipient_staff_id = x.holder_id
                  AND n.payload ->> 'license_id' = x.license_id::text
                  AND n.payload ->> 'window_start'
                      = to_char(x.window_start, 'YYYY-MM-DD')
                  AND n.status IN ('pending', 'sending', 'sent')
           );

    GET DIAGNOSTICS v_credits = ROW_COUNT;

    RETURN v_expiry + v_credits;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.create_license_reminders() IS 'Queues the license reminders that are due today into turfsheet.notifications: an expiry reminder at 180, 90, 30 and 7 days before period_end to the holder and the Superintendent, and one credits.behind.pace reminder to the holder per 90 day window of a current period with credits required. Idempotent per recipient, license and threshold. Returns the number of rows it queued.';

-- The function inserts into turfsheet.notifications. Only service_role, which
-- the cron sender runs as, may call it. Functions are executable by PUBLIC when
-- they are created, so PUBLIC, anon and authenticated are revoked explicitly.
REVOKE ALL ON FUNCTION turfsheet.create_license_reminders() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.create_license_reminders() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.create_license_reminders() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.create_license_reminders() TO service_role;

-- ---------------------------------------------------------------------------
-- 2. An index for the idempotency lookups
-- ---------------------------------------------------------------------------

-- Both halves of the function ask "is there already a row for this license,
-- this recipient and this threshold". The outbox indexes by status and by
-- recipient; this one answers that question directly.
CREATE INDEX idx_notifications_license_event
    ON turfsheet.notifications
    USING btree (event_type, recipient_staff_id, ((payload ->> 'license_id')))
    WHERE event_type IN ('license.expires.soon', 'credits.behind.pace');
