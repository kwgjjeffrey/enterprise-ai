ALTER TABLE evaluation_tasks ADD COLUMN withdrawn_at TIMESTAMPTZ;
ALTER TABLE evaluation_tasks ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
DROP INDEX evaluation_tasks_pending;
CREATE UNIQUE INDEX evaluation_tasks_pending ON evaluation_tasks(application_id, assignee_id)
    WHERE completed_at IS NULL AND withdrawn_at IS NULL;
