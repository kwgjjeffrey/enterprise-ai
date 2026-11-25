-- The SQL reader can resolve only the authenticated actor's allowed keys.
CREATE SCHEMA semantic_permissions;

CREATE VIEW semantic_permissions.applications WITH (security_barrier = true) AS
SELECT r.application_id AS id
FROM public.ats_application_readers r
WHERE r.subject_id = NULLIF(current_setting('ats.actor', true), '');

CREATE VIEW semantic_permissions.jobs WITH (security_barrier = true) AS
SELECT j.id
FROM public.jobs j
WHERE NULLIF(current_setting('ats.actor', true), '') IN (j.owner_id, j.hiring_manager_id)
   OR NULLIF(current_setting('ats.actor', true), '') = ANY(j.collaborator_ids);

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ats_sql_reader') THEN
        GRANT USAGE ON SCHEMA semantic_permissions TO ats_sql_reader;
        GRANT SELECT ON semantic_permissions.applications, semantic_permissions.jobs TO ats_sql_reader;
    END IF;
END $$;
