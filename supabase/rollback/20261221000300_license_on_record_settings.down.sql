--
-- Undo for 20261221000300_license_on_record_settings.sql.
--
-- Dropped in the reverse order of the up file: the course_settings write
-- policies first and card 0b's permissive policy put back exactly as it was,
-- then the record trigger and its function, then the check constraint and the
-- two columns. No BEGIN, COMMIT, ROLLBACK or END: the runner owns the
-- transaction.
--
-- course_settings returns to card 0b's shape on purpose. A rollback that left
-- the write restriction in place would be a rollback that does not restore what
-- the next card, and the Phase 0 approval, expect to find.
--
-- Dropping the two columns drops the copied license numbers with them. They
-- are re-derivable: every record still names its operator and its spray date,
-- and re-applying the up file copies the license again for any record that is
-- saved afterwards.
--

-- course_settings: back to card 0b.
DROP POLICY IF EXISTS course_settings_authenticated_delete
    ON turfsheet.course_settings;
DROP POLICY IF EXISTS course_settings_authenticated_update
    ON turfsheet.course_settings;
DROP POLICY IF EXISTS course_settings_authenticated_insert
    ON turfsheet.course_settings;
DROP POLICY IF EXISTS course_settings_authenticated_select
    ON turfsheet.course_settings;

-- Card 0b's policy, copied from
-- supabase/migrations/20260812100200_course_settings_rls.sql: any signed-in
-- user reads and writes the one course row.
CREATE POLICY course_settings_authenticated_all
    ON turfsheet.course_settings
    FOR ALL
    TO authenticated
    USING (true)
    WITH CHECK (true);

-- The record: trigger, function, constraint, columns.
DROP TRIGGER IF EXISTS trg_pesticide_applications_license_on_record
    ON turfsheet.pesticide_applications;

DROP FUNCTION IF EXISTS turfsheet.copy_license_on_record();

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_license_status_on_record_check;

ALTER TABLE turfsheet.pesticide_applications
    DROP COLUMN IF EXISTS license_status_on_record,
    DROP COLUMN IF EXISTS license_number_on_record;

NOTIFY pgrst, 'reload schema';
