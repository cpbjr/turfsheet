-- Demo tank holds: what two labels say about mixing ahead.
--
-- Everything here is the demo's own reading of the published label for the
-- demonstration. It is course data, the same as a tank size or a water rate: a
-- real course types what its own labels say, and the screens quote that back.
--
-- Two products carry a hold, and both are "same day only", because that is the
-- story the demo tells: a day-old tank of Vigil or Tebuconazole still records,
-- with a warning naming what the label says. Every other product keeps the
-- default 'not_checked', which the screens show neutrally and never as safe.
--
-- Runs after 09. Depends on the 20261225000000 migration for the five tank hold
-- columns on turfsheet.chemical_products.
--
-- Products are looked up by name, never by id.

-- ---------------------------------------------------------------------------
-- 1. Vigil: same day, no recommendation flag. The label states it.
-- ---------------------------------------------------------------------------

UPDATE turfsheet.chemical_products
   SET tank_hold_kind           = 'same_day',
       tank_hold_hours          = NULL,
       tank_hold_wording        = 'Mix and apply them the same day',
       tank_hold_source_url     = 'https://www.fbn.com/api/store/market/documents/specimen-label/vigil.pdf',
       tank_hold_is_recommendation = false
 WHERE name = 'Vigil';

-- ---------------------------------------------------------------------------
-- 2. Quali-Pro Tebuconazole 3.6F: same day, and the label recommends it rather
--    than requiring it, so the flag says so and the screen words it differently.
-- ---------------------------------------------------------------------------

UPDATE turfsheet.chemical_products
   SET tank_hold_kind           = 'same_day',
       tank_hold_hours          = NULL,
       tank_hold_wording        = 'For best results, use spray mixture the same day it is prepared',
       tank_hold_source_url     = 'https://www.domyown.com/msds/QUALIPROTEBUCONAZOLE3.6FLABEL.pdf',
       tank_hold_is_recommendation = true
 WHERE name = 'Quali-Pro Tebuconazole 3.6F';

-- ---------------------------------------------------------------------------
-- 3. Readback
-- ---------------------------------------------------------------------------

-- Must print 2. Anything else means a product name above no longer matches the
-- seed by name, and the demo would show a hold on the wrong product.
SELECT count(*) AS products_with_a_tank_hold
  FROM turfsheet.chemical_products
 WHERE tank_hold_kind <> 'not_checked';
