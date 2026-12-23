--
-- Card 2a: turfsheet.spray_plans, the close function, entry_source 'email' and
-- chemical_products.ppe_text.
--
-- One file, applied by scripts/course/migrate.py. The runner owns the
-- transaction, so this file has no BEGIN, COMMIT, ROLLBACK or END of its own.
-- The matching undo is supabase/rollback/20261222000000_spray_plans.down.sql.
--
-- What this restates (Phase 2 plan decisions D2 to D5):
--   * A plan is not a record. turfsheet.spray_plans holds what is going out,
--     for whom, on which day, and who asked for it. Nothing here may be read as
--     a spray that happened: the applied record is written only when the plan is
--     closed, and closing is the one way a plan becomes 'applied'.
--   * A plan is checked against the license law twice: once when it is written
--     (trg_spray_plans_license_check) and again when it is closed
--     (turfsheet.close_tom_plan). An expired license, a missing license, an
--     apprentice with no supervisor, or a supervisor at the two apprentice cap
--     all refuse the plan at both points, with the reason in the message.
--   * turfsheet.close_tom_plan is the one close path any door can call. It
--     locks the plan row, refuses a second close, refuses to write a second
--     record for the same operator, day and area, and either links an existing
--     record or writes a new one through turfsheet.log_tom_application.
--   * pesticide_applications.entry_source gains 'email', and
--     chemical_products gains ppe_text, the label's PPE box word for word.
--
-- Two amendments to existing objects, and why they are here rather than in a
-- later card. Both are needed for D3's "the close writes the record through
-- log_tom_application" to be true instead of nearly true:
--   * log_tom_application refused any entry_source outside ('tom_photo',
--     'tom_voice', 'tom_text'). A plan carries where the PLAN came from ('form'
--     or 'email'), and the record keeps that same answer, which is what D4's
--     'email' value is for. So the function's accepted set becomes the table's
--     accepted set, exactly: form, email, tom_photo, tom_voice, tom_text. The
--     REI check, the blank product name check and the confirmation requirement
--     are unchanged.
--   * confirmed_via on the record said only 'telegram', and log_tom_application
--     fills it with 'telegram' when the header does not name a channel. A close
--     arrives on a form or by email, and writing 'telegram' onto that record
--     would be a false statement in a compliance record. The check gains 'form'
--     and 'email', and a close passes the plan's own entry_source.
--
-- Choices this file makes, so a later reader does not have to guess:
--   * planned_for and area are nullable, as the plan's column list has them.
--     The trigger still refuses a plan with no day, because the license rule
--     cannot be applied without one, and the close refuses a plan with no area
--     because log_tom_application refuses a record with none.
--   * The license check lives in one function,
--     turfsheet.check_spray_plan_license(), so the trigger and the close cannot
--     drift apart. It is SECURITY DEFINER with a pinned search_path because a
--     caller may not see the operator's or the supervisor's license rows
--     through RLS, and a check that silently saw no licenses would refuse every
--     plan. It only reads and raises.
--   * "The license that covers the planned day wins": a row counts only when
--     period_end is on or after planned_for and period_start (when set) is on or
--     before it. A period that has not started covers nothing, the same rule
--     card 1d applies to a record.
--   * The supervisor cap counts the supervisor's apprentice licenses that
--     cover the planned day, excluding the operator. Excluding the operator
--     means an apprentice their supervisor already holds does not count against
--     the supervision of their own work; what is counted is a third head.
--   * The double-log guard matches area case-insensitively on btrim(), because
--     'Greens 1-9' typed twice by two doors is one area, and it only looks at
--     records created after the plan was written. A record that predates the
--     plan was added with the plan in mind or before it existed; either way it
--     is not a duplicate of this close.
--
-- RLS on spray_plans is service_role only: there is no policy at all, and the
-- grants to anon and authenticated are taken back, because the baseline default
-- privilege hands every new table SELECT, INSERT, UPDATE and DELETE. A plan is
-- read by the app through the service role until Phase 4 builds the screen.
--
-- No row here is course data. Nothing is written to any record by this file.
--

-- ---------------------------------------------------------------------------
-- 1. entry_source learns 'email'
-- ---------------------------------------------------------------------------

