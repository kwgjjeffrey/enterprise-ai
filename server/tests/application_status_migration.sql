-- Run on an isolated database migrated through 0024, before application status migration.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO jobs(id,title,status) VALUES ('25000000-0000-4000-8000-000000000001','Application migration fixture','open');
INSERT INTO talents(id,phone_e164,name,availability,location,resume) VALUES
('25000000-0000-4000-8000-000000000001','migration-pipeline-one','Legacy rejected','open','','{"summary":"","skills":[],"experience":[],"education":[]}'),
('25000000-0000-4000-8000-000000000002','migration-pipeline-two','Legacy withdrawn','open','','{"summary":"","skills":[],"experience":[],"education":[]}'),
('25000000-0000-4000-8000-000000000003','migration-pipeline-three','Legacy applied','open','','{"summary":"","skills":[],"experience":[],"education":[]}'),
('25000000-0000-4000-8000-000000000004','migration-pipeline-four','Legacy hired','open','','{"summary":"","skills":[],"experience":[],"education":[]}');
INSERT INTO applications(id,talent_id,job_id,stage) SELECT id,id,'25000000-0000-4000-8000-000000000001',CASE right(id::text,1) WHEN '1' THEN 'rejected' WHEN '2' THEN 'withdrawn' WHEN '3' THEN 'applied' ELSE 'hired' END FROM talents WHERE id::text LIKE '25000000-%';
INSERT INTO application_stage_changes(application_id,from_stage,to_stage) VALUES
('25000000-0000-4000-8000-000000000001','screening','interview'),
('25000000-0000-4000-8000-000000000001','interview','rejected'),
('25000000-0000-4000-8000-000000000002',NULL,'withdrawn');
\ir ../migrations/0025_application_status.sql
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM applications WHERE id='25000000-0000-4000-8000-000000000001' AND stage='interview' AND status='archived' AND archive_reasons=ARRAY['Rejected']) THEN RAISE EXCEPTION 'Rejected migration lost retained stage/reason'; END IF;
 IF NOT EXISTS(SELECT 1 FROM applications WHERE id='25000000-0000-4000-8000-000000000002' AND stage='screening' AND status='archived' AND archive_reasons=ARRAY['Candidate withdrew']) THEN RAISE EXCEPTION 'Withdrawn migration must default to Screening'; END IF;
 IF NOT EXISTS(SELECT 1 FROM applications WHERE id='25000000-0000-4000-8000-000000000003' AND stage='screening' AND status='active' AND archive_reasons='{}') THEN RAISE EXCEPTION 'Applied migration must start active in Screening'; END IF;
 IF NOT EXISTS(SELECT 1 FROM applications WHERE id='25000000-0000-4000-8000-000000000004' AND stage='hired' AND status='active') THEN RAISE EXCEPTION 'Hired must remain active'; END IF;
 IF (SELECT count(*) FROM application_status_changes)<>2 THEN RAISE EXCEPTION 'Migrated archive events missing'; END IF;
 IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='ats_visible' AND table_name='applications' AND column_name IN ('status','archive_reasons'))<>2 THEN RAISE EXCEPTION 'Agent view omitted status/reasons'; END IF;
END $$;
ROLLBACK;
