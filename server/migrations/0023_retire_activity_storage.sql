-- This pre-launch migration intentionally clears the disposable legacy activity,
-- assignment and room records. Accounts, Talent, Jobs, Applications and Leads remain.
DROP VIEW ats_visible.activities;
DROP VIEW ats_visible.applications;
DELETE FROM evaluation_tasks;
DELETE FROM interview_rooms;
ALTER TABLE evaluation_tasks DROP CONSTRAINT evaluation_tasks_activity_id_fkey;
ALTER TABLE interview_rooms DROP CONSTRAINT interview_rooms_activity_id_fkey;
DROP TABLE activities;

ALTER TABLE evaluation_tasks RENAME TO resume_evaluation_tasks;
ALTER TABLE resume_evaluation_tasks RENAME COLUMN activity_id TO evaluation_id;
ALTER TABLE resume_evaluation_tasks ADD CONSTRAINT resume_evaluation_tasks_evaluation_fkey
    FOREIGN KEY (application_id, evaluation_id) REFERENCES resume_evaluations(application_id, id);
ALTER TABLE resume_evaluation_tasks ADD CONSTRAINT resume_evaluation_tasks_completion
    CHECK ((completed_at IS NOT NULL) = (evaluation_id IS NOT NULL));
ALTER TABLE interview_rooms RENAME COLUMN activity_id TO arrangement_id;
ALTER TABLE interview_rooms ADD CONSTRAINT interview_rooms_arrangement_fkey
    FOREIGN KEY (arrangement_id) REFERENCES interview_arrangements(id) ON DELETE CASCADE;

CREATE VIEW ats_visible.applications WITH (security_barrier = true) AS
SELECT a.* FROM public.applications a
WHERE a.job_id IN (SELECT id FROM ats_visible.jobs)
   OR EXISTS (SELECT 1 FROM resume_evaluation_tasks t WHERE t.application_id=a.id
       AND t.assignee_id=NULLIF(current_setting('ats.actor',true),'')::uuid AND t.withdrawn_at IS NULL)
   OR EXISTS (SELECT 1 FROM interview_arrangements t WHERE t.application_id=a.id
       AND t.status<>'cancelled'
       AND t.interviewer_id=NULLIF(current_setting('ats.actor',true),'')::uuid);

CREATE VIEW ats_visible.resume_evaluations WITH (security_barrier = true) AS
SELECT * FROM public.resume_evaluations WHERE application_id IN (SELECT id FROM ats_visible.applications);
CREATE VIEW ats_visible.assessments WITH (security_barrier = true) AS
SELECT * FROM public.assessments WHERE application_id IN (SELECT id FROM ats_visible.applications);
CREATE VIEW ats_visible.interview_arrangements WITH (security_barrier = true) AS
SELECT * FROM public.interview_arrangements WHERE application_id IN (SELECT id FROM ats_visible.applications);
CREATE VIEW ats_visible.interview_feedback WITH (security_barrier = true) AS
SELECT * FROM public.interview_feedback WHERE application_id IN (SELECT id FROM ats_visible.applications);
CREATE VIEW ats_visible.offers WITH (security_barrier = true) AS
SELECT * FROM public.offers WHERE application_id IN (SELECT id FROM ats_visible.applications);
