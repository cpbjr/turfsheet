--
-- Undo for supabase/migrations/20261221000000_license_tables.sql.
--
-- Drops the apprentice cap trigger and its function, the two period and status
-- functions, and the three license tables. The tables go last because
-- license_credits depends on applicator_licenses, and CASCADE takes the
-- remaining constraints, indexes, policies and the updated_at trigger with
-- them.
--
-- Applied by hand, never by migrate.py. The runner applies migrations forward
-- only.
--

DROP TRIGGER IF EXISTS trg_applicator_licenses_apprentice_cap
    ON turfsheet.applicator_licenses;

DROP FUNCTION IF EXISTS turfsheet.enforce_apprentice_cap();

DROP FUNCTION IF EXISTS turfsheet.license_status(date, date);

DROP FUNCTION IF EXISTS turfsheet.license_period(text, date);

DROP TABLE IF EXISTS turfsheet.applicator_training CASCADE;

DROP TABLE IF EXISTS turfsheet.license_credits CASCADE;

DROP TABLE IF EXISTS turfsheet.applicator_licenses CASCADE;
