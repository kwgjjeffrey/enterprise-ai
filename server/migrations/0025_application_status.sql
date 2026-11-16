ALTER TABLE applications ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived'));
ALTER TABLE applications ADD COLUMN archive_reasons TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE applications DROP CONSTRAINT applications_stage_check;
UPDATE applications a SET
    status='archived', archive_reasons=ARRAY[CASE a.stage WHEN 'rejected' THEN 'Rejected' ELSE 'Candidate withdrew' END],
    stage=COALESCE((SELECT CASE WHEN h.to_stage='applied' THEN 'screening' ELSE h.to_stage END
      FROM application_stage_changes h WHERE h.application_id=a.id AND h.to_stage NOT IN ('rejected','withdrawn') ORDER BY h.id DESC LIMIT 1),'screening')
WHERE a.stage IN ('rejected','withdrawn');
UPDATE applications SET stage='screening' WHERE stage='applied';
ALTER TABLE applications ALTER COLUMN stage SET DEFAULT 'screening';
ALTER TABLE applications ADD CONSTRAINT applications_stage_check CHECK(stage IN ('screening','assessment','interview','offer','hired'));
ALTER TABLE applications ADD CONSTRAINT applications_archive_reasons_check CHECK((status='active' AND cardinality(archive_reasons)=0) OR (status='archived' AND cardinality(archive_reasons)>0));
CREATE INDEX applications_job_status_stage ON applications(job_id,status,stage);
CREATE TABLE application_status_changes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL CHECK(to_status IN ('active','archived')),
    archive_reasons TEXT[] NOT NULL DEFAULT '{}',
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO application_status_changes(application_id,from_status,to_status,archive_reasons)
SELECT id,NULL,status,archive_reasons FROM applications WHERE status='archived';

CREATE OR REPLACE VIEW ats_visible.applications WITH (security_barrier = true) AS
SELECT a.* FROM public.applications a
WHERE a.job_id IN (SELECT id FROM ats_visible.jobs)
   OR EXISTS (SELECT 1 FROM resume_evaluation_tasks t WHERE t.application_id=a.id
       AND t.assignee_id=NULLIF(current_setting('ats.actor',true),'')::uuid AND t.withdrawn_at IS NULL)
   OR EXISTS (SELECT 1 FROM interview_arrangements t WHERE t.application_id=a.id
       AND t.status<>'cancelled'
       AND t.interviewer_id=NULLIF(current_setting('ats.actor',true),'')::uuid);
