-- Migration: Inventory stock: a move ledger, on hand, and subtraction in the database
-- Date: 2026-12-24
-- Purpose: The shed's count changes in three ways (received, sprayed,
--          corrected) and every change is its own row. On hand is never a
--          stored running column: it is the latest shed count plus the moves
--          after it, computed by turfsheet.inventory_on_hand. A saved spray
--          subtracts in the same transaction as its lines, through an AFTER
--          trigger on turfsheet.pesticide_application_products, so a record from
--          the app and a record from Old Tom's log_tom_application behave the
--          same. Permissions to receive and to correct counts are course data in
--          course_settings and are enforced by row level security, not only by
--          the browser.
-- Rollback: supabase/rollback/20261224000000_inventory_stock.down.sql
--
-- Additive only. Nothing is dropped, renamed or repurposed. Every existing
-- column, table, function and policy keeps working, so the live app is
-- unaffected until BanBury moves separately.
--
-- A spray record is never refused over stock. The trigger makes no move when it
-- cannot work the amount out (no product, no numeric total, a weight against a
-- volume, a leftover record marked stock_excluded) and raises nothing that would
-- abort the save. The line shows as "not counted" in the app, which is the
-- honest answer: the spray happened.
--
-- Runner owns the transaction: no BEGIN or COMMIT here.

-- ============================================================
-- 1. chemical_products: the unit the shed counts in, and the package
-- ============================================================

-- oz is ambiguous on a label (weight or fluid), so a product also says whether
-- it is a liquid or a dry product. The unit group a conversion is allowed to
-- cross is decided by the unit itself, never by the product.
ALTER TABLE turfsheet.chemical_products
    ADD COLUMN IF NOT EXISTS stock_unit TEXT NOT NULL DEFAULT 'lbs',
    ADD COLUMN IF NOT EXISTS liquid_or_dry TEXT,
    ADD COLUMN IF NOT EXISTS package_size NUMERIC(10,3),
    ADD COLUMN IF NOT EXISTS package_name TEXT;

ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_stock_unit_check;
ALTER TABLE turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_stock_unit_check
    CHECK (stock_unit IN ('lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz'));

ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_liquid_or_dry_check;
ALTER TABLE turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_liquid_or_dry_check
    CHECK (liquid_or_dry IS NULL OR liquid_or_dry IN ('liquid', 'dry'));

ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_package_size_check;
ALTER TABLE turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_package_size_check
    CHECK (package_size IS NULL OR package_size > 0);

COMMENT ON COLUMN turfsheet.chemical_products.stock_unit IS
    'The unit this product''s stock is counted in: lbs, oz, gal, qt, pt or fl oz. Course data: a bag of 50 lbs is 50 lbs whatever the label rate says.';
COMMENT ON COLUMN turfsheet.chemical_products.liquid_or_dry IS
    'liquid or dry, or null when nobody has said. oz is ambiguous on a label, so this is what tells a person reading the shelf which one an ounce means.';
COMMENT ON COLUMN turfsheet.chemical_products.package_size IS
    'How much one package holds, in stock_unit. 50 for a 50 lb bag. Null when the shed does not count whole packages.';
COMMENT ON COLUMN turfsheet.chemical_products.package_name IS
    'What one package is called: bag, jug, case, tote.';

-- ============================================================
-- 2. course_settings: who may receive, who may correct, where leftover goes
-- ============================================================

-- Permissions are course data, never constants in code. There is no
-- Administrator role in this course: the superintendent and the assistant
-- superintendent correct counts, and every signed-in staff member may receive.
-- The course can change both lists.
--
-- Defaults follow the staff_role enum's spelling, which is what the schema's own
-- vocabulary says ('Superintendant'). A course whose staff rows carry another
-- spelling sets its own list, which is exactly what the demo seed does.
ALTER TABLE turfsheet.course_settings
    ADD COLUMN IF NOT EXISTS inventory_receive_roles TEXT[] NOT NULL
        DEFAULT ARRAY['Superintendant', 'Assistant Superintendant', 'Mechanic',
                      'Senior Staff Member', 'Staff Member', 'Temporary Staff Member'],
    ADD COLUMN IF NOT EXISTS inventory_correct_roles TEXT[] NOT NULL
        DEFAULT ARRAY['Superintendant', 'Assistant Superintendant'],
    ADD COLUMN IF NOT EXISTS leftover_destinations TEXT[] NOT NULL
        DEFAULT ARRAY['keep for the next spray', 'rough', 'driving range', 'other'];

