# Implementation Plan: Demo Stack DB Password Fix

## Task Overview
Fix `scripts/course/build-demo.sh` so the Supabase demo stack starts with the generated database password already in place, eliminating the restart loops in storage, realtime, and analytics containers caused by post-start password changes.

## Problem
Current flow:
1. `supabase start` creates stack with CLI default password (`postgres`)
2. Script runs `ALTER ROLE postgres PASSWORD ...` and `ALTER ROLE supabase_admin PASSWORD ...` 
3. Containers started in step 1 keep old credentials in `DATABASE_URL`/`VECTOR_DATABASE_URL` env vars
4. Storage, realtime, analytics containers fail auth and restart forever

## Solution
Use Supabase CLI's `db.password` config setting with `env()` reference, same pattern as `auth.jwt_secret`.

## Files to Modify

### 1. `courses/demo/supabase/config.toml`
Add `password = "env(TURFSHEET_DEMO_DB_PASSWORD)"` to `[db]` section.

### 2. `scripts/course/build-demo.sh`
- Export `TURFSHEET_DEMO_DB_PASSWORD` before `supabase start` (after JWT secret export)
- Remove `CLI_DEFAULT_DB_PASSWORD` constant
- Change initial `PGPW` and `PGUSER_ROLE` to use generated password from start
- Remove step 5 (ALTER ROLE password changes) entirely
- Update comments to reflect new flow

## Step-by-Step Implementation

### config.toml change
```toml
[db]
port = 54332
shadow_port = 54339
major_version = 17
password = "env(TURFSHEET_DEMO_DB_PASSWORD)"  # NEW LINE
```

### build-demo.sh changes
1. After line 76 (`export TURFSHEET_DEMO_JWT_SECRET="$JWT_SECRET"`), add:
   ```bash
   export TURFSHEET_DEMO_DB_PASSWORD="$DB_PASSWORD"
   ```

2. Remove line 45: `CLI_DEFAULT_DB_PASSWORD="postgres"`

3. Line 151: Change `PGPW="$CLI_DEFAULT_DB_PASSWORD"` to `PGPW="$DB_PASSWORD"`

4. Lines 174-175: Keep `PGUSER_ROLE="supabase_admin"` for superuser grant, but password is already the generated one

5. Remove lines 189-201 (entire step 5 "Replace the CLI default password on both roles")

6. Renumber subsequent steps (6→5, 7→6, 8→7, 9→8)

7. Update step comments and say() messages accordingly

## Testing Plan
1. Run `bash scripts/course/build-demo.sh` on beelink
2. Verify all containers `Up` with stable `RestartCount` over 5 minutes:
   ```bash
   docker ps -a --filter label=com.supabase.cli.project=turfsheet-demo --format '{{.Names}}\t{{.Status}}'
   ```
3. Verify zero `password authentication failed` in logs:
   ```bash
   docker logs --tail 20 supabase_storage_turfsheet-demo | grep -i "password authentication failed"
   ```
4. Verify postgres accepts generated password, rejects CLI default:
   ```bash
   PGPASSWORD="$(cat ~/.config/turfsheet-demo/db-password)" psql -h 10.0.1.77 -p 54332 -U postgres -d postgres -c "SELECT 1"
   PGPASSWORD="postgres" psql -h 10.0.1.77 -p 54332 -U postgres -d postgres -c "SELECT 1"  # should fail
   ```
5. Verify `git status --porcelain` clean (no secrets in repo)
6. Run `scripts/course/verify-baseline.sh` - should pass
7. Run build a second time back-to-back - same result

## Constraints
- No changes to Banbury/live project
- No push to origin/main
- Demo volume wipe is expected/allowed
- No hand-editing running containers
- Secrets stay out of repo and process argv

## Rollback
If issues arise, revert both files to current state. The demo stack is ephemeral.