--
-- Card 1d: the license kept on the record, the expired-license flag, and
-- course settings editing restricted to Administrator and Superintendent.
--
-- One file, applied by scripts/course/migrate.py. The runner owns the
-- transaction, so this file has no BEGIN, COMMIT, ROLLBACK or END of its own.
-- The matching undo is supabase/rollback/
-- 20261221000300_license_on_record_settings.down.sql.
--
-- What this restates (Phase 1 plan decisions D9 and the Phase 0 D9 item, named
-- D10 here so the two numberings do not collide):
--   * "The record keeps the license." Two text columns on
--     turfsheet.pesticide_applications hold the operator's license number and
--     the status it had on the spray date. A renewal, a lapse or a corrected
--     license row afterwards never changes what an old record says.
--   * The six rules are not weakened by this card. Rule 1 says a spray that
--     happened is never refused, so the trigger here only ever fills two
--     columns. It raises nothing, it refuses nothing, and an expired or absent
--     license is recorded as such rather than blocking the save. The flag is
--     the whole enforcement: the record says expired, and a person sees it.
--   * course_settings writes are restricted to staff whose role is
--     Administrator or Superintendent, matched case-insensitively on
--     lower(btrim(role)) so a stray capital does not lock out the one person
--     who can change the course. Reads stay open to every signed-in user, as
--     they are today.
--
-- Three choices this file makes, so a later reader does not have to guess:
--   * The status column is nullable and the three values it may hold are
--     valid, expired and unlicensed. Null means "not copied yet", which is
--     every record written before this card. A migration must not invent a
--     license for a 2024 spray, so old rows stay null and say nothing rather
--     than guessing.
--   * The trigger sets each column only when it is still null, so the values
--     are written once and then survive every later edit. It runs on INSERT
--     and on UPDATE, because the app saves a record first and may fill in the
--     operator afterwards.
--   * The license that spans the spray date wins. If none spans it, the
--     person's latest license is copied and marked expired: a license whose
--     period has ended cannot cover the work, and neither can one whose period
--     has not started yet. If the person holds no license row at all, the
--     status is unlicensed and the number stays null, which is the truth.
--   * copy_license_on_record() is SECURITY DEFINER with a pinned search_path.
--     A Superintendent writing a record for someone else may not be able to
--     read that person's license rows through RLS, and a copy that silently
--     came out unlicensed would be a false record. The function only reads and
--     fills two columns.
--
-- course_settings keeps the grants it already had. authenticated holds SELECT,
-- INSERT, UPDATE and DELETE on it (the baseline default grant handed all four
-- over, and card 0b's explicit grant added three of the same), and anon holds
-- nothing. Only the policies change: the single permissive FOR ALL policy is
-- replaced by one SELECT policy for every signed-in user and one write policy
-- per command for the two roles allowed to change course data. The DELETE
-- policy is load-bearing, not decorative: the privilege is held, so without it
-- any signed-in user could remove the one course row.
--
-- No row here is course data. Nothing is written to any record by this file.
--

-- ---------------------------------------------------------------------------
-- 1. The two columns the record keeps
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.pesticide_applications
    ADD COLUMN license_number_on_record text,
    ADD COLUMN license_status_on_record text;

COMMENT ON COLUMN turfsheet.pesticide_applications.license_number_on_record IS 'The operator''s license number as it stood on the spray date, copied once by trg_pesticide_applications_license_on_record and never rewritten. Null on records written before card 1d, and null when the operator held no license.';
COMMENT ON COLUMN turfsheet.pesticide_applications.license_status_on_record IS 'The license''s status on the spray date: valid, expired or unlicensed. Copied once, never rewritten. Null on records written before card 1d, which says nothing rather than guessing.';

ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_license_status_on_record_check CHECK (
        license_status_on_record IS NULL
        OR license_status_on_record = ANY (ARRAY['valid'::text,
                                                 'expired'::text,
                                                 'unlicensed'::text])
    );

-- ---------------------------------------------------------------------------
-- 2. turfsheet.copy_license_on_record(): the record keeps the license
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.copy_license_on_record()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
DECLARE
    v_number text;
    v_covers boolean;
BEGIN
    -- No operator, nothing to copy. A record whose two values are already on it
    -- is returned untouched: that is "a later renewal never changes an old
    -- record" in practice.
    IF NEW.operator_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.license_number_on_record IS NOT NULL
       AND NEW.license_status_on_record IS NOT NULL THEN
        RETURN NEW;
    END IF;

    -- One query, two questions. covers is true only for a row whose period
    -- contains the spray date; a null period_start is treated as no lower
    -- bound, and a null period_end covers nothing. A covering license sorts
    -- first, so the license that covered the work is the one copied. With no
    -- covering license the latest one is copied instead: highest period end,
    -- then most recent issue date, then highest id.
    SELECT l.license_number,
           (l.period_end IS NOT NULL
            AND NEW.application_date <= l.period_end
            AND (l.period_start IS NULL
                 OR l.period_start <= NEW.application_date)) AS covers
      INTO v_number, v_covers
      FROM turfsheet.applicator_licenses l
     WHERE l.staff_id = NEW.operator_id
     ORDER BY (l.period_end IS NOT NULL
               AND NEW.application_date <= l.period_end
               AND (l.period_start IS NULL
                    OR l.period_start <= NEW.application_date)) DESC,
              l.period_end DESC NULLS LAST,
              l.issue_date DESC,
              l.id DESC
     LIMIT 1;

    IF v_number IS NULL THEN
        -- No license row for this person. The record says so, and the save
        -- goes through: rule 1 is that a spray that happened is never refused.
        IF NEW.license_status_on_record IS NULL THEN
            NEW.license_status_on_record := 'unlicensed';
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.license_number_on_record IS NULL THEN
        NEW.license_number_on_record := v_number;
    END IF;

    IF NEW.license_status_on_record IS NULL THEN
        NEW.license_status_on_record := CASE WHEN v_covers THEN 'valid' ELSE 'expired' END;
    END IF;

    RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.copy_license_on_record() IS 'Fills pesticide_applications.license_number_on_record and license_status_on_record from the operator''s license on the spray date, once, and never rewrites a value that is already there. The license that spans the spray date wins; otherwise the person''s latest license is copied as expired; with no license row the status is unlicensed. Raises nothing, because a spray that happened is never refused (rule 1). SECURITY DEFINER so the license lookup is not narrowed by row level security.';

REVOKE ALL ON FUNCTION turfsheet.copy_license_on_record() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.copy_license_on_record() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.copy_license_on_record() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.copy_license_on_record() TO service_role;

-- A trigger function needs no EXECUTE privilege to fire, so taking it back from
-- authenticated above does not disable the rule for the app. The trigger runs
-- BEFORE, so the values are on the row the audit trigger then sees.
CREATE TRIGGER trg_pesticide_applications_license_on_record
    BEFORE INSERT OR UPDATE ON turfsheet.pesticide_applications
    FOR EACH ROW EXECUTE FUNCTION turfsheet.copy_license_on_record();

-- ---------------------------------------------------------------------------
-- 3. course_settings: every signed-in user reads, two roles write
-- ---------------------------------------------------------------------------

-- Card 0b left the single permissive policy course_settings_authenticated_all
-- (FOR ALL, USING true, WITH CHECK true), which let anyone with the page change
-- the course address, timezone and retention. D10 narrows the write side and
-- leaves the read side exactly as it was.
--
-- The role check reads the signed-in person's own staff row, the same shape
-- cards 1a, 1b and 1c use. staff carries the baseline policy
-- staff_authenticated_all (USING true), so the subquery is not narrowed by RLS
-- and the policy does not recurse. A signed-in person with no matching staff
-- row gets null from current_staff_id(), which matches nothing: fail closed.
DROP POLICY IF EXISTS course_settings_authenticated_all
    ON turfsheet.course_settings;

CREATE POLICY course_settings_authenticated_select
    ON turfsheet.course_settings
    FOR SELECT TO authenticated
    USING (true);

CREATE POLICY course_settings_authenticated_insert
    ON turfsheet.course_settings
    FOR INSERT TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

CREATE POLICY course_settings_authenticated_update
    ON turfsheet.course_settings
    FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

-- authenticated holds DELETE on this table, because the baseline default grant
-- handed it every privilege on every new table. That makes this policy the only
-- thing standing between an applicator and the one course row, so it is not
-- optional.
CREATE POLICY course_settings_authenticated_delete
    ON turfsheet.course_settings
    FOR DELETE TO authenticated
    USING (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

NOTIFY pgrst, 'reload schema';