-- A role list is checked against the vocabulary the staff table actually uses:
-- the staff_role enum labels plus the text roles carried by this app's staff
-- rows. Anything else is a typo that would silently lock a person out, so it is
-- refused at the column. Case and padding are ignored, the same way the settings
-- write policy reads a role.
CREATE OR REPLACE FUNCTION turfsheet.stock_role_list_ok(p_roles TEXT[]) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    SET search_path = turfsheet, pg_temp
    AS $fn$
    SELECT p_roles IS NOT NULL
       AND NOT EXISTS (
            SELECT 1
              FROM unnest(p_roles) AS r
             WHERE btrim(r) = ''
                OR lower(btrim(r)) <> ALL (ARRAY[
                    -- the staff_role enum's labels
                    'superintendant', 'assistant superintendant', 'mechanic',
                    'senior staff member', 'staff member', 'temporary staff member',
                    -- text roles this app's staff rows carry
                    'superintendent', 'assistant superintendent', 'administrator',
                    'applicator', 'apprentice applicator', 'crew member'
                ]::text[])
       );
$fn$;

COMMENT ON FUNCTION turfsheet.stock_role_list_ok(TEXT[]) IS
    'True when every entry is a staff role this course knows: a staff_role enum label or a role the staff table carries, case and padding ignored. Empty entries and typos are refused, so a course setting cannot silently lock a person out.';

REVOKE ALL ON FUNCTION turfsheet.stock_role_list_ok(TEXT[]) FROM PUBLIC;

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_inventory_receive_roles_check;
ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_inventory_receive_roles_check
    CHECK (turfsheet.stock_role_list_ok(inventory_receive_roles));

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_inventory_correct_roles_check;
ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_inventory_correct_roles_check
    CHECK (turfsheet.stock_role_list_ok(inventory_correct_roles));

-- Leftover destinations are free text because the course words them, but an
-- empty entry would print a blank button, so it is refused. The rule is a
-- function because a check constraint may not hold a subquery.
CREATE OR REPLACE FUNCTION turfsheet.leftover_destinations_ok(p_destinations TEXT[]) RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    SET search_path = turfsheet, pg_temp
    AS $fn$
    SELECT p_destinations IS NOT NULL
       AND NOT EXISTS (
            SELECT 1 FROM unnest(p_destinations) AS d WHERE btrim(d) = ''
       );
$fn$;

COMMENT ON FUNCTION turfsheet.leftover_destinations_ok(TEXT[]) IS
    'True when the leftover destination list is not null and carries no blank entry. Course data, so the words are the course''s own.';

REVOKE ALL ON FUNCTION turfsheet.leftover_destinations_ok(TEXT[]) FROM PUBLIC;

ALTER TABLE turfsheet.course_settings
    DROP CONSTRAINT IF EXISTS course_settings_leftover_destinations_check;
ALTER TABLE turfsheet.course_settings
    ADD CONSTRAINT course_settings_leftover_destinations_check
    CHECK (turfsheet.leftover_destinations_ok(leftover_destinations));

COMMENT ON COLUMN turfsheet.course_settings.inventory_receive_roles IS
    'Staff roles that may record a received product. Course data. Enforced by the stock_moves INSERT policy, not only by the screen.';
COMMENT ON COLUMN turfsheet.course_settings.inventory_correct_roles IS
    'Staff roles that may record a shed count (a corrected move). Course data. Enforced by the stock_moves INSERT policy, not only by the screen.';
