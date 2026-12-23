--
-- Rollback for: 20261224000000_inventory_stock.sql
--
-- Drops the stock ledger, the on-hand view, the spray subtraction trigger, the
-- permission functions, the new product columns and the new course settings.
--
-- Lives outside supabase/migrations/ so a migration run can never pick it up.
-- No BEGIN, COMMIT or ROLLBACK: the caller owns the transaction, the same rule
-- every file after the baseline follows.
--
-- What this loses: every stock move (received, sprayed, corrected and reversal
-- rows), the unit, package size, package name and liquid-or-dry marker on every
-- product, the two permission lists and the leftover destination list on the
-- course row, and the stock_excluded flag on a record. The pesticide records and
-- their product lines are untouched: the printed totals still read.
--
-- The refusals run first, so a rollback onto a shed that has been counted says
-- what would be lost instead of quietly deleting it.

-- ---------------------------------------------------------------------------
-- 1. Refuse while the ledger holds rows this rollback would drop
-- ---------------------------------------------------------------------------

DO $undo$
DECLARE
    v_count integer;
BEGIN
    IF to_regclass('turfsheet.stock_moves') IS NOT NULL THEN
        EXECUTE 'SELECT count(*) FROM turfsheet.stock_moves' INTO v_count;
        IF v_count > 0 THEN
            RAISE EXCEPTION 'Refusing to roll back: % stock move(s) exist, and this rollback drops the whole ledger. Decide those counts first.', v_count;
        END IF;
    END IF;
END
$undo$;

-- ---------------------------------------------------------------------------
-- 2. The spray subtraction
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS record_spray_stock_move
    ON turfsheet.pesticide_application_products;
DROP FUNCTION IF EXISTS turfsheet.record_spray_stock_move();

-- ---------------------------------------------------------------------------
-- 3. The ledger and the reader
-- ---------------------------------------------------------------------------

-- The triggers go before their table: DROP TRIGGER on a table that no longer
-- exists is an error, not a no-op.
DROP TRIGGER IF EXISTS trg_stock_moves_stamp_writer ON turfsheet.stock_moves;
DROP VIEW IF EXISTS turfsheet.inventory_on_hand;
DROP TABLE IF EXISTS turfsheet.stock_moves;

DROP FUNCTION IF EXISTS turfsheet.stock_moves_stamp_writer();
DROP FUNCTION IF EXISTS turfsheet.may_write_stock_move(TEXT);

-- ---------------------------------------------------------------------------
-- 4. Product columns
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_stock_unit_check;
ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_liquid_or_dry_check;
ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_package_size_check;

ALTER TABLE turfsheet.chemical_products
    DROP COLUMN IF EXISTS stock_unit,
    DROP COLUMN IF EXISTS liquid_or_dry,
    DROP COLUMN IF EXISTS package_size,
    DROP COLUMN IF EXISTS package_name;

-- ---------------------------------------------------------------------------
-- 5. Course settings and the record flag
-- ---------------------------------------------------------------------------

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_inventory_receive_roles_check;
ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_inventory_correct_roles_check;
ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_leftover_destinations_check;

ALTER TABLE turfsheet.course_settings
    DROP COLUMN IF EXISTS inventory_receive_roles,
    DROP COLUMN IF EXISTS inventory_correct_roles,
    DROP COLUMN IF EXISTS leftover_destinations;

DROP FUNCTION IF EXISTS turfsheet.stock_role_list_ok(TEXT[]);
DROP FUNCTION IF EXISTS turfsheet.leftover_destinations_ok(TEXT[]);

ALTER TABLE turfsheet.pesticide_applications
    DROP COLUMN IF EXISTS stock_excluded;

NOTIFY pgrst, 'reload schema';
