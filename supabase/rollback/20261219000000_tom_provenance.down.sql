-- Rollback for: 20261219000000_tom_provenance.sql
-- Date: 2026-12-19
-- Removes the provenance columns, the confirmation check, the write function and
-- the private spray-sources bucket.
--
-- Lives outside supabase/migrations/ so a migration run can never pick it up.
-- Apply via the Supabase Studio SQL editor.
--
-- Refuses to run while a Tom record exists: those rows carry a confirmation and
-- a source that this rollback would destroy, and the 2-year retention rule says
-- a record is corrected, not erased. Deal with them first.

BEGIN;

DO $$
DECLARE tom_rows integer;
BEGIN
    SELECT count(*) INTO tom_rows
    FROM turfsheet.pesticide_applications
    WHERE entry_source IS NOT NULL AND entry_source LIKE 'tom\_%';
    IF tom_rows > 0 THEN
        RAISE EXCEPTION 'Refusing to roll back: % Tom record(s) carry provenance this rollback would delete. Resolve them first.', tom_rows;
    END IF;
END $$;

-- Order matters: the function names the columns, so it goes before them; the
-- check names columns too; the bucket policy is independent of the table.
DROP FUNCTION IF EXISTS turfsheet.log_tom_application(JSONB, JSONB);

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_tom_confirmation_check;

ALTER TABLE turfsheet.pesticide_applications
    DROP COLUMN IF EXISTS confirmed_via,
    DROP COLUMN IF EXISTS confirmed_at,
    DROP COLUMN IF EXISTS confirmed_by_staff_id,
    DROP COLUMN IF EXISTS source_transcript,
    DROP COLUMN IF EXISTS source_media_path,
    DROP COLUMN IF EXISTS entry_source;

DROP POLICY IF EXISTS spray_sources_authenticated_read ON storage.objects;

-- Objects left in the bucket would outlive the bucket row and stay readable to
-- the service role only. Empty the bucket first if that matters.
DELETE FROM storage.buckets WHERE id = 'spray-sources';

NOTIFY pgrst, 'reload schema';

COMMIT;
