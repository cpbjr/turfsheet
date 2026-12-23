--
-- Undo for supabase/migrations/20261220200000_notifications_outbox.sql.
--
-- Applied by hand, one statement set at a time, in the order below: the
-- functions and policies that reference the new objects go before the objects
-- themselves. No BEGIN or COMMIT here either, so it can be run inside a
-- transaction the caller owns.
--
-- This restores the exact pre-migration shape:
--   * claim_notifications(), finish_notification() and notification_channels()
--     dropped, which also drops their grants
--   * notifications and notification_preferences dropped, which takes their
--     policies and indexes with them
--   * staff back to no email column
--
-- It cannot restore outbox rows or preferences saved while the tables existed;
-- they go away with the tables. Take a copy first if any of them matter.
--

-- 1. the functions the app and the sender call
DROP FUNCTION turfsheet.finish_notification(uuid, text[], text);

DROP FUNCTION turfsheet.claim_notifications(integer);

DROP FUNCTION turfsheet.notification_channels(integer, text);

-- 2. the tables, child of staff first
DROP TABLE turfsheet.notification_preferences;

DROP TABLE turfsheet.notifications;

-- 3. staff.email
ALTER TABLE turfsheet.staff DROP COLUMN email;
