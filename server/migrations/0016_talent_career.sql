-- Work history is the only editable source of Talent career summaries. Keep the
-- indexed columns as projections for existing SQL/API consumers and lead imports.
CREATE FUNCTION talent_work_month(value text) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT CASE WHEN value ~ '^[0-9]{4}(-(0[1-9]|1[0-2])(-[0-9]{2})?)?$' AND left(value, 4) <> '0000'
        THEN left(value, 4)::integer * 12
             + CASE WHEN length(value) = 4 THEN 0 ELSE substring(value, 6, 2)::integer - 1 END
        ELSE NULL END
$$;

CREATE FUNCTION talent_career(document jsonb, as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE(headline text, company text, experience_years smallint)
LANGUAGE sql STABLE PARALLEL SAFE AS $$
    WITH clock AS (
        SELECT extract(year FROM as_of)::integer * 12 + extract(month FROM as_of)::integer - 1 AS month
    ), work AS (
        SELECT entry, position, talent_work_month(entry->>'start') AS start_month,
               talent_work_month(entry->>'end') AS end_month,
               NULLIF(btrim(entry->>'end'), '') IS NULL AS is_current
        FROM jsonb_array_elements(COALESCE(document->'experience', '[]'::jsonb))
             WITH ORDINALITY AS rows(entry, position)
    ), latest AS (
        SELECT entry FROM work, clock
        WHERE (btrim(COALESCE(entry->>'role', '')) <> '' OR btrim(COALESCE(entry->>'company', '')) <> '')
          AND (start_month IS NULL OR start_month <= clock.month)
        ORDER BY is_current DESC, end_month DESC NULLS LAST, start_month DESC NULLS LAST, position
        LIMIT 1
    ), periods AS (
        SELECT int4range(start_month, LEAST(CASE WHEN is_current THEN clock.month ELSE end_month END, clock.month), '[)') AS period
        FROM work, clock
        WHERE start_month IS NOT NULL AND start_month <= clock.month
          AND (is_current OR end_month >= start_month)
    ), merged AS (
        SELECT unnest(range_agg(period)) AS period FROM periods
    )
    SELECT COALESCE((SELECT btrim(entry->>'role') FROM latest), ''),
           COALESCE((SELECT btrim(entry->>'company') FROM latest), ''),
           LEAST(COALESCE((SELECT sum(upper(period) - lower(period)) / 12 FROM merged), 0), 32767)::smallint
$$;

-- Preserve legacy role/company facts that have no work-history entry. Dates stay
-- unknown rather than inventing employment dates from the former year counter.
UPDATE talents SET resume = jsonb_set(resume, '{experience}',
    COALESCE(resume->'experience', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'role', headline, 'company', company, 'start', '', 'end', NULL, 'description', ''
    )))
WHERE (btrim(headline) <> '' OR btrim(company) <> '')
  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(resume->'experience', '[]'::jsonb)) AS work(entry)
      WHERE btrim(COALESCE(entry->>'role', '')) <> '' OR btrim(COALESCE(entry->>'company', '')) <> '');

CREATE FUNCTION project_talent_career() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT career.headline, career.company, career.experience_years
      INTO NEW.headline, NEW.company, NEW.experience_years
      FROM talent_career(NEW.resume) AS career;
    RETURN NEW;
END
$$;

CREATE TRIGGER talent_career_projection BEFORE INSERT OR UPDATE ON talents
FOR EACH ROW EXECUTE FUNCTION project_talent_career();

UPDATE talents SET resume = resume;
