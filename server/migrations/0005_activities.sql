CREATE TABLE activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    notes TEXT NOT NULL DEFAULT '',
    details JSONB NOT NULL,
    kind TEXT GENERATED ALWAYS AS (details->>'kind') STORED NOT NULL
        CHECK (kind IN ('resume_evaluation', 'test', 'interview_arrangement', 'interview', 'offer')),
    arrangement_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (application_id, id),
    FOREIGN KEY (application_id, arrangement_id) REFERENCES activities(application_id, id),
    CHECK ((kind = 'interview') = (arrangement_id IS NOT NULL))
);

CREATE UNIQUE INDEX activities_one_feedback_per_arrangement ON activities(arrangement_id) WHERE arrangement_id IS NOT NULL;
CREATE INDEX activities_application_timeline ON activities(application_id, created_at DESC, id);
