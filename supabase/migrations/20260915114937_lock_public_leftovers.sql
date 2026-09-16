-- Migration: lock leftover public tables (rls_disabled_in_public)
-- Date: 2026-09-15
-- Plan: .agent/Tasks/Implementation/2026-09-15-lock-public-leftovers.md
-- Rollback: supabase/rollback/20260915114937_lock_public_leftovers.down.sql
--
-- Live leftover public.staff, public.jobs, and public.daily_costs still have rows
-- and are readable with the TurfSheet anon key. Do not drop them.
--
-- ENABLE ROW LEVEL SECURITY on every user table in public. Revoke anon and PUBLIC.
-- Keep service_role. Do not add USING (true) policies for anon.
-- Extra public user tables found at apply time are locked too (NOTICE names them).
-- Extension-owned tables (PostGIS etc.) are skipped.
--
-- Do not change turfsheet policies or banbury_pin_set_by_token.
-- DO NOT APPLY WITH `supabase db push`. Apply is ship. Christopher says ship.

BEGIN;

DO $$
DECLARE
  r record;
  extra text[] := ARRAY[]::text[];
  known text[] := ARRAY['staff', 'jobs', 'daily_costs'];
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
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', r.relname);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', r.relname);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', r.relname);
    IF NOT (r.relname = ANY (known)) THEN
      extra := array_append(extra, r.relname);
    END IF;
  END LOOP;

  RAISE NOTICE 'locked extra public user tables: %', extra;
END $$;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

DO $$
BEGIN
  IF NOT has_function_privilege('anon', 'turfsheet.banbury_pin_set_by_token(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon lost EXECUTE on banbury_pin_set_by_token - pin handouts would break';
  END IF;
END $$;

COMMIT;
