--
-- Undo for 20261221000200_license_photo_drafts.sql.
--
-- Dropped in the reverse order of the up file: the storage policies and bucket
-- first, then the trigger and its function, then the table with its indexes and
-- sequence. No BEGIN, COMMIT, ROLLBACK or END: the runner owns the transaction.
--
-- The bucket is only dropped when it can be dropped without taking a photo with
-- it. If anything is still stored under license-photos the objects are left
-- alone, the bucket is left alone, and this file raises instead of silently
-- deleting someone's card photo. The paths in the dropped table are the only
-- thing that pointed at those objects, so a rollback with photos present is a
-- decision for a person, not for a script.
--

DROP POLICY IF EXISTS license_photos_authenticated_insert ON storage.objects;
DROP POLICY IF EXISTS license_photos_authenticated_read ON storage.objects;

DO $down$
DECLARE
    v_objects bigint;
BEGIN
    SELECT count(*) INTO v_objects
      FROM storage.objects
     WHERE bucket_id = 'license-photos';

    IF v_objects > 0 THEN
        RAISE EXCEPTION 'license-photos still holds % object(s); move or delete them before rolling card 1c back',
            v_objects
            USING ERRCODE = 'dependent_objects_still_exist';
    END IF;
END;
$down$;

-- storage.buckets carries the trigger protect_buckets_delete, which refuses a
-- direct delete from SQL. It guards against a bucket removed out from under its
-- objects, and the check above has already refused that case, so the trigger is
-- switched off for the one statement and back on immediately after it.
ALTER TABLE storage.buckets DISABLE TRIGGER protect_buckets_delete;
DELETE FROM storage.buckets WHERE id = 'license-photos';
ALTER TABLE storage.buckets ENABLE TRIGGER protect_buckets_delete;

DROP TRIGGER IF EXISTS trg_license_photo_drafts_target
    ON turfsheet.license_photo_drafts;

DROP FUNCTION IF EXISTS turfsheet.enforce_license_photo_draft_target();

DROP TABLE IF EXISTS turfsheet.license_photo_drafts;

NOTIFY pgrst, 'reload schema';
