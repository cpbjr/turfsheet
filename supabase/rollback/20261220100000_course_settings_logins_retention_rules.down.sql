--
-- Undo for supabase/migrations/20261220100000_course_settings_logins_retention_rules.sql.
--
-- Applied by hand, one statement set at a time, in the order below: the
-- objects that reference the new tables go before the tables. No BEGIN or
-- COMMIT here either, so it can be run inside a transaction the caller owns.
--
-- This restores the exact pre-migration shape:
--   * enforce_pesticide_retention() back to the hard-coded 2 years
--   * course_settings back to its nine original columns, no state foreign key
--   * staff back to no login_email and no unique index
--   * the three state tables and their policies and grants dropped
--
-- It cannot restore the retention_years values that were saved while the
-- columns existed; the columns go away with them.
--

-- 1. Retention trigger back to the baseline body
CREATE OR REPLACE FUNCTION turfsheet.enforce_pesticide_retention() RETURNS trigger
    LANGUAGE plpgsql
    AS $fn$
BEGIN
    IF OLD.application_date > (CURRENT_DATE - INTERVAL '2 years') THEN
        RAISE EXCEPTION
            'Cannot delete a pesticide record dated %. Idaho requires these records be kept 2 years (IDAPA 02.03.03.101.01). Correct the record instead of deleting it.',
            OLD.application_date
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.enforce_pesticide_retention() IS NULL;

-- 2. current_staff_id() and staff.login_email
DROP FUNCTION turfsheet.current_staff_id();

DROP INDEX turfsheet.idx_staff_login_email_lower;

ALTER TABLE turfsheet.staff DROP COLUMN login_email;

-- 3. course_settings: trigger, function, foreign key, check, columns
DROP TRIGGER trg_course_settings_state_retention ON turfsheet.course_settings;

DROP FUNCTION turfsheet.enforce_state_retention_minimum();

ALTER TABLE turfsheet.course_settings DROP CONSTRAINT course_settings_state_fkey;

ALTER TABLE turfsheet.course_settings DROP CONSTRAINT course_settings_retention_years_check;

ALTER TABLE turfsheet.course_settings
    DROP COLUMN equipment_defaults,
    DROP COLUMN eod_nudge_time,
    DROP COLUMN retention_years,
    DROP COLUMN timezone;

-- 4. the state tables, children first
DROP POLICY state_license_terms_authenticated_read ON turfsheet.state_license_terms;
DROP POLICY state_record_elements_authenticated_read ON turfsheet.state_record_elements;
DROP POLICY state_rules_authenticated_read ON turfsheet.state_rules;

DROP TABLE turfsheet.state_license_terms;
DROP TABLE turfsheet.state_record_elements;
DROP TABLE turfsheet.state_rules;
