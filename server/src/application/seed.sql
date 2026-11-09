WITH samples(phone, job_id, stage) AS (
    VALUES ('+12025550100', '75000000-0000-4000-8000-000000000001'::uuid, 'interview'),
           ('+12025550100', '75000000-0000-4000-8000-000000000003'::uuid, 'screening'),
           ('+12025550101', '75000000-0000-4000-8000-000000000002'::uuid, 'assessment')
), inserted AS (
    INSERT INTO applications (talent_id, job_id, stage)
    SELECT t.id, s.job_id, s.stage FROM samples s JOIN talents t ON t.phone_e164=s.phone
    ON CONFLICT (talent_id,job_id) DO NOTHING RETURNING id, stage
)
INSERT INTO application_stage_changes (application_id,to_stage) SELECT id, stage FROM inserted;
