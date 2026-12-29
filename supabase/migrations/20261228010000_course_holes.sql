-- 20261228010000_course_holes
--
-- Purpose: let the superintendent define the course a little further. A
-- per-hole par lives in a new turfsheet.holes table, so the acreage editor and
-- the calculator know a par 3 carries no fairway and the Settings page has a
-- place to set it. hole_count and water_rate_gal_per_acre already sit on
-- course_settings (20261223000000); this card gives them writers in the app.
--
-- New table only. Nothing existing is changed or dropped: no course_settings
-- row is touched, and hole acreage in course_features is untouched.
--
-- Row security and grants match course_settings (20261221000300): every
-- signed-in user reads; Administrator and Superintendent write through the
-- same current_staff_id() role check; anon has no privilege at all.
--
-- Seed: one row per hole, 1..course_settings.hole_count, with par NULL on
-- first use. No par card is seeded: the real card belongs to the course, and
-- the demo course is fictional.
--
-- Rollback: supabase/rollback/20261228010000_course_holes.down.sql
--
-- No BEGIN/COMMIT here: scripts/course/migrate.py owns the transaction.

CREATE TABLE IF NOT EXISTS turfsheet.holes (
    hole_number INTEGER PRIMARY KEY,
    par SMALLINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT holes_hole_number_check CHECK (hole_number BETWEEN 1 AND 27),
    CONSTRAINT holes_par_check CHECK (par IS NULL OR par BETWEEN 3 AND 6)
);

COMMENT ON TABLE turfsheet.holes IS
    'One row per hole: the par the superintendent sets. Par is NULL until set, and a blank par changes nothing on any screen.';
COMMENT ON COLUMN turfsheet.holes.hole_number IS
    'Hole number, 1 to 27. A row above course_settings.hole_count is hidden, not deleted, so shrinking the hole count loses neither the par nor the acreage.';
COMMENT ON COLUMN turfsheet.holes.par IS
    'Par for the hole: 3 to 6, or NULL. A par 3 leaves the fairway cell out of the acreage editor and Fairways is not offered for it in the calculator.';

ALTER TABLE turfsheet.holes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS holes_authenticated_select ON turfsheet.holes;
CREATE POLICY holes_authenticated_select
    ON turfsheet.holes
    FOR SELECT TO authenticated
    USING (true);

DROP POLICY IF EXISTS holes_authenticated_insert ON turfsheet.holes;
CREATE POLICY holes_authenticated_insert
    ON turfsheet.holes
    FOR INSERT TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

DROP POLICY IF EXISTS holes_authenticated_update ON turfsheet.holes;
CREATE POLICY holes_authenticated_update
    ON turfsheet.holes
    FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

DROP POLICY IF EXISTS holes_authenticated_delete ON turfsheet.holes;
CREATE POLICY holes_authenticated_delete
    ON turfsheet.holes
    FOR DELETE TO authenticated
    USING (
        EXISTS (
            SELECT 1
              FROM turfsheet.staff s
             WHERE s.id = turfsheet.current_staff_id()
               AND lower(btrim(s.role)) = ANY (ARRAY['administrator'::text,
                                                     'superintendent'::text])
        )
    );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE turfsheet.holes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE turfsheet.holes TO service_role;

-- The baseline default privileges hand every new turfsheet table to anon as
-- well. course_settings holds no anon grant, so take this one back too.
REVOKE ALL ON TABLE turfsheet.holes FROM anon;

DROP TRIGGER IF EXISTS set_holes_updated_at ON turfsheet.holes;
CREATE TRIGGER set_holes_updated_at
    BEFORE UPDATE ON turfsheet.holes
    FOR EACH ROW
    EXECUTE FUNCTION turfsheet.update_updated_at_column();

-- First use: one row per hole, par NULL. On a fresh build the course row is
-- seeded after migrations, so the fallback is 18 (the column default).
INSERT INTO turfsheet.holes (hole_number)
SELECT generate_series(
    1,
    COALESCE((SELECT hole_count FROM turfsheet.course_settings WHERE id = 1), 18)
)
ON CONFLICT (hole_number) DO NOTHING;

NOTIFY pgrst, 'reload schema';