COMMENT ON COLUMN turfsheet.course_settings.leftover_destinations IS
    'Where mix left in the tank can go, in the order the screen offers them: keep for the next spray, rough, driving range, other. Course data.';

-- ============================================================
-- 3. pesticide_applications: a leftover record that must not subtract again
-- ============================================================

-- Storing a second spray record for mix left over on the rough or the range
-- would subtract the same product twice. The flag says so, and the trigger
-- skips every line on such a record. Default false keeps every existing record
-- and every ordinary save counting exactly as it does now.
ALTER TABLE turfsheet.pesticide_applications
    ADD COLUMN IF NOT EXISTS stock_excluded BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN turfsheet.pesticide_applications.stock_excluded IS
    'True on a record that reports mix already taken out of the shed (leftover sprayed on the rough or the driving range). Its product lines make no stock move, because the earlier record already subtracted them.';

-- ============================================================
-- 4. stock_moves: every change to the count, one row each
-- ============================================================

CREATE TABLE IF NOT EXISTS turfsheet.stock_moves (
    id             BIGSERIAL PRIMARY KEY,
    product_id     INTEGER NOT NULL
        REFERENCES turfsheet.chemical_products(id) ON DELETE RESTRICT,
    occurred_on    DATE NOT NULL,
    kind           TEXT NOT NULL,
    amount         NUMERIC(12,3) NOT NULL,
    staff_id       INTEGER REFERENCES turfsheet.staff(id) ON DELETE SET NULL,
    note           TEXT,
    application_id UUID REFERENCES turfsheet.pesticide_applications(id) ON DELETE SET NULL,
    -- The spray line this move came from. Deliberately no foreign key: the
    -- reversal of a deleted line must keep naming that line.
    line_id        UUID,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The sign is part of the row's meaning, so it is enforced here rather than
-- trusted from the caller: a received or reversed amount adds, a sprayed amount
-- takes away, and a corrected row is the counted total, which cannot be below
-- zero. This is also what refuses a received amount of zero.
ALTER TABLE turfsheet.stock_moves
    DROP CONSTRAINT IF EXISTS stock_moves_kind_check;
ALTER TABLE turfsheet.stock_moves
    ADD CONSTRAINT stock_moves_kind_check
    CHECK (kind IN ('received', 'sprayed', 'corrected', 'reversal'));

ALTER TABLE turfsheet.stock_moves
    DROP CONSTRAINT IF EXISTS stock_moves_kind_amount_check;
ALTER TABLE turfsheet.stock_moves
    ADD CONSTRAINT stock_moves_kind_amount_check
    CHECK (
        (kind = 'received'  AND amount > 0)
     OR (kind = 'sprayed'   AND amount < 0)
     OR (kind = 'reversal'  AND amount > 0)
     OR (kind = 'corrected' AND amount >= 0)
    );

CREATE INDEX IF NOT EXISTS idx_stock_moves_product_date
    ON turfsheet.stock_moves(product_id, occurred_on, id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_line_id
    ON turfsheet.stock_moves(line_id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_application_id
    ON turfsheet.stock_moves(application_id);

COMMENT ON TABLE turfsheet.stock_moves IS
    'One row per change to a product''s stock: received, sprayed, corrected (a shed count) or reversal (an edited line put back). No row is edited or deleted from the app; a correction is a new corrected row.';
COMMENT ON COLUMN turfsheet.stock_moves.amount IS
    'Signed, in the product''s stock_unit. received and reversal are positive, sprayed is negative, corrected is the counted absolute quantity (zero or more).';
COMMENT ON COLUMN turfsheet.stock_moves.line_id IS
    'The pesticide_application_products line a sprayed or reversal move came from. No foreign key, so a reversal still names the line after it is deleted.';

-- The schema's default privileges hand every new table to anon and
-- authenticated with SELECT, INSERT, UPDATE and DELETE. Take all of that back
-- first, then grant only what the app uses. There is no UPDATE or DELETE for
-- anyone app-facing: a move is history.
REVOKE ALL ON turfsheet.stock_moves FROM PUBLIC;
REVOKE ALL ON turfsheet.stock_moves FROM anon;
REVOKE ALL ON turfsheet.stock_moves FROM authenticated;
REVOKE ALL ON turfsheet.stock_moves FROM service_role;
GRANT SELECT, INSERT ON turfsheet.stock_moves TO authenticated;
GRANT SELECT, INSERT ON turfsheet.stock_moves TO service_role;
GRANT USAGE, SELECT ON SEQUENCE turfsheet.stock_moves_id_seq TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE turfsheet.stock_moves_id_seq TO service_role;

ALTER TABLE turfsheet.stock_moves ENABLE ROW LEVEL SECURITY;

-- Everyone signed in may read the ledger and see where the stock went.
DROP POLICY IF EXISTS stock_moves_authenticated_select ON turfsheet.stock_moves;
CREATE POLICY stock_moves_authenticated_select
    ON turfsheet.stock_moves
    FOR SELECT TO authenticated
    USING (true);

-- Writing a move is a permission, and the permission lives in course_settings.
-- The signed-in person's own staff row decides the role, matched
-- case-insensitively like the settings write policy. No staff row means no
-- insert: fail closed. A sprayed or reversal row is never writable here; only
-- the security definer spray trigger writes those, so the app cannot invent a
-- subtraction.
CREATE OR REPLACE FUNCTION turfsheet.may_write_stock_move(p_kind TEXT) RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
    SELECT COALESCE(
        (SELECT CASE p_kind
                    WHEN 'received' THEN EXISTS (
                        SELECT 1
                          FROM turfsheet.course_settings cs
                          JOIN turfsheet.staff s ON s.id = turfsheet.current_staff_id()
                         WHERE cs.id = 1
                           AND lower(btrim(s.role)) = ANY (
                                SELECT lower(btrim(r))
                                  FROM unnest(cs.inventory_receive_roles) AS r)
                    )
                    WHEN 'corrected' THEN EXISTS (
                        SELECT 1
                          FROM turfsheet.course_settings cs
                          JOIN turfsheet.staff s ON s.id = turfsheet.current_staff_id()
                         WHERE cs.id = 1
                           AND lower(btrim(s.role)) = ANY (
                                SELECT lower(btrim(r))
                                  FROM unnest(cs.inventory_correct_roles) AS r)
                    )
                    ELSE false
                END),
        false
    );
$fn$;

COMMENT ON FUNCTION turfsheet.may_write_stock_move(TEXT) IS
    'True when the signed-in person''s staff role is in the course setting for this kind of move: inventory_receive_roles for received, inventory_correct_roles for corrected. sprayed and reversal are never writable from the app. SECURITY DEFINER because it reads the course row and the staff row past their policies; it returns one boolean and nothing else.';

REVOKE ALL ON FUNCTION turfsheet.may_write_stock_move(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.may_write_stock_move(TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION turfsheet.may_write_stock_move(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.may_write_stock_move(TEXT) TO service_role;

DROP POLICY IF EXISTS stock_moves_authenticated_insert ON turfsheet.stock_moves;
CREATE POLICY stock_moves_authenticated_insert
    ON turfsheet.stock_moves
    FOR INSERT TO authenticated
    WITH CHECK (turfsheet.may_write_stock_move(kind));

-- service_role keeps a full insert so a script can backfill a shed count. It is
-- not app-facing: the browser never holds this key. Named explicitly so the
-- grant works whether or not the role bypasses row level security.
DROP POLICY IF EXISTS stock_moves_service_role_all ON turfsheet.stock_moves;
CREATE POLICY stock_moves_service_role_all
    ON turfsheet.stock_moves
    FOR ALL TO service_role
    USING (true)
    WITH CHECK (true);

-- The row says who did it, and that is the signed-in person, not whatever the
-- browser sent. service_role keeps full insert so a script can backfill a
-- count. No error here reaches a spray save: a spray line never inserts into
-- this table directly.
CREATE OR REPLACE FUNCTION turfsheet.stock_moves_stamp_writer() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY INVOKER
    SET search_path = turfsheet, pg_temp
    AS $fn$
BEGIN
    IF current_user = 'authenticated' THEN
        IF NEW.kind IN ('sprayed', 'reversal') THEN
            RAISE EXCEPTION 'A sprayed or reversal stock move is written by the spray record, not directly.';
        END IF;
        NEW.staff_id := turfsheet.current_staff_id();
    END IF;
    RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.stock_moves_stamp_writer() IS
    'Forces staff_id to the signed-in person on an app insert, so the ledger cannot claim somebody else did it, and refuses a sprayed or reversal row from the app. The security definer spray trigger writes those, and service_role is left alone for scripts.';

REVOKE ALL ON FUNCTION turfsheet.stock_moves_stamp_writer() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_stock_moves_stamp_writer ON turfsheet.stock_moves;
CREATE TRIGGER trg_stock_moves_stamp_writer
    BEFORE INSERT ON turfsheet.stock_moves
    FOR EACH ROW EXECUTE FUNCTION turfsheet.stock_moves_stamp_writer();

-- ============================================================
-- 5. inventory_on_hand: the latest count plus every move after it
-- ============================================================

-- On hand is computed, never stored. Taking the latest corrected row by
-- (occurred_on, id) and adding only the rows after it is what makes a backdated
-- spray change nothing: the count already reflects it. A spray on the same date
-- with a later id is after the count, and does count.
--
-- Row comparison is used deliberately: (occurred_on, id) > (occurred_on, id)
-- compares the date first and breaks a tie on the id, which is the order the
-- ledger was written in.
CREATE OR REPLACE VIEW turfsheet.inventory_on_hand AS
WITH latest_count AS (
    SELECT DISTINCT ON (m.product_id)
           m.product_id,
           m.id,
           m.occurred_on,
           m.amount
      FROM turfsheet.stock_moves m
     WHERE m.kind = 'corrected'
     ORDER BY m.product_id, m.occurred_on DESC, m.id DESC
),
move_totals AS (
    SELECT m.product_id,
           count(*)             AS move_count,
           sum(m.amount)        AS sum_of_all
      FROM turfsheet.stock_moves m
     GROUP BY m.product_id
),
last_move AS (
    SELECT DISTINCT ON (m.product_id)
           m.product_id,
           m.occurred_on,
           m.kind,
           m.note,
           m.staff_id
      FROM turfsheet.stock_moves m
     ORDER BY m.product_id, m.occurred_on DESC, m.id DESC
)
SELECT p.id                       AS product_id,
       p.name                     AS product_name,
       p.stock_unit               AS stock_unit,
       p.package_size             AS package_size,
       p.package_name             AS package_name,
       COALESCE(mt.move_count, 0) AS move_count,
       CASE
           WHEN lc.id IS NOT NULL THEN
               lc.amount + COALESCE((
                   SELECT sum(m.amount)
                     FROM turfsheet.stock_moves m
                    WHERE m.product_id = p.id
                      AND (m.occurred_on, m.id) > (lc.occurred_on, lc.id)
               ), 0)
           ELSE COALESCE(mt.sum_of_all, 0)
       END                        AS on_hand,
       lm.occurred_on             AS last_change_on,
       lm.occurred_on::timestamptz AS last_change_at,
       lm.kind                    AS last_kind,
       lm.note                    AS last_note,
       s.name                     AS last_staff_name
  FROM turfsheet.chemical_products p
  LEFT JOIN latest_count lc ON lc.product_id = p.id
  LEFT JOIN move_totals mt  ON mt.product_id = p.id
  LEFT JOIN last_move lm    ON lm.product_id = p.id
  LEFT JOIN turfsheet.staff s ON s.id = lm.staff_id;

COMMENT ON VIEW turfsheet.inventory_on_hand IS
    'On hand per product: the latest shed count (by occurred_on, then id) plus every move after it, or the sum of all moves when no count exists. Never a stored running column. A backdated spray therefore changes nothing. move_count is 0 for a product nobody has counted.';

REVOKE ALL ON turfsheet.inventory_on_hand FROM PUBLIC;
REVOKE ALL ON turfsheet.inventory_on_hand FROM anon;
GRANT SELECT ON turfsheet.inventory_on_hand TO authenticated;
GRANT SELECT ON turfsheet.inventory_on_hand TO service_role;

-- ============================================================
-- 6. record_spray_stock_move: subtraction in the same transaction as the line
-- ============================================================

-- One 'sprayed' row per product line, plus a reversal when a line is edited or
-- deleted. The body is wrapped so that any failure makes no move at all and
-- leaves the spray save alone: a spray that happened is never refused over
-- stock, and a stock trigger that cannot work the amount out must not cost the
-- crew their record.
--
-- Not counted, and why:
--   * no product_id, or no numeric total_used, or no total_used_unit
--   * the parent record is stock_excluded (leftover already out of the shed)
--   * the line's unit and the product's stock unit sit in different groups
--     (weight against volume is never coerced)
--   * the product no longer exists
CREATE OR REPLACE FUNCTION turfsheet.record_spray_stock_move() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = turfsheet, pg_temp
    AS $fn$
DECLARE
    v_net          NUMERIC(12,3);
    v_parent       turfsheet.pesticide_applications%ROWTYPE;
    v_parent_found BOOLEAN := false;
    v_stock_unit   TEXT;
    v_unit         TEXT;
    v_group_from   TEXT;
    v_group_to     TEXT;
    v_factor_from  NUMERIC;
    v_factor_to    NUMERIC;
    v_amount       NUMERIC(12,3);
BEGIN
    -- An update that leaves the amount alone changes nothing in the ledger.
    IF TG_OP = 'UPDATE'
       AND OLD.product_id     IS NOT DISTINCT FROM NEW.product_id
       AND OLD.total_used     IS NOT DISTINCT FROM NEW.total_used
       AND OLD.total_used_unit IS NOT DISTINCT FROM NEW.total_used_unit
       AND OLD.application_id IS NOT DISTINCT FROM NEW.application_id THEN
        RETURN NULL;
    END IF;

    -- 1. Put the old line's amount back, as its own row.
    IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.product_id IS NOT NULL THEN
        SELECT COALESCE(sum(m.amount), 0)
          INTO v_net
          FROM turfsheet.stock_moves m
         WHERE m.line_id = OLD.id
           AND m.kind IN ('sprayed', 'reversal');

        IF v_net <> 0 THEN
            SELECT * INTO v_parent
              FROM turfsheet.pesticide_applications a
             WHERE a.id = OLD.application_id;
            v_parent_found := FOUND;

            -- No parent means the whole record is being deleted, not one line
            -- of it: the product really left the shed, so nothing is put back.
            IF v_parent_found THEN
                INSERT INTO turfsheet.stock_moves
                    (product_id, occurred_on, kind, amount, staff_id, note,
                     application_id, line_id)
                VALUES
                    (OLD.product_id, v_parent.application_date, 'reversal', -v_net,
                     turfsheet.current_staff_id(),
                     'Line changed: the amount it had taken is put back',
                     OLD.application_id, OLD.id);
            END IF;
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN NULL;
    END IF;

    -- 2. A line that cannot be worked out makes no move.
    IF NEW.product_id IS NULL
       OR NEW.total_used IS NULL
       OR NEW.total_used_unit IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_parent
      FROM turfsheet.pesticide_applications a
     WHERE a.id = NEW.application_id;
    v_parent_found := FOUND;
    IF NOT v_parent_found OR v_parent.stock_excluded THEN
        RETURN NULL;
    END IF;

    SELECT p.stock_unit INTO v_stock_unit
      FROM turfsheet.chemical_products p
     WHERE p.id = NEW.product_id;
    IF v_stock_unit IS NULL THEN
        RETURN NULL;
    END IF;

    v_unit := lower(btrim(NEW.total_used_unit));

    v_group_from := CASE v_unit
                        WHEN 'lbs'   THEN 'weight'
                        WHEN 'oz'    THEN 'weight'
                        WHEN 'gal'   THEN 'volume'
                        WHEN 'qt'    THEN 'volume'
                        WHEN 'pt'    THEN 'volume'
                        WHEN 'fl oz' THEN 'volume'
                    END;
    v_group_to   := CASE lower(btrim(v_stock_unit))
                        WHEN 'lbs'   THEN 'weight'
                        WHEN 'oz'    THEN 'weight'
                        WHEN 'gal'   THEN 'volume'
                        WHEN 'qt'    THEN 'volume'
                        WHEN 'pt'    THEN 'volume'
                        WHEN 'fl oz' THEN 'volume'
                    END;

    IF v_group_from IS NULL OR v_group_to IS NULL OR v_group_from <> v_group_to THEN
        RETURN NULL;
    END IF;

    v_factor_from := CASE v_unit
                         WHEN 'lbs'   THEN 16
                         WHEN 'oz'    THEN 1
                         WHEN 'gal'   THEN 128
                         WHEN 'qt'    THEN 32
                         WHEN 'pt'    THEN 16
                         WHEN 'fl oz' THEN 1
                     END;
    v_factor_to   := CASE lower(btrim(v_stock_unit))
                         WHEN 'lbs'   THEN 16
                         WHEN 'oz'    THEN 1
                         WHEN 'gal'   THEN 128
                         WHEN 'qt'    THEN 32
                         WHEN 'pt'    THEN 16
                         WHEN 'fl oz' THEN 1
                     END;

    v_amount := -1 * round(NEW.total_used * v_factor_from / v_factor_to, 3);
    IF v_amount >= 0 THEN
        RETURN NULL;
    END IF;

    INSERT INTO turfsheet.stock_moves
        (product_id, occurred_on, kind, amount, staff_id, note,
         application_id, line_id)
    VALUES
        (NEW.product_id, v_parent.application_date, 'sprayed', v_amount,
         turfsheet.current_staff_id(), 'Sprayed',
         NEW.application_id, NEW.id);

    RETURN NULL;
EXCEPTION
    WHEN OTHERS THEN
        -- Make no move and keep the save. Anything the block inserted is rolled
        -- back to the subtransaction it started in.
        RETURN NULL;
END;
$fn$;

COMMENT ON FUNCTION turfsheet.record_spray_stock_move() IS
    'Writes one sprayed stock move per saved product line (amount converted into the product''s stock unit), and a reversal plus a fresh move when a line is edited. Makes no move when the amount cannot be worked out and never raises, so a spray record is never refused over stock. SECURITY DEFINER so the ledger is written past its row policies.';

REVOKE ALL ON FUNCTION turfsheet.record_spray_stock_move() FROM PUBLIC;
REVOKE ALL ON FUNCTION turfsheet.record_spray_stock_move() FROM anon;
REVOKE ALL ON FUNCTION turfsheet.record_spray_stock_move() FROM authenticated;
GRANT EXECUTE ON FUNCTION turfsheet.record_spray_stock_move() TO service_role;

-- A trigger function needs no EXECUTE privilege to fire, so taking it back from
-- authenticated above does not stop the rule applying to an app save.
DROP TRIGGER IF EXISTS record_spray_stock_move
    ON turfsheet.pesticide_application_products;
CREATE TRIGGER record_spray_stock_move
    AFTER INSERT OR UPDATE OR DELETE ON turfsheet.pesticide_application_products
    FOR EACH ROW EXECUTE FUNCTION turfsheet.record_spray_stock_move();

NOTIFY pgrst, 'reload schema';
