--
-- Rollback for: 20261223000000_calculator_mix_shape.sql
--
-- Puts back the three course_features constraints the migration replaced and
-- the log_tom_application body card 2a left, and drops everything else the
-- migration added.
--
-- Lives outside supabase/migrations/ so a migration run can never pick it up.
-- No BEGIN, COMMIT or ROLLBACK: the caller owns the transaction, the same rule
-- every file after the baseline follows.
--
-- What this loses: the water rate on every saved mix, the holes, surfaces,
-- acres, gallons and tank count on every record, the numeric totals on every
-- product line, every sprayer and every saved hole group. The printed text
-- columns are not touched, so a record still reads its area_applied, area_size
-- and total_amount_used. Where the loss would be silent, this file refuses
-- first and says what to decide.
--
-- Order matters: the refusals run before anything is dropped, and the restored
-- course_features constraints are added after the rows that would violate them
-- have been refused.

-- ---------------------------------------------------------------------------
-- 1. Refuse while a row carries data this rollback would drop
-- ---------------------------------------------------------------------------

DO $undo$
DECLARE
    v_count integer;
BEGIN
    -- Records that planned by holes or mixed and sprayed gallons.
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'turfsheet'
           AND table_name = 'pesticide_applications'
           AND column_name = 'gallons_mixed'
    ) THEN
        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.pesticide_applications
             WHERE holes IS NOT NULL OR surfaces IS NOT NULL OR acres IS NOT NULL
                OR gallons_mixed IS NOT NULL OR gallons_sprayed IS NOT NULL
                OR tank_count IS NOT NULL
        $sql$ INTO v_count;

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % record(s) carry holes, surfaces, acres, gallons or a tank count, which this rollback drops. Decide those records first.', v_count;
        END IF;
    END IF;

    -- Product lines with a numeric total.
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'turfsheet'
           AND table_name = 'pesticide_application_products'
           AND column_name = 'total_used'
    ) THEN
        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.pesticide_application_products
             WHERE product_id IS NOT NULL
                OR total_used IS NOT NULL
                OR total_used_unit IS NOT NULL
        $sql$ INTO v_count;

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % product line(s) carry a product id or a numeric total, which this rollback drops. total_amount_used keeps the printed text, but the numeric fact would be lost. Decide those lines first.', v_count;
        END IF;
    END IF;

    -- Mixes with a water rate.
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'turfsheet'
           AND table_name = 'spray_mix_templates'
           AND column_name = 'gallons_per_acre'
    ) THEN
        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.spray_mix_templates
             WHERE gallons_per_acre IS NOT NULL
        $sql$ INTO v_count;

        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % saved mix(es) carry gallons_per_acre, which this rollback drops. Re-enter those mixes after the rollback, or decide them first.', v_count;
        END IF;
    END IF;

    -- course_features rows the restored constraints would refuse: the new
    -- feature types, a hole number above 18, and an area-only row.
    IF to_regclass('turfsheet.course_features') IS NOT NULL THEN
        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.course_features
             WHERE feature_type IN ('approach', 'collar')
        $sql$ INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % course feature(s) use the approach or collar type, which the restored check does not allow. Decide those rows first.', v_count;
        END IF;

        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.course_features
             WHERE hole_number > 18
        $sql$ INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % course feature(s) sit on a hole above 18, which the restored check does not allow. Decide those rows first.', v_count;
        END IF;

        EXECUTE $sql$
            SELECT count(*) FROM turfsheet.course_features
             WHERE area_sq_ft IS NOT NULL
               AND geometry IS NULL
               AND (centroid_lat IS NULL OR centroid_lon IS NULL)
        $sql$ INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % course feature(s) carry acreage with no geometry and no centroid, which the restored check does not allow. Decide those rows first.', v_count;
        END IF;
    END IF;
END
$undo$;

