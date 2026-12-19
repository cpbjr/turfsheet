--
-- TurfSheet baseline schema, version 20261220000000
--
-- This file is the shape of the live turfsheet schema on 2026-12-19, copied
-- from a pg_dump --schema-only --schema=turfsheet --no-owner (3,233 lines) and
-- edited in four ways:
--   1. the pg_dump \restrict and \unrestrict guard lines are removed
--   2. the one-off backup table turfsheet.pesticide_applications_pre_split_20260810
--      and its comment, row-security switch and grant are removed
--   3. CREATE SCHEMA is idempotent and the vector/postgis extensions are
--      created in the schemas the live database uses
--   4. the three storage bucket rows and the eleven storage.objects policies
--      are appended, marked as outside the turfsheet schema
--
-- It is safe to run once on an empty Supabase database. The only row data is
-- the three storage.buckets rows. The wpa schema is not part of this file.
-- The 77 legacy files in supabase/migrations/ stay as history and are not
-- applied to a demo build; see courses/baseline/RECONCILE.md.
--
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.4
-- Dumped by pg_dump version 17.12 (Debian 17.12-1.pgdg13+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: turfsheet; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS turfsheet;


--

-- >>> wpa-baseline:outside-turfsheet-schema
-- Extensions the turfsheet schema depends on. The live database keeps pgvector
-- inside the turfsheet schema and postgis inside extensions, so this restates
-- that placement and lets the baseline build the same shape on an empty
-- database. gen_random_uuid() is built into PostgreSQL 13 and later, so the
-- dump needs no pgcrypto.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA turfsheet;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
-- <<< wpa-baseline:outside-turfsheet-schema

-- Name: staff_role; Type: TYPE; Schema: turfsheet; Owner: -
--

CREATE TYPE turfsheet.staff_role AS ENUM (
    'Superintendant',
    'Assistant Superintendant',
    'Mechanic',
    'Senior Staff Member',
    'Staff Member',
    'Temporary Staff Member'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: banbury_pin_sets; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.banbury_pin_sets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    play_date date NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    start_hole integer DEFAULT 1 NOT NULL,
    pins jsonb DEFAULT '{}'::jsonb NOT NULL,
    avoid jsonb DEFAULT '{"holes": {}, "course": []}'::jsonb NOT NULL,
    public_token text,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT banbury_pin_sets_start_hole_check CHECK (((start_hole >= 1) AND (start_hole <= 18))),
    CONSTRAINT banbury_pin_sets_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'active'::text, 'archived'::text])))
);


--
-- Name: TABLE banbury_pin_sets; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.banbury_pin_sets IS 'Daily hole-location (pin) sheets for the Banbury course map.';


--
-- Name: banbury_pin_set_by_token(text); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.banbury_pin_set_by_token(p_token text) RETURNS SETOF turfsheet.banbury_pin_sets
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'turfsheet', 'public'
    AS $$
    SELECT *
    FROM turfsheet.banbury_pin_sets
    WHERE public_token IS NOT NULL
      AND length(p_token) >= 16
      AND public_token = p_token
    LIMIT 1;
$$;


--
-- Name: FUNCTION banbury_pin_set_by_token(p_token text); Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON FUNCTION turfsheet.banbury_pin_set_by_token(p_token text) IS 'Returns a single pin set matching a public share token, for clubhouse handout links.';


--
-- Name: enforce_pesticide_retention(); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.enforce_pesticide_retention() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.application_date > (CURRENT_DATE - INTERVAL '2 years') THEN
        RAISE EXCEPTION
            'Cannot delete a pesticide record dated %. Idaho requires these records be kept 2 years (IDAPA 02.03.03.101.01). Correct the record instead of deleting it.',
            OLD.application_date
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
END;
$$;


--
-- Name: log_pesticide_audit(); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.log_pesticide_audit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'turfsheet', 'pg_temp'
    AS $$
BEGIN
    INSERT INTO turfsheet.pesticide_application_audit (
        table_name, record_id, action, changed_by, old_data, new_data
    )
    VALUES (
        TG_TABLE_NAME,
        CASE TG_OP WHEN 'DELETE' THEN OLD.id ELSE NEW.id END,
        TG_OP,
        current_setting('request.jwt.claim.email', true),
        to_jsonb(OLD),
        CASE TG_OP WHEN 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
    );
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


--
-- Name: log_tom_application(jsonb, jsonb); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.log_tom_application(p_header jsonb, p_lines jsonb) RETURNS uuid
    LANGUAGE plpgsql
    SET search_path TO 'turfsheet', 'pg_temp'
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


--
-- Name: FUNCTION log_tom_application(p_header jsonb, p_lines jsonb); Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON FUNCTION turfsheet.log_tom_application(p_header jsonb, p_lines jsonb) IS 'Writes one Tom header and its product lines in a single transaction, refusing a missing confirm, an empty line list, a null REI, and a blank product name. Service role only.';


--
-- Name: match_memory_chunks(turfsheet.vector, integer, double precision, text, text, text, text); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.match_memory_chunks(query_embedding turfsheet.vector, match_count integer DEFAULT 10, match_threshold double precision DEFAULT 0.3, filter_tenant text DEFAULT 'banbury'::text, filter_category text DEFAULT NULL::text, filter_file_type text DEFAULT NULL::text, caller_role text DEFAULT 'crew'::text) RETURNS TABLE(id text, content text, title text, file_type text, category text, file_date text, similarity double precision)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'turfsheet', 'extensions'
    AS $$
BEGIN
    PERFORM set_config('app.caller_role', caller_role, true);
    RETURN QUERY
    SELECT
        mc.id,
        mc.content,
        mc.title,
        mc.file_type,
        mc.category,
        mc.file_date,
        1 - (mc.embedding <=> query_embedding) AS similarity
    FROM turfsheet.memory_chunks mc
    WHERE mc.tenant_id = filter_tenant
      AND (filter_category IS NULL OR mc.category = filter_category)
      AND (filter_file_type IS NULL OR mc.file_type = filter_file_type)
      AND (
          mc.access_level = 'all'
          OR caller_role IN ('Superintendant', 'Assistant Superintendant', 'admin')
      )
      AND 1 - (mc.embedding <=> query_embedding) > match_threshold
    ORDER BY mc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;


--
-- Name: set_course_features_updated_at(); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.set_course_features_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: turfsheet; Owner: -
--

CREATE FUNCTION turfsheet.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: calendar_events; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.calendar_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    description text,
    event_date date NOT NULL,
    end_date date,
    event_type text NOT NULL,
    all_day boolean DEFAULT true NOT NULL,
    start_time time without time zone,
    end_time time without time zone,
    color text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT calendar_events_event_type_check CHECK ((event_type = ANY (ARRAY['tournament'::text, 'championship'::text, 'event'::text, 'maintenance'::text, 'holiday'::text, 'other'::text])))
);


--
-- Name: chemical_products; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.chemical_products (
    id integer NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    manufacturer text,
    epa_registration text,
    active_ingredient text,
    concentration_pct numeric(6,3),
    analysis text,
    rei_hours integer DEFAULT 0,
    default_rate numeric(10,4),
    rate_unit text DEFAULT 'oz/1000sqft'::text,
    carrier_volume_gal numeric(8,2) DEFAULT 2.0,
    signal_word text,
    warnings text,
    max_wind_mph integer,
    min_temp_f integer,
    max_temp_f integer,
    rain_delay_hours integer,
    notes text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chemical_products_signal_word_check CHECK (((signal_word IS NULL) OR (signal_word = ANY (ARRAY['CAUTION'::text, 'WARNING'::text, 'DANGER'::text])))),
    CONSTRAINT chemical_products_type_check CHECK ((type = ANY (ARRAY['FERTILIZER'::text, 'HERBICIDE'::text, 'FUNGICIDE'::text, 'INSECTICIDE'::text, 'PGR'::text, 'ALGAECIDE'::text, 'IRON_SUPPLEMENT'::text, 'SURFACTANT'::text, 'OTHER'::text])))
);


--
-- Name: chemical_products_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.chemical_products_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: chemical_products_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.chemical_products_id_seq OWNED BY turfsheet.chemical_products.id;


