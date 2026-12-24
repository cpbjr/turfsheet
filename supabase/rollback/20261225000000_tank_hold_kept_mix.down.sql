--
-- Rollback for: 20261225000000_tank_hold_kept_mix.sql
--
-- Drops the kept-mix table and the five tank hold columns on
-- turfsheet.chemical_products.
--
-- Lives outside supabase/migrations/ so a migration run can never pick it up.
-- No BEGIN, COMMIT or ROLLBACK: the caller owns the transaction, the same rule
-- every file after the baseline follows.
--
-- What this loses: every kept-mix row (the gallons still in a tank, the day they
-- were kept, the record that kept them and the record that spent them), and the
-- tank hold on every product (the kind, the hours, the label wording, the link it
-- was read from and whether it was a recommendation). The pesticide records and
-- their product lines are untouched: the printed log still reads, and every
-- product goes back to reading "not checked".
--
-- The refusal runs first, so a rollback onto a tank that is holding mix says what
-- would be lost instead of quietly throwing it away.

-- ---------------------------------------------------------------------------
-- 1. Refuse while the kept table holds rows this rollback would drop
-- ---------------------------------------------------------------------------

DO $undo$
DECLARE
    v_count integer;
BEGIN
    IF to_regclass('turfsheet.kept_mixes') IS NOT NULL THEN
        EXECUTE 'SELECT count(*) FROM turfsheet.kept_mixes' INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % kept mix row(s) exist, and this rollback drops the whole table. Decide those gallons first.', v_count;
        END IF;
    END IF;
END
$undo$;

-- ---------------------------------------------------------------------------
-- 2. The kept-mix table
-- ---------------------------------------------------------------------------

DROP TABLE IF EXISTS turfsheet.kept_mixes;

-- ---------------------------------------------------------------------------
-- 3. The tank hold on every product
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_tank_hold_kind_check;
ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_tank_hold_hours_check;

ALTER TABLE turfsheet.chemical_products
    DROP COLUMN IF EXISTS tank_hold_kind,
    DROP COLUMN IF EXISTS tank_hold_hours,
    DROP COLUMN IF EXISTS tank_hold_wording,
    DROP COLUMN IF EXISTS tank_hold_source_url,
    DROP COLUMN IF EXISTS tank_hold_is_recommendation;

NOTIFY pgrst, 'reload schema';