-- The spec allows a record to enter by form or by email. The four Tom values
-- stay: a Tom record says which medium Tom read.
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_entry_source_check;

ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_entry_source_check
    CHECK (
        entry_source IS NULL
        OR entry_source = ANY (ARRAY['form'::text,
                                     'email'::text,
                                     'tom_photo'::text,
                                     'tom_voice'::text,
                                     'tom_text'::text])
    );

COMMENT ON COLUMN turfsheet.pesticide_applications.entry_source IS 'How the record entered the log: form, email, tom_photo, tom_voice or tom_text. NULL means it predates source tracking.';

-- ---------------------------------------------------------------------------
-- 2. confirmed_via learns 'form' and 'email'
-- ---------------------------------------------------------------------------

-- The close path writes a record whose confirmation came from the door that
-- closed it. 'telegram' stays for Tom. Null still means the channel was not
-- recorded, which is what every row written before the column existed says.
ALTER TABLE turfsheet.pesticide_applications
    DROP CONSTRAINT IF EXISTS pesticide_applications_confirmed_via_check;

ALTER TABLE turfsheet.pesticide_applications
    ADD CONSTRAINT pesticide_applications_confirmed_via_check
    CHECK (
        confirmed_via IS NULL
        OR confirmed_via = ANY (ARRAY['telegram'::text,
                                      'form'::text,
                                      'email'::text])
    );

COMMENT ON COLUMN turfsheet.pesticide_applications.confirmed_via IS 'Channel the confirmation arrived on: telegram, form or email. Null means the channel was not recorded.';

-- ---------------------------------------------------------------------------
-- 3. log_tom_application accepts the record sources the close path writes
-- ---------------------------------------------------------------------------

-- Unchanged from 20261219000000_tom_provenance.sql except the accepted set and
-- its message. Every other refusal stays exactly as it was: no confirm, no
-- confirmed_at, no date, no area, no lines, no REI, no product name.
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

-- ---------------------------------------------------------------------------
-- 4. turfsheet.spray_plans: the plan, not the record
-- ---------------------------------------------------------------------------

CREATE TABLE turfsheet.spray_plans (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    status text NOT NULL DEFAULT 'planned',
    planned_for date,
    area text,
    method text,
    operator_id integer NOT NULL,
    created_by_staff_id integer NOT NULL,
    supervisor_id integer,
    tank_size_gal numeric,
    carrier_rate text,
    lines jsonb NOT NULL,
    entry_source text NOT NULL,
    instructions text,
    chat_id text,
    message_id text,
    notes text,
    application_id uuid,
    closed_by_staff_id integer,
    closed_at timestamp with time zone,
    void_reason text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT spray_plans_pkey PRIMARY KEY (id),
    CONSTRAINT spray_plans_status_check CHECK (
        status = ANY (ARRAY['planned'::text, 'applied'::text, 'void'::text])
    ),
    -- A plan is applied exactly when a record exists for it, and never before.
    CONSTRAINT spray_plans_applied_needs_record_check CHECK (
        (status = 'applied') = (application_id IS NOT NULL)
    ),
    -- A voided plan says why.
    CONSTRAINT spray_plans_void_needs_reason_check CHECK (
        status <> 'void' OR COALESCE(btrim(void_reason), '') <> ''
    ),
    CONSTRAINT spray_plans_lines_check CHECK (
        jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) >= 1
    ),
    CONSTRAINT spray_plans_entry_source_check CHECK (
        entry_source = ANY (ARRAY['form'::text, 'email'::text])
    ),
    CONSTRAINT spray_plans_operator_id_fkey FOREIGN KEY (operator_id)
        REFERENCES turfsheet.staff(id),
    CONSTRAINT spray_plans_created_by_staff_id_fkey FOREIGN KEY (created_by_staff_id)
        REFERENCES turfsheet.staff(id),
    CONSTRAINT spray_plans_supervisor_id_fkey FOREIGN KEY (supervisor_id)
        REFERENCES turfsheet.staff(id),
    CONSTRAINT spray_plans_closed_by_staff_id_fkey FOREIGN KEY (closed_by_staff_id)
        REFERENCES turfsheet.staff(id),
    -- One record backs at most one plan: a second plan cannot claim the same
    -- spray, and a record can be linked only once.
    CONSTRAINT spray_plans_application_id_fkey FOREIGN KEY (application_id)
        REFERENCES turfsheet.pesticide_applications(id),
    CONSTRAINT spray_plans_application_id_key UNIQUE (application_id)
);