--
-- Name: course_features; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.course_features (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    feature_type text NOT NULL,
    hole_number integer,
    geometry extensions.geometry(Geometry,4326),
    centroid_lat numeric(10,7),
    centroid_lon numeric(10,7),
    area_sq_ft numeric(12,2),
    length_ft numeric(12,2),
    source text DEFAULT 'manual'::text NOT NULL,
    confidence text DEFAULT 'medium'::text NOT NULL,
    notes text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT course_features_area_sq_ft_check CHECK (((area_sq_ft IS NULL) OR (area_sq_ft >= (0)::numeric))),
    CONSTRAINT course_features_centroid_lat_check CHECK (((centroid_lat IS NULL) OR ((centroid_lat >= ('-90'::integer)::numeric) AND (centroid_lat <= (90)::numeric)))),
    CONSTRAINT course_features_centroid_lon_check CHECK (((centroid_lon IS NULL) OR ((centroid_lon >= ('-180'::integer)::numeric) AND (centroid_lon <= (180)::numeric)))),
    CONSTRAINT course_features_confidence_check CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
    CONSTRAINT course_features_feature_type_check CHECK ((feature_type = ANY (ARRAY['green'::text, 'tee'::text, 'fairway'::text, 'bunker'::text, 'cart_path'::text, 'irrigation_head'::text, 'valve'::text, 'drain'::text, 'building'::text, 'water'::text, 'problem_area'::text, 'other'::text]))),
    CONSTRAINT course_features_geometry_or_centroid CHECK (((geometry IS NOT NULL) OR ((centroid_lat IS NOT NULL) AND (centroid_lon IS NOT NULL)))),
    CONSTRAINT course_features_geometry_type CHECK (((geometry IS NULL) OR
CASE
    WHEN (feature_type = ANY (ARRAY['green'::text, 'tee'::text, 'fairway'::text, 'bunker'::text, 'building'::text, 'water'::text, 'problem_area'::text])) THEN (extensions.geometrytype(geometry) = ANY (ARRAY['POLYGON'::text, 'MULTIPOLYGON'::text]))
    WHEN (feature_type = ANY (ARRAY['irrigation_head'::text, 'valve'::text])) THEN (extensions.geometrytype(geometry) = ANY (ARRAY['POINT'::text, 'MULTIPOINT'::text]))
    WHEN (feature_type = ANY (ARRAY['cart_path'::text, 'drain'::text])) THEN (extensions.geometrytype(geometry) = ANY (ARRAY['LINESTRING'::text, 'MULTILINESTRING'::text, 'POLYGON'::text, 'MULTIPOLYGON'::text]))
    ELSE true
END)),
    CONSTRAINT course_features_hole_number_check CHECK (((hole_number IS NULL) OR ((hole_number >= 1) AND (hole_number <= 18)))),
    CONSTRAINT course_features_length_ft_check CHECK (((length_ft IS NULL) OR (length_ft >= (0)::numeric))),
    CONSTRAINT course_features_source_check CHECK ((source = ANY (ARRAY['satellite'::text, 'gps'::text, 'plan'::text, 'manual'::text, 'imported'::text, 'estimated'::text])))
);


--
-- Name: TABLE course_features; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.course_features IS 'Mapped Banbury course features used as GIS source of truth';


--
-- Name: COLUMN course_features.geometry; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.course_features.geometry IS 'PostGIS geometry in EPSG:4326. Do not calculate square feet with ST_Area(geometry); use geography/projection conversion.';


--
-- Name: COLUMN course_features.centroid_lat; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.course_features.centroid_lat IS 'Cached helper latitude for app/map convenience; keep in sync with geometry via import/update workflow.';


--
-- Name: COLUMN course_features.centroid_lon; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.course_features.centroid_lon IS 'Cached helper longitude for app/map convenience; keep in sync with geometry via import/update workflow.';


--
-- Name: COLUMN course_features.area_sq_ft; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.course_features.area_sq_ft IS 'Area in square feet. Must be derived from authoritative records or computed from geometry::geography/projection with documented conversion; do not guess.';


--
-- Name: COLUMN course_features.length_ft; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.course_features.length_ft IS 'Length in feet. Must be derived from authoritative records or computed from geometry::geography/projection with documented conversion.';


--
-- Name: course_settings; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.course_settings (
    id integer DEFAULT 1 NOT NULL,
    course_name text,
    street_address text,
    city text,
    state text DEFAULT 'ID'::text,
    postal_code text,
    legal_description text,
    latitude numeric(9,6),
    longitude numeric(9,6),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT course_settings_singleton CHECK ((id = 1))
);


--
-- Name: daily_assignments; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.daily_assignments (
    id integer NOT NULL,
    staff_id integer NOT NULL,
    job_id integer NOT NULL,
    assignment_date date DEFAULT CURRENT_DATE NOT NULL,
    notes text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: daily_assignments_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.daily_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: daily_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.daily_assignments_id_seq OWNED BY turfsheet.daily_assignments.id;


--
-- Name: daily_board; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.daily_board (
    id integer NOT NULL,
    board_date date NOT NULL,
    sunrise_time time without time zone,
    announcements text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: daily_board_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.daily_board_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: daily_board_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.daily_board_id_seq OWNED BY turfsheet.daily_board.id;


--
-- Name: default_schedule; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.default_schedule (
    id integer NOT NULL,
    monday_on boolean DEFAULT true,
    monday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    monday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    tuesday_on boolean DEFAULT true,
    tuesday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    tuesday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    wednesday_on boolean DEFAULT true,
    wednesday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    wednesday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    thursday_on boolean DEFAULT true,
    thursday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    thursday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    friday_on boolean DEFAULT true,
    friday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    friday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    saturday_on boolean DEFAULT false,
    saturday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    saturday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    sunday_on boolean DEFAULT false,
    sunday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    sunday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: default_schedule_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.default_schedule_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: default_schedule_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.default_schedule_id_seq OWNED BY turfsheet.default_schedule.id;


--
-- Name: equipment; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.equipment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    equipment_number text,
    category text NOT NULL,
    model text,
    manufacturer text,
    description text,
    status text DEFAULT 'Active'::text NOT NULL,
    purchase_date date,
    purchase_cost numeric(10,2),
    maintenance_notes text,
    last_serviced_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT equipment_category_check CHECK ((category = ANY (ARRAY['Mowers'::text, 'Carts'::text, 'Tools'::text, 'Other'::text]))),
    CONSTRAINT equipment_status_check CHECK ((status = ANY (ARRAY['Active'::text, 'Maintenance'::text, 'Retired'::text])))
);


--
-- Name: jobs; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.jobs (
    id integer NOT NULL,
    title text NOT NULL,
    description text,
    crew_needed integer DEFAULT 1 NOT NULL,
    priority text,
    section text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_scheduled boolean DEFAULT false NOT NULL,
    scheduled_days text[] DEFAULT '{}'::text[] NOT NULL,
    job_type text DEFAULT 'General'::text NOT NULL,
    mow_direction text,
    hoc numeric(6,4),
    mow_pattern text,
    CONSTRAINT jobs_job_type_check CHECK ((job_type = ANY (ARRAY['General'::text, 'Mowing'::text]))),
    CONSTRAINT jobs_mow_direction_check CHECK ((mow_direction = ANY (ARRAY['12-6'::text, '2-8'::text, '3-9'::text, '4-10'::text]))),
    CONSTRAINT jobs_mow_pattern_check CHECK ((mow_pattern = ANY (ARRAY['Double Cut (Cross)'::text, 'Double Cut (Parallel)'::text, 'No Cleanup'::text]))),
    CONSTRAINT jobs_priority_check CHECK ((priority = ANY (ARRAY['Low'::text, 'Normal'::text, 'High'::text, 'Urgent'::text]))),
    CONSTRAINT jobs_section_check CHECK ((section = ANY (ARRAY['First Jobs'::text, 'Second Jobs'::text])))
);


--
-- Name: TABLE jobs; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.jobs IS 'Job templates/library for golf course maintenance tasks';


--
-- Name: jobs_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.jobs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.jobs_id_seq OWNED BY turfsheet.jobs.id;


--
-- Name: maintenance_issues; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.maintenance_issues (
    id integer NOT NULL,
    issue_number integer NOT NULL,
    description text NOT NULL,
    location_area text,
    location_detail text,
    location_position text,
    status text DEFAULT 'Open'::text,
    priority text DEFAULT 'Medium'::text,
    reporter_name text,
    reporter_telegram_id text,
    photo_url text,
    notes text,
    assigned_to text,
    created_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    lat numeric(10,7),
    lon numeric(10,7),
    course_feature_id uuid,
    location_confidence text DEFAULT 'unknown'::text,
    location_source text DEFAULT 'unknown'::text,
    map_url text,
    CONSTRAINT maintenance_issues_lat_check CHECK (((lat IS NULL) OR ((lat >= ('-90'::integer)::numeric) AND (lat <= (90)::numeric)))),
    CONSTRAINT maintenance_issues_location_confidence_check CHECK ((location_confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text, 'unknown'::text]))),
    CONSTRAINT maintenance_issues_location_source_check CHECK ((location_source = ANY (ARRAY['pin'::text, 'photo_exif'::text, 'text_match'::text, 'staff_assignment'::text, 'manual'::text, 'estimated'::text, 'unknown'::text]))),
    CONSTRAINT maintenance_issues_lon_check CHECK (((lon IS NULL) OR ((lon >= ('-180'::integer)::numeric) AND (lon <= (180)::numeric)))),
    CONSTRAINT maintenance_issues_priority_check CHECK ((priority = ANY (ARRAY['Low'::text, 'Medium'::text, 'High'::text]))),
    CONSTRAINT maintenance_issues_status_check CHECK ((status = ANY (ARRAY['Open'::text, 'In Progress'::text, 'Completed'::text])))
);


