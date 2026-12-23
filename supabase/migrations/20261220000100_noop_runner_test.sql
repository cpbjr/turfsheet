-- 20261220000100_noop_runner_test.sql
--
-- The runner's no-op test file. It exists so the migration runner can be proven
-- end to end against the demo database: dry run rolls back, a real run writes a
-- ledger row, a second run is skipped.
--
-- It changes nothing. The card asked for
--   COMMENT ON SCHEMA turfsheet IS '<the exact existing comment text>'
-- and the exact existing state is no comment at all: the live schema dump holds
-- no COMMENT ON SCHEMA statement for turfsheet (checked with
-- `grep -c 'COMMENT ON SCHEMA' live-turfsheet-schema.sql` -> 0). Setting the
-- comment to NULL is therefore the same statement the card asked for, with the
-- existing text being "none".
--
-- The rollback file beside this one repeats the statement, so the pair is a
-- true no-op in both directions.

COMMENT ON SCHEMA turfsheet IS NULL;
