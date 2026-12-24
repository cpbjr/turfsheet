-- Migration: tank hold per product, and kept mix for the next spray
-- Date: 2026-12-25
-- Purpose: A product now carries the tank hold printed on its label (overnight
--          allowed, same day only, a number of hours, or not checked) with the
--          wording and the link it was read from. A mix shows the strictest hold
--          among its products, and an unchecked product keeps the mix at
--          "not checked". Separately, gallons of a mix left in the tank are
--          stored against the mix's own concentration, so the next load of that
--          exact mix starts from them.
--
--          Both are advisory. Nothing here can refuse a spray record: a hold
--          that is missing reads "not checked", and a kept row that will not
--          write is reported and the record still saves.
--
--          Tank holds, and the answers about where a mix went, are COURSE DATA.
--          The columns below are empty or defaulted; each course fills them from
--          its own labels.
-- Rollback: supabase/rollback/20261225000000_tank_hold_kept_mix.down.sql
--
-- Additive only. No existing column, table, function or policy is dropped,
-- renamed or repurposed, so the live app is unaffected until the live project
-- moves separately.
--
-- Runner owns the transaction: no BEGIN or COMMIT here.

-- ============================================================
-- 1. chemical_products: the tank hold read off the label
-- ============================================================

-- 'not_checked' is the default on purpose. A product nobody has read a hold for
-- must never read as safe, and the screen says so in neutral words rather than
-- in green.
ALTER TABLE turfsheet.chemical_products
    ADD COLUMN IF NOT EXISTS tank_hold_kind TEXT NOT NULL DEFAULT 'not_checked',
    ADD COLUMN IF NOT EXISTS tank_hold_hours NUMERIC(6,2),
    ADD COLUMN IF NOT EXISTS tank_hold_wording TEXT,
    ADD COLUMN IF NOT EXISTS tank_hold_source_url TEXT,
    ADD COLUMN IF NOT EXISTS tank_hold_is_recommendation BOOLEAN NOT NULL DEFAULT false;

-- Each constraint is dropped-if-exists then added, so a re-run is safe.
ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_tank_hold_kind_check;
ALTER TABLE turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_tank_hold_kind_check
    CHECK (tank_hold_kind IN ('not_checked', 'overnight', 'same_day', 'hours'));

-- The hours column moves with the kind in both directions: a clock has a
-- number, and only a clock has a number. A row cannot say "same day, 4 hours".
ALTER TABLE turfsheet.chemical_products
    DROP CONSTRAINT IF EXISTS chemical_products_tank_hold_hours_check;
ALTER TABLE turfsheet.chemical_products
    ADD CONSTRAINT chemical_products_tank_hold_hours_check
    CHECK (
        ((tank_hold_kind = 'hours') = (tank_hold_hours IS NOT NULL))
        AND (tank_hold_hours IS NULL OR tank_hold_hours > 0)
    );

COMMENT ON COLUMN turfsheet.chemical_products.tank_hold_kind IS
    'How long the mix may stand before it goes out, read off this label: not_checked, overnight, same_day or hours. Course data: not_checked means nobody read it, and the screens show that neutrally. A tank hold warns and is never a block on a spray record.';
COMMENT ON COLUMN turfsheet.chemical_products.tank_hold_hours IS
    'The number of hours a tank_hold_kind of hours allows. Null for every other kind. Course data read off the label, and never a block on a spray record.';
COMMENT ON COLUMN turfsheet.chemical_products.tank_hold_wording IS
    'The label''s own words about mixing ahead, quoted back to the applicator. Course data: the record keeps what the label said, not a paraphrase.';
COMMENT ON COLUMN turfsheet.chemical_products.tank_hold_source_url IS
    'Where the tank hold wording was read, so a person can check it again. Course data.';
COMMENT ON COLUMN turfsheet.chemical_products.tank_hold_is_recommendation IS
    'True when the label recommends same-day use rather than requiring it. Course data, read off the label; it changes the words shown, never whether a record may be saved.';

-- ============================================================
-- 2. kept_mixes: gallons of a mix still in the tank
-- ============================================================

-- One open row per mix key: a mix kept twice adds to the row that is already
-- open rather than growing a second, so a tank cannot be credited twice. The
-- key is the concentration per gallon of mix, which is why two different doses
-- can never share a row.
CREATE TABLE IF NOT EXISTS turfsheet.kept_mixes (
    id BIGSERIAL PRIMARY KEY,
    mix_key TEXT NOT NULL,
    mix_name TEXT NOT NULL DEFAULT '',
    gallons NUMERIC(10,2) NOT NULL CHECK (gallons > 0),
    kept_on DATE NOT NULL,
    application_id UUID REFERENCES turfsheet.pesticide_applications(id) ON DELETE SET NULL,
    used_on DATE,
    used_application_id UUID REFERENCES turfsheet.pesticide_applications(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS kept_mixes_one_open_per_key
    ON turfsheet.kept_mixes (mix_key)
    WHERE used_on IS NULL;

COMMENT ON TABLE turfsheet.kept_mixes IS
    'Gallons of a mix kept in the tank for the next spray of that same mix. One open row per mix key; used_on is the day the rest went out on a record or was dumped. Advisory only: a kept row that cannot be written never stops a spray record.';
COMMENT ON COLUMN turfsheet.kept_mixes.mix_key IS
    'The mix identity: its concentration per gallon, sorted by product. Two records are the same mix only when this matches.';
COMMENT ON COLUMN turfsheet.kept_mixes.kept_on IS
    'The day the mix was kept. A later keep on an open row leaves this alone, so old mix never reads as fresh.';
COMMENT ON COLUMN turfsheet.kept_mixes.used_on IS
    'The day the kept gallons were spent on a record or dumped. Null means still in the tank.';

-- No anon access. The demo reads this through a signed-in session like every
-- other spray table.
ALTER TABLE turfsheet.kept_mixes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON turfsheet.kept_mixes FROM anon;
REVOKE ALL ON SEQUENCE turfsheet.kept_mixes_id_seq FROM anon;

GRANT SELECT, INSERT, UPDATE ON turfsheet.kept_mixes TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE turfsheet.kept_mixes_id_seq TO authenticated, service_role;

DROP POLICY IF EXISTS "Read kept_mixes" ON turfsheet.kept_mixes;
DROP POLICY IF EXISTS "Write kept_mixes authenticated" ON turfsheet.kept_mixes;
DROP POLICY IF EXISTS "All kept_mixes service_role" ON turfsheet.kept_mixes;

CREATE POLICY "Read kept_mixes" ON turfsheet.kept_mixes
  FOR SELECT
  TO authenticated, service_role
  USING (true);

CREATE POLICY "Write kept_mixes authenticated" ON turfsheet.kept_mixes
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

CREATE POLICY "All kept_mixes service_role" ON turfsheet.kept_mixes
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