--
-- Name: maintenance_issues_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.maintenance_issues_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: maintenance_issues_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.maintenance_issues_id_seq OWNED BY turfsheet.maintenance_issues.id;


--
-- Name: maintenance_issues_issue_number_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.maintenance_issues_issue_number_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: maintenance_issues_issue_number_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.maintenance_issues_issue_number_seq OWNED BY turfsheet.maintenance_issues.issue_number;


--
-- Name: maintenance_reporters; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.maintenance_reporters (
    telegram_id text NOT NULL,
    name text NOT NULL,
    role text DEFAULT 'Staff'::text,
    is_active boolean DEFAULT true,
    message_count integer DEFAULT 0,
    last_message_date timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: memory_chunks; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.memory_chunks (
    id text NOT NULL,
    doc_id uuid NOT NULL,
    tenant_id text DEFAULT 'banbury'::text NOT NULL,
    chunk_index integer NOT NULL,
    content text NOT NULL,
    embedding turfsheet.vector(384) NOT NULL,
    category text DEFAULT 'operational'::text NOT NULL,
    access_level text DEFAULT 'all'::text NOT NULL,
    file_type text,
    file_date text,
    title text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: memory_documents; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.memory_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id text DEFAULT 'banbury'::text NOT NULL,
    source_path text,
    source_hash text NOT NULL,
    title text,
    file_type text DEFAULT 'note'::text NOT NULL,
    category text DEFAULT 'operational'::text NOT NULL,
    access_level text DEFAULT 'all'::text NOT NULL,
    tags text[],
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: memory_events; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.memory_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    doc_id uuid,
    tenant_id text DEFAULT 'banbury'::text NOT NULL,
    actor text,
    details jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT memory_events_event_type_check CHECK ((event_type = ANY (ARRAY['index'::text, 'update'::text, 'delete'::text, 'search'::text, 'write'::text])))
);


--
-- Name: pesticide_application_audit; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.pesticide_application_audit (
    id bigint NOT NULL,
    table_name text NOT NULL,
    record_id uuid NOT NULL,
    action text NOT NULL,
    changed_by text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    old_data jsonb,
    new_data jsonb,
    CONSTRAINT pesticide_application_audit_action_check CHECK ((action = ANY (ARRAY['UPDATE'::text, 'DELETE'::text])))
);


--
-- Name: TABLE pesticide_application_audit; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.pesticide_application_audit IS 'Change history for pesticide records. Supports the 2-year retention duty in IDAPA 02.03.03.101.01 and the false-records prohibition in Idaho Code 22-3420.';


--
-- Name: pesticide_application_audit_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.pesticide_application_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: pesticide_application_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.pesticide_application_audit_id_seq OWNED BY turfsheet.pesticide_application_audit.id;


--
-- Name: pesticide_application_products; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.pesticide_application_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    line_number integer DEFAULT 1 NOT NULL,
    product_name text NOT NULL,
    epa_registration_number text,
    active_ingredient text,
    manufacturer text,
    epa_lot_number text,
    application_rate text NOT NULL,
    rate_unit text DEFAULT 'oz/1000sqft'::text,
    total_amount_used text,
    amount_per_tank text,
    rei_hours integer,
    target_pest text,
    method text,
    legacy_source_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pesticide_application_products_application_rate_check CHECK ((char_length(btrim(application_rate)) > 0)),
    CONSTRAINT pesticide_application_products_line_number_check CHECK ((line_number >= 1)),
    CONSTRAINT pesticide_application_products_method_check CHECK (((method IS NULL) OR ((char_length(btrim(method)) >= 1) AND (char_length(btrim(method)) <= 60)))),
    CONSTRAINT pesticide_application_products_product_name_check CHECK ((char_length(btrim(product_name)) > 0)),
    CONSTRAINT pesticide_application_products_rei_hours_check CHECK (((rei_hours IS NULL) OR (rei_hours >= 0)))
);


--
-- Name: TABLE pesticide_application_products; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.pesticide_application_products IS 'One product line within a spray event. Parent = turfsheet.pesticide_applications.';


--
-- Name: COLUMN pesticide_application_products.method; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_application_products.method IS 'Per-product override. NULL inherits pesticide_applications.method. Non-null only when one event genuinely mixed methods (granular broadcast + tank spray).';


--
-- Name: COLUMN pesticide_application_products.legacy_source_id; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_application_products.legacy_source_id IS 'id of the pre-split pesticide_applications row this line was backfilled from.';


--
-- Name: pesticide_applications; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.pesticide_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_date date NOT NULL,
    area_applied text NOT NULL,
    area_size text,
    method text,
    operator_id integer,
    wind_speed text,
    temperature text,
    weather_conditions text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    application_time text,
    applicator_license text,
    wind_direction text,
    humidity text,
    worker_protection_exchange boolean DEFAULT false NOT NULL,
    worker_protection_requirements text,
    recommended_by integer,
    equipment_used text,
    wps_contact_name text,
    wps_contact_date date,
    wps_contact_time text,
    supervisor_name text,
    supervisor_license text,
    entry_source text,
    source_media_path text,
    source_transcript text,
    confirmed_by_staff_id integer,
    confirmed_at timestamp with time zone,
    confirmed_via text,
    CONSTRAINT pesticide_applications_confirmed_via_check CHECK (((confirmed_via IS NULL) OR (confirmed_via = 'telegram'::text))),
    CONSTRAINT pesticide_applications_entry_source_check CHECK (((entry_source IS NULL) OR (entry_source = ANY (ARRAY['form'::text, 'tom_photo'::text, 'tom_voice'::text, 'tom_text'::text])))),
    CONSTRAINT pesticide_applications_method_sane CHECK (((method IS NULL) OR ((char_length(btrim(method)) >= 1) AND (char_length(btrim(method)) <= 60)))),
    CONSTRAINT pesticide_applications_tom_confirmation_check CHECK (((entry_source IS NULL) OR (entry_source !~~ 'tom\_%'::text) OR ((confirmed_by_staff_id IS NOT NULL) AND (confirmed_at IS NOT NULL))))
);


--
-- Name: COLUMN pesticide_applications.method; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.method IS 'Application method. The UI offers a controlled vocabulary plus a free-text Other escape hatch. Canonical option list: turfsheet-app/src/lib/pesticideOptions.ts';


--
-- Name: COLUMN pesticide_applications.wps_contact_name; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.wps_contact_name IS 'Name of grower or operator contacted for the worker protection exchange, per IDAPA 02.03.03.101.01(o).';


--
-- Name: COLUMN pesticide_applications.supervisor_name; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.supervisor_name IS 'Supervising professional applicator, required only for Apprentice Category (CA) holders per IDAPA 02.03.03.101.01(n).';


--
-- Name: COLUMN pesticide_applications.entry_source; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.entry_source IS 'How the record entered the log: form, tom_photo, tom_voice, tom_text. NULL means it predates source tracking.';


--
-- Name: COLUMN pesticide_applications.source_media_path; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.source_media_path IS 'Object path in the private spray-sources bucket. Read through a signed URL.';


--
-- Name: COLUMN pesticide_applications.source_transcript; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.source_transcript IS 'Voice-note transcript, or the text Tom read from a photo.';


--
-- Name: COLUMN pesticide_applications.confirmed_by_staff_id; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_by_staff_id IS 'Staff member who confirmed the draft before it was saved.';


--
-- Name: COLUMN pesticide_applications.confirmed_at; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_at IS 'When the confirmation arrived.';


--
-- Name: COLUMN pesticide_applications.confirmed_via; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_via IS 'Channel the confirmation arrived on: telegram.';


