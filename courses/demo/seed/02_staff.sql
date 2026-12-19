-- Demo staff: seven invented people for the fictional course.
--
-- No name here is a real person and none is taken from the live course. Ids are
-- explicit so the pesticide records can reference them, then the sequence is
-- moved past 7.
--
-- applicator_license is the Idaho licence number the log prints as element (m).
-- Priya Ashdown's is an apprentice category number; her applications carry the
-- supervising professional in supervisor_name and supervisor_license, which is
-- element (n). Nobody has a telegram_id in the demo: no live messaging data.
--
-- login_email is the GoTrue login for each row (card 0b). It is the exact
-- address scripts/course/build-demo.sh creates the auth user for, and that
-- script now reads this column instead of deriving an address from the name, so
-- the two cannot drift. Lower-case, on example.test only.
--
-- turfsheet.current_staff_id() matches lower(login_email) against the JWT email,
-- and the unique index on lower(login_email) makes a duplicate impossible.

INSERT INTO turfsheet.staff
    (id, role, name, telephone, telegram_id, notes, sort_order, applicator_license,
     login_email)
VALUES
    (1, 'Superintendent', 'Dale Prenner', '208-555-0141', NULL,
     'Manages the crew and signs the spray log.', 1, 'ID-PA-1001',
     'dale.prenner@example.test'),
    (2, 'Assistant Superintendent', 'Marisol Vega', '208-555-0142', NULL,
     'Runs the daily board and the fertility program.', 2, 'ID-PA-1042',
     'marisol.vega@example.test'),
    (3, 'Administrator', 'Tobias Alder', '208-555-0143', NULL,
     'Payroll and purchasing. No spray duties.', 3, NULL,
     'tobias.alder@example.test'),
    (4, 'Applicator', 'Renata Coyle', '208-555-0144', NULL,
     'Licensed professional applicator, greens and collars.', 4, 'ID-PA-2277',
     'renata.coyle@example.test'),
    (5, 'Applicator', 'Gideon Marsh', '208-555-0145', NULL,
     'Licensed professional applicator, fairways and ponds.', 5, 'ID-PA-2381',
     'gideon.marsh@example.test'),
    (6, 'Apprentice Applicator', 'Priya Ashdown', '208-555-0146', NULL,
     'Apprentice category holder. Works under Gideon Marsh.', 6, 'ID-AP-3015',
     'priya.ashdown@example.test'),
    (7, 'Crew Member', 'Emmett Doyle', '208-555-0147', NULL,
     'Mows and hand-waters. No spray duties.', 7, NULL,
     'emmett.doyle@example.test');

SELECT setval('turfsheet.staff_id_seq', 7);

SELECT id, role, name, applicator_license, login_email FROM turfsheet.staff ORDER BY id;
