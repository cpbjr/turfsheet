-- Migration: Create equipment table for inventory management
-- Date: 2026-02-16
-- Rollback: DROP TABLE IF EXISTS turfsheet.equipment CASCADE;

-- ============================================================
-- Equipment Table (inventory and asset tracking)
-- ============================================================

CREATE TABLE IF NOT EXISTS turfsheet.equipment (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    equipment_number TEXT,
    category TEXT NOT NULL CHECK (category IN ('Mowers', 'Carts', 'Tools', 'Other')),
    model TEXT,
    manufacturer TEXT,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Maintenance', 'Retired')),
    purchase_date DATE,
    purchase_cost NUMERIC(10, 2),
    maintenance_notes TEXT,
    last_serviced_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for common queries
CREATE INDEX IF NOT EXISTS idx_equipment_category ON turfsheet.equipment(category);
CREATE INDEX IF NOT EXISTS idx_equipment_status ON turfsheet.equipment(status);
CREATE INDEX IF NOT EXISTS idx_equipment_created_at ON turfsheet.equipment(created_at DESC);

-- Trigger for updated_at
CREATE OR REPLACE TRIGGER update_equipment_updated_at
    BEFORE UPDATE ON turfsheet.equipment
    FOR EACH ROW
    EXECUTE FUNCTION turfsheet.update_updated_at_column();

-- RLS Policies (allow all users including anonymous)
ALTER TABLE turfsheet.equipment ENABLE ROW LEVEL SECURITY;

-- Permissive policies matching jobs/staff pattern (no TO clause means all roles)
CREATE POLICY "Enable read access for all users"
    ON turfsheet.equipment FOR SELECT
    USING (true);

CREATE POLICY "Enable insert for all users"
    ON turfsheet.equipment FOR INSERT
    WITH CHECK (true);

CREATE POLICY "Enable update for all users"
    ON turfsheet.equipment FOR UPDATE
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Enable delete for all users"
    ON turfsheet.equipment FOR DELETE
    USING (true);

-- Grant permissions to anon and authenticated roles
GRANT ALL ON turfsheet.equipment TO anon, authenticated;

COMMENT ON TABLE turfsheet.equipment IS 'Equipment inventory and asset tracking';