--
-- Name: project_sections; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.project_sections (
    id integer NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: project_sections_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.project_sections_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: project_sections_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.project_sections_id_seq OWNED BY turfsheet.project_sections.id;


--
-- Name: projects; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.projects (
    id integer NOT NULL,
    section_id integer NOT NULL,
    title text NOT NULL,
    priority text,
    description text,
    status text DEFAULT 'active'::text NOT NULL,
    estimated_start_date date,
    estimated_end_date date,
    estimated_hours numeric(8,1),
    estimated_cost numeric(12,2),
    actual_cost numeric(12,2),
    estimated_crew_size integer,
    required_roles text,
    notes text,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT projects_priority_check CHECK (((priority IS NULL) OR ((length(priority) = 1) AND (priority ~ '^[A-Z]$'::text)))),
    CONSTRAINT projects_status_check CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text, 'on_hold'::text])))
);


--
-- Name: projects_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.projects_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: projects_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.projects_id_seq OWNED BY turfsheet.projects.id;


--
-- Name: scheduled_job_queue; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.scheduled_job_queue (
    id integer NOT NULL,
    job_id integer NOT NULL,
    queue_date date NOT NULL,
    dismissed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: scheduled_job_queue_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.scheduled_job_queue_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: scheduled_job_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.scheduled_job_queue_id_seq OWNED BY turfsheet.scheduled_job_queue.id;


--
-- Name: second_job_board; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.second_job_board (
    id integer NOT NULL,
    board_date date NOT NULL,
    description text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    priority character(1),
    grabbed_by integer,
    grabbed_at timestamp with time zone,
    carried_from date,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT second_job_board_priority_check CHECK (((priority IS NULL) OR (priority ~ '^[A-Z]$'::text)))
);


--
-- Name: second_job_board_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.second_job_board_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: second_job_board_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.second_job_board_id_seq OWNED BY turfsheet.second_job_board.id;


--
-- Name: spray_mix_templates; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.spray_mix_templates (
    id integer NOT NULL,
    name text NOT NULL,
    description text,
    area_sqft numeric(12,2),
    tank_size_gal numeric(8,2),
    carrier_rate numeric(6,2) DEFAULT 2.0,
    products jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: spray_mix_templates_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.spray_mix_templates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: spray_mix_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.spray_mix_templates_id_seq OWNED BY turfsheet.spray_mix_templates.id;


--
-- Name: staff; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.staff (
    id integer NOT NULL,
    role text NOT NULL,
    name text NOT NULL,
    telephone text,
    telegram_id text,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    sort_order integer DEFAULT 99,
    applicator_license text
);


--
-- Name: TABLE staff; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON TABLE turfsheet.staff IS 'Staff members for golf course operations';


--
-- Name: COLUMN staff.telegram_id; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.staff.telegram_id IS 'Telegram username or ID for messaging';


--
-- Name: COLUMN staff.applicator_license; Type: COMMENT; Schema: turfsheet; Owner: -
--

COMMENT ON COLUMN turfsheet.staff.applicator_license IS 'Idaho professional applicator license number. Autofills pesticide_applications.applicator_license per IDAPA 02.03.03.101.01(m).';


--
-- Name: staff_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.staff_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.staff_id_seq OWNED BY turfsheet.staff.id;


--
-- Name: staff_schedules; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.staff_schedules (
    id integer NOT NULL,
    staff_id integer NOT NULL,
    monday_on boolean DEFAULT true,
    monday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    monday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    tuesday_on boolean DEFAULT true,
    tuesday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    tuesday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    wednesday_on boolean DEFAULT true,
    wednesday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    wednesday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    thursday_on boolean DEFAULT true,
    thursday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    thursday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    friday_on boolean DEFAULT true,
    friday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    friday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    saturday_on boolean DEFAULT false,
    saturday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    saturday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    sunday_on boolean DEFAULT false,
    sunday_start time without time zone DEFAULT '07:30:00'::time without time zone,
    sunday_end time without time zone DEFAULT '14:30:00'::time without time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: staff_schedules_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.staff_schedules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_schedules_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.staff_schedules_id_seq OWNED BY turfsheet.staff_schedules.id;


--
-- Name: staff_skills; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.staff_skills (
    id integer NOT NULL,
    staff_id integer NOT NULL,
    skill_name text NOT NULL,
    source text DEFAULT 'learned'::text NOT NULL,
    times_completed integer DEFAULT 0 NOT NULL,
    last_completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT staff_skills_source_check CHECK ((source = ANY (ARRAY['hardcoded'::text, 'learned'::text])))
);


--
-- Name: staff_skills_id_seq; Type: SEQUENCE; Schema: turfsheet; Owner: -
--

CREATE SEQUENCE turfsheet.staff_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: staff_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: turfsheet; Owner: -
--

ALTER SEQUENCE turfsheet.staff_skills_id_seq OWNED BY turfsheet.staff_skills.id;


--
-- Name: staff_time_off; Type: TABLE; Schema: turfsheet; Owner: -
--

CREATE TABLE turfsheet.staff_time_off (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id integer NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    reason text,
    notes text,
    status text DEFAULT 'approved'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_time_off_reason_check CHECK (((reason IS NULL) OR (reason = ANY (ARRAY['vacation'::text, 'sick'::text, 'personal'::text, 'other'::text])))),
    CONSTRAINT staff_time_off_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text])))
);


--
-- Name: chemical_products id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.chemical_products ALTER COLUMN id SET DEFAULT nextval('turfsheet.chemical_products_id_seq'::regclass);


--
-- Name: daily_assignments id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_assignments ALTER COLUMN id SET DEFAULT nextval('turfsheet.daily_assignments_id_seq'::regclass);


--
-- Name: daily_board id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_board ALTER COLUMN id SET DEFAULT nextval('turfsheet.daily_board_id_seq'::regclass);


--
-- Name: default_schedule id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.default_schedule ALTER COLUMN id SET DEFAULT nextval('turfsheet.default_schedule_id_seq'::regclass);


--
-- Name: jobs id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.jobs ALTER COLUMN id SET DEFAULT nextval('turfsheet.jobs_id_seq'::regclass);


--
-- Name: maintenance_issues id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_issues ALTER COLUMN id SET DEFAULT nextval('turfsheet.maintenance_issues_id_seq'::regclass);


--
-- Name: maintenance_issues issue_number; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_issues ALTER COLUMN issue_number SET DEFAULT nextval('turfsheet.maintenance_issues_issue_number_seq'::regclass);


--
-- Name: pesticide_application_audit id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_application_audit ALTER COLUMN id SET DEFAULT nextval('turfsheet.pesticide_application_audit_id_seq'::regclass);


--
-- Name: project_sections id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.project_sections ALTER COLUMN id SET DEFAULT nextval('turfsheet.project_sections_id_seq'::regclass);


--
-- Name: projects id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.projects ALTER COLUMN id SET DEFAULT nextval('turfsheet.projects_id_seq'::regclass);


--
-- Name: scheduled_job_queue id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.scheduled_job_queue ALTER COLUMN id SET DEFAULT nextval('turfsheet.scheduled_job_queue_id_seq'::regclass);


--
-- Name: second_job_board id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.second_job_board ALTER COLUMN id SET DEFAULT nextval('turfsheet.second_job_board_id_seq'::regclass);


--
-- Name: spray_mix_templates id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.spray_mix_templates ALTER COLUMN id SET DEFAULT nextval('turfsheet.spray_mix_templates_id_seq'::regclass);


--
-- Name: staff id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff ALTER COLUMN id SET DEFAULT nextval('turfsheet.staff_id_seq'::regclass);


--
-- Name: staff_schedules id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_schedules ALTER COLUMN id SET DEFAULT nextval('turfsheet.staff_schedules_id_seq'::regclass);


--
-- Name: staff_skills id; Type: DEFAULT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_skills ALTER COLUMN id SET DEFAULT nextval('turfsheet.staff_skills_id_seq'::regclass);


--
-- Name: banbury_pin_sets banbury_pin_sets_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.banbury_pin_sets
    ADD CONSTRAINT banbury_pin_sets_pkey PRIMARY KEY (id);


--
-- Name: banbury_pin_sets banbury_pin_sets_public_token_key; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.banbury_pin_sets
    ADD CONSTRAINT banbury_pin_sets_public_token_key UNIQUE (public_token);


--
-- Name: calendar_events calendar_events_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.calendar_events
    ADD CONSTRAINT calendar_events_pkey PRIMARY KEY (id);


