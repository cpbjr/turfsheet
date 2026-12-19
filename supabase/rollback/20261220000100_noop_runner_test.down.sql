-- Rollback for 20261220000100_noop_runner_test.sql.
--
-- The migration sets the turfsheet schema comment to NULL, which is what it
-- already is, so the rollback states the same thing. Nothing to undo.

COMMENT ON SCHEMA turfsheet IS NULL;
