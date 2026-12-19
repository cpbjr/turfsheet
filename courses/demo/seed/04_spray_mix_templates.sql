-- Three demo spray mix templates. products[] uses the shape the app
-- reads: {productId, rate, rateUnit}, with productId resolved by name
-- from the library loaded above.

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, products)
VALUES
    ('Greens summer disease program', 'Two-gallon carrier, greens only. Rotate the DMI with the nitrile.', 6000, 2, 2.0,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Vigil'), 'rate', '0.5', 'rateUnit', 'oz/1000sqft'),
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Chlorothalonil 720 SFT'), 'rate', '3.0', 'rateUnit', 'oz/1000sqft')
     ));

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, products)
VALUES
    ('Fairway broadleaf knockdown', 'Boom spray on fairways, 25 gallon tank.', 43560, 25, 2.0,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = '2,4-D Amine'), 'rate', '1.5', 'rateUnit', 'oz/1000sqft')
     ));

INSERT INTO turfsheet.spray_mix_templates
    (name, description, area_sqft, tank_size_gal, carrier_rate, products)
VALUES
    ('Pond bank algae treatment', 'Granular bank treatment. Do not treat more than half the water body.', 20000, 0, 0,
     jsonb_build_array(
        jsonb_build_object('productId', (SELECT id FROM turfsheet.chemical_products WHERE name = 'Cutrine Plus Granular'), 'rate', '60.0', 'rateUnit', 'oz/1000sqft')
     ));

SELECT count(*) AS spray_mix_templates FROM turfsheet.spray_mix_templates;
