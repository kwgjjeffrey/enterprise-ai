-- Run with psql -v ON_ERROR_STOP=1 -d <migrated test database> -f this-file.
-- Exercises the same database projection used by API writes, lead conversion and SQL.
BEGIN;
DO $$
DECLARE career record; saved uuid;
BEGIN
    SELECT * INTO career FROM talent_career('{"experience":[
      {"role":"Past","company":"Old","start":"2024-01","end":"2026-01"},
      {"role":"Current","company":"Now","start":"2022-01","end":null},
      {"role":"Future","company":"Later","start":"2027-01","end":null},
      {"role":"Earlier current","company":"Parallel","start":"2020-01","end":null}
    ]}', '2026-11-13');
    ASSERT career.headline = 'Current' AND career.company = 'Now', 'current role and matching company';
    ASSERT career.experience_years = 6, 'overlaps count once; future is excluded';

    SELECT * INTO career FROM talent_career('{"experience":[
      {"role":"Older","company":"A","start":"2010-01","end":"2012-01"},
      {"role":"Latest end","company":"B","start":"2018-01","end":"2022-01"},
      {"role":"Latest start","company":"C","start":"2020-01","end":"2022-01"}
    ]}', '2026-11-13');
    ASSERT career.headline = 'Latest start' AND career.company = 'C', 'end month then start month, not array position';
    ASSERT career.experience_years = 6, 'employment gaps are excluded';

    SELECT * INTO career FROM talent_career('{"experience":[
      {"role":"Unknown dates","company":"Known fact","start":"","end":""},
      {"role":"","company":"","start":"2020-01","end":null},
      {"role":"Bad period","company":"","start":"2025-01","end":"2024-01"},
      {"role":"Malformed","company":"","start":"invalid","end":"2026-99"}
    ]}', '2026-11-13');
    ASSERT career.headline = 'Unknown dates' AND career.company = 'Known fact', 'blank entries do not hide known facts';
    ASSERT career.experience_years = 6, 'bad and unknown dates are safe; valid dated periods still count';
    ASSERT talent_work_month('0000') IS NULL AND talent_work_month('not a date') IS NULL, 'invalid dates';
    ASSERT talent_work_month('2016') = talent_work_month('2016-01'), 'legacy year-only dates';
    SELECT * INTO career FROM talent_career('{"experience":[]}', '2026-11-13');
    ASSERT career.headline = '' AND career.company = '' AND career.experience_years = 0, 'empty history';

    INSERT INTO talents(name,phone_e164,location,availability,resume,headline,company,experience_years)
      VALUES ('Career projection test','career-sql-test','', 'open', '{"summary":"","skills":[],"education":[],"experience":[
        {"role":"Derived","company":"Canonical","start":"2020-01","end":"2024-01","description":""}
      ]}', 'Wrong role', 'Wrong company', 59) RETURNING id INTO saved;
    ASSERT (SELECT headline = 'Derived' AND company = 'Canonical' AND experience_years = 4 FROM talents WHERE id = saved), 'all write paths override conflicting summaries';
    UPDATE talents SET resume = '{"summary":"","skills":[],"education":[],"experience":[]}' WHERE id = saved;
    ASSERT (SELECT headline = '' AND company = '' AND experience_years = 0 FROM talents WHERE id = saved), 'clearing history clears projections';
END
$$;
ROLLBACK;
