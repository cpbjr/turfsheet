--
-- Card 0c: the notification outbox, per-person channel preferences, and the
-- two functions the sender calls.
--
-- One file, applied by scripts/course/migrate.py. The runner owns the
-- transaction, so this file has no BEGIN, COMMIT, ROLLBACK or END of its own.
-- The matching undo is supabase/rollback/
-- 20261220200000_notifications_outbox.down.sql.
--
-- What this restates:
--   * turfsheet.notifications is the outbox: one row per recipient and event,
--     with the channels already delivered tracked in delivered_channels so a
--     retry sends only what is still owed (plan decision D5).
--   * turfsheet.notification_preferences holds one row per staff member and
--     event type. No row means email, which is what notification_channels()
--     returns.
--   * staff.email is the contact address. The recipient for email is
--     staff.email, else staff.login_email. No unique index: two people may
--     share a shared mailbox, and login_email already carries the login
--     uniqueness.
--   * claim_notifications() and finish_notification() are the only way the
--     sender touches these rows (plan decision D6). Both are SECURITY INVOKER
--     with EXECUTE to service_role only.
--
-- Bob's correction to D6, applied here: authenticated gets SELECT on its own
-- notifications rows and nothing else. There is no insert, update or delete
-- policy and no write grant for authenticated on notifications. Nothing in
-- this card adds a security-definer function, so in this phase only
-- service_role writes outbox rows.
--
-- The baseline sets ALTER DEFAULT PRIVILEGES ... GRANT SELECT,INSERT,DELETE,
-- UPDATE ON TABLES TO anon, authenticated and service_role in this schema, so
-- every new table arrives with grants it was never meant to have. Each table
-- below takes back what it does not want, explicitly, the way card 0b did.
--

-- ---------------------------------------------------------------------------
-- 1. The outbox
-- ---------------------------------------------------------------------------

CREATE TABLE turfsheet.notifications (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    event_type text NOT NULL,
    recipient_staff_id integer NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'pending',
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz,
    delivered_channels text[] NOT NULL DEFAULT '{}'::text[],
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    CONSTRAINT notifications_pkey PRIMARY KEY (id),
    CONSTRAINT notifications_event_type_check CHECK ((length(event_type) > 0)),
    CONSTRAINT notifications_status_check CHECK (
        status = ANY (ARRAY['pending'::text, 'sending'::text,
                            'sent'::text, 'failed'::text])
    ),
    CONSTRAINT notifications_recipient_staff_id_fkey FOREIGN KEY (recipient_staff_id)
        REFERENCES turfsheet.staff(id) ON DELETE CASCADE
);

COMMENT ON TABLE turfsheet.notifications IS 'Notification outbox: one row per recipient and event. claim_notifications() and finish_notification() are the only writers; the app reads its own rows.';
COMMENT ON COLUMN turfsheet.notifications.payload IS 'Event data for the message: subject and body when the event sets them.';
COMMENT ON COLUMN turfsheet.notifications.status IS 'pending waits for next_attempt_at, sending is claimed, sent is complete, failed gave up at 5 attempts.';
COMMENT ON COLUMN turfsheet.notifications.next_attempt_at IS 'Earliest time a pending row may be claimed again.';
COMMENT ON COLUMN turfsheet.notifications.claimed_at IS 'When the current claim was taken. A sending row older than 10 minutes is reclaimed.';
COMMENT ON COLUMN turfsheet.notifications.delivered_channels IS 'Channels already delivered for this row. A retry sends only the channels still owed.';
COMMENT ON COLUMN turfsheet.notifications.last_error IS 'Fixed reason codes from the last failed attempt, cut to 200 characters. Never raw exception text.';

CREATE INDEX idx_notifications_status_next_attempt
    ON turfsheet.notifications USING btree (status, next_attempt_at);