COMMENT ON TABLE turfsheet.spray_plans IS 'A planned spray: what will go out, where, on which day, by whom and who asked for it. Not a record. A plan is closed once, and closing writes or links the one pesticide_applications row it becomes.';
COMMENT ON COLUMN turfsheet.spray_plans.id IS 'Plan id. Generated, so nobody types one.';
COMMENT ON COLUMN turfsheet.spray_plans.status IS 'planned, applied or void. applied means exactly that a record is linked; void needs a reason and has no record.';
COMMENT ON COLUMN turfsheet.spray_plans.planned_for IS 'The day the spray is planned for. The license rule is applied against this date, not against today.';
COMMENT ON COLUMN turfsheet.spray_plans.area IS 'The area as the plan names it, for example Greens 1-9. Copied onto the record at close.';
COMMENT ON COLUMN turfsheet.spray_plans.method IS 'The application method as the plan names it, for example Foliar. Copied onto the record at close unless the closer names another.';
COMMENT ON COLUMN turfsheet.spray_plans.operator_id IS 'The applicator who will do the work. Their license must cover planned_for, at plan time and again at close.';
COMMENT ON COLUMN turfsheet.spray_plans.created_by_staff_id IS 'The person the plan came from, so an emailed plan says whose it is.';
COMMENT ON COLUMN turfsheet.spray_plans.supervisor_id IS 'The supervising professional. Null unless the operator''s license is an apprentice license, and required when it is.';
COMMENT ON COLUMN turfsheet.spray_plans.tank_size_gal IS 'Tank size in gallons, when the plan names one.';
COMMENT ON COLUMN turfsheet.spray_plans.carrier_rate IS 'Carrier rate as the label or the plan states it, for example 2 gal per 1000 sq ft.';
COMMENT ON COLUMN turfsheet.spray_plans.lines IS 'The product lines as a jsonb array, at least one: product_id, product_name, amount_per_tank, application_rate, rate_unit, rei_hours. The array order is the label order.';
COMMENT ON COLUMN turfsheet.spray_plans.entry_source IS 'Where the plan came from: form or email. Copied onto the record at close as the record''s own source.';
COMMENT ON COLUMN turfsheet.spray_plans.instructions IS 'What the person asked for, in their words, for example the mix order.';
COMMENT ON COLUMN turfsheet.spray_plans.chat_id IS 'The chat the plan arrived in, when it came by message. Not used for an emailed plan.';
COMMENT ON COLUMN turfsheet.spray_plans.message_id IS 'The message the plan arrived in, when it came by message. Not used for an emailed plan.';
COMMENT ON COLUMN turfsheet.spray_plans.notes IS 'Anything else the plan should carry, for example the PPE line quoted from the label.';
COMMENT ON COLUMN turfsheet.spray_plans.application_id IS 'The one pesticide_applications row this plan became. Null until close, unique, and never rewritten once set.';
COMMENT ON COLUMN turfsheet.spray_plans.closed_by_staff_id IS 'Who closed the plan.';
COMMENT ON COLUMN turfsheet.spray_plans.closed_at IS 'When the plan was closed.';
COMMENT ON COLUMN turfsheet.spray_plans.void_reason IS 'Why the plan was voided. Required when status is void, meaningless otherwise.';
COMMENT ON COLUMN turfsheet.spray_plans.created_at IS 'When the plan was written. The double-log guard measures a later record against this instant.';

-- ---------------------------------------------------------------------------
-- 5. turfsheet.check_spray_plan_license(): the license law for a plan
-- ---------------------------------------------------------------------------

