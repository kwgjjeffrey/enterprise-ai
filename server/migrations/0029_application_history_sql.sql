-- History follows the same live Application visibility as the workflow tables.
CREATE VIEW ats_visible.application_stage_changes WITH (security_barrier = true) AS
SELECT h.* FROM public.application_stage_changes h
WHERE h.application_id IN (SELECT id FROM ats_visible.applications);

CREATE VIEW ats_visible.application_status_changes WITH (security_barrier = true) AS
SELECT h.* FROM public.application_status_changes h
WHERE h.application_id IN (SELECT id FROM ats_visible.applications);

-- Existing installations have the reader role; fresh installations provision it
-- after migrations through configure-sql-reader.sql. Never grant physical history.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ats_sql_reader') THEN
        GRANT SELECT ON ats_visible.application_stage_changes,
            ats_visible.application_status_changes TO ats_sql_reader;
    END IF;
END $$;
