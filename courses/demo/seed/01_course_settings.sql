-- Demo course settings. Fictional course, fictional street address.
--
-- The only row: id 1, which the baseline's course_settings_singleton check
-- forces. Coordinates sit in Twin Falls County, Idaho, well away from the live
-- course's coordinates and from the Eagle area.
--
-- Card 0b added timezone, retention_years, eod_nudge_time and
-- equipment_defaults, so this file sets them: the course keeps records 3 years
-- (Idaho's floor is 2, from state_rules), and the end-of-day nudge is 16:00
-- local time in America/Boise.
--
-- equipment_defaults stays an empty object here. The Settings page fills it.

INSERT INTO turfsheet.course_settings
    (id, course_name, street_address, city, state, postal_code,
     legal_description, latitude, longitude,
     timezone, retention_years, eod_nudge_time)
VALUES
    (1,
     'Pinecrest Hills Golf Club',
     '4820 Pinecrest Ridge Road',
     'Twin Falls',
     'ID',
     '83301',
     'NW 1/4 of Section 14, T10S R17E, Boise Meridian',
     42.583200,
     -114.470100,
     'America/Boise',
     3,
     '16:00');

SELECT id, course_name, city, state, latitude, longitude,
       timezone, retention_years, eod_nudge_time
FROM turfsheet.course_settings;
