-- Three demo spray mix templates, in the shape the calculator reads.
--
-- A recipe is written per tank: `tank_size_gal` is the tank the amounts below
-- are written for, and `gallons_per_acre` is the carrier rate that tank covers.
-- Every product row carries an amount, a unit and a basis:
--   unit:  lbs, oz, gal, qt, pt, fl oz
--   basis: per_tank  — goes in every tank of that size
--          per_acre  — goes on every acre the tank covers
--          per_1000sqft — goes on every 1,000 sq ft the tank covers
--
-- All three are 300 gallon tanks at 40 gallons of carrier per acre. They are
-- invented for the demo. productId is resolved by name from the library loaded
-- above, never typed as a number.
--
-- area_sqft and carrier_rate are left NULL: no area belongs to a mix, and
-- carrier_rate was the ambiguous column the water rate replaced.

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, gallons_per_acre, products)
VALUES
    ('Fairway fertility plus surfactant',
     'Soil surfactant keeps the fertigation moving. 300 gal at 40 gal per acre.',
     NULL, 300, NULL, 40,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Multi-K GG'), 'amount', 100, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Extreme Green 20'), 'amount', 75, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Rely III'), 'amount', 32, 'unit', 'fl oz', 'basis', 'per_tank')
     ));

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, gallons_per_acre, products)
VALUES
    ('Fairway fertility, iron and surfactant',
     'Phosphite plus iron and nitrogen. One 300 gal tank at 40 gal per acre.',
     NULL, 300, NULL, 40,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'DuraPhite 12'), 'amount', 7.5, 'unit', 'gal', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Multi-K GG'), 'amount', 75, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Rapture'), 'amount', 20, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Rely III'), 'amount', 32, 'unit', 'fl oz', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = '46-0-0 Prilled Nitrogen'), 'amount', 25, 'unit', 'lbs', 'basis', 'per_tank')
     ));

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, gallons_per_acre, products)
VALUES
    ('Fairway fertility and disease control',
     'Fertility plus a Group 3 DMI. 300 gal at 40 gal per acre.',
     NULL, 300, NULL, 40,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Multi-K GG'), 'amount', 75, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Extreme Green 20'), 'amount', 50, 'unit', 'lbs', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Rely III'), 'amount', 24, 'unit', 'fl oz', 'basis', 'per_tank'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Quali-Pro Tebuconazole 3.6F'), 'amount', 175, 'unit', 'fl oz', 'basis', 'per_tank')
     ));

SELECT id, name, tank_size_gal, gallons_per_acre, jsonb_array_length(products) AS products
FROM turfsheet.spray_mix_templates
ORDER BY id;
