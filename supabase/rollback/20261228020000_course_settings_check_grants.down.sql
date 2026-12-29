-- 20261228020000_course_settings_check_grants (down)
--
-- Takes back the execute grants. Note that taking them back restores the
-- earlier state where every signed-in INSERT or UPDATE on course_settings
-- fails the role-list CHECK constraint on these two functions.

REVOKE EXECUTE ON FUNCTION turfsheet.stock_role_list_ok(TEXT[]) FROM authenticated;
REVOKE EXECUTE ON FUNCTION turfsheet.leftover_destinations_ok(TEXT[]) FROM authenticated;
