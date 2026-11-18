-- Channel attribution belongs to an Application. Unknown history stays NULL.
ALTER TABLE applications ADD COLUMN channel_source JSONB CHECK (channel_source IS NULL OR (
 jsonb_typeof(channel_source)='object' AND channel_source ?& ARRAY['id','name','fullPath','label']
 AND jsonb_typeof(channel_source->'fullPath')='array' AND jsonb_array_length(channel_source->'fullPath')>0
 AND channel_source->'fullPath' @> jsonb_build_array(channel_source->>'id')));
CREATE INDEX applications_channel_source_path ON applications USING gin ((channel_source->'fullPath') jsonb_path_ops);
INSERT INTO workspace_settings(key,value) VALUES ('channel_sources', '{"revision":1,"nodes":[
 {"id":"3dc160ee-73ca-459a-b97b-395c131e1c01","name":"Talent pool","parentId":null,"fullPath":["3dc160ee-73ca-459a-b97b-395c131e1c01"],"label":"Talent pool","systemKey":"talent_pool"},
 {"id":"3dc160ee-73ca-459a-b97b-395c131e1c02","name":"Other job","parentId":null,"fullPath":["3dc160ee-73ca-459a-b97b-395c131e1c02"],"label":"Other job","systemKey":"other_job"}]}'::jsonb);
COMMENT ON COLUMN applications.channel_source IS 'Current channel source snapshot {id,name,label,fullPath}. UUID ancestor path includes self; filter with JSONB containment, never recursive queries or names. Config moves update references atomically. Existing unknown history is NULL; new defaults depend on explicit sourceApplicationId context, not existing application count.';
CREATE OR REPLACE VIEW ats_visible.applications WITH (security_barrier = true) AS
SELECT a.* FROM public.applications a
WHERE a.job_id IN (SELECT id FROM ats_visible.jobs)
   OR EXISTS (SELECT 1 FROM resume_evaluation_tasks t WHERE t.application_id=a.id
       AND t.assignee_id=NULLIF(current_setting('ats.actor',true),'')::uuid AND t.withdrawn_at IS NULL)
   OR EXISTS (SELECT 1 FROM interview_arrangements t WHERE t.application_id=a.id
       AND t.status<>'cancelled'
       AND t.interviewer_id=NULLIF(current_setting('ats.actor',true),'')::uuid);
CREATE OR REPLACE VIEW ats_visible.application_funnel_events WITH (security_barrier = true) AS
WITH visible AS (
    SELECT id FROM ats_visible.applications
), interviews AS (
    SELECT f.*, row_number() OVER (
        PARTITION BY f.application_id ORDER BY f.occurred_at, f.arrangement_id
    )::integer AS interview_number
    FROM public.interview_feedback f
    JOIN public.interview_arrangements i ON i.id=f.arrangement_id AND i.application_id=f.application_id
    WHERE i.status='completed' AND f.application_id IN (SELECT id FROM visible)
), events AS (
    SELECT a.id AS application_id, 'new_application'::text AS metric_key,
        a.id AS activity_id, a.created_at AS event_at, 'Application created'::text AS activity_label,
        ''::text AS result, NULL::integer AS interview_number
    FROM public.applications a WHERE a.id IN (SELECT id FROM visible)
    UNION ALL
    SELECT t.application_id, 'evaluation_arranged', t.id, t.created_at, 'Resume evaluation request',
        CASE WHEN t.withdrawn_at IS NOT NULL THEN 'withdrawn'
             WHEN t.completed_at IS NOT NULL THEN 'completed' ELSE 'pending' END, NULL
    FROM public.resume_evaluation_tasks t WHERE t.application_id IN (SELECT id FROM visible)
    UNION ALL
    SELECT e.application_id, 'evaluation_passed', e.id, e.created_at, e.title, e.outcome, NULL
    FROM public.resume_evaluations e WHERE e.outcome='yes' AND e.application_id IN (SELECT id FROM visible)
    UNION ALL
    SELECT t.application_id, 'test_arranged', t.id, t.created_at, t.title, t.status, NULL
    FROM public.assessments t WHERE t.application_id IN (SELECT id FROM visible)
    UNION ALL
    SELECT t.application_id, 'test_completed', t.id, t.completed_at, t.title, t.status, NULL
    FROM public.assessments t WHERE t.status IN ('passed','failed') AND t.application_id IN (SELECT id FROM visible)
    UNION ALL
    SELECT i.application_id, 'interview_'||least(i.interview_number,5)::text||'_completed',
        i.arrangement_id, i.occurred_at, i.title, i.outcome, i.interview_number
    FROM interviews i
    UNION ALL
    SELECT i.application_id, 'interview_'||least(i.interview_number,5)::text||'_passed',
        i.arrangement_id, i.occurred_at, i.title, i.outcome, i.interview_number
    FROM interviews i WHERE i.outcome IN ('yes','strong_yes')
)
SELECT e.application_id, a.talent_id, t.name AS talent_name, a.job_id,
    j.title AS job_title, j.owner_id, COALESCE(u.display_name,'Unassigned') AS owner_name,
    a.created_at AS application_created_at, a.stage AS current_stage, a.status AS application_status,
    e.metric_key, e.activity_id, e.event_at, e.activity_label, e.result, e.interview_number,
    '/applications/'||a.id::text||'/talent/'||a.talent_id::text AS application_url,
    a.channel_source->>'id' AS channel_source_id,
    a.channel_source->>'label' AS channel_source_label,
    a.channel_source->'fullPath' AS channel_source_path
FROM events e
JOIN ats_visible.applications a ON a.id=e.application_id
JOIN public.jobs j ON j.id=a.job_id
JOIN public.talents t ON t.id=a.talent_id
LEFT JOIN public.auth_users u ON u.id=j.owner_id;

CREATE VIEW ats_visible.channel_sources WITH (security_barrier=true) AS
SELECT (n->>'id')::uuid AS id,n->>'name' AS name,(n->>'parentId')::uuid AS parent_id,
 n->'fullPath' AS full_path,n->>'label' AS label,n->>'systemKey' AS system_key
FROM public.workspace_settings s CROSS JOIN LATERAL jsonb_array_elements(s.value->'nodes') n
WHERE s.key='channel_sources';
COMMENT ON VIEW ats_visible.channel_sources IS 'Shared configured channel source hierarchy. Stable UUIDs and materialized root-to-self paths; includes parent nodes without directly attributed Applications.';
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader') THEN
 GRANT SELECT ON ats_visible.channel_sources TO ats_sql_reader; END IF; END $$;
