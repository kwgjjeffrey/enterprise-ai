-- Stable IDs, materialized ancestor paths and exact JSONB containment.
ALTER TABLE jobs ADD COLUMN department_ref JSONB;
ALTER TABLE jobs ADD CONSTRAINT jobs_department_ref_object CHECK (
    department_ref IS NULL OR (
        jsonb_typeof(department_ref) = 'object'
        AND department_ref ?& ARRAY['id','name','fullPath']
        AND jsonb_typeof(department_ref->'fullPath') = 'array'
        AND jsonb_array_length(department_ref->'fullPath') > 0
        AND department_ref->'fullPath' @> jsonb_build_array(department_ref->>'id')
    )
);

-- Each distinct trimmed historical name becomes one root, without guessing a
-- hierarchy from display text. Empty historical departments remain unassigned.
WITH names AS (
    SELECT DISTINCT btrim(department) AS name FROM jobs WHERE btrim(department) <> ''
), nodes AS (
    SELECT gen_random_uuid()::text AS id, name FROM names
)
INSERT INTO workspace_settings(key,value)
SELECT 'departments', jsonb_build_object('revision',1,'nodes',coalesce(jsonb_agg(
    jsonb_build_object('id',id,'name',name,'parentId',NULL,'fullPath',jsonb_build_array(id)) ORDER BY name
), '[]'::jsonb)) FROM nodes;

UPDATE jobs j SET department_ref = jsonb_build_object(
    'id',n->>'id','name',n->>'name','fullPath',n->'fullPath'), department=n->>'name'
FROM workspace_settings s, jsonb_array_elements(s.value->'nodes') n
WHERE s.key='departments' AND btrim(j.department)=n->>'name';

CREATE INDEX jobs_department_full_path ON jobs USING gin ((department_ref->'fullPath') jsonb_path_ops);
COMMENT ON COLUMN jobs.department_ref IS 'Department snapshot {id: UUID string, name: display name, fullPath: ancestor UUID strings in root-to-self order, including self}. NULL is unassigned. Configuration writes update snapshots atomically. Filter using (department_ref->''fullPath'') @> ''["UUID"]''::jsonb; never match names.';
COMMENT ON COLUMN jobs.department IS 'Compatibility display name derived from department_ref; not a hierarchy key. Historical nonempty names migrated to root departments.';

-- PostgreSQL expands SELECT * at view creation; append the new projection while
-- preserving the existing security boundary and reader grant.
CREATE OR REPLACE VIEW ats_visible.jobs WITH (security_barrier=true) AS
SELECT * FROM public.jobs j WHERE
 nullif(current_setting('ats.actor',true),'')::uuid IN (owner_id,hiring_manager_id)
 OR nullif(current_setting('ats.actor',true),'')::uuid=ANY(collaborator_ids);
