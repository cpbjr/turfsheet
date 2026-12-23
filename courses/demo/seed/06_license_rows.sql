-- Demo license rows: fictional data for the fictional course.
--
-- Every license, credit and training row here belongs to one of the seven
-- invented Pinecrest Hills staff rows. No Banbury staff or record data appears
-- in this file, and no name, license number or date is taken from the live
-- course.
--
-- Ids are explicit so the credit rows can reference them, then each identity
-- sequence is moved past the last id. build-demo.sh recreates the database from
-- scratch on every run, so these inserts never have to cope with a second run.
--
-- Period dates are not typed out by hand: they come from
-- turfsheet.license_period(), the same function the Staff page and the record
-- trigger use, so the seed cannot drift from the rule. That rule is five years
-- for a professional license counted from the January 1 after issue, which
-- makes Gideon and Renata (both issued in 2025) run to 2030-12-31.
--
-- Tobias Alder (staff 3) and Emmett Doyle (staff 7) hold no license, so they
-- get no row. Priya Ashdown (staff 6) is Gideon Marsh's apprentice: an
-- apprentice license cannot be renewed, and it is the only unexpired apprentice
-- under Gideon, so the supervision cap allows one more.
--
-- Photos are null here. Card and certificate photos arrive through the draft
-- flow in card 1c, so there is no path to point at yet.
--
-- Renata's license is issued in 2021 on purpose, so its period runs
-- 2022-01-01 to 2026-12-31 and she is the row that expires inside the reminder
-- window. Without one near-expiry license the expired and expiring states never
-- render and the demo reads as a feature nobody built.

INSERT INTO turfsheet.applicator_licenses
    (id, staff_id, license_type, license_number, categories, issue_date,
     period_start, period_end, credits_required, supervising_professional_id,
     card_photo)
SELECT v.id,
       v.staff_id,
       v.license_type,
       v.license_number,
       v.categories,
       v.issue_date,
       p.period_start,
       p.period_end,
       p.credits_required,
       v.supervising_professional_id,
       NULL::text
  FROM (VALUES
        (1, 1, 'professional', 'ID-PA-1001',
         ARRAY['turf'::text, 'aquatic'::text],
         DATE '2024-06-15', NULL::integer),
        (2, 2, 'professional', 'ID-PA-1042',
         ARRAY['turf'::text],
         DATE '2023-03-10', NULL::integer),
        (3, 4, 'professional', 'ID-PA-2277',
         ARRAY['turf'::text],
         DATE '2021-01-05', NULL::integer),
        (4, 5, 'professional', 'ID-PA-2381',
         ARRAY['turf'::text, 'aquatic'::text, 'right-of-way'::text],
         DATE '2025-11-01', NULL::integer),
        (5, 6, 'apprentice', 'ID-AP-3015',
         ARRAY['turf'::text],
         DATE '2026-01-10', 5)
       ) AS v(id, staff_id, license_type, license_number, categories, issue_date,
              supervising_professional_id)
 CROSS JOIN LATERAL turfsheet.license_period(v.license_type, v.issue_date) AS p;

SELECT setval(pg_get_serial_sequence('turfsheet.applicator_licenses', 'id'), 5);

INSERT INTO turfsheet.license_credits
    (id, license_id, seminar_date, title, sponsor, credits, certificate_photo)
VALUES
    (1, 1, DATE '2025-03-12', 'Idaho Turfgrass and Horticulture Conference',
     'Idaho Golf Course Superintendents Association', 8.00, NULL),
    (2, 1, DATE '2026-02-19', 'Pesticide Safety and Regulation Update',
     'Idaho State Department of Agriculture', 6.00, NULL),
    (3, 2, DATE '2024-04-08', 'Aquatic Pest Management',
     'University of Idaho Extension', 5.50, NULL),
    (4, 3, DATE '2026-01-22', 'Right-of-Way Application',
     'Idaho State Department of Agriculture', 4.00, NULL);

SELECT setval(pg_get_serial_sequence('turfsheet.license_credits', 'id'), 4);

INSERT INTO turfsheet.applicator_training
    (id, staff_id, training_type, name, training_date, trainer,
     trainer_qualification, topic, photo)
VALUES
    (1, 6, 'noncertified', 'Noncertified Applicator Training',
     DATE '2026-01-08', 'Gideon Marsh',
     'Idaho professional applicator ID-PA-2381',
     'General-use applications, personal protective equipment and recordkeeping',
     NULL);

SELECT setval(pg_get_serial_sequence('turfsheet.applicator_training', 'id'), 1);

-- 05_pesticide_applications.sql runs before this file, so copy_license_on_record
-- had no license row to look at and stamped every record 'unlicensed'. Now that
-- the licenses exist, let the same trigger fill both columns from an UPDATE.
-- The audit trigger is off around it: a seed builds a state, it does not edit a
-- record somebody entered, and a demo should not open on 20 fake history rows.
ALTER TABLE turfsheet.pesticide_applications DISABLE TRIGGER trg_pesticide_applications_audit;
-- Both columns go back to NULL so the trigger recomputes them: the insert pass
-- left a status of 'unlicensed' behind, and the trigger only fills a NULL.
UPDATE turfsheet.pesticide_applications
   SET license_number_on_record = NULL, license_status_on_record = NULL;
ALTER TABLE turfsheet.pesticide_applications ENABLE TRIGGER trg_pesticide_applications_audit;

SELECT l.id, s.name, l.license_type, l.license_number, l.period_start,
       l.period_end, l.credits_required,
       coalesce(sup.name, '') AS supervising_professional
  FROM turfsheet.applicator_licenses l
  JOIN turfsheet.staff s ON s.id = l.staff_id
  LEFT JOIN turfsheet.staff sup ON sup.id = l.supervising_professional_id
 ORDER BY l.id;
