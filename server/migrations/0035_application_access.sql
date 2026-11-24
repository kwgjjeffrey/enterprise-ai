ALTER TABLE public.interview_arrangements
    ADD COLUMN arranged_by text REFERENCES public.auth_users(id);

CREATE VIEW public.ats_application_readers AS
    SELECT a.id AS application_id, member.subject_id
    FROM public.applications a
    JOIN public.jobs j ON j.id = a.job_id
    CROSS JOIN LATERAL unnest(ARRAY[j.owner_id, j.hiring_manager_id] || j.collaborator_ids)
        AS member(subject_id)
    UNION ALL
    SELECT i.application_id, member.subject_id
    FROM public.interview_arrangements i
    CROSS JOIN LATERAL unnest(ARRAY[i.interviewer_id, i.arranged_by]) AS member(subject_id)
    WHERE i.status <> 'cancelled'
    UNION ALL
    SELECT t.application_id, member.subject_id
    FROM public.resume_evaluation_tasks t
    CROSS JOIN LATERAL unnest(ARRAY[t.assignee_id, t.assigned_by]) AS member(subject_id)
    WHERE t.withdrawn_at IS NULL
    UNION ALL
    SELECT e.application_id, e.reviewer_id
    FROM public.resume_evaluations e;

CREATE OR REPLACE VIEW ats_visible.applications WITH (security_barrier = true) AS
SELECT a.* FROM public.applications a
WHERE EXISTS (
    SELECT 1 FROM public.ats_application_readers r
    WHERE r.application_id = a.id
      AND r.subject_id = NULLIF(current_setting('ats.actor', true), '')
);
