--
-- Rollback for: 20261222000000_spray_plans.sql
--
-- Removes the plan table and its two functions, takes ppe_text away, and puts
-- back the three objects card 2a amended: the entry_source check, the
-- confirmed_via check and log_tom_application.
--
-- Lives outside supabase/migrations/ so a migration run can never pick it up.
-- No BEGIN, COMMIT or ROLLBACK: the caller owns the transaction, the same rule
-- every file after the baseline follows.
--
-- Order matters. The function names the table, so it goes before it. The two
-- checks and the function are restored last, after the rows that would violate
-- them are gone or refused.
--
-- What this loses: every plan row, planned, applied or void. The records the
-- applied plans point at are not touched, because the foreign key runs from the
-- plan to the record, not the other way. A planned spray that nobody has done
-- yet is lost with the table; that is the rollback, not a side effect.

-- ---------------------------------------------------------------------------
-- 1. Refuse while a record carries a source this rollback would take away
-- ---------------------------------------------------------------------------

-- The restored entry_source check has no 'email' in it. An email record would
-- make the ADD CONSTRAINT fail halfway through, so it is refused here first,
-- with a message that says what to do.
DO $undo$
DECLARE
    v_email_records integer;
BEGIN
    IF to_regclass('turfsheet.pesticide_applications') IS NOT NULL THEN
        SELECT count(*) INTO v_email_records
          FROM turfsheet.pesticide_applications
         WHERE entry_source = 'email';

        IF v_email_records > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % record(s) carry entry_source email, which the restored check does not allow. Decide those records first.', v_email_records;
        END IF;
    END IF;
END
$undo$;

-- ---------------------------------------------------------------------------
-- 2. The close function, then the table it locks
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid);

-- Dropping the table drops its trigger with it.
DROP TABLE IF EXISTS turfsheet.spray_plans;

DROP FUNCTION IF EXISTS turfsheet.spray_plan_license_check();
DROP FUNCTION IF EXISTS turfsheet.check_spray_plan_license(integer, date, integer);

-- ---------------------------------------------------------------------------
-- 3. ppe_text
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.chemical_products
    DROP COLUMN IF EXISTS ppe_text;

-- ---------------------------------------------------------------------------
-- 4. entry_source: back to the four values card 0a left
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_entry_source_check;

ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_entry_source_check
    CHECK (
        entry_source IS NULL
        OR entry_source = ANY (ARRAY['form'::text,
                                     'tom_photo'::text,
                                     'tom_voice'::text,
                                     'tom_text'::text])
    );

COMMENT ON COLUMN turfsheet.pesticide_applications.entry_source IS 'How the record entered the log: form, tom_photo, tom_voice, tom_text. NULL means it predates source tracking.';

-- ---------------------------------------------------------------------------
-- 5. confirmed_via: back to telegram only
-- ---------------------------------------------------------------------------

-- Rows written by a close carry 'form' or 'email' here. They point at plans
-- this rollback has just dropped, so the records stay and so does their
-- channel; the constraint cannot be restored while they exist. Say so instead
-- of failing on a bare check violation.
DO $undo$
DECLARE
    v_close_channels integer;
BEGIN
    SELECT count(*) INTO v_close_channels
      FROM turfsheet.pesticide_applications
     WHERE confirmed_via IN ('form', 'email');

    IF v_close_channels > 0 THEN
        RAISE EXCEPTION 'Refusing to roll back: % record(s) were confirmed on a form or by email, and the restored check allows telegram only. Decide those records first.', v_close_channels;
    END IF;
END
$undo$;

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_confirmed_via_check;

ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_confirmed_via_check
    CHECK (confirmed_via IS NULL OR confirmed_via = 'telegram');

COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_via IS 'Channel the confirmation arrived on: telegram.';

-- ---------------------------------------------------------------------------
-- 6. log_tom_application: back to the Tom sources only
-- ---------------------------------------------------------------------------

-- Restated exactly as 20261219000000_tom_provenance.sql wrote it, so the
-- function this rollback leaves behind is the one that file's own rollback
-- expects to drop.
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

NOTIFY pgrst, 'reload schema';