CREATE INDEX idx_notifications_recipient_created
    ON turfsheet.notifications USING btree (recipient_staff_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Per-person channel preferences
-- ---------------------------------------------------------------------------

CREATE TABLE turfsheet.notification_preferences (
    staff_id integer NOT NULL,
    event_type text NOT NULL,
    channels text[] NOT NULL,
    CONSTRAINT notification_preferences_pkey PRIMARY KEY (staff_id, event_type),
    CONSTRAINT notification_preferences_staff_id_fkey FOREIGN KEY (staff_id)
        REFERENCES turfsheet.staff(id) ON DELETE CASCADE,
    CONSTRAINT notification_preferences_channels_allowed_check CHECK (
        channels <@ ARRAY['email'::text, 'telegram'::text, 'in_app'::text]
    ),
    CONSTRAINT notification_preferences_channels_not_empty_check CHECK (
        cardinality(channels) > 0
    )
);

COMMENT ON TABLE turfsheet.notification_preferences IS 'Which channels a person wants for an event type. No row means email.';
COMMENT ON COLUMN turfsheet.notification_preferences.channels IS 'One or more of email, telegram, in_app. Duplicates are allowed here; the sender de-duplicates.';

-- ---------------------------------------------------------------------------
-- 3. staff.email, the contact address
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.staff ADD COLUMN email text;

COMMENT ON COLUMN turfsheet.staff.email IS 'Contact email for notifications. The recipient address is this, else login_email. No unique index: a shared mailbox is allowed.';

-- ---------------------------------------------------------------------------
-- 4. notification_channels(): what a person wants for an event
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.notification_channels(p_staff_id integer, p_event_type text)
    RETURNS text[]
    LANGUAGE sql
    STABLE
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    SELECT coalesce(
        (SELECT np.channels
           FROM turfsheet.notification_preferences np
          WHERE np.staff_id = p_staff_id
            AND np.event_type = p_event_type),
        ARRAY['email']::text[]
    );
$fn$;

COMMENT ON FUNCTION turfsheet.notification_channels(integer, text) IS 'The channels a person wants for an event type, or ARRAY[''email''] when they have no preference row.';

-- Functions are executable by PUBLIC when they are created, so PUBLIC, anon
-- and authenticated are revoked explicitly and only service_role keeps it.
REVOKE ALL ON FUNCTION turfsheet.notification_channels(integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.notification_channels(integer, text) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.notification_channels(integer, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.notification_channels(integer, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. claim_notifications(): take a batch of rows to send
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.claim_notifications(p_batch integer)
    RETURNS TABLE (
        id uuid,
        event_type text,
        payload jsonb,
        attempts integer,
        recipient_staff_id integer,
        channels_owed text[],
        email text,
        telegram_id text
    )
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
BEGIN
    IF p_batch IS NULL OR p_batch < 1 THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH picked AS (
        SELECT n.id, n.created_at
          FROM turfsheet.notifications n
         WHERE (n.status = 'pending' AND n.next_attempt_at <= now())
            OR (n.status = 'sending' AND n.claimed_at < now() - interval '10 minutes')
         ORDER BY n.next_attempt_at, n.created_at
         FOR UPDATE SKIP LOCKED
         LIMIT p_batch
    ), claimed AS (
        UPDATE turfsheet.notifications n
           SET status = 'sending',
               claimed_at = now(),
               attempts = n.attempts + 1
          FROM picked p
         WHERE n.id = p.id
        RETURNING n.id, n.event_type, n.payload, n.attempts,
                  n.recipient_staff_id, n.delivered_channels, n.created_at
    )
    SELECT c.id,
           c.event_type,
           c.payload,
           c.attempts,
           c.recipient_staff_id,
           owed.channels,
           coalesce(s.email, s.login_email),
           s.telegram_id
      FROM claimed c
      JOIN turfsheet.staff s ON s.id = c.recipient_staff_id
      CROSS JOIN LATERAL (
          SELECT coalesce(
                     array_agg(d.c ORDER BY array_position(
                         ARRAY['email'::text, 'telegram'::text, 'in_app'::text], d.c)),
                     ARRAY[]::text[]
                 ) AS channels
            FROM (SELECT DISTINCT unnest(
                      turfsheet.notification_channels(c.recipient_staff_id, c.event_type)
                  ) AS c) d
           WHERE d.c = ANY (ARRAY['email'::text, 'telegram'::text, 'in_app'::text])
             AND NOT (d.c = ANY (c.delivered_channels))
      ) owed
     ORDER BY c.created_at, c.id;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.claim_notifications(integer) IS 'Claims up to p_batch due rows for sending: sets status sending, stamps claimed_at, adds one to attempts, and returns the channels still owed plus the addresses to use.';

REVOKE ALL ON FUNCTION turfsheet.claim_notifications(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.claim_notifications(integer) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.claim_notifications(integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.claim_notifications(integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. finish_notification(): record what was delivered, or schedule a retry
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.finish_notification(p_id uuid, p_delivered text[], p_error text)
    RETURNS void
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
DECLARE
    r record;
    new_delivered text[];
    owed text[];
    retry_delay interval;
BEGIN
    SELECT n.status, n.attempts, n.recipient_staff_id, n.event_type,
           n.delivered_channels
      INTO r
      FROM turfsheet.notifications n
     WHERE n.id = p_id
       FOR UPDATE;

    -- A row that is not in flight changes nothing, and this is not an error.
    IF NOT FOUND OR r.status <> 'sending' THEN
        RETURN;
    END IF;

    -- Union, de-duplicated, no nulls. The order stored here is not meaningful;
    -- the order of the still-owed list below is.
    SELECT coalesce(array_agg(DISTINCT c), ARRAY[]::text[])
      INTO new_delivered
      FROM unnest(coalesce(r.delivered_channels, ARRAY[]::text[])
                  || coalesce(p_delivered, ARRAY[]::text[])) AS c
     WHERE c IS NOT NULL;

    SELECT coalesce(
               array_agg(d.c ORDER BY array_position(
                   ARRAY['email'::text, 'telegram'::text, 'in_app'::text], d.c)),
               ARRAY[]::text[]
           )
      INTO owed
      FROM (SELECT DISTINCT unnest(
                turfsheet.notification_channels(r.recipient_staff_id, r.event_type)
            ) AS c) d
     WHERE d.c = ANY (ARRAY['email'::text, 'telegram'::text, 'in_app'::text])
       AND NOT (d.c = ANY (new_delivered));

    IF cardinality(owed) = 0 THEN
        UPDATE turfsheet.notifications
           SET delivered_channels = new_delivered,
               status = 'sent',
               sent_at = now(),
               last_error = NULL
         WHERE id = p_id;
        RETURN;
    END IF;

    retry_delay := CASE
        WHEN r.attempts <= 1 THEN interval '1 minute'
        WHEN r.attempts = 2 THEN interval '5 minutes'
        ELSE interval '15 minutes'
    END;

    UPDATE turfsheet.notifications
       SET delivered_channels = new_delivered,
           status = CASE WHEN r.attempts >= 5 THEN 'failed' ELSE 'pending' END,
           next_attempt_at = CASE WHEN r.attempts >= 5
                                  THEN next_attempt_at
                                  ELSE now() + retry_delay END,
           last_error = left(p_error, 200)
     WHERE id = p_id;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.finish_notification(uuid, text[], text) IS 'Records the channels delivered for a claimed row. Marks it sent when nothing is left owed, failed at 5 attempts, otherwise pending with a 1, 5 or 15 minute delay. A row that is not in sending is left alone.';

REVOKE ALL ON FUNCTION turfsheet.finish_notification(uuid, text[], text) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.finish_notification(uuid, text[], text) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.finish_notification(uuid, text[], text) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.finish_notification(uuid, text[], text) TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Row level security: the app reads its own rows, nobody writes but
--    service_role through the two functions above
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY notifications_authenticated_own_select ON turfsheet.notifications
    FOR SELECT TO authenticated
    USING ((recipient_staff_id = turfsheet.current_staff_id()));

ALTER TABLE turfsheet.notification_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_preferences_authenticated_own_select
    ON turfsheet.notification_preferences
    FOR SELECT TO authenticated
    USING ((staff_id = turfsheet.current_staff_id()));

CREATE POLICY notification_preferences_authenticated_own_insert
    ON turfsheet.notification_preferences
    FOR INSERT TO authenticated
    WITH CHECK ((staff_id = turfsheet.current_staff_id()));

CREATE POLICY notification_preferences_authenticated_own_update
    ON turfsheet.notification_preferences
    FOR UPDATE TO authenticated
    USING ((staff_id = turfsheet.current_staff_id()))
    WITH CHECK ((staff_id = turfsheet.current_staff_id()));

CREATE POLICY notification_preferences_authenticated_own_delete
    ON turfsheet.notification_preferences
    FOR DELETE TO authenticated
    USING ((staff_id = turfsheet.current_staff_id()));

-- The outbox is read-only to the app: SELECT only, and the policy above limits
-- it to the signed-in person's own rows.
GRANT SELECT ON TABLE turfsheet.notifications TO authenticated;
GRANT ALL ON TABLE turfsheet.notifications TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE turfsheet.notification_preferences TO authenticated;
GRANT ALL ON TABLE turfsheet.notification_preferences TO service_role;

REVOKE ALL ON TABLE turfsheet.notifications FROM anon;
REVOKE ALL ON TABLE turfsheet.notification_preferences FROM anon;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON TABLE turfsheet.notifications FROM authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER
    ON TABLE turfsheet.notification_preferences FROM authenticated;
