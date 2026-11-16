-- This view is the common SQL row policy, including when read through other views.
-- Query execution always sets a trusted transaction-local actor and assumes the
-- separately provisioned ats_sql_reader role. An absent actor grants no rows.
CREATE OR REPLACE VIEW ats_visible.jobs WITH (security_barrier = true) AS
SELECT * FROM public.jobs j
WHERE NULLIF(current_setting('ats.actor',true),'')::uuid IN (j.owner_id,j.hiring_manager_id)
   OR NULLIF(current_setting('ats.actor',true),'')::uuid=ANY(j.collaborator_ids);