-- One function, called by the trigger and by the close, so the two cannot say
-- different things. Every refusal names the reason and the person.
CREATE FUNCTION turfsheet.check_spray_plan_license(
    p_operator_id  integer,
    p_planned_for  date,
    p_supervisor_id integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = turfsheet, pg_temp
AS $fn$
DECLARE
    v_operator_has_license boolean;
    v_license_type  text;
    v_license_number text;
    v_supervisor_type text;
    v_supervisor_number text;
    v_other_apprentices integer;
BEGIN
    IF p_operator_id IS NULL THEN
        RAISE EXCEPTION 'a spray plan needs an operator'
            USING ERRCODE = 'check_violation';
    END IF;

    IF p_planned_for IS NULL THEN
        RAISE EXCEPTION 'a spray plan needs the day it is planned for, so the license can be checked against it'
            USING ERRCODE = 'check_violation';
    END IF;

    -- The license that covers the planned day. Ordered so a covering license
    -- sorts first, then the latest one, which is the one a message should name.
    SELECT l.license_type, l.license_number
      INTO v_license_type, v_license_number
      FROM turfsheet.applicator_licenses l
     WHERE l.staff_id = p_operator_id
       AND l.period_end IS NOT NULL
       AND l.period_end >= p_planned_for
       AND (l.period_start IS NULL OR l.period_start <= p_planned_for)
     ORDER BY l.period_end DESC, l.issue_date DESC, l.id DESC
     LIMIT 1;

    IF v_license_type IS NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM turfsheet.applicator_licenses l
             WHERE l.staff_id = p_operator_id
        ) INTO v_operator_has_license;

        IF v_operator_has_license THEN
            RAISE EXCEPTION 'staff % has no license valid on %: the licenses on file are expired or have not started, so no plan can be made for that day. A supervisor does not change this.',
                p_operator_id, p_planned_for
                USING ERRCODE = 'check_violation';
        END IF;

        RAISE EXCEPTION 'staff % holds no applicator license, so no plan can be made for %, supervisor or not',
            p_operator_id, p_planned_for
            USING ERRCODE = 'check_violation';
    END IF;

    -- Professional and private licenses work alone. Only an apprentice needs a
    -- named, valid professional over them.
    IF v_license_type <> 'apprentice' THEN
        RETURN;
    END IF;

    IF p_supervisor_id IS NULL THEN
        RAISE EXCEPTION 'staff % holds apprentice license %, so the plan needs a supervising professional and no supervisor is named',
            p_operator_id, v_license_number
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT l.license_type, l.license_number
      INTO v_supervisor_type, v_supervisor_number
      FROM turfsheet.applicator_licenses l
     WHERE l.staff_id = p_supervisor_id
       AND l.license_type = 'professional'
       AND l.period_end IS NOT NULL
       AND l.period_end >= p_planned_for
       AND (l.period_start IS NULL OR l.period_start <= p_planned_for)
     ORDER BY l.period_end DESC, l.issue_date DESC, l.id DESC
     LIMIT 1;

    IF v_supervisor_type IS NULL THEN
        RAISE EXCEPTION 'supervisor % holds no professional license valid on %, so cannot supervise apprentice license %',
            p_supervisor_id, p_planned_for, v_license_number
            USING ERRCODE = 'check_violation';
    END IF;

    -- The operator is excluded: an apprentice their supervisor already holds
    -- is not a third head. What is counted is someone else's apprentice.
    SELECT count(*)
      INTO v_other_apprentices
      FROM turfsheet.applicator_licenses l
     WHERE l.supervising_professional_id = p_supervisor_id
       AND l.license_type = 'apprentice'
       AND l.staff_id <> p_operator_id
       AND l.period_end IS NOT NULL
       AND l.period_end >= p_planned_for
       AND (l.period_start IS NULL OR l.period_start <= p_planned_for);

    IF v_other_apprentices >= 2 THEN
        RAISE EXCEPTION 'supervisor % (%) already supervises % apprentice(s) with licenses valid on %; the cap is 2',
            p_supervisor_id, v_supervisor_number, v_other_apprentices, p_planned_for
            USING ERRCODE = 'check_violation',
                  HINT = 'Name a professional with room, or move one apprentice to another.';
    END IF;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.check_spray_plan_license(integer, date, integer) IS 'Refuses a plan the license law does not allow: no license, an expired license, an apprentice with no supervisor, a supervisor without a valid professional license, or a supervisor already at two apprentices. Raises check_violation with the reason. Called by both the plan trigger and the close. SECURITY DEFINER so row level security cannot hide a license row and let a plan through.';