--
-- Name: chemical_products chemical_products_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_pkey PRIMARY KEY (id);


--
-- Name: course_features course_features_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.course_features
    ADD CONSTRAINT course_features_pkey PRIMARY KEY (id);


--
-- Name: course_settings course_settings_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.course_settings
    ADD CONSTRAINT course_settings_pkey PRIMARY KEY (id);


--
-- Name: daily_assignments daily_assignments_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_assignments
    ADD CONSTRAINT daily_assignments_pkey PRIMARY KEY (id);


--
-- Name: daily_assignments daily_assignments_staff_date_unique; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_assignments
    ADD CONSTRAINT daily_assignments_staff_date_unique UNIQUE (staff_id, assignment_date);


--
-- Name: daily_board daily_board_board_date_key; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_board
    ADD CONSTRAINT daily_board_board_date_key UNIQUE (board_date);


--
-- Name: daily_board daily_board_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_board
    ADD CONSTRAINT daily_board_pkey PRIMARY KEY (id);


--
-- Name: default_schedule default_schedule_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.default_schedule
    ADD CONSTRAINT default_schedule_pkey PRIMARY KEY (id);


--
-- Name: equipment equipment_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.equipment
    ADD CONSTRAINT equipment_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: maintenance_issues maintenance_issues_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_issues
    ADD CONSTRAINT maintenance_issues_pkey PRIMARY KEY (id);


--
-- Name: maintenance_reporters maintenance_reporters_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_reporters
    ADD CONSTRAINT maintenance_reporters_pkey PRIMARY KEY (telegram_id);


--
-- Name: memory_chunks memory_chunks_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.memory_chunks
    ADD CONSTRAINT memory_chunks_pkey PRIMARY KEY (id);


--
-- Name: memory_documents memory_documents_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.memory_documents
    ADD CONSTRAINT memory_documents_pkey PRIMARY KEY (id);


--
-- Name: memory_events memory_events_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.memory_events
    ADD CONSTRAINT memory_events_pkey PRIMARY KEY (id);


--
-- Name: pesticide_application_audit pesticide_application_audit_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_application_audit
    ADD CONSTRAINT pesticide_application_audit_pkey PRIMARY KEY (id);


--
-- Name: pesticide_application_products pesticide_application_products_legacy_source_id_key; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_application_products
    ADD CONSTRAINT pesticide_application_products_legacy_source_id_key UNIQUE (legacy_source_id);


--
-- Name: pesticide_application_products pesticide_application_products_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_application_products
    ADD CONSTRAINT pesticide_application_products_pkey PRIMARY KEY (id);


--
-- Name: pesticide_applications pesticide_applications_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_pkey PRIMARY KEY (id);


--
-- Name: project_sections project_sections_name_key; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.project_sections
    ADD CONSTRAINT project_sections_name_key UNIQUE (name);


--
-- Name: project_sections project_sections_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.project_sections
    ADD CONSTRAINT project_sections_pkey PRIMARY KEY (id);


--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.projects
    ADD CONSTRAINT projects_pkey PRIMARY KEY (id);


--
-- Name: scheduled_job_queue scheduled_job_queue_job_date_unique; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.scheduled_job_queue
    ADD CONSTRAINT scheduled_job_queue_job_date_unique UNIQUE (job_id, queue_date);


--
-- Name: scheduled_job_queue scheduled_job_queue_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.scheduled_job_queue
    ADD CONSTRAINT scheduled_job_queue_pkey PRIMARY KEY (id);


--
-- Name: second_job_board second_job_board_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.second_job_board
    ADD CONSTRAINT second_job_board_pkey PRIMARY KEY (id);


--
-- Name: spray_mix_templates spray_mix_templates_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.spray_mix_templates
    ADD CONSTRAINT spray_mix_templates_pkey PRIMARY KEY (id);


--
-- Name: staff staff_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff
    ADD CONSTRAINT staff_pkey PRIMARY KEY (id);


--
-- Name: staff_schedules staff_schedules_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_schedules
    ADD CONSTRAINT staff_schedules_pkey PRIMARY KEY (id);


--
-- Name: staff_schedules staff_schedules_unique; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_schedules
    ADD CONSTRAINT staff_schedules_unique UNIQUE (staff_id);


--
-- Name: staff_skills staff_skills_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_skills
    ADD CONSTRAINT staff_skills_pkey PRIMARY KEY (id);


--
-- Name: staff_skills staff_skills_unique; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_skills
    ADD CONSTRAINT staff_skills_unique UNIQUE (staff_id, skill_name);


--
-- Name: staff_time_off staff_time_off_pkey; Type: CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_time_off
    ADD CONSTRAINT staff_time_off_pkey PRIMARY KEY (id);


--
-- Name: idx_banbury_pin_sets_play_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_banbury_pin_sets_play_date ON turfsheet.banbury_pin_sets USING btree (play_date DESC);


--
-- Name: idx_banbury_pin_sets_status; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_banbury_pin_sets_status ON turfsheet.banbury_pin_sets USING btree (status);


--
-- Name: idx_calendar_events_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_calendar_events_date ON turfsheet.calendar_events USING btree (event_date);


--
-- Name: idx_calendar_events_type; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_calendar_events_type ON turfsheet.calendar_events USING btree (event_type);


--
-- Name: idx_chemical_products_name; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_chemical_products_name ON turfsheet.chemical_products USING btree (name);


--
-- Name: idx_chemical_products_type; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_chemical_products_type ON turfsheet.chemical_products USING btree (type);


--
-- Name: idx_course_features_active; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_course_features_active ON turfsheet.course_features USING btree (active);


--
-- Name: idx_course_features_feature_type; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_course_features_feature_type ON turfsheet.course_features USING btree (feature_type);


--
-- Name: idx_course_features_geometry; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_course_features_geometry ON turfsheet.course_features USING gist (geometry);


--
-- Name: idx_course_features_hole_number; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_course_features_hole_number ON turfsheet.course_features USING btree (hole_number);


--
-- Name: idx_daily_assignments_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_daily_assignments_date ON turfsheet.daily_assignments USING btree (assignment_date);


--
-- Name: idx_daily_assignments_staff_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_daily_assignments_staff_date ON turfsheet.daily_assignments USING btree (staff_id, assignment_date);


--
-- Name: idx_daily_assignments_staff_id; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_daily_assignments_staff_id ON turfsheet.daily_assignments USING btree (staff_id);


--
-- Name: idx_daily_board_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_daily_board_date ON turfsheet.daily_board USING btree (board_date);


--
-- Name: idx_equipment_category; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_equipment_category ON turfsheet.equipment USING btree (category);


--
-- Name: idx_equipment_created_at; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_equipment_created_at ON turfsheet.equipment USING btree (created_at DESC);


--
-- Name: idx_equipment_number; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_equipment_number ON turfsheet.equipment USING btree (equipment_number);


--
-- Name: idx_equipment_status; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_equipment_status ON turfsheet.equipment USING btree (status);


--
-- Name: idx_jobs_is_scheduled; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_jobs_is_scheduled ON turfsheet.jobs USING btree (is_scheduled) WHERE (is_scheduled = true);


--
-- Name: idx_maintenance_issues_course_feature_id; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_maintenance_issues_course_feature_id ON turfsheet.maintenance_issues USING btree (course_feature_id);


--
-- Name: idx_maintenance_issues_created_at; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_maintenance_issues_created_at ON turfsheet.maintenance_issues USING btree (created_at);


--
-- Name: idx_maintenance_issues_lat_lon; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_maintenance_issues_lat_lon ON turfsheet.maintenance_issues USING btree (lat, lon);


--
-- Name: idx_maintenance_issues_priority; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_maintenance_issues_priority ON turfsheet.maintenance_issues USING btree (priority);


--
-- Name: idx_maintenance_issues_status; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_maintenance_issues_status ON turfsheet.maintenance_issues USING btree (status);


--
-- Name: idx_memory_chunks_category; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_chunks_category ON turfsheet.memory_chunks USING btree (category);


--
-- Name: idx_memory_chunks_doc; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_chunks_doc ON turfsheet.memory_chunks USING btree (doc_id);


--
-- Name: idx_memory_chunks_embedding; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_chunks_embedding ON turfsheet.memory_chunks USING ivfflat (embedding turfsheet.vector_cosine_ops) WITH (lists='50');


--
-- Name: idx_memory_chunks_tenant; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_chunks_tenant ON turfsheet.memory_chunks USING btree (tenant_id);


--
-- Name: idx_memory_docs_category; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_docs_category ON turfsheet.memory_documents USING btree (category);


