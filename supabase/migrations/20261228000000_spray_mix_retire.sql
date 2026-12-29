-- 20261228000000_spray_mix_retire
--
-- Purpose: let a saved spray mix be retired instead of deleted, so a mix that
-- is no longer used stops appearing in the calculator's Load Saved list and in
-- the Mixes tab while its history stays readable.
--
-- Additive only: one nullable column and one trigger. No row is changed, nothing
-- is dropped, and NULL (the value on every existing row) means active, so the
-- current behaviour is unchanged until somebody retires a mix.
--
-- Rollback: supabase/rollback/20261228000000_spray_mix_retire.down.sql
--
-- No BEGIN/COMMIT here: scripts/course/migrate.py owns the transaction.

ALTER TABLE turfsheet.spray_mix_templates
    ADD COLUMN IF NOT EXISTS retired_at TIMESTAMPTZ;

COMMENT ON COLUMN turfsheet.spray_mix_templates.retired_at IS
    'When the mix was retired. NULL means active. A retired mix is hidden from the calculator Load Saved list and from the Mixes tab unless retired mixes are shown. Restoring clears it.';

-- The table had no updated_at trigger. An edit through the Mixes tab sends only
-- the fields it changes, so the timestamp is bumped here, not by the app.
DROP TRIGGER IF EXISTS set_spray_mix_templates_updated_at ON turfsheet.spray_mix_templates;
CREATE TRIGGER set_spray_mix_templates_updated_at
    BEFORE UPDATE ON turfsheet.spray_mix_templates
    FOR EACH ROW
    EXECUTE FUNCTION turfsheet.update_updated_at_column();

NOTIFY pgrst, 'reload schema';
