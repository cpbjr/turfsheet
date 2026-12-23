--
-- Card 0b: state rules, course settings columns, staff logins, retention from
-- the setting.
--
-- One file, applied by scripts/course/migrate.py. The runner owns the
-- transaction, so this file has no BEGIN, COMMIT, ROLLBACK or END of its own.
-- The matching undo is supabase/rollback/
-- 20261220100000_course_settings_logins_retention_rules.down.sql.
--
-- What this restates:
--   * state_rules, state_record_elements, state_license_terms hold what Idaho
--     requires (IDAPA 02.03.03). They are read-only to the app: SELECT to
--     authenticated, no write grant, and no grant at all to anon.
--   * course_settings gains timezone, retention_years, eod_nudge_time and
--     equipment_defaults, a foreign key to its state, and a trigger that
--     refuses a retention below the state minimum.
--   * staff gains login_email, unique on lower(login_email), plus
--     turfsheet.current_staff_id() which maps the JWT email to a staff row.
--   * enforce_pesticide_retention() reads retention_years from the setting
--     instead of the hard-coded 2 years.
--
-- The existing course_settings_authenticated_all policy and its grants stay
-- exactly as they are: Phase 0 does not restrict who may edit the settings
-- (the plan's decision D9). Role limits come with Phase 1.
--
-- No row here is course data. The only rows are the Idaho rule rows, which are
-- the rule itself, cited to the section each one comes from.
--

-- ---------------------------------------------------------------------------
-- 1. The state rule tables
-- ---------------------------------------------------------------------------

CREATE TABLE turfsheet.state_rules (
    state text NOT NULL,
    state_name text NOT NULL,
    retention_min_years integer NOT NULL,
    default_wind_limit_mph numeric NOT NULL,
    citation text NOT NULL,
    source_url text,
    verified_on date NOT NULL,
    CONSTRAINT state_rules_pkey PRIMARY KEY (state),
    CONSTRAINT state_rules_retention_min_years_check CHECK ((retention_min_years >= 1))
);

COMMENT ON TABLE turfsheet.state_rules IS 'One row per state: record retention floor, default wind limit, and the citation each comes from. Read-only to the app.';
COMMENT ON COLUMN turfsheet.state_rules.retention_min_years IS 'IDAPA 02.03.03.101.01 requires spray records kept 2 years in Idaho. course_settings.retention_years may not go below this.';
COMMENT ON COLUMN turfsheet.state_rules.default_wind_limit_mph IS 'IDAPA 02.03.03.400.07: use the label limit, and 10 mph when the label gives none.';

CREATE TABLE turfsheet.state_record_elements (
    state text NOT NULL,
    element_code text NOT NULL,
    label text NOT NULL,
    record_field text NOT NULL,
    citation text NOT NULL,
    CONSTRAINT state_record_elements_pkey PRIMARY KEY (state, element_code),
    CONSTRAINT state_record_elements_state_fkey FOREIGN KEY (state)
        REFERENCES turfsheet.state_rules(state),
    CONSTRAINT state_record_elements_element_code_check CHECK (
        element_code = ANY (ARRAY['a'::text, 'b'::text, 'c'::text, 'd'::text,
                                  'e'::text, 'f'::text, 'g'::text, 'h'::text,
                                  'i'::text, 'j'::text, 'k'::text, 'l'::text,
                                  'm'::text, 'n'::text, 'o'::text])
    )
);

COMMENT ON TABLE turfsheet.state_record_elements IS 'The 15 elements IDAPA 02.03.03.101.01(a) to (o) requires on a spray record, and the column the printed log reads for each.';
COMMENT ON COLUMN turfsheet.state_record_elements.record_field IS 'The real pesticide_applications or pesticide_application_products column the printed log reads. Element (a), the person the spray was for, prints from the course header today, and (c) from the course address, legal description or coordinates.';

CREATE TABLE turfsheet.state_license_terms (
    state text NOT NULL,
    license_type text NOT NULL,
    term_description text NOT NULL,
    term_years integer,
    credits_required integer,
    renewal_notes text,
    citation text NOT NULL,
    CONSTRAINT state_license_terms_pkey PRIMARY KEY (state, license_type),
    CONSTRAINT state_license_terms_state_fkey FOREIGN KEY (state)
        REFERENCES turfsheet.state_rules(state),
    CONSTRAINT state_license_terms_license_type_check CHECK (
        license_type = ANY (ARRAY['professional'::text, 'private'::text,
                                  'apprentice'::text])
    )
);

COMMENT ON TABLE turfsheet.state_license_terms IS 'License term, credits and renewal rules per state and license type, cited to the IDAPA section. Read-only to the app.';

-- Read access for signed-in users only, the same policy shape the baseline
-- uses for its read-only table (pesticide_application_audit_authenticated_read).
ALTER TABLE turfsheet.state_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY state_rules_authenticated_read ON turfsheet.state_rules
    FOR SELECT TO authenticated USING (true);

ALTER TABLE turfsheet.state_record_elements ENABLE ROW LEVEL SECURITY;
CREATE POLICY state_record_elements_authenticated_read ON turfsheet.state_record_elements
    FOR SELECT TO authenticated USING (true);

ALTER TABLE turfsheet.state_license_terms ENABLE ROW LEVEL SECURITY;
CREATE POLICY state_license_terms_authenticated_read ON turfsheet.state_license_terms
    FOR SELECT TO authenticated USING (true);

GRANT SELECT ON TABLE turfsheet.state_rules TO authenticated;
GRANT SELECT ON TABLE turfsheet.state_record_elements TO authenticated;
GRANT SELECT ON TABLE turfsheet.state_license_terms TO authenticated;

GRANT ALL ON TABLE turfsheet.state_rules TO service_role;
GRANT ALL ON TABLE turfsheet.state_record_elements TO service_role;
GRANT ALL ON TABLE turfsheet.state_license_terms TO service_role;

-- The baseline sets ALTER DEFAULT PRIVILEGES ... GRANT SELECT,INSERT,DELETE,UPDATE
-- ON TABLES TO anon, authenticated and service_role in this schema, so a new
-- table arrives with write grants it was never meant to have. Take them back:
-- these three tables are read-only to the app, and anon cannot see them at all.
REVOKE ALL ON TABLE turfsheet.state_rules FROM anon;
REVOKE ALL ON TABLE turfsheet.state_record_elements FROM anon;
REVOKE ALL ON TABLE turfsheet.state_license_terms FROM anon;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON TABLE turfsheet.state_rules FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON TABLE turfsheet.state_record_elements FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON TABLE turfsheet.state_license_terms FROM authenticated;

-- ---------------------------------------------------------------------------
-- 2. Idaho rows
-- ---------------------------------------------------------------------------

-- IDAPA 02.03.03 current chapter, verified 2026-12-19. Section dates run to
-- 7-1-26. Retention from 101.01, wind limit from 400.07.
INSERT INTO turfsheet.state_rules
    (state, state_name, retention_min_years, default_wind_limit_mph, citation,
     source_url, verified_on)
VALUES
    ('ID', 'Idaho', 2, 10, 'IDAPA 02.03.03.101.01 and .400.07',
     'https://proddfmmainsa.blob.core.windows.net/dfm-admin-website/rules/current/02/020303.pdf',
     DATE '2026-12-19');

-- The 15 elements in the order 101.01 lists them. record_field names the
-- column the printed log reads today (see turfsheet-app/src/lib/pesticideLogExport.ts
-- and pesticideExportData.ts).
INSERT INTO turfsheet.state_record_elements
    (state, element_code, label, record_field, citation)
VALUES
    ('ID', 'a', 'Name and address of the person the spray was for',
     'course_settings (header)', 'IDAPA 02.03.03.101.01(a)'),
    ('ID', 'b', 'Property treated',
     'pesticide_applications.area_applied', 'IDAPA 02.03.03.101.01(b)'),
    ('ID', 'c', 'Location of the property treated',
     'course_settings.street_address', 'IDAPA 02.03.03.101.01(c)'),
    ('ID', 'd', 'Size of the area treated',
     'pesticide_applications.area_size', 'IDAPA 02.03.03.101.01(d)'),
    ('ID', 'e', 'Product name',
     'pesticide_application_products.product_name', 'IDAPA 02.03.03.101.01(e)'),
    ('ID', 'f', 'Total amount of product used',
     'pesticide_application_products.total_amount_used', 'IDAPA 02.03.03.101.01(f)'),
    ('ID', 'g', 'EPA registration number',
     'pesticide_application_products.epa_registration_number', 'IDAPA 02.03.03.101.01(g)'),
    ('ID', 'h', 'Date of application',
     'pesticide_applications.application_date', 'IDAPA 02.03.03.101.01(h)'),
    ('ID', 'i', 'Time of application',
     'pesticide_applications.application_time', 'IDAPA 02.03.03.101.01(i)'),
    ('ID', 'j', 'Wind speed',
     'pesticide_applications.wind_speed', 'IDAPA 02.03.03.101.01(j)'),
    ('ID', 'k', 'Wind direction',
     'pesticide_applications.wind_direction', 'IDAPA 02.03.03.101.01(k)'),
    ('ID', 'l', 'Name of the applicator',
     'pesticide_applications.operator_id', 'IDAPA 02.03.03.101.01(l)'),
    ('ID', 'm', 'Applicator license number',
     'pesticide_applications.applicator_license', 'IDAPA 02.03.03.101.01(m)'),
    ('ID', 'n', 'Supervisor of an apprentice applicator',
     'pesticide_applications.supervisor_name', 'IDAPA 02.03.03.101.01(n)'),
    ('ID', 'o', 'Worker protection standard exchange',
     'pesticide_applications.wps_contact_name', 'IDAPA 02.03.03.101.01(o)');

-- License terms from the same chapter. Professional 100.06, private 150.04,
-- apprentice 100.04.
INSERT INTO turfsheet.state_license_terms
    (state, license_type, term_description, term_years, credits_required,
     renewal_notes, citation)
VALUES
    ('ID', 'professional',
     'Professional license: 5 years, starting January 1 after it is first issued and ending December 31 of year five. 40 credits, no carryover.',
     5, 40,
     'Renew no sooner than 45 days before expiry and up to 12 months after.',
     'IDAPA 02.03.03.100.06'),
    ('ID', 'private',
     'Private license: 5 years, April 1 to March 31. 15 credits.',
     5, 15,
     NULL,
     'IDAPA 02.03.03.150.04'),
    ('ID', 'apprentice',
     'Apprentice license: general-use products only, under limited supervision. Expires 2 years after issue and cannot be renewed.',
     2, NULL,
     'No renewal. A supervisor may have at most 2 apprentices. An apprentice cannot supervise.',
     'IDAPA 02.03.03.100.04');

-- ---------------------------------------------------------------------------
-- 3. course_settings: new columns, the state link, the retention floor
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.course_settings
    ADD COLUMN timezone text NOT NULL DEFAULT 'America/Boise',
    ADD COLUMN retention_years integer NOT NULL DEFAULT 3,
    ADD COLUMN eod_nudge_time time NOT NULL DEFAULT '16:00',
    ADD COLUMN equipment_defaults jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN turfsheet.course_settings.retention_years IS 'Years a spray record is kept. Floored at 2 by a check, and at the state minimum by trg_course_settings_state_retention.';
COMMENT ON COLUMN turfsheet.course_settings.eod_nudge_time IS 'Local time for the end-of-day nudge that names plans still open.';
COMMENT ON COLUMN turfsheet.course_settings.equipment_defaults IS 'Default sprayer, nozzle and similar text, as a plain key/value object.';

ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_retention_years_check CHECK ((retention_years >= 2));

ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_state_fkey FOREIGN KEY (state)
        REFERENCES turfsheet.state_rules(state);

-- Refuses a retention lower than the state's floor, with a plain message. A
-- check constraint cannot read another table, so this is a trigger. Security
-- invoker: the caller's own privileges apply, and it reads a table the
-- authenticated role may already select.
CREATE FUNCTION turfsheet.enforce_state_retention_minimum() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
DECLARE
    state_min integer;
BEGIN
    SELECT retention_min_years INTO state_min
      FROM turfsheet.state_rules
     WHERE state = NEW.state;

    IF state_min IS NOT NULL AND NEW.retention_years < state_min THEN
        RAISE EXCEPTION
            'Retention is set to % years, below the % year minimum for state %.',
            NEW.retention_years, state_min, NEW.state
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.enforce_state_retention_minimum() IS 'Refuses course_settings.retention_years below the state minimum (state_rules.retention_min_years).';

CREATE TRIGGER trg_course_settings_state_retention
    BEFORE INSERT OR UPDATE ON turfsheet.course_settings
    FOR EACH ROW EXECUTE FUNCTION turfsheet.enforce_state_retention_minimum();

-- ---------------------------------------------------------------------------
-- 4. staff.login_email and the JWT to staff link
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.staff ADD COLUMN login_email text;

COMMENT ON COLUMN turfsheet.staff.login_email IS 'The GoTrue login this staff row belongs to. Stored lower-cased by the app and matched lower-cased here.';

-- Case-insensitive uniqueness. A null login_email is not a duplicate: the
-- demo has staff with no login yet, and Postgres allows many nulls in a unique
-- index.
CREATE UNIQUE INDEX idx_staff_login_email_lower
    ON turfsheet.staff USING btree (lower(login_email));

-- The id of the staff row whose login matches the signed-in email. Null when
-- the email is missing or matches nobody. Security invoker, stable, no read of
-- auth.users: GoTrue has already verified the email in the token.
CREATE FUNCTION turfsheet.current_staff_id() RETURNS integer
    LANGUAGE sql
    STABLE
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    SELECT s.id
      FROM turfsheet.staff s
     WHERE s.login_email IS NOT NULL
       AND lower(s.login_email) = lower(auth.jwt() ->> 'email')
     LIMIT 1;
$fn$;

COMMENT ON FUNCTION turfsheet.current_staff_id() IS 'The staff row for the signed-in login, matched on lower(login_email) against the JWT email. Null when there is no match.';

-- Functions are executable by PUBLIC when they are created, so PUBLIC and anon
-- are revoked explicitly.
REVOKE ALL ON FUNCTION turfsheet.current_staff_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION turfsheet.current_staff_id() TO authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.current_staff_id() TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Retention reads the setting
-- ---------------------------------------------------------------------------

-- Same trigger, same name, same attachment (trg_pesticide_applications_retention
-- on turfsheet.pesticide_applications). Only the number moved: it now comes
-- from course_settings.retention_years, with 3 when the row or value is
-- missing. The error keeps its shape and still cites IDAPA 02.03.03.101.01.
CREATE OR REPLACE FUNCTION turfsheet.enforce_pesticide_retention() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY INVOKER
    AS $fn$
DECLARE
    years integer;
BEGIN
    SELECT retention_years INTO years
      FROM turfsheet.course_settings
     WHERE id = 1;

    years := coalesce(years, 3);

    IF OLD.application_date > (CURRENT_DATE - make_interval(years => years)) THEN
        RAISE EXCEPTION
            'Cannot delete a pesticide record dated %. Idaho requires these records be kept % years (IDAPA 02.03.03.101.01). Correct the record instead of deleting it.',
            OLD.application_date,
            years
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN OLD;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.enforce_pesticide_retention() IS 'Refuses deleting a pesticide record newer than course_settings.retention_years (IDAPA 02.03.03.101.01). Falls back to 3 years when the setting is missing.';