--
-- Name: idx_memory_docs_source_hash; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_docs_source_hash ON turfsheet.memory_documents USING btree (source_hash);


--
-- Name: idx_memory_docs_tenant; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_docs_tenant ON turfsheet.memory_documents USING btree (tenant_id);


--
-- Name: idx_memory_events_created; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_memory_events_created ON turfsheet.memory_events USING btree (created_at DESC);


--
-- Name: idx_pap_application_id; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_pap_application_id ON turfsheet.pesticide_application_products USING btree (application_id, line_number);


--
-- Name: idx_pap_product_name; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_pap_product_name ON turfsheet.pesticide_application_products USING btree (product_name);


--
-- Name: idx_pesticide_app_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_pesticide_app_date ON turfsheet.pesticide_applications USING btree (application_date DESC);


--
-- Name: idx_pesticide_app_operator; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_pesticide_app_operator ON turfsheet.pesticide_applications USING btree (operator_id);


--
-- Name: idx_pesticide_audit_record; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_pesticide_audit_record ON turfsheet.pesticide_application_audit USING btree (record_id, changed_at DESC);


--
-- Name: idx_projects_priority; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_projects_priority ON turfsheet.projects USING btree (priority);


--
-- Name: idx_projects_section; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_projects_section ON turfsheet.projects USING btree (section_id);


--
-- Name: idx_projects_status; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_projects_status ON turfsheet.projects USING btree (status);


--
-- Name: idx_scheduled_job_queue_active; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_scheduled_job_queue_active ON turfsheet.scheduled_job_queue USING btree (queue_date, dismissed) WHERE (dismissed = false);


--
-- Name: idx_scheduled_job_queue_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_scheduled_job_queue_date ON turfsheet.scheduled_job_queue USING btree (queue_date);


--
-- Name: idx_second_job_board_date; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_second_job_board_date ON turfsheet.second_job_board USING btree (board_date);


--
-- Name: idx_second_job_board_date_grabbed; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_second_job_board_date_grabbed ON turfsheet.second_job_board USING btree (board_date, grabbed_by);


--
-- Name: idx_staff_skills_skill_name; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_staff_skills_skill_name ON turfsheet.staff_skills USING btree (skill_name);


--
-- Name: idx_staff_skills_staff_id; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_staff_skills_staff_id ON turfsheet.staff_skills USING btree (staff_id);


--
-- Name: idx_staff_time_off_dates; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_staff_time_off_dates ON turfsheet.staff_time_off USING btree (start_date, end_date);


--
-- Name: idx_staff_time_off_staff; Type: INDEX; Schema: turfsheet; Owner: -
--

CREATE INDEX idx_staff_time_off_staff ON turfsheet.staff_time_off USING btree (staff_id);


--
-- Name: course_features set_course_features_updated_at; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER set_course_features_updated_at BEFORE UPDATE ON turfsheet.course_features FOR EACH ROW EXECUTE FUNCTION turfsheet.set_course_features_updated_at();


--
-- Name: pesticide_applications trg_pesticide_applications_audit; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER trg_pesticide_applications_audit AFTER DELETE OR UPDATE ON turfsheet.pesticide_applications FOR EACH ROW EXECUTE FUNCTION turfsheet.log_pesticide_audit();


--
-- Name: pesticide_applications trg_pesticide_applications_retention; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER trg_pesticide_applications_retention BEFORE DELETE ON turfsheet.pesticide_applications FOR EACH ROW EXECUTE FUNCTION turfsheet.enforce_pesticide_retention();


--
-- Name: pesticide_application_products trg_pesticide_products_audit; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER trg_pesticide_products_audit AFTER DELETE OR UPDATE ON turfsheet.pesticide_application_products FOR EACH ROW EXECUTE FUNCTION turfsheet.log_pesticide_audit();


--
-- Name: banbury_pin_sets update_banbury_pin_sets_updated_at; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER update_banbury_pin_sets_updated_at BEFORE UPDATE ON turfsheet.banbury_pin_sets FOR EACH ROW EXECUTE FUNCTION turfsheet.update_updated_at_column();


--
-- Name: equipment update_equipment_updated_at; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER update_equipment_updated_at BEFORE UPDATE ON turfsheet.equipment FOR EACH ROW EXECUTE FUNCTION turfsheet.update_updated_at_column();


--
-- Name: pesticide_application_products update_pesticide_application_products_updated_at; Type: TRIGGER; Schema: turfsheet; Owner: -
--

CREATE TRIGGER update_pesticide_application_products_updated_at BEFORE UPDATE ON turfsheet.pesticide_application_products FOR EACH ROW EXECUTE FUNCTION turfsheet.update_updated_at_column();


--
-- Name: daily_assignments daily_assignments_job_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_assignments
    ADD CONSTRAINT daily_assignments_job_id_fkey FOREIGN KEY (job_id) REFERENCES turfsheet.jobs(id) ON DELETE RESTRICT;


--
-- Name: daily_assignments daily_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.daily_assignments
    ADD CONSTRAINT daily_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES turfsheet.staff(id) ON DELETE CASCADE;


--
-- Name: maintenance_issues maintenance_issues_course_feature_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_issues
    ADD CONSTRAINT maintenance_issues_course_feature_id_fkey FOREIGN KEY (course_feature_id) REFERENCES turfsheet.course_features(id) ON DELETE SET NULL;


--
-- Name: maintenance_issues maintenance_issues_reporter_telegram_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.maintenance_issues
    ADD CONSTRAINT maintenance_issues_reporter_telegram_id_fkey FOREIGN KEY (reporter_telegram_id) REFERENCES turfsheet.maintenance_reporters(telegram_id);


--
-- Name: memory_chunks memory_chunks_doc_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.memory_chunks
    ADD CONSTRAINT memory_chunks_doc_id_fkey FOREIGN KEY (doc_id) REFERENCES turfsheet.memory_documents(id) ON DELETE CASCADE;


--
-- Name: memory_events memory_events_doc_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.memory_events
    ADD CONSTRAINT memory_events_doc_id_fkey FOREIGN KEY (doc_id) REFERENCES turfsheet.memory_documents(id) ON DELETE SET NULL;


--
-- Name: pesticide_application_products pesticide_application_products_application_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_application_products
    ADD CONSTRAINT pesticide_application_products_application_id_fkey FOREIGN KEY (application_id) REFERENCES turfsheet.pesticide_applications(id) ON DELETE CASCADE;


--
-- Name: pesticide_applications pesticide_applications_confirmed_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_confirmed_by_staff_id_fkey FOREIGN KEY (confirmed_by_staff_id) REFERENCES turfsheet.staff(id) ON DELETE SET NULL;


--
-- Name: pesticide_applications pesticide_applications_operator_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES turfsheet.staff(id) ON DELETE SET NULL;


--
-- Name: pesticide_applications pesticide_applications_recommended_by_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_recommended_by_fkey FOREIGN KEY (recommended_by) REFERENCES turfsheet.staff(id);


--
-- Name: projects projects_section_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.projects
    ADD CONSTRAINT projects_section_id_fkey FOREIGN KEY (section_id) REFERENCES turfsheet.project_sections(id) ON DELETE CASCADE;


--
-- Name: scheduled_job_queue scheduled_job_queue_job_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.scheduled_job_queue
    ADD CONSTRAINT scheduled_job_queue_job_id_fkey FOREIGN KEY (job_id) REFERENCES turfsheet.jobs(id) ON DELETE CASCADE;


--
-- Name: second_job_board second_job_board_grabbed_by_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.second_job_board
    ADD CONSTRAINT second_job_board_grabbed_by_fkey FOREIGN KEY (grabbed_by) REFERENCES turfsheet.staff(id) ON DELETE SET NULL;


--
-- Name: staff_schedules staff_schedules_staff_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_schedules
    ADD CONSTRAINT staff_schedules_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES turfsheet.staff(id) ON DELETE CASCADE;


--
-- Name: staff_skills staff_skills_staff_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_skills
    ADD CONSTRAINT staff_skills_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES turfsheet.staff(id) ON DELETE CASCADE;


--
-- Name: staff_time_off staff_time_off_staff_id_fkey; Type: FK CONSTRAINT; Schema: turfsheet; Owner: -
--

ALTER TABLE ONLY turfsheet.staff_time_off
    ADD CONSTRAINT staff_time_off_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES turfsheet.staff(id) ON DELETE CASCADE;


--
-- Name: banbury_pin_sets; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.banbury_pin_sets ENABLE ROW LEVEL SECURITY;

