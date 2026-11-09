CREATE TABLE talents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_e164 TEXT NOT NULL UNIQUE CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
    name TEXT NOT NULL,
    email TEXT,
    headline TEXT NOT NULL,
    company TEXT NOT NULL,
    location TEXT NOT NULL,
    experience_years SMALLINT NOT NULL CHECK (experience_years >= 0),
    availability TEXT NOT NULL CHECK (availability IN ('open', 'in_conversation', 'unavailable')),
    resume JSONB NOT NULL CHECK (jsonb_typeof(resume) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX talents_name_id ON talents (lower(name), id);
