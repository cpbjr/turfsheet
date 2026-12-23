-- Card 2d: the D6 Tom/email photo intake door.
-- Depends on card 2c (turfsheet.email_intake lands sender-authenticated mail)
-- and on Phase 1's turfsheet.license_photo_drafts (draft + Confirm in the app).
--
-- turfsheet.receive_license_photo() writes a license photo draft as service_role
-- (the intake door runs with no signed-in person). The Staff page then offers
-- Confirm, which copies photo_path onto the license, credit or training row.
-- kind = card | certificate | training_sheet, matching the draft table checks;
-- license_id is required for card and certificate, null for training_sheet.
-- The draft is an intake record: nobody updates or deletes one.

CREATE FUNCTION turfsheet.receive_license_photo(
    p_staff_id integer,
    p_license_id integer,
    p_kind text,
    p_photo_path text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = turfsheet, pg_temp
AS $fn$
DECLARE
    v_draft_id integer;
BEGIN
    INSERT INTO turfsheet.license_photo_drafts (staff_id, license_id, kind, photo_path)
    VALUES (p_staff_id, p_license_id, p_kind, p_photo_path)
    RETURNING id INTO v_draft_id;
    RETURN v_draft_id;
END
$fn$;

COMMENT ON FUNCTION turfsheet.receive_license_photo(integer, integer, text, text)
IS 'Intake door for license card, certificate and training sheet photos arriving by email on a course Tom. Writes a license_photo_draft as service_role (no signed-in person); the Staff page offers Confirm. kind card/certificate/training_sheet; license_id required for card and certificate, null for training_sheet. Returns the new draft id.';

REVOKE ALL ON FUNCTION turfsheet.receive_license_photo(integer, integer, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.receive_license_photo(integer, integer, text, text) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.receive_license_photo(integer, integer, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.receive_license_photo(integer, integer, text, text) TO service_role;

SELECT 'card 2d photo intake function installed' AS note;
