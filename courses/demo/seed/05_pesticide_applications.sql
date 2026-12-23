-- Twenty-one pesticide applications: twenty over the last 90 days plus one
-- for today at 06:45 carrying a 48 hour restricted-entry interval, so a live
-- restricted area and a printable REI notice exist on the demo. All dates are
-- built relative to today in America/Boise, the course's timezone, so a build
-- after 5 pm Mountain does not land them a day ahead. Every record is one
-- spray event; the product lines follow in a second statement.
--
-- Coverage the card asks for:
--   * one apprentice record, with the supervising professional in
--     supervisor_name and supervisor_license (IDAPA 02.03.03.101.01(n))
--     -> day 88, operator Priya Ashdown, supervised by Gideon Marsh
--   * one record with a worker protection exchange (101.01(o))
--     -> day 48, grower contact recorded with date and time
--   * one restricted-use product record
--     -> days 34 and 80, SeClear G. The baseline has no restricted-use
--        column, so the record's notes carry that fact
--   * one tank mix with three product lines -> day 18
--
-- Every product line names a product that carries an EPA registration
-- number, so element (f) is never blank in the printed log.
--
-- No retention case older than three years is seeded: retention is card 0b.

INSERT INTO turfsheet.pesticide_applications
    (id, application_date, application_time, area_applied, area_size, method, operator_id, wind_speed, wind_direction, temperature, humidity, weather_conditions, notes, applicator_license, equipment_used, supervisor_name, supervisor_license, worker_protection_exchange, worker_protection_requirements, wps_contact_name, wps_contact_date, wps_contact_time, recommended_by, entry_source)
