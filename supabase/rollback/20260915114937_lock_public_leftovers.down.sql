-- ROLLBACK for 20260915114937_lock_public_leftovers.sql
-- Date: 2026-09-15
--
-- Restores leftover public tables to the pre-lock state: RLS off, grants to anon
-- and PUBLIC. The three named leftovers had rows and were OPEN to anon.
-- Extra public user tables locked by the forward migration are reopened the same
-- way. Extension-owned tables are left alone.
--
-- This file lives OUTSIDE supabase/migrations/ on purpose. It must never be
-- picked up by a migration run. Run by hand only if the public lock has to be
-- undone. Do not change turfsheet policies or banbury_pin_set_by_token.

BEGIN;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend d
        JOIN pg_extension e ON d.refobjid = e.oid
        WHERE d.objid = c.oid
          AND d.deptype = 'e'
      )
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO anon', r.relname);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO PUBLIC', r.relname);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', r.relname);
  END LOOP;
END $$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO PUBLIC;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

COMMIT;