-- ---------------------------------------------------------------------------
-- 2. course_features: back to the three constraints the baseline wrote
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_geometry_or_centroid;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_geometry_or_centroid
    CHECK (
        geometry IS NOT NULL
        OR (centroid_lat IS NOT NULL AND centroid_lon IS NOT NULL)
    );

ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_feature_type_check;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_feature_type_check
    CHECK (feature_type = ANY (ARRAY[
        'green'::text,
        'tee'::text,
        'fairway'::text,
        'bunker'::text,
        'cart_path'::text,
        'irrigation_head'::text,
        'valve'::text,
        'drain'::text,
        'building'::text,
        'water'::text,
        'problem_area'::text,
        'other'::text
    ]));

ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_hole_number_check;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_hole_number_check
    CHECK (hole_number IS NULL OR hole_number BETWEEN 1 AND 18);

COMMENT ON COLUMN turfsheet.course_features.area_sq_ft IS
    'Area in square feet. Must be derived from authoritative records or computed from geometry::geography/projection with documented conversion; do not guess.';

-- ---------------------------------------------------------------------------
-- 3. The new columns, one table at a time
-- ---------------------------------------------------------------------------

-- pesticide_application_products
ALTER TABLE turfsheet.pesticide_application_products
    DROP CONSTRAINT IF EXISTS pesticide_application_products_total_used_check;
ALTER TABLE turfsheet.pesticide_application_products
    DROP CONSTRAINT IF EXISTS pesticide_application_products_product_id_fkey;
ALTER TABLE turfsheet.pesticide_application_products
    DROP COLUMN IF EXISTS total_used_unit,
    DROP COLUMN IF EXISTS total_used,
    DROP COLUMN IF EXISTS product_id;

-- pesticide_applications
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_tank_count_check;
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_gallons_sprayed_check;
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_gallons_mixed_check;
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_acres_check;
ALTER TABLE turfsheet.pesticide_applications
    DROP COLUMN IF EXISTS tank_count,
    DROP COLUMN IF EXISTS gallons_sprayed,
    DROP COLUMN IF EXISTS gallons_mixed,
    DROP COLUMN IF EXISTS acres,
    DROP COLUMN IF EXISTS surfaces,
    DROP COLUMN IF EXISTS holes;

-- spray_mix_templates
ALTER TABLE turfsheet.spray_mix_templates
    DROP CONSTRAINT IF EXISTS spray_mix_templates_gallons_per_acre_check;
ALTER TABLE turfsheet.spray_mix_templates
    DROP COLUMN IF EXISTS gallons_per_acre;

COMMENT ON COLUMN turfsheet.spray_mix_templates.tank_size_gal IS NULL;
COMMENT ON COLUMN turfsheet.spray_mix_templates.products IS NULL;

-- course_settings
ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_water_rate_gal_per_acre_check;
ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_hole_count_check;
ALTER TABLE turfsheet.course_settings
    DROP COLUMN IF EXISTS water_rate_gal_per_acre,
    DROP COLUMN IF EXISTS hole_count;

-- ---------------------------------------------------------------------------
-- 4. The two new tables, and the triggers that came with them
-- ---------------------------------------------------------------------------

DROP TABLE IF EXISTS turfsheet.hole_groups;
DROP TABLE IF EXISTS turfsheet.sprayers;

-- ---------------------------------------------------------------------------
-- 5. log_tom_application: back to the body card 2a left
-- ---------------------------------------------------------------------------

-- Restated exactly as 20261222000000_spray_plans.sql wrote it, so the function
-- this rollback leaves behind is the one that file's own rollback expects.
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
    -- 1. Provenance. A record says where it came from and who said yes.
    -- 'form' and 'email' are the close path's answers, added in card 2a; the
    -- three tom_ values are Tom's own.
    IF v_entry_source IS NULL
       OR v_entry_source NOT IN ('form', 'email',
                                 'tom_photo', 'tom_voice', 'tom_text') THEN
        RAISE EXCEPTION
            'entry_source must be form, email, tom_photo, tom_voice or tom_text, got %.',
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
    'Writes one spray header and its product lines in a single transaction, refusing a missing confirm, an empty line list, a null REI, and a blank product name. Sources: form, email, tom_photo, tom_voice, tom_text. Service role only.';

NOTIFY pgrst, 'reload schema';
