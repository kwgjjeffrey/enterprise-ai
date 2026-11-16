CREATE TABLE assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 180),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 12000),
    status TEXT NOT NULL CHECK (status IN ('pending', 'passed', 'failed')),
    score SMALLINT CHECK (score BETWEEN 0 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX assessments_application ON assessments(application_id, created_at DESC, id);
