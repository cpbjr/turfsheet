-- Demo inventory: what the shed counts, in what unit, and how many packages.
--
-- Everything here is INVENTED for the demonstration. No count was taken at any
-- real course, and the note on every invented count says so. The shelf amounts
-- are chosen so the demo tells one story:
--
--   * Multi-K GG is short for "Fairway fertility plus surfactant" on all 18
--     fairways: 100 lbs per 300 gal, 27 acres at 40 gal per acre is 1080 gal,
--     3.6 tanks, so 360 lbs is needed and 300 lbs is on the shelf. Short 60 lbs.
--   * Quali-Pro Tebuconazole 3.6F has no count row at all, so it reads as "not
--     counted" until somebody walks the shed.
--
-- Runs after 08. Depends on the 20261224000000 migration for the product stock
-- columns, turfsheet.stock_moves and turfsheet.inventory_on_hand.
--
-- Products are looked up by name, never by id.
--
-- The course's permission lists are set here too. The migration's defaults use
-- the staff_role enum's spelling ('Superintendant'); this course's staff rows
-- carry 'Superintendent', so the course states its own lists. Permissions are
-- course data, which is the whole point of the setting.

-- ---------------------------------------------------------------------------
-- 1. What each product is counted in, and what one package holds
-- ---------------------------------------------------------------------------
--
-- stock_unit is the unit the shed counts in, not the unit on the label. oz is
-- ambiguous on a label, so liquid_or_dry is set for every row: the unit alone
-- cannot tell you whether an ounce is weight or fluid.

UPDATE turfsheet.chemical_products p
   SET stock_unit    = v.stock_unit,
       liquid_or_dry = v.liquid_or_dry,
       package_size  = v.package_size,
       package_name  = v.package_name
  FROM (VALUES
    ('Multi-K GG',                    'lbs',   'dry',    50,  'bag'),
    ('Extreme Green 20',              'lbs',   'dry',    50,  'bag'),
    ('Rely III',                      'fl oz', 'liquid', 32,  'jug'),
    ('DuraPhite 12',                  'gal',    'liquid', 2.5, 'jug'),
    ('Rapture',                       'lbs',   'dry',    50,  'bag'),
    ('46-0-0 Prilled Nitrogen',       'lbs',   'dry',    50,  'bag'),
    ('Quali-Pro Tebuconazole 3.6F',   'fl oz', 'liquid', 32,  'jug'),
    ('Vigil',                         'fl oz', 'liquid', 32,  'jug'),
    ('Cutrine Plus Granular',         'lbs',   'dry',    50,  'bag'),
    ('2,4-D Amine',                   'gal',   'liquid', 2.5, 'jug'),
    ('Nutriculture Hi-Nitrate Special 20-5-30', 'lbs', 'dry', 25, 'bag'),
    ('Nutriculture Spoon-Feeding Formula',      'lbs', 'dry', 25, 'bag'),
    ('Crossroad',                     'fl oz', 'liquid', 32,  'jug'),
    ('Spray-007 (SurfPack)',          'fl oz', 'liquid', 32,  'jug'),
    ('2,4-D Amine 4',                 'gal',   'liquid', 2.5, 'jug'),
    ('Chlorothalonil 720 SFT',        'fl oz', 'liquid', 128, 'jug'),
    ('Podium',                        'fl oz', 'liquid', 32,  'jug'),
    ('Glyphosate',                    'gal',   'liquid', 2.5, 'jug'),
    ('Tribune',                       'lbs',   'dry',    25,  'bag'),
    ('Sticker',                       'fl oz', 'liquid', 32,  'jug'),
    ('Perfection Mini Eagle 25-0-15', 'lbs',   'dry',    50,  'bag'),
    ('Imidacloprid',                  'qt',    'liquid', 1,   'jug'),
    ('Ferrous Sulfate',               'lbs',   'dry',    50,  'bag'),
    ('SeClear G',                     'lbs',   'dry',    50,  'bag')
  ) AS v(name, stock_unit, liquid_or_dry, package_size, package_name)
 WHERE p.name = v.name;

-- A product the library carries but this table does not name keeps the column
-- default: lbs, no package. Nothing is left with an unknown unit.
SELECT count(*) AS products_with_a_package
  FROM turfsheet.chemical_products
 WHERE package_size IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. The shed counts