--
-- Name: banbury_pin_sets banbury_pin_sets_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY banbury_pin_sets_authenticated_all ON turfsheet.banbury_pin_sets TO authenticated USING (true) WITH CHECK (true);


--
-- Name: banbury_pin_sets banbury_pin_sets_service_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY banbury_pin_sets_service_all ON turfsheet.banbury_pin_sets TO service_role USING (true) WITH CHECK (true);


--
-- Name: calendar_events; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.calendar_events ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_events calendar_events_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY calendar_events_authenticated_all ON turfsheet.calendar_events TO authenticated USING (true) WITH CHECK (true);


--
-- Name: chemical_products; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.chemical_products ENABLE ROW LEVEL SECURITY;

--
-- Name: chemical_products chemical_products_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY chemical_products_authenticated_all ON turfsheet.chemical_products TO authenticated USING (true) WITH CHECK (true);


--
-- Name: course_features; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.course_features ENABLE ROW LEVEL SECURITY;

--
-- Name: course_features course_features_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY course_features_authenticated_all ON turfsheet.course_features TO authenticated USING (true) WITH CHECK (true);


--
-- Name: course_settings; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.course_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: course_settings course_settings_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY course_settings_authenticated_all ON turfsheet.course_settings TO authenticated USING (true) WITH CHECK (true);


--
-- Name: daily_assignments; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.daily_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_assignments daily_assignments_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY daily_assignments_authenticated_all ON turfsheet.daily_assignments TO authenticated USING (true) WITH CHECK (true);


--
-- Name: daily_board; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.daily_board ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_board daily_board_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY daily_board_authenticated_all ON turfsheet.daily_board TO authenticated USING (true) WITH CHECK (true);


--
-- Name: default_schedule; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.default_schedule ENABLE ROW LEVEL SECURITY;

--
-- Name: default_schedule default_schedule_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY default_schedule_authenticated_all ON turfsheet.default_schedule TO authenticated USING (true) WITH CHECK (true);


--
-- Name: equipment; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.equipment ENABLE ROW LEVEL SECURITY;

--
-- Name: equipment equipment_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY equipment_authenticated_all ON turfsheet.equipment TO authenticated USING (true) WITH CHECK (true);


--
-- Name: jobs; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: jobs jobs_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY jobs_authenticated_all ON turfsheet.jobs TO authenticated USING (true) WITH CHECK (true);


--
-- Name: maintenance_issues; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.maintenance_issues ENABLE ROW LEVEL SECURITY;

--
-- Name: maintenance_issues maintenance_issues_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY maintenance_issues_authenticated_all ON turfsheet.maintenance_issues TO authenticated USING (true) WITH CHECK (true);


--
-- Name: maintenance_reporters; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.maintenance_reporters ENABLE ROW LEVEL SECURITY;

--
-- Name: maintenance_reporters maintenance_reporters_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY maintenance_reporters_authenticated_all ON turfsheet.maintenance_reporters TO authenticated USING (true) WITH CHECK (true);


--
-- Name: memory_chunks; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.memory_chunks ENABLE ROW LEVEL SECURITY;

--
-- Name: memory_chunks memory_chunks_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_chunks_authenticated_all ON turfsheet.memory_chunks TO authenticated USING (true) WITH CHECK (true);


--
-- Name: memory_chunks memory_chunks_service_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_chunks_service_all ON turfsheet.memory_chunks TO service_role USING (true) WITH CHECK (true);


--
-- Name: memory_documents memory_docs_service_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_docs_service_all ON turfsheet.memory_documents TO service_role USING (true) WITH CHECK (true);


--
-- Name: memory_documents; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.memory_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: memory_documents memory_documents_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_documents_authenticated_all ON turfsheet.memory_documents TO authenticated USING (true) WITH CHECK (true);


--
-- Name: memory_events; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.memory_events ENABLE ROW LEVEL SECURITY;

--
-- Name: memory_events memory_events_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_events_authenticated_all ON turfsheet.memory_events TO authenticated USING (true) WITH CHECK (true);


--
-- Name: memory_events memory_events_service_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY memory_events_service_all ON turfsheet.memory_events TO service_role USING (true) WITH CHECK (true);


--
-- Name: pesticide_application_audit; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.pesticide_application_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: pesticide_application_products; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.pesticide_application_products ENABLE ROW LEVEL SECURITY;

--
-- Name: pesticide_application_products pesticide_application_products_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY pesticide_application_products_authenticated_all ON turfsheet.pesticide_application_products TO authenticated USING (true) WITH CHECK (true);


--
-- Name: pesticide_applications; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.pesticide_applications ENABLE ROW LEVEL SECURITY;

--
-- Name: pesticide_applications pesticide_applications_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY pesticide_applications_authenticated_all ON turfsheet.pesticide_applications TO authenticated USING (true) WITH CHECK (true);


--
-- Name: pesticide_application_audit pesticide_audit_authenticated_read; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY pesticide_audit_authenticated_read ON turfsheet.pesticide_application_audit FOR SELECT TO authenticated USING (true);


--
-- Name: project_sections; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.project_sections ENABLE ROW LEVEL SECURITY;

--
-- Name: project_sections project_sections_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY project_sections_authenticated_all ON turfsheet.project_sections TO authenticated USING (true) WITH CHECK (true);


--
-- Name: projects; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.projects ENABLE ROW LEVEL SECURITY;

--
-- Name: projects projects_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY projects_authenticated_all ON turfsheet.projects TO authenticated USING (true) WITH CHECK (true);


--
-- Name: scheduled_job_queue; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.scheduled_job_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: scheduled_job_queue scheduled_job_queue_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY scheduled_job_queue_authenticated_all ON turfsheet.scheduled_job_queue TO authenticated USING (true) WITH CHECK (true);


--
-- Name: second_job_board; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.second_job_board ENABLE ROW LEVEL SECURITY;

--
-- Name: second_job_board second_job_board_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY second_job_board_authenticated_all ON turfsheet.second_job_board TO authenticated USING (true) WITH CHECK (true);


--
-- Name: spray_mix_templates; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.spray_mix_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: spray_mix_templates spray_mix_templates_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY spray_mix_templates_authenticated_all ON turfsheet.spray_mix_templates TO authenticated USING (true) WITH CHECK (true);


--
-- Name: staff; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.staff ENABLE ROW LEVEL SECURITY;

--
-- Name: staff staff_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY staff_authenticated_all ON turfsheet.staff TO authenticated USING (true) WITH CHECK (true);


--
-- Name: staff_schedules; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.staff_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_schedules staff_schedules_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY staff_schedules_authenticated_all ON turfsheet.staff_schedules TO authenticated USING (true) WITH CHECK (true);


--
-- Name: staff_skills; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.staff_skills ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_skills staff_skills_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY staff_skills_authenticated_all ON turfsheet.staff_skills TO authenticated USING (true) WITH CHECK (true);


--
-- Name: staff_time_off; Type: ROW SECURITY; Schema: turfsheet; Owner: -
--

ALTER TABLE turfsheet.staff_time_off ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_time_off staff_time_off_authenticated_all; Type: POLICY; Schema: turfsheet; Owner: -
--

CREATE POLICY staff_time_off_authenticated_all ON turfsheet.staff_time_off TO authenticated USING (true) WITH CHECK (true);


--
-- Name: SCHEMA turfsheet; Type: ACL; Schema: -; Owner: -
--

GRANT ALL ON SCHEMA turfsheet TO anon;
GRANT ALL ON SCHEMA turfsheet TO authenticated;
GRANT ALL ON SCHEMA turfsheet TO service_role;


--
-- Name: TABLE banbury_pin_sets; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.banbury_pin_sets TO authenticated;
GRANT ALL ON TABLE turfsheet.banbury_pin_sets TO service_role;


--
-- Name: FUNCTION banbury_pin_set_by_token(p_token text); Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON FUNCTION turfsheet.banbury_pin_set_by_token(p_token text) TO anon;
GRANT ALL ON FUNCTION turfsheet.banbury_pin_set_by_token(p_token text) TO authenticated;


--
-- Name: FUNCTION log_tom_application(p_header jsonb, p_lines jsonb); Type: ACL; Schema: turfsheet; Owner: -
--

