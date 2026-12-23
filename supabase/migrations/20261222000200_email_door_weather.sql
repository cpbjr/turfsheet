-- Card 2c: the email door on the demo Tom, plus close-out weather.
-- Depends on card 2a (turfsheet.spray_plans exists).
--
-- turfsheet.email_intake: one row per inbound email on a course Tom mailbox.
-- The Hermes email gateway authenticates the sender against a staff email
-- and lands the message here; the door process turns a confirmed spray_plan
-- intake into a spray plan (entry_source 'email') and closes it with
-- turfsheet.close_tom_plan.
--
-- kind = spray_plan | license_card | certificate | training_sheet
--   (D6: license card and certificate photos arrive through the same Tom
--   door; draft + Confirm stay in the app).
-- status = pending | confirmed | refused.
--
-- turfsheet.spray_plans gains weather_at_spray: the Open-Meteo /v1/forecast
-- hourly row for the spray time at the course's coordinates
-- (start_date = end_date = planned_for; the hour taken from the spray time,
-- never the current hour -- D7), stamped onto the record at close. The fetch
-- itself lives in the door process; this column is where it lands.

CREATE TABLE turfsheet.email_intake (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    staff_id integer REFERENCES turfsheet.staff(id),
    kind text NOT NULL CHECK (kind = ANY (ARRAY['spray_plan'::text,
                                                'license_card'::text,
                                                'certificate'::text,
                                                'training_sheet'::text])),
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    source_media_path text,
    status text NOT NULL DEFAULT 'pending' CHECK (status = ANY (ARRAY['pending'::text,
                                                                     'confirmed'::text,
                                                                     'refused'::text])),
    received_at timestamptz NOT NULL DEFAULT now(),
    confirmed_at timestamptz,
    confirmed_by_staff_id integer REFERENCES turfsheet.staff(id),
    CONSTRAINT email_intake_pkey PRIMARY KEY (id)
);

COMMENT ON COLUMN turfsheet.email_intake.id IS 'The intake row id, generated when the email lands.';
COMMENT ON TABLE turfsheet.email_intake IS 'One row per inbound email on a course Tom mailbox: sender authenticated to a staff email, kind spray_plan/license_card/certificate/training_sheet, status pending/confirmed/refused.';
COMMENT ON COLUMN turfsheet.email_intake.staff_id IS 'The staff member the sender authenticated to, null until sender authentication lands.';
COMMENT ON COLUMN turfsheet.email_intake.kind IS 'What the email carries: spray_plan, license_card, certificate or training_sheet (D6).';
COMMENT ON COLUMN turfsheet.email_intake.payload IS 'The parsed email: sender, subject, body and the planned-for facts when it is a spray plan.';
COMMENT ON COLUMN turfsheet.email_intake.source_media_path IS 'Path on disk to the saved attachment or photo (a notebook photo, a license card, a certificate).';
COMMENT ON COLUMN turfsheet.email_intake.status IS 'pending awaits the door process, confirmed was turned into a record, refused was rejected with a reason.';
COMMENT ON COLUMN turfsheet.email_intake.received_at IS 'When the email arrived at the Tom mailbox.';
COMMENT ON COLUMN turfsheet.email_intake.confirmed_at IS 'When the intake was confirmed into a record.';
COMMENT ON COLUMN turfsheet.email_intake.confirmed_by_staff_id IS 'Who confirmed the intake, if a person did.';

ALTER TABLE turfsheet.spray_plans ADD COLUMN weather_at_spray jsonb;
COMMENT ON COLUMN turfsheet.spray_plans.weather_at_spray IS 'Close-out weather: the Open-Meteo /v1/forecast hourly row for the spray time at the course coordinates (start_date = end_date = planned_for, hour from the spray time -- never the current hour, D7), stamped at close.';

REVOKE ALL ON TABLE turfsheet.email_intake FROM PUBLIC;
REVOKE ALL ON TABLE turfsheet.email_intake FROM anon;
REVOKE ALL ON TABLE turfsheet.email_intake FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE turfsheet.email_intake TO service_role;

ALTER TABLE turfsheet.email_intake ENABLE ROW LEVEL SECURITY;

SELECT 'card 2c migration objects installed' AS note;