REVOKE ALL ON FUNCTION turfsheet.check_spray_plan_license(integer, date, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.check_spray_plan_license(integer, date, integer) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.check_spray_plan_license(integer, date, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.check_spray_plan_license(integer, date, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. The plan trigger
-- ---------------------------------------------------------------------------

CREATE FUNCTION turfsheet.spray_plan_license_check() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
BEGIN
    PERFORM turfsheet.check_spray_plan_license(
        NEW.operator_id, NEW.planned_for, NEW.supervisor_id
    );
    RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.spray_plan_license_check() IS 'BEFORE INSERT on spray_plans: applies turfsheet.check_spray_plan_license() so a plan the license law does not allow is never written.';

REVOKE ALL ON FUNCTION turfsheet.spray_plan_license_check() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.spray_plan_license_check() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.spray_plan_license_check() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.spray_plan_license_check() TO service_role;

-- A trigger function needs no EXECUTE privilege to fire, so taking it back
-- from authenticated above does not disable the rule for the app.
CREATE TRIGGER trg_spray_plans_license_check
    BEFORE INSERT ON turfsheet.spray_plans
    FOR EACH ROW EXECUTE FUNCTION turfsheet.spray_plan_license_check();

-- ---------------------------------------------------------------------------
-- 7. turfsheet.close_tom_plan(): the one close path
-- ---------------------------------------------------------------------------

-- Link mode names the record that already exists; write mode writes one through
-- log_tom_application. Nothing here deletes or rewrites a record.
--
-- The row lock is what makes "close twice" impossible to race. A second caller
-- waits, then finds status 'applied' and is refused with the record id.
CREATE FUNCTION turfsheet.close_tom_plan(
    p_plan_id uuid,
    p_closed_by_staff_id integer,
    p_header jsonb DEFAULT NULL,
    p_lines jsonb DEFAULT NULL,
    p_link_application_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = turfsheet, pg_temp
AS $fn$
DECLARE
    v_plan          turfsheet.spray_plans%ROWTYPE;
    v_header        jsonb;
    v_lines         jsonb;
    v_record_id     uuid;
    v_linked        turfsheet.pesticide_applications%ROWTYPE;
    v_already_id    uuid;
    v_line          RECORD;
BEGIN
    IF p_plan_id IS NULL THEN
        RAISE EXCEPTION 'close_tom_plan needs a plan id'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_closed_by_staff_id IS NULL THEN
        RAISE EXCEPTION 'close_tom_plan needs the staff id of the person closing the plan'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT * INTO v_plan
      FROM turfsheet.spray_plans
     WHERE id = p_plan_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no spray plan %, nothing to close', p_plan_id
            USING ERRCODE = 'no_data_found';
    END IF;

    -- Already closed, either way. The message names the state and the record so
    -- a second caller can see where the first one landed.
    IF v_plan.status <> 'planned' THEN
        RAISE EXCEPTION 'already %, record %',
            v_plan.status, COALESCE(v_plan.application_id::text, 'none')
            USING ERRCODE = 'check_violation';
    END IF;

    -- The license law again, at close time: a license can lapse or a supervisor
    -- can fill up between the plan and the work.
    PERFORM turfsheet.check_spray_plan_license(
        v_plan.operator_id, v_plan.planned_for, v_plan.supervisor_id
    );

    IF p_link_application_id IS NOT NULL THEN
        -- Link mode: the record already exists, written by whoever did the
        -- work. It is not rewritten here, only claimed.
        SELECT * INTO v_linked
          FROM turfsheet.pesticide_applications
         WHERE id = p_link_application_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'no spray record %, nothing to link', p_link_application_id
                USING ERRCODE = 'no_data_found';
        END IF;

        IF v_linked.operator_id IS DISTINCT FROM v_plan.operator_id THEN
            RAISE EXCEPTION 'record % was written for staff %, but plan % is for staff %',
                p_link_application_id, COALESCE(v_linked.operator_id::text, 'nobody'),
                p_plan_id, v_plan.operator_id
                USING ERRCODE = 'check_violation';
        END IF;

        v_record_id := p_link_application_id;
    ELSE
        -- Write mode. The same operator, day and area may already be logged:
        -- that is the double-log Build A guards against, and it is checked
        -- before anything is written.
        SELECT a.id INTO v_already_id
          FROM turfsheet.pesticide_applications a
         WHERE a.operator_id = v_plan.operator_id
           AND a.application_date = v_plan.planned_for
           AND lower(btrim(a.area_applied)) = lower(btrim(v_plan.area))
           AND a.created_at > v_plan.created_at
         ORDER BY a.created_at
         LIMIT 1;

        IF v_already_id IS NOT NULL THEN
            RAISE EXCEPTION 'already logged as %', v_already_id
                USING ERRCODE = 'check_violation',
                      HINT = 'Link that record with p_link_application_id, or void the plan.';
        END IF;

        -- The plan's own facts win over the caller's header, because they are
        -- what the plan was checked against. Everything else the caller sends
        -- (weather, equipment, time) is kept.
        v_header := COALESCE(p_header, '{}'::jsonb) || jsonb_build_object(
            'application_date', v_plan.planned_for,
            'area_applied', v_plan.area,
            'method', COALESCE(p_header->>'method', v_plan.method),
            'operator_id', v_plan.operator_id,
            'entry_source', v_plan.entry_source,
            'confirmed_by_staff_id', p_closed_by_staff_id,
            'confirmed_at', now(),
            'confirmed_via', v_plan.entry_source,
            'notes', COALESCE(p_header->>'notes', v_plan.notes)
        );

        -- What went out, when the closer did not say: the plan's own lines.
        v_lines := COALESCE(p_lines, v_plan.lines);

        IF jsonb_typeof(v_lines) <> 'array' THEN
            RAISE EXCEPTION 'p_lines must be a jsonb array of product lines'
                USING ERRCODE = 'check_violation';
        END IF;

        -- A record line cannot be written without an application rate, and
        -- log_tom_application does not name that one: it would surface as a
        -- bare not-null violation from the product-line insert.
        FOR v_line IN
            SELECT t.ordinality::INTEGER AS line_no, t.value AS body
              FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS t(value, ordinality)
        LOOP
            IF COALESCE(btrim(v_line.body->>'application_rate'), '') = '' THEN
                RAISE EXCEPTION 'product line % has no application rate; a record line cannot be written without one',
                    v_line.line_no
                    USING ERRCODE = 'check_violation';
            END IF;
        END LOOP;

        v_record_id := turfsheet.log_tom_application(v_header, v_lines);
    END IF;

    UPDATE turfsheet.spray_plans
       SET status = 'applied',
           application_id = v_record_id,
           closed_by_staff_id = p_closed_by_staff_id,
           closed_at = now()
     WHERE id = p_plan_id;

    RETURN v_record_id;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid) IS 'Closes one planned spray: locks the row, refuses a plan that is not planned, re-checks the license and supervision at close time, refuses a duplicate for the same operator, day and area, then links the named record or writes one through log_tom_application. Sets the plan applied and returns the record id. Service role only.';

REVOKE ALL ON FUNCTION turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid) FROM anon;
REVOKE ALL ON FUNCTION turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.close_tom_plan(uuid, integer, jsonb, jsonb, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 8. Row level security and grants: service_role only
-- ---------------------------------------------------------------------------

-- RLS is on with no policy at all. service_role bypasses RLS, which is the only
-- way in. The baseline default privilege gave every new table SELECT, INSERT,
-- UPDATE and DELETE to anon and authenticated, so those are taken back here:
-- with no policy they would read nothing, and the grant says so plainly.
ALTER TABLE turfsheet.spray_plans ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE turfsheet.spray_plans FROM PUBLIC;
REVOKE ALL ON TABLE turfsheet.spray_plans FROM anon;
REVOKE ALL ON TABLE turfsheet.spray_plans FROM authenticated;
GRANT ALL ON TABLE turfsheet.spray_plans TO service_role;

-- ---------------------------------------------------------------------------
-- 9. chemical_products.ppe_text: the label's PPE box, word for word
-- ---------------------------------------------------------------------------

-- Nullable and blank until a label photo supplies it. Never written from
-- memory: a plan quotes this column, and a blank gets the "read the label's PPE
-- box" line instead of an invented one.
ALTER TABLE turfsheet.chemical_products
    ADD COLUMN ppe_text text;

COMMENT ON COLUMN turfsheet.chemical_products.ppe_text IS 'The label''s PPE box, word for word, for example "Long-sleeved shirt, chemical-resistant gloves, eye protection". Null until a label photo supplies it; never written from memory.';

NOTIFY pgrst, 'reload schema';
