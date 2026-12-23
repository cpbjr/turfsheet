-- Demo calculator data: sprayers, invented hole acreage, and four saved groups.
--
-- Everything in this file is INVENTED for the demonstration. The acreage is not
-- surveyed and must never be read as a measurement of any real course. The
-- hole sets in the groups are invented too: a group is just a saved set of
-- holes, so nothing here is a fixed split of the course.
--
-- Runs after 07. Depends on the 20261223000000 migration for the sprayers and
-- hole_groups tables, the course_features constraint that allows an area-only
-- row, and the approach/collar feature types.

-- ---------------------------------------------------------------------------
-- 1. Sprayers. Course data: the tank size and water rate come from here.
-- ---------------------------------------------------------------------------

INSERT INTO turfsheet.sprayers (name, tank_gallons, gallons_per_acre) VALUES
    ('Toro Multi Pro 5800', 300, 40),
    ('Toro Multi Pro 1750', 175, 40);

-- ---------------------------------------------------------------------------
-- 2. Invented hole acreage: 18 holes x 5 surfaces = 90 rows
-- ---------------------------------------------------------------------------
--
-- One row per hole and surface in turfsheet.course_features, which is the
-- acreage store. No geometry and no centroid: the migration allows an
-- area-only row for exactly this. `source = 'estimated'` says where it came
-- from, and every row's notes say it is invented.
--
-- The five plan surfaces map to feature_type fairway, approach, tee, green and
-- collar. The numbers wander a little around a believable fairway, approach,
-- tee, green and collar so the plan by holes does not look like one number
-- copied 18 times.

INSERT INTO turfsheet.course_features
    (name, feature_type, hole_number, area_sq_ft, source, confidence, notes)
SELECT
    initcap(f.feature_type) || ' ' || h.hole,
    f.feature_type,
    h.hole,
    round(
        round(
            CASE f.feature_type
                WHEN 'fairway'  THEN 1.50 + (h.hole % 5) * 0.05 - 0.10
                WHEN 'approach' THEN 0.15 + (h.hole % 3) * 0.01 - 0.01
                WHEN 'tee'      THEN 0.12 + (h.hole % 4) * 0.01 - 0.01
                WHEN 'green'    THEN 0.08 + (h.hole % 3) * 0.005 - 0.005
                WHEN 'collar'   THEN 0.05 + (h.hole % 2) * 0.005
            END,
            2
        ) * 43560,
        0
    ),
    'estimated',
    'low',
    'Invented demo acreage. Not surveyed.'
FROM generate_series(1, 18) AS h(hole)
CROSS JOIN (VALUES ('fairway'), ('approach'), ('tee'), ('green'), ('collar')) AS f(feature_type);

-- ---------------------------------------------------------------------------
-- 3. Four saved hole groups, invented
-- ---------------------------------------------------------------------------
--
-- fairway only, and the hole sets are made up for the demo. The calculator
-- fills the selection from a group and the user can still add or remove single
-- holes for that day.

INSERT INTO turfsheet.hole_groups (name, holes, surfaces) VALUES
    ('Front A', '{1,2,3,4,5}',   '{fairway}'),
    ('Front B', '{6,7,8,9}',     '{fairway}'),
    ('Back A',  '{10,11,12,13,14}', '{fairway}'),
    ('Back B',  '{15,16,17,18}', '{fairway}');

SELECT 'sprayers' AS what, count(*)::text AS n FROM turfsheet.sprayers
UNION ALL
SELECT 'course_features acreage rows', count(*)::text
  FROM turfsheet.course_features
 WHERE source = 'estimated' AND area_sq_ft IS NOT NULL
UNION ALL
SELECT 'hole_groups', count(*)::text FROM turfsheet.hole_groups;
