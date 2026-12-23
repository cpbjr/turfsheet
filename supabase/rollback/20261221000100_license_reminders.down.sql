--
-- Undo for supabase/migrations/20261221000100_license_reminders.sql.
--
-- Drops the reminder function and the outbox index that served its idempotency
-- lookups. The outbox rows the function queued stay: they are delivered or
-- finished by the sender, and deleting them would rewrite outbox history.
--
-- Applied by hand, never by migrate.py. The runner applies migrations forward
-- only.
--

DROP FUNCTION IF EXISTS turfsheet.create_license_reminders();

DROP INDEX IF EXISTS turfsheet.idx_notifications_license_event;
