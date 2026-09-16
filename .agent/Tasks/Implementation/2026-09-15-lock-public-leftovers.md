# Lock leftover public tables

**Date:** 2026-09-15
**Status:** plan only. Not built. Wait for Christopher to approve, then Cody.
**Branch when coding:** `feature/lock-public-leftovers`
**Repo:** `/home/wpauser/src/turfsheet`
**Supabase:** `klyzdnocgrvassppripi` (White Pine Projects). Never CC `cfwaefobqjouyglocuyh`.

---

## Outcome

Stop the Supabase `rls_disabled_in_public` emails. Close anon read/write on leftover `public` tables. Leave `turfsheet` lockdown and the pin-handout RPC alone.

---

## Facts already checked

Advisor email is this project, not Command Center.

Live TurfSheet schema is locked. Anon against `turfsheet.staff` and `turfsheet.jobs` is `401 permission denied`.

Leftover `public` tables are still in the PostgREST cache and readable with the bundled anon key:

| table | anon | row count (Content-Range) |
|-------|------|---------------------------|
| `public.staff` | 206 | 3 |
| `public.jobs` | 206 | 3 |
| `public.daily_costs` | 206 | 3 |

Nothing else from a name probe was exposed. There may still be `public` tables that are not in the API cache. Those still trip the email. The migration must cover every user table in `public`, not only the three.

`turfsheet-app/.env.local` points at this project. The Hermes shell `SUPABASE_URL` points at CC. Any verify command must ignore inherited `SUPABASE_URL` / `SUPABASE_ANON_KEY`.

Do not print row payloads. Counts and status codes only.

---

## Approach

Do not drop tables that still have rows.

1. Fail test first. New script hits `public.staff`, `public.jobs`, `public.daily_costs` with the TurfSheet anon key. Counts only. Today those three are OPEN. After the migration they must be `401`/`403` or gone from the cache.
2. Migration enables RLS on every user table in `public`. Revoke `anon` and `PUBLIC` table rights. Keep `service_role`. Do not add `USING (true)` policies for anon.
3. Re-run `scripts/verify-anon-lockdown.mjs` against TurfSheet (not CC). TurfSheet tables stay locked. Pin RPC stays reachable.
4. Apply on live only via Studio SQL or `db query --linked -f`. Never `npx supabase db push`.

Empty `public` tables found at apply time may be dropped. The three named tables have rows, so they get locked, not dropped.

---

## Files

Touch only these unless a test forces one more:

- `supabase/migrations/20260915HHMMSS_lock_public_leftovers.sql`
- `supabase/rollback/20260915HHMMSS_lock_public_leftovers.down.sql` (outside `migrations/` so a later run cannot reopen)
- `scripts/verify-public-anon.mjs` (new)
- `scripts/verify-anon-lockdown.mjs` only if it still trusts shell `SUPABASE_URL` and that would keep pointing at CC

Never `git add .`. Untracked paused migrations sit under `supabase/migrations/`.

---

## Test command

From `/home/wpauser/src/turfsheet`:

```
env -u SUPABASE_URL -u SUPABASE_ANON_KEY node scripts/verify-public-anon.mjs
```

**Today (must fail / OPEN):** anon can read `public.staff`, `public.jobs`, `public.daily_costs`. Exit non-zero while any of those is OPEN.

**Done-when (must pass):** those three are not readable by anon. Exit 0.

Also run:

```
env -u SUPABASE_URL -u SUPABASE_ANON_KEY node scripts/verify-anon-lockdown.mjs
```

TurfSheet tables stay LOCKED. Pin RPC must not become DENIED. Shell CC env must not be what this hits.

Cody writes the fail test, runs it red, then the migration, then the same commands green. Paste both.

---

## Hard stops

- No production SQL until Christopher approves this plan.
- Oscar does not write the migration. Cody implements. Ricky reviews.
- Do not `npx supabase db push`.
- Do not `git add .`.
- Do not change `turfsheet` policies or `banbury_pin_set_by_token`.
- Do not dump table rows in chat or in the test output.
- Do not drop `public.staff`, `public.jobs`, or `public.daily_costs` while they have rows.
- Do not enable RLS with open anon policies just to silence the email.
- Do not use CC project `cfwaefobqjouyglocuyh`.
- If a live SQL list finds extra `public` tables, lock those too. Name them in the report. Do not skip them.

---

## Coding loop

1. Christopher approves this file.
2. Oscar checks out `feature/lock-public-leftovers` from current `main`.
3. Cody implements on that branch.
4. Ricky reviews the diff and the same tests.
5. Christopher says ship. Apply the SQL on live. Oscar does not ship.
