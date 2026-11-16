CREATE TABLE resume_evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 180),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 12000),
    reviewer_id UUID NOT NULL REFERENCES auth_users(id),
    reviewer TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('yes', 'no')),
    reasons TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(reasons) <= 30),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (application_id, id)
);
CREATE INDEX resume_evaluations_application ON resume_evaluations(application_id, created_at DESC, id);
CREATE INDEX resume_evaluations_reviewer ON resume_evaluations(reviewer_id);
