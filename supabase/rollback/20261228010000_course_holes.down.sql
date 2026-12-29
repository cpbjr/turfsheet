-- 20261228010000_course_holes (down)
--
-- Undoes the per-hole par table. Every par the superintendent entered is lost
-- with the table; hole acreage stays in course_features and
-- course_settings.hole_count stays as it is. The table's policies, grants and
-- updated_at trigger go with the drop.

DROP TABLE IF EXISTS turfsheet.holes;

NOTIFY pgrst, 'reload schema';
