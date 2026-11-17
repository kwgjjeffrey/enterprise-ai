-- Existing completed assessments have unknown completion time. Do not backfill
-- created_at/updated_at: those timestamps do not establish completion.
ALTER TABLE assessments ADD COLUMN completed_at TIMESTAMPTZ;
CREATE OR REPLACE VIEW ats_visible.assessments WITH (security_barrier = true) AS
SELECT * FROM public.assessments
WHERE application_id IN (SELECT id FROM ats_visible.applications);

CREATE VIEW ats_visible.resume_evaluation_tasks WITH (security_barrier = true) AS
SELECT * FROM public.resume_evaluation_tasks
WHERE application_id IN (SELECT id FROM ats_visible.applications);

-- One row per qualifying business record and metric. This is a live projection,
-- not a cache or a new activity owner. Round numbers precede report date filters.
CREATE VIEW ats_visible.application_funnel_events WITH (security_barrier = true) AS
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
    '/applications/'||a.id::text||'/talent/'||a.talent_id::text AS application_url
FROM events e
JOIN ats_visible.applications a ON a.id=e.application_id
JOIN public.jobs j ON j.id=a.job_id
JOIN public.talents t ON t.id=a.talent_id
LEFT JOIN public.auth_users u ON u.id=j.owner_id;

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader') THEN
        GRANT SELECT ON ats_visible.resume_evaluation_tasks,
            ats_visible.application_funnel_events TO ats_sql_reader;
    END IF;
END $$;
