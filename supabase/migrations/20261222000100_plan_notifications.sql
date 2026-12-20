-- Card 2b: plan notifications through the Phase 0 outbox.
-- Depends on card 2a (turfsheet.spray_plans exists).
--
-- turfsheet.alert_on_new_plan()      AFTER INSERT trigger on spray_plans: one
--                                     outbox row to the operator when a plan is
--                                     captured as planned.
-- turfsheet.end_of_day_nudge()        open plans planned for today
--                                     (course_settings.timezone) nudge each
--                                     operator. course_settings.eod_nudge_time
--                                     (demo 16:00) decides when the tom-demo
--                                     Hermes cron calls this (D6).
-- turfsheet.past_due_plans()          open plans past their day go to every
--                                     superintendent and administrator.
--
-- All three are SECURITY DEFINER, SET search_path = turfsheet, pg_temp, and
-- executable by service_role only. Nothing is voided automatically.

-- ---------------------------------------------------------------------------
-- 1. Alert the operator when a plan is captured
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION turfsheet.alert_on_new_plan() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    DECLARE
        v_channels text[];
    BEGIN
        IF NEW.status <> 'planned' THEN
            RETURN NEW;
        END IF;

        -- Channel preference is resolved but the row itself is channel-agnostic:
        -- claim_notributions() decides what is owed when it claims the row.
        SELECT turfsheet.notification_channels(NEW.operator_id, 'spray.plan.assigned') INTO v_channels;

        INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload, delivered_channels)
        VALUES ('spray.plan.assigned', NEW.operator_id,
                jsonb_build_object(
                    'plan_id', NEW.id,
                    'area', NEW.area,
                    'planned_for', to_char(NEW.planned_for, 'YYYY-MM-DD')
                ),
                '{}');
        RETURN NEW;
    END;
$fn$;

CREATE TRIGGER trg_spray_plans_plan_assigned
    AFTER INSERT ON turfsheet.spray_plans
    FOR EACH ROW
    EXECUTE FUNCTION turfsheet.alert_on_new_plan();

COMMENT ON TRIGGER trg_spray_plans_plan_assigned ON turfsheet.spray_plans IS 'One outbox row to the operator when a plan is captured as planned.';

-- ---------------------------------------------------------------------------
-- 2. End-of-day nudge: open plans planned for today nudge each operator
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION turfsheet.end_of_day_nudge() RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    DECLARE
        v_today date;
        v_tz text;
    BEGIN
        SELECT timezone INTO v_tz FROM turfsheet.course_settings WHERE id = 1;
        IF v_tz IS NULL THEN
            v_tz := 'America/Boise';
        END IF;

        SELECT (now() AT TIME ZONE v_tz)::date INTO v_today;

        INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload, delivered_channels)
        SELECT 'spray.plan.open.end_of_day', sp.operator_id,
               jsonb_build_object(
                   'plan_id', sp.id,
                   'area', sp.area,
                   'planned_for', to_char(sp.planned_for, 'YYYY-MM-DD')
               ),
               '{}'
        FROM turfsheet.spray_plans sp
        WHERE sp.status = 'planned' AND sp.planned_for = v_today;
    END;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Past-due list: open plans past their day go to superintendent +
-- administrator
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION turfsheet.past_due_plans() RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    DECLARE
        v_today date;
        v_tz text;
    BEGIN
        SELECT timezone INTO v_tz FROM turfsheet.course_settings WHERE id = 1;
        IF v_tz IS NULL THEN
            v_tz := 'America/Boise';
        END IF;

        SELECT (now() AT TIME ZONE v_tz)::date INTO v_today;

        INSERT INTO turfsheet.notifications (event_type, recipient_staff_id, payload, delivered_channels)
        SELECT 'spray.plan.past_due', s.id,
               jsonb_build_object(
                   'plan_id', sp.id,
                   'area', sp.area,
                   'planned_for', to_char(sp.planned_for, 'YYYY-MM-DD'),
                   'operator', sp.operator_id
               ),
               '{}'
        FROM turfsheet.spray_plans sp
        CROSS JOIN turfsheet.staff s
        WHERE sp.status = 'planned'
          AND sp.planned_for < v_today
          AND lower(btrim(s.role)) IN ('superintendent', 'administrator');
    END;
$fn$;

-- Functions are executable by PUBLIC when they are created, so PUBLIC, anon
-- and authenticated are revoked explicitly and only service_role keeps it.

REVOKE ALL ON FUNCTION turfsheet.alert_on_new_plan() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.alert_on_new_plan() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.alert_on_new_plan() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.alert_on_new_plan() TO service_role;

REVOKE ALL ON FUNCTION turfsheet.end_of_day_nudge() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.end_of_day_nudge() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.end_of_day_nudge() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.end_of_day_nudge() TO service_role;

REVOKE ALL ON FUNCTION turfsheet.past_due_plans() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.past_due_plans() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.past_due_plans() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.past_due_plans() TO service_role;

COMMENT ON FUNCTION turfsheet.alert_on_new_plan() IS 'Trigger body: one outbox row to the operator when a plan is captured as planned.';
COMMENT ON FUNCTION turfsheet.end_of_day_nudge() IS 'Open plans planned for today (course_settings.timezone) nudge each operator through the outbox.';
COMMENT ON FUNCTION turfsheet.past_due_plans() IS 'Open plans past their day go to every superintendent and administrator through the outbox.';

SELECT 'card 2b migration objects installed' AS note;
