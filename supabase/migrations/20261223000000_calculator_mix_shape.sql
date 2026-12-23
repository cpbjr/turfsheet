-- Migration: The shape the mix calculator writes
-- Date: 2026-12-23
-- Purpose: A recipe is written per tank, and a plan scales it to the loads
--          actually mixed and the gallons actually sprayed. Records now carry
--          the holes, surfaces, acres, gallons and tank count they covered, and
--          each product line carries the numeric total it used. The calculator
--          plans by holes, so hole acreage lives in course_features and saved
--          hole groups get their own table. Sprayers become course data, not
--          constants in the code.
-- Rollback: supabase/rollback/20261223000000_calculator_mix_shape.down.sql
--
-- Additive only. Nothing is dropped, renamed or repurposed. Every existing
-- column, table and function keeps working, so the live app is unaffected until
-- BanBury moves separately.
--
-- Runner owns the transaction: no BEGIN or COMMIT here.

-- ============================================================
-- 1. spray_mix_templates: gallons of carrier per acre
-- ============================================================

-- tank_size_gal is the recipe's tank. carrier_rate and area_sqft stay exactly
-- as they are, untouched: no area belongs to a mix.
ALTER TABLE turfsheet.spray_mix_templates
    ADD COLUMN IF NOT EXISTS gallons_per_acre NUMERIC(8,2);

ALTER TABLE turfsheet.spray_mix_templates
    DROP CONSTRAINT IF EXISTS spray_mix_templates_gallons_per_acre_check;

ALTER TABLE turfsheet.spray_mix_templates
    ADD CONSTRAINT spray_mix_templates_gallons_per_acre_check
    CHECK (gallons_per_acre IS NULL OR gallons_per_acre > 0);

COMMENT ON COLUMN turfsheet.spray_mix_templates.tank_size_gal IS
    'Gallons the recipe''s product amounts are written for. A dry mix has 0.';
COMMENT ON COLUMN turfsheet.spray_mix_templates.gallons_per_acre IS
    'Gallons of carrier per acre for this mix. Replaces the ambiguous carrier_rate read: this is water per acre, never gallons per 1,000 sq ft. Null on an old row means the mix has no water rate yet.';

-- The products JSONB gains a shape. Per product:
--   {"productId": 12, "amount": 100, "unit": "lbs", "basis": "per_tank"}
-- unit:  lbs, oz, gal, qt, pt, fl oz
-- basis: per_tank, per_acre, per_1000sqft
-- Old rows may still hold {"productId", "rate", "rateUnit"}. The calculator
-- refuses any entry it cannot read with a visible error. It never reads one as
-- zero, because zero prints a mix sheet that silently leaves a product out.
COMMENT ON COLUMN turfsheet.spray_mix_templates.products IS
    'Product rows: productId (int), amount (number), unit (lbs, oz, gal, qt, pt, fl oz), basis (per_tank, per_acre, per_1000sqft). Older rows may hold {productId, rate, rateUnit}; the app refuses those with a visible error rather than reading zero.';

-- ============================================================
-- 2. course_settings: course data the screens default from
-- ============================================================

ALTER TABLE turfsheet.course_settings
    ADD COLUMN IF NOT EXISTS hole_count INTEGER NOT NULL DEFAULT 18,
    ADD COLUMN IF NOT EXISTS water_rate_gal_per_acre NUMERIC(6,2) NOT NULL DEFAULT 40;

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_hole_count_check;
ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_hole_count_check
    CHECK (hole_count IN (9, 18, 27));

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_water_rate_gal_per_acre_check;
ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_water_rate_gal_per_acre_check
    CHECK (water_rate_gal_per_acre > 0);

COMMENT ON COLUMN turfsheet.course_settings.hole_count IS
    'How many holes the course plays: 9, 18 or 27. Course data. The calculator builds its hole buttons from this and the user can still plan any set of holes.';
