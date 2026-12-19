# Test-row delete vs Idaho retention trigger

## Trigger
- `turfsheet.trg_pesticide_applications_retention`
- Function `turfsheet.enforce_pesticide_retention()`
- BEFORE DELETE on `pesticide_applications`
- Raises `23514` / check_violation if `OLD.application_date > CURRENT_DATE - 2 years`
- Message cites IDAPA 02.03.03.101.01

## Do not
- Delete real applications.
- Leave the trigger disabled.
- Expect `public.execute_sql` to run `ALTER TABLE … DISABLE TRIGGER` or `BEGIN` — it `EXECUTE … INTO jsonb` only.

## Allowed path (admin + user explicitly said these are tests)
1. Confirm rows are labeled tests (notes / `[LICENSE TEST]` / `[VOID TEST]`).
2. PATCH those header UUIDs only: `application_date` → `2000-01-01`.
3. DELETE `pesticide_application_products?application_id=in.(…)`.
4. DELETE `pesticide_applications?id=eq.<uuid>` each header.
5. GET the UUIDs — must be empty.

Verified 2026-08-19 on license-test `5e154b12-…` and Aug 13 void `42c365d1-…`.
