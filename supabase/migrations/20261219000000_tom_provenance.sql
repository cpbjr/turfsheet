-- Migration: Record where a spray record came from, and who confirmed it
-- Date: 2026-12-19
-- Purpose: Old Tom writes spray records over REST with the service key. Until now
--          a record did not say that, so the log could not tell a typed entry
--          from one Tom transcribed, and nothing recorded who approved it.
--          Six nullable columns carry the provenance, one check keeps a Tom row
--          from landing without a confirm, and one function writes a Tom header
--          and its lines in a single transaction so a record lands whole or not
--          at all. That function also closes the REI bypass Tom had through
--          REST: the app refused a null REI on new lines, Tom did not.
--          One private bucket keeps the source photo or voice file.
--          Legacy rows keep entry_source NULL and read as "Before source
--          tracking." No existing row is touched.
-- Ref: IDAPA 02.03.03.101.01; Idaho Code 22-3420
-- Rollback: supabase/rollback/20261219000000_tom_provenance.down.sql
--
-- DO NOT APPLY WITH `supabase db push` -- migration history on this project is out of sync.
-- Apply via the Supabase Studio SQL editor.

BEGIN;

-- ============================================================
-- 1. Provenance columns
-- ============================================================

ALTER TABLE turfsheet.pesticide_applications
    -- How the record got in. NULL means it predates source tracking.
    ADD COLUMN IF NOT EXISTS entry_source TEXT
        CHECK (entry_source IS NULL OR entry_source IN ('form', 'tom_photo', 'tom_voice', 'tom_text')),
    -- Object path inside the private spray-sources bucket.
    ADD COLUMN IF NOT EXISTS source_media_path TEXT,
    -- Voice transcript, or the message text Tom read off a photo.
    ADD COLUMN IF NOT EXISTS source_transcript TEXT,
    -- Who said "yes", and when, and where.
    ADD COLUMN IF NOT EXISTS confirmed_by_staff_id INTEGER
        REFERENCES turfsheet.staff(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirmed_via TEXT
        CHECK (confirmed_via IS NULL OR confirmed_via IN ('telegram'));

COMMENT ON COLUMN turfsheet.pesticide_applications.entry_source IS 'How the record entered the log: form, tom_photo, tom_voice, tom_text. NULL means it predates source tracking.';
COMMENT ON COLUMN turfsheet.pesticide_applications.source_media_path IS 'Object path in the private spray-sources bucket. Read through a signed URL.';
COMMENT ON COLUMN turfsheet.pesticide_applications.source_transcript IS 'Voice-note transcript, or the text Tom read from a photo.';
COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_by_staff_id IS 'Staff member who confirmed the draft before it was saved.';
COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_at IS 'When the confirmation arrived.';
COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_via IS 'Channel the confirmation arrived on: telegram.';

-- A Tom-written record must name who confirmed it and when. Legacy rows have a
-- null entry_source, so the first branch passes for them and editing an old
-- record is unaffected. The underscore is escaped so 'tom_%' means tom_ only,
-- not any four characters starting with "tom".
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_tom_confirmation_check;
ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_tom_confirmation_check
    CHECK (
        entry_source IS NULL
        OR entry_source NOT LIKE 'tom\_%'
        OR (confirmed_by_staff_id IS NOT NULL AND confirmed_at IS NOT NULL)
    );

-- ============================================================
-- 2. The write path for Tom
-- ============================================================

-- One call writes one header and its lines. A function call is one
-- transaction, so a refusal anywhere leaves nothing behind. That matters
-- because the 2-year retention trigger makes a stray header undeletable.
--
-- Columns are read from the jsonb one at a time on purpose. A whole-row
-- populate would turn every absent key into an explicit NULL, and the id
-- default would never fire.
--
-- line_number comes from the array position, never from the payload: the order
-- Tom sends is the order on the label, and a payload cannot renumber itself.
CREATE OR REPLACE FUNCTION turfsheet.log_tom_application(
    p_header JSONB,
    p_lines  JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = turfsheet, pg_temp
AS $$
DECLARE
    v_entry_source       TEXT := p_header->>'entry_source';
    v_application_id     UUID;
    v_line               RECORD;
BEGIN
    -- 1. Provenance. A Tom record says where it came from and who said yes.
    IF v_entry_source IS NULL
       OR v_entry_source NOT IN ('tom_photo', 'tom_voice', 'tom_text') THEN
        RAISE EXCEPTION
            'entry_source must be tom_photo, tom_voice or tom_text, got %.',
            COALESCE(v_entry_source, 'nothing')
            USING ERRCODE = 'check_violation';
    END IF;

    IF (p_header->>'confirmed_by_staff_id') IS NULL THEN
        RAISE EXCEPTION
            'A Tom record needs confirmed_by_staff_id. Nothing is saved without a confirmation.'
            USING ERRCODE = 'check_violation';
    END IF;

    IF (p_header->>'confirmed_at') IS NULL THEN
        RAISE EXCEPTION
            'A Tom record needs confirmed_at. Nothing is saved without a confirmation.'
            USING ERRCODE = 'check_violation';
    END IF;

    -- The table requires these; refusing here names the field instead of
    -- surfacing a bare not-null violation.
    IF (p_header->>'application_date') IS NULL THEN
        RAISE EXCEPTION 'application_date is required.' USING ERRCODE = 'check_violation';
    END IF;

    IF COALESCE(btrim(p_header->>'area_applied'), '') = '' THEN
        RAISE EXCEPTION 'area_applied is required.' USING ERRCODE = 'check_violation';
    END IF;

    -- 2. Lines. An empty list would be a spray with no product.
    IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
        RAISE EXCEPTION 'p_lines must be a jsonb array of product lines.'
            USING ERRCODE = 'check_violation';
    END IF;

    IF jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION 'A Tom record needs at least one product line.'
            USING ERRCODE = 'check_violation';
    END IF;

    -- 3 and 4. Every line is checked before anything is written.
    -- A missing key and a JSON null both arrive here as SQL NULL. Zero is not
    -- NULL, so 0 passes as the explicit "label sets no restriction" answer.
    FOR v_line IN
        SELECT t.ordinality::INTEGER AS line_no, t.value AS body
        FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(value, ordinality)
    LOOP
        IF (v_line.body->>'rei_hours') IS NULL THEN
            RAISE EXCEPTION
                'Product line % has no REI. Ask for it or for a label photo; never save a null REI.',
                v_line.line_no
                USING ERRCODE = 'check_violation';
        END IF;

        IF COALESCE(btrim(v_line.body->>'product_name'), '') = '' THEN
            RAISE EXCEPTION
                'Product line % has no product name.',
                v_line.line_no
                USING ERRCODE = 'check_violation';
        END IF;
    END LOOP;

    -- 5. Header. Explicit columns, read one at a time from the jsonb.
    -- worker_protection_exchange defaults to false: on a course whose staff
    -- spray only their own property no exchange applies, and the column
    -- refuses null.
    INSERT INTO turfsheet.pesticide_applications (
        application_date,
        application_time,
        area_applied,
        area_size,
        method,
        operator_id,
        applicator_license,
        recommended_by,
        equipment_used,
        temperature,
        wind_speed,
        wind_direction,
        humidity,
        weather_conditions,
        worker_protection_exchange,
        worker_protection_requirements,
        wps_contact_name,
        wps_contact_date,
        wps_contact_time,
        supervisor_name,
        supervisor_license,
        notes,
        entry_source,
        source_media_path,
        source_transcript,
        confirmed_by_staff_id,
        confirmed_at,
        confirmed_via
    )
    VALUES (
        (p_header->>'application_date')::DATE,
        p_header->>'application_time',
        btrim(p_header->>'area_applied'),
        p_header->>'area_size',
        p_header->>'method',
        (p_header->>'operator_id')::INTEGER,
        p_header->>'applicator_license',
        (p_header->>'recommended_by')::INTEGER,
        p_header->>'equipment_used',
        p_header->>'temperature',
        p_header->>'wind_speed',
        p_header->>'wind_direction',
        p_header->>'humidity',
        p_header->>'weather_conditions',
        COALESCE((p_header->>'worker_protection_exchange')::BOOLEAN, false),
        p_header->>'worker_protection_requirements',
        p_header->>'wps_contact_name',
        (p_header->>'wps_contact_date')::DATE,
        p_header->>'wps_contact_time',
        p_header->>'supervisor_name',
        p_header->>'supervisor_license',
        p_header->>'notes',
        v_entry_source,
        p_header->>'source_media_path',
        p_header->>'source_transcript',
        (p_header->>'confirmed_by_staff_id')::INTEGER,
        (p_header->>'confirmed_at')::TIMESTAMPTZ,
        COALESCE(p_header->>'confirmed_via', 'telegram')
    )
    RETURNING id INTO v_application_id;

    -- 6. Lines, numbered by position.
    INSERT INTO turfsheet.pesticide_application_products (
        application_id,
        line_number,
        product_name,
        epa_registration_number,
        active_ingredient,
        manufacturer,
        epa_lot_number,
        application_rate,
        rate_unit,
        total_amount_used,
        amount_per_tank,
        rei_hours,
        target_pest,
        method
    )
    SELECT
        v_application_id,
        t.ordinality::INTEGER,
        btrim(t.value->>'product_name'),
        t.value->>'epa_registration_number',
        t.value->>'active_ingredient',
        t.value->>'manufacturer',
        t.value->>'epa_lot_number',
        btrim(t.value->>'application_rate'),
        t.value->>'rate_unit',
        t.value->>'total_amount_used',
        t.value->>'amount_per_tank',
        (t.value->>'rei_hours')::INTEGER,
        t.value->>'target_pest',
        t.value->>'method'
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(value, ordinality);

    RETURN v_application_id;
END;
$$;

COMMENT ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) IS
    'Writes one Tom header and its product lines in a single transaction, refusing a missing confirm, an empty line list, a null REI, and a blank product name. Service role only.';

-- Tom is the service role. The app never calls this; it has its own path.
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) TO service_role;

-- ============================================================
-- 3. Private bucket for the source photo or voice note
-- ============================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('spray-sources', 'spray-sources', false)
ON CONFLICT (id) DO NOTHING;

-- App logins are shared, so "authenticated can read" covers everyone today.
-- Nobody but the service role writes: there is no insert, update or delete
-- policy, and the service role bypasses RLS.
DROP POLICY IF EXISTS spray_sources_authenticated_read ON storage.objects;
CREATE POLICY spray_sources_authenticated_read
    ON storage.objects
    FOR SELECT
    TO authenticated
    USING (bucket_id = 'spray-sources');

NOTIFY pgrst, 'reload schema';

COMMIT;