VALUES
    ('4a1f0000-0000-4000-8000-000000000001', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '3 days')::date, '06:45', 'Greens 1-9', '1.1 acres', 'Foliar spray', 4, '4', 'NW', '62', '58', 'Clear, light dew on the leaf', NULL, 'ID-PA-2277', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000002', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '6 days')::date, '07:15', 'Fairways 1-6', '9.4 acres', 'Boom spray', 5, '6', 'W', '68', '44', 'Overcast, soil surface dry', NULL, 'ID-PA-2381', 'John Deere 2020A', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000003', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '9 days')::date, '06:30', 'Greens 10-18', '1.1 acres', 'Foliar spray', 4, '3', 'N', '59', '63', 'Clear, calm', NULL, 'ID-PA-2277', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 2, 'form'),
    ('4a1f0000-0000-4000-8000-000000000004', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '12 days')::date, '07:05', 'Tees, all', '0.8 acres', 'Foliar spray', 2, '5', 'SW', '66', '49', 'Clear', NULL, 'ID-PA-1042', 'Solo backpack sprayer', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000005', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '15 days')::date, '08:20', 'Pond 1 bank', '0.3 acres', 'Granular broadcast', 5, '2', 'SE', '71', '52', 'Clear, water calm', 'Bank treatment only. Sprayer cleaned at the wash pad after use.', 'ID-PA-2381', 'Lesco spreader', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000006', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '18 days')::date, '06:20', 'Greens 1-9', '1.1 acres', 'Foliar spray', 4, '4', 'NW', '60', '66', 'Bright, dew on leaf', 'Three-line tank mix. Products added in the order listed, surfactant last.', 'ID-PA-2277', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000007', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '22 days')::date, '07:40', 'Rough 7-12', '14.2 acres', 'Boom spray', 5, '7', 'W', '74', '38', 'Clear, dry', NULL, 'ID-PA-2381', 'John Deere 2020A', NULL, NULL, false, NULL, NULL, NULL, NULL, 2, 'form'),
    ('4a1f0000-0000-4000-8000-000000000008', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '26 days')::date, '06:50', 'Practice green', '0.1 acres', 'Foliar spray', 4, '2', 'S', '61', '60', 'Clear, calm', NULL, 'ID-PA-2277', 'Solo backpack sprayer', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000009', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '30 days')::date, '06:35', 'Greens 10-18', '1.1 acres', 'Foliar spray', 2, '3', 'NE', '58', '64', 'Overcast, humid', NULL, 'ID-PA-1042', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000010', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '34 days')::date, '08:05', 'Pond 2', '0.2 acres', 'Surface application', 5, '1', 'E', '69', '55', 'Clear, water still', 'Restricted-use product. Applied by a licensed professional applicator. Treated half the water body; the second half is scheduled ten days out.', 'ID-PA-2381', 'Kubota RTV and tank', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000011', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '38 days')::date, '07:25', 'Fairways 13-18', '10.1 acres', 'Boom spray', 5, '8', 'WNW', '72', '41', 'Clear, breezy', NULL, 'ID-PA-2381', 'John Deere 2020A', NULL, NULL, false, NULL, NULL, NULL, NULL, 2, 'form'),
    ('4a1f0000-0000-4000-8000-000000000012', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '43 days')::date, '06:15', 'Collars, all greens', '0.5 acres', 'Foliar spray', 4, '3', 'N', '57', '68', 'Light fog, cleared by 7 am', NULL, 'ID-PA-2277', 'Solo backpack sprayer', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000013', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '48 days')::date, '06:40', 'Greens 1-9', '1.1 acres', 'Foliar spray', 4, '4', 'NW', '63', '59', 'Clear', 'Worker protection exchange recorded before the application.', 'ID-PA-2277', 'Toro Multi Pro 5800', NULL, NULL, true, 'Notify the neighboring hay field operator before spraying the shared fence line. No re-entry for 12 hours.', 'Hollis Reimer', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '48 days')::date, '06:10', 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000014', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '53 days')::date, '07:55', 'Driving range tee', '0.2 acres', 'Spot spray', 5, '5', 'SW', '73', '40', 'Clear', NULL, 'ID-PA-2381', 'Solo backpack sprayer', NULL, NULL, false, NULL, NULL, NULL, NULL, 2, 'form'),
    ('4a1f0000-0000-4000-8000-000000000015', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '58 days')::date, '06:25', 'Greens 10-18', '1.1 acres', 'Foliar spray', 2, '2', 'N', '56', '70', 'Overcast, heavy dew', NULL, 'ID-PA-1042', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000016', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '63 days')::date, '07:30', 'Fairways 4-9', '11.6 acres', 'Boom spray', 5, '6', 'W', '70', '45', 'Clear', NULL, 'ID-PA-2381', 'John Deere 2020A', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000017', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '68 days')::date, '06:55', 'Practice bunker surrounds', '0.15 acres', 'Spot spray', 4, '3', 'E', '64', '57', 'Clear', NULL, 'ID-PA-2277', 'Solo backpack sprayer', NULL, NULL, false, NULL, NULL, NULL, NULL, 2, 'form'),
    ('4a1f0000-0000-4000-8000-000000000018', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '74 days')::date, '06:10', 'Greens 1-9', '1.1 acres', 'Foliar spray', 4, '4', 'NW', '61', '62', 'Clear, dew', NULL, 'ID-PA-2277', 'Toro Multi Pro 5800', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000019', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '80 days')::date, '08:15', 'Pond 3 outlet', '0.1 acres', 'Surface application', 5, '2', 'SE', '67', '53', 'Clear, water still', 'Restricted-use product. Outlet channel only, irrigation intake screened off.', 'ID-PA-2381', 'Kubota RTV and tank', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form'),
    ('4a1f0000-0000-4000-8000-000000000020', ((now() AT TIME ZONE 'America/Boise')::date - INTERVAL '88 days')::date, '06:30', 'Tees 10-18', '0.4 acres', 'Foliar spray', 6, '3', 'N', '60', '61', 'Clear, calm', 'Apprentice application under direct supervision.', 'ID-AP-3015', 'Solo backpack sprayer', 'Gideon Marsh', 'ID-PA-2381', false, NULL, NULL, NULL, NULL, 5, 'form'),
    ('4a1f0000-0000-4000-8000-000000000021', (now() AT TIME ZONE 'America/Boise')::date, '06:45', 'Pond 2', '0.2 acres', 'Surface application', 5, '1', 'E', '58', '61', 'Clear, water still', 'Restricted-use product. Applied this morning; the 48 hour restricted-entry interval runs to the morning of the day after tomorrow. Treated the second half of the water body.', 'ID-PA-2381', 'Kubota RTV and tank', NULL, NULL, false, NULL, NULL, NULL, NULL, 1, 'form');

-- Product lines. Label facts come from the library by name, so this file
-- cannot fall out of step with the CSV.
INSERT INTO turfsheet.pesticide_application_products
    (application_id, line_number, product_name, epa_registration_number,
     active_ingredient, manufacturer, epa_lot_number, application_rate,
     rate_unit, total_amount_used, amount_per_tank, rei_hours, target_pest, method)
SELECT v.application_id, v.line_number, p.name, p.epa_registration,
       p.active_ingredient, p.manufacturer, v.epa_lot, v.application_rate,
       v.rate_unit, v.total_amount_used, v.amount_per_tank, p.rei_hours,
       v.target_pest, v.method
