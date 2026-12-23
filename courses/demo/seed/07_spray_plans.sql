-- One open spray plan for the demo course, planned for the day after the next
-- one in America/Boise, the course's timezone. Not a record: nothing is
-- applied until someone closes the plan, and the closing path is what the
-- phase 2 build adds. The operator is Renata Coyle (staff 4), whose license
-- runs to 2026-12-31, so the plan passes the license check on its day.
--
-- This file seeds only a plan. There is no crew schedule, job, calendar or
-- announcement row in the demo: TurfSheet is pared down to the chemicals
-- module, so the demo carries the chemical plan and nothing from the
-- scheduling side.
--
-- The plan raises one outbox row via the alert_on_new_plan trigger, addressed
-- to the operator. The product lines come from the library by name, so the
-- REI on each line is whatever the library holds for that product.

WITH v(product_name, line_no, application_rate, rate_unit, amount_per_tank, target_pest) AS (
    VALUES
        ('Chlorothalonil 720 SFT', 1, '3.2', 'fl oz', '5.5', 'Dollar spot'),
        ('Podium',                2, '0.25', 'fl oz', '4.6', 'Annual bluegrass seedhead suppression')
),
l AS (
    SELECT p.id AS product_id,
           p.name,
           p.rei_hours,
           v.line_no,
           v.application_rate,
           v.rate_unit,
           v.amount_per_tank,
           v.target_pest
      FROM v
      JOIN turfsheet.chemical_products p ON p.name = v.product_name
)
INSERT INTO turfsheet.spray_plans
    (status, planned_for, area, method, operator_id, created_by_staff_id,
     tank_size_gal, carrier_rate, lines, entry_source, instructions)
SELECT
    'planned',
    (now() AT TIME ZONE 'America/Boise')::date + 2,
    'Greens 1-9',
    'Foliar spray',
    4,
    1,
    100,
    '2 gal per 1000 sq ft',
    jsonb_agg(
        jsonb_build_object(
            'product_id', product_id,
            'product_name', name,
            'application_rate', application_rate,
            'rate_unit', rate_unit,
            'amount_per_tank', amount_per_tank,
            'rei_hours', rei_hours,
            'target_pest', target_pest
        ) ORDER BY line_no
    ),
    'form',
    'Greens tank mix for dollar spot and seedhead suppression. Add Chlorothalonil first and Podium last; start after the dew lifts.'
FROM l;

SELECT count(*) AS spray_plans FROM turfsheet.spray_plans;
SELECT id, status, planned_for, area, operator_id FROM turfsheet.spray_plans;