-- ---------------------------------------------------------------------------
--
-- One corrected row per product, dated thirty days back, before any of the demo
-- spray records. That is the baseline on hand: every demo record was written
-- before the ledger existed (its lines carry no product id), so nothing is
-- subtracted from these numbers by the seed itself.
--
-- Quali-Pro Tebuconazole 3.6F is deliberately absent: nobody has counted it.
-- Multi-K GG is 300 lbs, which is 60 lbs short of the 18 fairway job.

INSERT INTO turfsheet.stock_moves
    (product_id, occurred_on, kind, amount, staff_id, note)
SELECT p.id,
       (now() AT TIME ZONE 'America/Boise')::date - 30,
       'corrected',
       v.amount,
       1,
       'Invented demo count. Not a shed count.'
  FROM (VALUES
    ('Multi-K GG',                    300::numeric),
    ('Extreme Green 20',              300::numeric),
    ('Rely III',                      160::numeric),
    ('DuraPhite 12',                   15::numeric),
    ('Rapture',                       100::numeric),
    ('46-0-0 Prilled Nitrogen',       150::numeric),
    ('Vigil',                          64::numeric),
    ('Cutrine Plus Granular',         150::numeric),
    ('2,4-D Amine',                    10::numeric),
    ('Nutriculture Hi-Nitrate Special 20-5-30', 50::numeric),
    ('Nutriculture Spoon-Feeding Formula',      50::numeric),
    ('Crossroad',                      96::numeric),
    ('Spray-007 (SurfPack)',           64::numeric),
    ('2,4-D Amine 4',                  10::numeric),
    ('Chlorothalonil 720 SFT',         96::numeric),
    ('Podium',                         96::numeric),
    ('Glyphosate',                      5::numeric),
    ('Tribune',                        25::numeric),
    ('Sticker',                        64::numeric),
    ('Perfection Mini Eagle 25-0-15', 200::numeric),
    ('Imidacloprid',                    4::numeric),
    ('Ferrous Sulfate',               200::numeric),
    ('SeClear G',                     100::numeric)
  ) AS v(name, amount)
  JOIN turfsheet.chemical_products p ON p.name = v.name;

-- ---------------------------------------------------------------------------
-- 3. One received row and one sprayed row
-- ---------------------------------------------------------------------------
--
-- So the moves list shows all four kinds except reversal without anybody having
-- to click anything first. The received row is a delivery; the sprayed row has
-- no staff row, which is what an Old Tom backfill looks like (the screen reads
-- a missing staff as Old Tom).

INSERT INTO turfsheet.stock_moves
    (product_id, occurred_on, kind, amount, staff_id, note)
SELECT p.id,
       (now() AT TIME ZONE 'America/Boise')::date - 20,
       'received',
       100,
       1,
       'Delivery. Two bags off the pallet, counted in.'
  FROM turfsheet.chemical_products p
 WHERE p.name = 'Extreme Green 20';

INSERT INTO turfsheet.stock_moves
    (product_id, occurred_on, kind, amount, staff_id, note)
SELECT p.id,
       (now() AT TIME ZONE 'America/Boise')::date - 14,
       'sprayed',
       -32,
       NULL,
       'Sprayed from the paper log, before the calculator.'
  FROM turfsheet.chemical_products p
 WHERE p.name = 'Chlorothalonil 720 SFT';

-- ---------------------------------------------------------------------------
-- 4. This course's permission lists
-- ---------------------------------------------------------------------------
--
-- Every signed-in person on this crew may receive. The superintendent and the
-- assistant superintendent - and nobody else - may correct a count. Both lists
-- are the course's to change; the database is what enforces them.

UPDATE turfsheet.course_settings
   SET inventory_receive_roles = ARRAY[
           'Superintendent',
           'Assistant Superintendent',
           'Administrator',
           'Applicator',
           'Apprentice Applicator',
           'Crew Member'
       ],
       inventory_correct_roles = ARRAY[
           'Superintendent',
           'Assistant Superintendent'
       ]
 WHERE id = 1;

-- ---------------------------------------------------------------------------
-- 5. Readback
-- ---------------------------------------------------------------------------

SELECT product_name, stock_unit, on_hand, move_count, last_kind
  FROM turfsheet.inventory_on_hand
 WHERE move_count > 0
 ORDER BY product_name;

SELECT 'stock_moves' AS what, count(*)::text AS n FROM turfsheet.stock_moves
UNION ALL
SELECT 'products counted', count(*)::text FROM turfsheet.inventory_on_hand WHERE move_count > 0
UNION ALL
SELECT 'products with no count', count(*)::text FROM turfsheet.inventory_on_hand
 WHERE move_count = 0;