FROM (VALUES
    ('4a1f0000-0000-4000-8000-000000000001'::uuid, 1, 'Podium', 'LOT-011', '0.25', 'fl oz', '9.2', '4.6', 'Annual bluegrass seedhead suppression', NULL),
    ('4a1f0000-0000-4000-8000-000000000002'::uuid, 1, '2,4-D Amine', 'LOT-021', '1.5', 'oz/1000 sqft', '10.5 gal', '2.5 qt', 'Dandelion and clover', NULL),
    ('4a1f0000-0000-4000-8000-000000000003'::uuid, 1, 'Chlorothalonil 720 SFT', 'LOT-031', '3.2', 'fl oz', '11.8', '5.9', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000004'::uuid, 1, 'Podium', 'LOT-041', '0.25', 'fl oz', '6.1', '3.0', 'Growth regulation', NULL),
    ('4a1f0000-0000-4000-8000-000000000005'::uuid, 1, 'Cutrine Plus Granular', 'LOT-051', '60', 'lbs/acre', '18 lbs', NULL, 'Filamentous algae', 'Granular broadcast'),
    ('4a1f0000-0000-4000-8000-000000000006'::uuid, 1, 'Vigil', 'LOT-061', '0.5', 'fl oz', '1.9', '0.9', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000006'::uuid, 2, 'Chlorothalonil 720 SFT', 'LOT-062', '3.0', 'fl oz', '11.1', '5.5', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000006'::uuid, 3, 'Podium', 'LOT-063', '0.25', 'fl oz', '9.2', '4.6', 'Growth regulation', NULL),
    ('4a1f0000-0000-4000-8000-000000000007'::uuid, 1, '2,4-D Amine 4', 'LOT-071', '2.0', 'oz/1000 sqft', '12.8 gal', '3.0 qt', 'Broadleaf weeds', NULL),
    ('4a1f0000-0000-4000-8000-000000000008'::uuid, 1, 'Quali-Pro Tebuconazole 3.6F', 'LOT-081', '0.6', 'fl oz', '1.1', '0.6', 'Anthracnose', NULL),
    ('4a1f0000-0000-4000-8000-000000000009'::uuid, 1, 'Podium', 'LOT-091', '0.25', 'fl oz', '9.2', '4.6', 'Growth regulation', NULL),
    ('4a1f0000-0000-4000-8000-000000000010'::uuid, 1, 'SeClear G', 'LOT-101', '20', 'lbs/acre', '8 lbs', NULL, 'Planktonic algae', 'Surface application'),
    ('4a1f0000-0000-4000-8000-000000000011'::uuid, 1, '2,4-D Amine', 'LOT-111', '1.5', 'oz/1000 sqft', '11.2 gal', '2.8 qt', 'Clover', NULL),
    ('4a1f0000-0000-4000-8000-000000000012'::uuid, 1, 'Chlorothalonil 720 SFT', 'LOT-121', '3.2', 'fl oz', '5.4', '2.7', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000013'::uuid, 1, 'Vigil', 'LOT-131', '0.5', 'fl oz', '1.9', '0.9', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000014'::uuid, 1, '2,4-D Amine 4', 'LOT-141', '2.0', 'oz/1000 sqft', '0.4 gal', '1.0 qt', 'Broadleaf weeds', NULL),
    ('4a1f0000-0000-4000-8000-000000000015'::uuid, 1, 'Podium', 'LOT-151', '0.25', 'fl oz', '9.2', '4.6', 'Growth regulation', NULL),
    ('4a1f0000-0000-4000-8000-000000000016'::uuid, 1, '2,4-D Amine', 'LOT-161', '1.5', 'oz/1000 sqft', '11.9 gal', '3.0 qt', 'Dandelion', NULL),
    ('4a1f0000-0000-4000-8000-000000000017'::uuid, 1, 'Quali-Pro Tebuconazole 3.6F', 'LOT-171', '0.6', 'fl oz', '1.6', '0.8', 'Anthracnose', NULL),
    ('4a1f0000-0000-4000-8000-000000000018'::uuid, 1, 'Chlorothalonil 720 SFT', 'LOT-181', '3.2', 'fl oz', '11.8', '5.9', 'Dollar spot', NULL),
    ('4a1f0000-0000-4000-8000-000000000019'::uuid, 1, 'SeClear G', 'LOT-191', '20', 'lbs/acre', '4 lbs', NULL, 'Filamentous algae', 'Surface application'),
    ('4a1f0000-0000-4000-8000-000000000020'::uuid, 1, 'Podium', 'LOT-201', '0.25', 'fl oz', '3.1', '1.6', 'Growth regulation', NULL),
    ('4a1f0000-0000-4000-8000-000000000021'::uuid, 1, 'SeClear G', 'LOT-211', '20', 'lbs/acre', '4 lbs', NULL, 'Planktonic algae', 'Surface application')
) AS v(application_id, line_number, product_name, epa_lot, application_rate,
       rate_unit, total_amount_used, amount_per_tank, target_pest, method)
JOIN turfsheet.chemical_products p ON p.name = v.product_name;

SELECT count(*) AS pesticide_applications FROM turfsheet.pesticide_applications;
SELECT count(*) AS pesticide_application_products FROM turfsheet.pesticide_application_products;
