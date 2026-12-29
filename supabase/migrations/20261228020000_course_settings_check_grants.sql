-- 20261228020000_course_settings_check_grants
--
-- Purpose: course_settings carries two CHECK constraints that call a helper
-- function (stock_role_list_ok, leftover_destinations_ok). 20261224000000
-- revoked EXECUTE on both from PUBLIC and granted it to nobody, and a CHECK
-- constraint runs as the signed-in role. Every INSERT or UPDATE on
-- course_settings by an authenticated user therefore fails with
-- "permission denied for function stock_role_list_ok" (42501), so the Settings
-- page could not save hole_count, water_rate_gal_per_acre or anything else
-- without SQL.
--
-- Both functions are pure validation over the new row and leak nothing. Grant
-- EXECUTE to authenticated, the role the Settings write policy already lets
-- through for Administrator and Superintendent. service_role keeps its own
-- privileges. anon gets nothing, matching course_settings.
--
-- Rollback: supabase/rollback/20261228020000_course_settings_check_grants.down.sql

GRANT EXECUTE ON FUNCTION turfsheet.stock_role_list_ok(TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.leftover_destinations_ok(TEXT[]) TO authenticated;
