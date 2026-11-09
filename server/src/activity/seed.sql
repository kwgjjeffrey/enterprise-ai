WITH target AS (
    SELECT a.id FROM applications a JOIN talents t ON t.id=a.talent_id
    WHERE t.phone_e164='+12025550100' AND a.job_id='75000000-0000-4000-8000-000000000001'
)
INSERT INTO activities (id, application_id, title, notes, details)
SELECT sample.id::uuid, target.id, sample.title, sample.notes, sample.details
FROM target CROSS JOIN (VALUES
    ('76000000-0000-4000-8000-000000000001', 'Portfolio review', 'Strong examples of accessibility and cross-functional delivery.',
     jsonb_build_object('kind','resume_evaluation','reviewer','Jordan Lee','outcome','yes')),
    ('76000000-0000-4000-8000-000000000002', 'Hiring team interview', 'Discuss the candidate’s design process and portfolio.',
     jsonb_build_object('kind','interview_arrangement','interviewer','Jordan Lee','scheduledAt',(extract(epoch from now()+interval '2 days')*1000)::bigint,'location','Video call','status','scheduled'))
) AS sample(id,title,notes,details)
ON CONFLICT (id) DO NOTHING;