COMMENT ON COLUMN turfsheet.course_settings.water_rate_gal_per_acre IS
    'The course''s usual gallons of carrier per acre. Course data. Fills the calculator''s water rate, and the user can override it for one mix.';

-- ============================================================
-- 3. sprayers: course data, not constants in code
-- ============================================================

CREATE TABLE IF NOT EXISTS turfsheet.sprayers (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    tank_gallons NUMERIC(8,2) NOT NULL CHECK (tank_gallons > 0),
    gallons_per_acre NUMERIC(6,2) CHECK (gallons_per_acre IS NULL OR gallons_per_acre > 0),
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE turfsheet.sprayers IS
    'The course''s sprayers. Course data: tank size and water rate come from here, never from a constant in the app.';
COMMENT ON COLUMN turfsheet.sprayers.tank_gallons IS
    'Tank size in gallons. A load is this many gallons unless the user types another size for one mix.';
COMMENT ON COLUMN turfsheet.sprayers.gallons_per_acre IS
    'This sprayer''s usual gallons of carrier per acre. Null means it has none yet and the course default fills the screen.';

ALTER TABLE turfsheet.sprayers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read sprayers" ON turfsheet.sprayers;
DROP POLICY IF EXISTS "Write sprayers authenticated" ON turfsheet.sprayers;

CREATE POLICY "Read sprayers" ON turfsheet.sprayers
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Write sprayers authenticated" ON turfsheet.sprayers
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT ON turfsheet.sprayers TO anon, authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON turfsheet.sprayers TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE turfsheet.sprayers_id_seq TO authenticated, service_role;

DROP TRIGGER IF EXISTS set_sprayers_updated_at ON turfsheet.sprayers;
CREATE TRIGGER set_sprayers_updated_at
  BEFORE UPDATE ON turfsheet.sprayers
  FOR EACH ROW
  EXECUTE FUNCTION turfsheet.update_updated_at_column();

-- ============================================================
-- 4. hole_groups: any set of holes, saved and reused
-- ============================================================

CREATE TABLE IF NOT EXISTS turfsheet.hole_groups (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    holes INTEGER[] NOT NULL DEFAULT '{}',
    surfaces TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE turfsheet.hole_groups IS
    'Saved sets of holes and surfaces for the calculator. Any set: a group is not limited to a nine or to a fixed split.';
COMMENT ON COLUMN turfsheet.hole_groups.holes IS
    'Hole numbers in the group. Applying a group fills the selection; the user can still add or remove single holes for that day.';
COMMENT ON COLUMN turfsheet.hole_groups.surfaces IS
    'Surface names in the group: fairway, approach, tee, green, collar.';

ALTER TABLE turfsheet.hole_groups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read hole_groups" ON turfsheet.hole_groups;
DROP POLICY IF EXISTS "Write hole_groups authenticated" ON turfsheet.hole_groups;

CREATE POLICY "Read hole_groups" ON turfsheet.hole_groups
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Write hole_groups authenticated" ON turfsheet.hole_groups
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT ON turfsheet.hole_groups TO anon, authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON turfsheet.hole_groups TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE turfsheet.hole_groups_id_seq TO authenticated, service_role;

DROP TRIGGER IF EXISTS set_hole_groups_updated_at ON turfsheet.hole_groups;
CREATE TRIGGER set_hole_groups_updated_at
  BEFORE UPDATE ON turfsheet.hole_groups
  FOR EACH ROW
  EXECUTE FUNCTION turfsheet.update_updated_at_column();

-- ============================================================
-- 5. course_features: the acreage store
-- ============================================================

-- course_features is empty today and is where hole acreage lives. Three
-- additive constraint changes, each done as DROP IF EXISTS + ADD so a re-run
-- is safe. Nothing else about the table changes: the geometry type check, the
-- indexes, the policies and maintenance_issues are untouched.

-- 5a. An area-only row is allowed. Acreage typed per hole and surface has no
-- geometry and no centroid, and it must still save.
ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_geometry_or_centroid;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_geometry_or_centroid
    CHECK (
        area_sq_ft IS NOT NULL
        OR geometry IS NOT NULL
        OR (centroid_lat IS NOT NULL AND centroid_lon IS NOT NULL)
    );

-- 5b. The five plan surfaces map to feature_type fairway, approach, tee,
-- green, collar. approach and collar are new.
ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_feature_type_check;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_feature_type_check
    CHECK (feature_type = ANY (ARRAY[
        'green'::text,
        'tee'::text,
        'fairway'::text,
        'approach'::text,
        'collar'::text,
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

-- 5c. A 27 hole course numbers its holes to 27.
ALTER TABLE turfsheet.course_features
    DROP CONSTRAINT IF EXISTS course_features_hole_number_check;

ALTER TABLE turfsheet.course_features
    ADD CONSTRAINT course_features_hole_number_check
    CHECK (hole_number IS NULL OR hole_number BETWEEN 1 AND 27);

COMMENT ON COLUMN turfsheet.course_features.area_sq_ft IS
    'Acreage x 43,560. Typed by hand per hole and surface in the calculator''s acreage editor, or derived from geometry the way the original comment requires. A row with acreage needs no geometry.';

-- ============================================================
-- 6. pesticide_applications: what the mix covered and how much went out
-- ============================================================

ALTER TABLE turfsheet.pesticide_applications
    ADD COLUMN IF NOT EXISTS holes INTEGER[],
    ADD COLUMN IF NOT EXISTS surfaces TEXT[],
    ADD COLUMN IF NOT EXISTS acres NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS gallons_mixed NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS gallons_sprayed NUMERIC(10,2),
    ADD COLUMN IF NOT EXISTS tank_count NUMERIC(10,2);

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_acres_check;
ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_acres_check
    CHECK (acres IS NULL OR acres >= 0);

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_gallons_mixed_check;
ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_gallons_mixed_check
    CHECK (gallons_mixed IS NULL OR gallons_mixed >= 0);

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_gallons_sprayed_check;
ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_gallons_sprayed_check
    CHECK (gallons_sprayed IS NULL OR gallons_sprayed >= 0);

ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_tank_count_check;
ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_tank_count_check
    CHECK (tank_count IS NULL OR tank_count >= 0);

COMMENT ON COLUMN turfsheet.pesticide_applications.holes IS
    'The hole numbers this record covered. Null on a record written before the calculator existed.';
COMMENT ON COLUMN turfsheet.pesticide_applications.surfaces IS
    'The surfaces this record covered: fairway, approach, tee, green, collar.';
COMMENT ON COLUMN turfsheet.pesticide_applications.acres IS
    'Acres treated, from the gallons actually sprayed at the mix''s water rate. area_applied and area_size still carry the printed text.';
COMMENT ON COLUMN turfsheet.pesticide_applications.gallons_mixed IS
    'Gallons of mix made up. Separate from gallons_sprayed because a 300 gal tank often leaves mix over.';
COMMENT ON COLUMN turfsheet.pesticide_applications.gallons_sprayed IS
    'Gallons actually put out. This is what the product totals were scaled by.';
COMMENT ON COLUMN turfsheet.pesticide_applications.tank_count IS
    'Tanks mixed, decimals allowed (1.5 tanks of 300 gal is 450 gal).';
-- Leftover is gallons_mixed - gallons_sprayed. It is computed and shown, never
-- stored: a stored difference can drift from the two facts it came from.

-- ============================================================
-- 7. pesticide_application_products: the numeric total used
-- ============================================================

ALTER TABLE turfsheet.pesticide_application_products
    ADD COLUMN IF NOT EXISTS product_id INTEGER,
    ADD COLUMN IF NOT EXISTS total_used NUMERIC(12,3),
    ADD COLUMN IF NOT EXISTS total_used_unit TEXT;

ALTER TABLE turfsheet.pesticide_application_products
    DROP CONSTRAINT IF EXISTS pesticide_application_products_product_id_fkey;
ALTER TABLE turfsheet.pesticide_application_products
    ADD CONSTRAINT pesticide_application_products_product_id_fkey
    FOREIGN KEY (product_id)
    REFERENCES turfsheet.chemical_products(id)
    ON DELETE SET NULL;

ALTER TABLE turfsheet.pesticide_application_products
    DROP CONSTRAINT IF EXISTS pesticide_application_products_total_used_check;
ALTER TABLE turfsheet.pesticide_application_products
    ADD CONSTRAINT pesticide_application_products_total_used_check
    CHECK (total_used IS NULL OR total_used >= 0);

COMMENT ON COLUMN turfsheet.pesticide_application_products.product_id IS
    'The library product this line came from. Null for a line typed by hand or one whose product was removed from the library.';
COMMENT ON COLUMN turfsheet.pesticide_application_products.total_used IS
    'Units of product actually used, scaled by the gallons sprayed. Null on a line written before the calculator existed.';
COMMENT ON COLUMN turfsheet.pesticide_application_products.total_used_unit IS
    'Unit for total_used: lbs, oz, gal, qt, pt, fl oz.';
COMMENT ON COLUMN turfsheet.pesticide_application_products.total_amount_used IS
    'The printed text, for example 36.67 lbs. The log reads this; total_used is the same fact as a number.';

-- ============================================================
-- 8. log_tom_application: the new optional keys
-- ============================================================

-- Body copied from 20261222000000_spray_plans.sql, which is the latest. Every
-- existing check and refusal is unchanged: entry_source, the confirm,
-- confirmed_at, the date, the area, a non-empty line list, the REI and the
-- product name.
--
-- What is new: six optional header keys (holes, surfaces, acres, gallons_mixed,
-- gallons_sprayed, tank_count) and three optional line keys (product_id,
-- total_used, total_used_unit). An absent key stores NULL, so a payload with
-- only the old keys still saves exactly as it did.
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
    --
    -- holes and surfaces are only read when the key is a JSON array. A key that
    -- is absent, null or some other type stores NULL, which is what an
    -- old-shape payload means.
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
        confirmed_via,
        holes,
        surfaces,
        acres,
        gallons_mixed,
        gallons_sprayed,
        tank_count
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
        COALESCE(p_header->>'confirmed_via', 'telegram'),
        CASE
            WHEN jsonb_typeof(p_header->'holes') = 'array'
                THEN ARRAY(SELECT jsonb_array_elements_text(p_header->'holes'))::INTEGER[]
            ELSE NULL
        END,
        CASE
            WHEN jsonb_typeof(p_header->'surfaces') = 'array'
                THEN ARRAY(SELECT jsonb_array_elements_text(p_header->'surfaces'))::TEXT[]
            ELSE NULL
        END,
        (p_header->>'acres')::NUMERIC,
        (p_header->>'gallons_mixed')::NUMERIC,
        (p_header->>'gallons_sprayed')::NUMERIC,
        (p_header->>'tank_count')::NUMERIC
    )
    RETURNING id INTO v_application_id;

    -- 6. Lines, numbered by position. The three new keys are optional: an
    -- absent one is NULL, which every old payload gets.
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
        method,
        product_id,
        total_used,
        total_used_unit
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
        t.value->>'method',
        (t.value->>'product_id')::INTEGER,
        (t.value->>'total_used')::NUMERIC,
        t.value->>'total_used_unit'
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(value, ordinality);

    RETURN v_application_id;
END;
$$;

COMMENT ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) IS
    'Writes one spray header and its product lines in a single transaction, refusing a missing confirm, an empty line list, a null REI, and a blank product name. Sources: form, email, tom_photo, tom_voice, tom_text. Optional header keys holes, surfaces, acres, gallons_mixed, gallons_sprayed, tank_count and optional line keys product_id, total_used, total_used_unit store NULL when absent, so an old-shape payload still saves. Service role only.';

-- The grants were set when the function was created: service_role only. Kept
-- explicit here so this file states the security shape it leaves behind.
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.log_tom_application(JSONB, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';