REVOKE ALL ON FUNCTION turfsheet.log_tom_application(p_header jsonb, p_lines jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION turfsheet.log_tom_application(p_header jsonb, p_lines jsonb) TO service_role;


--
-- Name: FUNCTION match_memory_chunks(query_embedding turfsheet.vector, match_count integer, match_threshold double precision, filter_tenant text, filter_category text, filter_file_type text, caller_role text); Type: ACL; Schema: turfsheet; Owner: -
--

REVOKE ALL ON FUNCTION turfsheet.match_memory_chunks(query_embedding turfsheet.vector, match_count integer, match_threshold double precision, filter_tenant text, filter_category text, filter_file_type text, caller_role text) FROM PUBLIC;
GRANT ALL ON FUNCTION turfsheet.match_memory_chunks(query_embedding turfsheet.vector, match_count integer, match_threshold double precision, filter_tenant text, filter_category text, filter_file_type text, caller_role text) TO authenticated;
GRANT ALL ON FUNCTION turfsheet.match_memory_chunks(query_embedding turfsheet.vector, match_count integer, match_threshold double precision, filter_tenant text, filter_category text, filter_file_type text, caller_role text) TO service_role;


--
-- Name: TABLE calendar_events; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.calendar_events TO authenticated;
GRANT ALL ON TABLE turfsheet.calendar_events TO service_role;


--
-- Name: TABLE chemical_products; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.chemical_products TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.chemical_products TO service_role;


--
-- Name: SEQUENCE chemical_products_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.chemical_products_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.chemical_products_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.chemical_products_id_seq TO service_role;


--
-- Name: TABLE course_features; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.course_features TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.course_features TO service_role;


--
-- Name: TABLE course_settings; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.course_settings TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.course_settings TO service_role;


--
-- Name: TABLE daily_assignments; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.daily_assignments TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.daily_assignments TO service_role;


--
-- Name: SEQUENCE daily_assignments_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_assignments_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_assignments_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_assignments_id_seq TO service_role;


--
-- Name: TABLE daily_board; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.daily_board TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.daily_board TO service_role;


--
-- Name: SEQUENCE daily_board_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_board_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_board_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.daily_board_id_seq TO service_role;


--
-- Name: TABLE default_schedule; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.default_schedule TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.default_schedule TO service_role;


--
-- Name: SEQUENCE default_schedule_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.default_schedule_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.default_schedule_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.default_schedule_id_seq TO service_role;


--
-- Name: TABLE equipment; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.equipment TO authenticated;
GRANT ALL ON TABLE turfsheet.equipment TO service_role;


--
-- Name: TABLE jobs; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.jobs TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.jobs TO service_role;


--
-- Name: SEQUENCE jobs_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.jobs_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.jobs_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.jobs_id_seq TO service_role;


--
-- Name: TABLE maintenance_issues; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.maintenance_issues TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.maintenance_issues TO service_role;


--
-- Name: SEQUENCE maintenance_issues_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_id_seq TO service_role;


--
-- Name: SEQUENCE maintenance_issues_issue_number_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_issue_number_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_issue_number_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.maintenance_issues_issue_number_seq TO service_role;


--
-- Name: TABLE maintenance_reporters; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.maintenance_reporters TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.maintenance_reporters TO service_role;


--
-- Name: TABLE memory_chunks; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.memory_chunks TO authenticated;
GRANT ALL ON TABLE turfsheet.memory_chunks TO service_role;


--
-- Name: TABLE memory_documents; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.memory_documents TO authenticated;
GRANT ALL ON TABLE turfsheet.memory_documents TO service_role;


--
-- Name: TABLE memory_events; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.memory_events TO authenticated;
GRANT ALL ON TABLE turfsheet.memory_events TO service_role;


--
-- Name: TABLE pesticide_application_audit; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.pesticide_application_audit TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.pesticide_application_audit TO service_role;


--
-- Name: SEQUENCE pesticide_application_audit_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.pesticide_application_audit_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.pesticide_application_audit_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.pesticide_application_audit_id_seq TO service_role;


--
-- Name: TABLE pesticide_application_products; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.pesticide_application_products TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.pesticide_application_products TO service_role;


--
-- Name: TABLE pesticide_applications; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.pesticide_applications TO authenticated;
GRANT ALL ON TABLE turfsheet.pesticide_applications TO service_role;


--
-- Name: TABLE project_sections; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.project_sections TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.project_sections TO service_role;


--
-- Name: SEQUENCE project_sections_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.project_sections_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.project_sections_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.project_sections_id_seq TO service_role;


--
-- Name: TABLE projects; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.projects TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.projects TO service_role;


--
-- Name: SEQUENCE projects_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.projects_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.projects_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.projects_id_seq TO service_role;


--
-- Name: TABLE scheduled_job_queue; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.scheduled_job_queue TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.scheduled_job_queue TO service_role;


--
-- Name: SEQUENCE scheduled_job_queue_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.scheduled_job_queue_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.scheduled_job_queue_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.scheduled_job_queue_id_seq TO service_role;


--
-- Name: TABLE second_job_board; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.second_job_board TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.second_job_board TO service_role;


--
-- Name: SEQUENCE second_job_board_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.second_job_board_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.second_job_board_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.second_job_board_id_seq TO service_role;


--
-- Name: TABLE spray_mix_templates; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.spray_mix_templates TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.spray_mix_templates TO service_role;


--
-- Name: SEQUENCE spray_mix_templates_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.spray_mix_templates_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.spray_mix_templates_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.spray_mix_templates_id_seq TO service_role;


--
-- Name: TABLE staff; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff TO service_role;


--
-- Name: SEQUENCE staff_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_id_seq TO service_role;


--
-- Name: TABLE staff_schedules; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff_schedules TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff_schedules TO service_role;


--
-- Name: SEQUENCE staff_schedules_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_schedules_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_schedules_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_schedules_id_seq TO service_role;


--
-- Name: TABLE staff_skills; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff_skills TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE turfsheet.staff_skills TO service_role;


--
-- Name: SEQUENCE staff_skills_id_seq; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_skills_id_seq TO anon;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_skills_id_seq TO authenticated;
GRANT SELECT,USAGE ON SEQUENCE turfsheet.staff_skills_id_seq TO service_role;


--
-- Name: TABLE staff_time_off; Type: ACL; Schema: turfsheet; Owner: -
--

GRANT ALL ON TABLE turfsheet.staff_time_off TO authenticated;
GRANT ALL ON TABLE turfsheet.staff_time_off TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: turfsheet; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,USAGE ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,USAGE ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,USAGE ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: turfsheet; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA turfsheet GRANT SELECT,INSERT,DELETE,UPDATE ON TABLES TO service_role;


-- >>> wpa-baseline:outside-turfsheet-schema
-- Storage buckets and storage.objects policies, restated from the live
-- database: live-buckets.txt and live-storage-policies.txt. Outside the
-- turfsheet schema, so verify-baseline.sh strips this block from the schema
-- diff and checks these objects with its own queries. The three bucket
-- rows are the only row data in this file.
-- storage buckets, from live-buckets.txt (id | name | public | file_size_limit)
-- attachments       public  no size limit
-- maintenance-photos public 20 MiB limit
-- spray-sources     PRIVATE
INSERT INTO storage.buckets (id, name, public, file_size_limit) VALUES
    ('attachments', 'attachments', true, NULL),
    ('maintenance-photos', 'maintenance-photos', true, 20971520),
    ('spray-sources', 'spray-sources', false, NULL)
ON CONFLICT (id) DO NOTHING;
CREATE POLICY "Allow anon upload maintenance-photos" ON storage.objects FOR INSERT TO anon WITH CHECK (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Allow authenticated upload maintenance-photos" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Allow public read maintenance-photos" ON storage.objects FOR SELECT TO public USING (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Allow service_role manage maintenance-photos" ON storage.objects TO service_role USING (bucket_id = 'maintenance-photos'::text) WITH CHECK (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Attachments 1mt4rzk_0" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'attachments'::text);
CREATE POLICY "Attachments 1mt4rzk_1" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'attachments'::text);
CREATE POLICY "Attachments 1mt4rzk_3" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'attachments'::text);
CREATE POLICY "Public can view maintenance photos" ON storage.objects FOR SELECT TO public USING (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Service role can read maintenance photos" ON storage.objects FOR SELECT TO service_role USING (bucket_id = 'maintenance-photos'::text);
CREATE POLICY "Service role can upload maintenance photos" ON storage.objects FOR INSERT TO service_role WITH CHECK (bucket_id = 'maintenance-photos'::text);
CREATE POLICY spray_sources_authenticated_read ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'spray-sources'::text);
-- <<< wpa-baseline:outside-turfsheet-schema

--
-- PostgreSQL database dump complete
--
