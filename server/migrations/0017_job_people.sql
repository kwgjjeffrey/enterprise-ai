ALTER TABLE jobs ADD COLUMN owner_id UUID REFERENCES auth_users(id);
ALTER TABLE jobs ADD COLUMN hiring_manager_id UUID REFERENCES auth_users(id);
ALTER TABLE jobs ADD COLUMN collaborator_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE jobs ADD COLUMN resume_evaluator_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE jobs ADD COLUMN interviewer_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE leads ADD COLUMN owner_id UUID REFERENCES auth_users(id);

-- The existing single-account workspace belongs to that account. Never guess an
-- owner in a multi-account installation: its legacy records require assignment.
UPDATE jobs SET owner_id=(SELECT min(id::text)::uuid FROM auth_users)
WHERE (SELECT count(*) FROM auth_users)=1;
UPDATE leads SET owner_id=(SELECT min(id::text)::uuid FROM auth_users)
WHERE (SELECT count(*) FROM auth_users)=1;
CREATE INDEX jobs_collaborators ON jobs USING gin(collaborator_ids);
CREATE INDEX jobs_owner ON jobs(owner_id);
CREATE INDEX jobs_hiring_manager ON jobs(hiring_manager_id);

-- The controlled SQL endpoint reads the same rows as the human-facing APIs.
CREATE SCHEMA ats_visible;
CREATE VIEW ats_visible.jobs AS SELECT * FROM public.jobs j
WHERE NULLIF(current_setting('ats.actor',true),'') IS NULL
   OR NULLIF(current_setting('ats.actor',true),'')::uuid IN (j.owner_id,j.hiring_manager_id)
   OR NULLIF(current_setting('ats.actor',true),'')::uuid=ANY(j.collaborator_ids);
CREATE VIEW ats_visible.applications AS SELECT * FROM public.applications a
WHERE a.job_id IN (SELECT id FROM ats_visible.jobs)
   OR EXISTS (SELECT 1 FROM evaluation_tasks t WHERE t.application_id=a.id
       AND t.assignee_id=NULLIF(current_setting('ats.actor',true),'')::uuid AND t.withdrawn_at IS NULL)
   OR EXISTS (SELECT 1 FROM activities t WHERE t.application_id=a.id
       AND t.details->>'kind'='interview_arrangement'
       AND t.details->>'status'<>'cancelled'
       AND t.details->>'interviewerId'=current_setting('ats.actor',true));
CREATE VIEW ats_visible.activities AS SELECT * FROM public.activities
WHERE application_id IN (SELECT id FROM ats_visible.applications);
