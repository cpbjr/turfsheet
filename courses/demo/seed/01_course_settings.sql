-- Demo course settings. Fictional course, fictional street address.
--
-- The only row: id 1, which the baseline's course_settings_singleton check
-- forces. Coordinates sit in Twin Falls County, Idaho, well away from the live
-- course's coordinates and from the Eagle area.
--
-- Timezone for later cards: America/Boise. course_settings has no timezone
-- column in the baseline and card 0a does not add one. Card 0b adds it and
-- sets this course to America/Boise.

INSERT INTO turfsheet.course_settings
    (id, course_name, street_address, city, state, postal_code,
     legal_description, latitude, longitude)
VALUES
    (1,
     'Pinecrest Hills Golf Club',
     '4820 Pinecrest Ridge Road',
     'Twin Falls',
     'ID',
     '83301',
     'NW 1/4 of Section 14, T10S R17E, Boise Meridian',
     42.583200,
     -114.470100);

SELECT id, course_name, city, state, latitude, longitude
FROM turfsheet.course_settings;
