CREATE TABLE interview_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    arrangement_id UUID NOT NULL UNIQUE,
    title TEXT NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 180),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 12000),
    interviewer_id UUID NOT NULL REFERENCES auth_users(id),
    interviewer TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('strong_yes', 'yes', 'mixed', 'no')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (application_id, arrangement_id) REFERENCES interview_arrangements(application_id, id) ON DELETE CASCADE
);
CREATE INDEX interview_feedback_application ON interview_feedback(application_id, created_at DESC, id);
