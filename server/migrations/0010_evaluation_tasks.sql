CREATE TABLE evaluation_tasks (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id UUID NOT NULL REFERENCES applications(id),
 assignee_id UUID NOT NULL REFERENCES auth_users(id),
 assigned_by UUID NOT NULL REFERENCES auth_users(id),
 activity_id UUID REFERENCES activities(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX evaluation_tasks_pending ON evaluation_tasks(application_id, assignee_id) WHERE completed_at IS NULL;
CREATE INDEX evaluation_tasks_inbox ON evaluation_tasks(assignee_id, created_at DESC);
