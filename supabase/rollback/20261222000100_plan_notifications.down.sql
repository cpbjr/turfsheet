-- Rollback for card 2b: plan notifications.
-- Removes the trigger and the three notification functions.

DROP TRIGGER IF EXISTS trg_spray_plans_plan_assigned ON turfsheet.spray_plans;
DROP FUNCTION IF EXISTS turfsheet.alert_on_new_plan();
DROP FUNCTION IF EXISTS turfsheet.end_of_day_nudge();
DROP FUNCTION IF EXISTS turfsheet.past_due_plans();

SELECT 'card 2b migration objects removed' AS note;
