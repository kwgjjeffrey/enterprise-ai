CREATE TABLE interview_arrangements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 180),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 12000),
    interviewer_id UUID NOT NULL REFERENCES auth_users(id),
    interviewer TEXT NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ,
    time_zone TEXT NOT NULL DEFAULT '' CHECK (char_length(time_zone) <= 120),
    mode TEXT NOT NULL DEFAULT 'on_site' CHECK (mode IN ('on_site', 'remote')),
    location TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 500),
    building TEXT NOT NULL DEFAULT '' CHECK (char_length(building) <= 180),
    floor TEXT NOT NULL DEFAULT '' CHECK (char_length(floor) <= 180),
    meeting_room TEXT NOT NULL DEFAULT '' CHECK (char_length(meeting_room) <= 180),
    minutes TEXT NOT NULL DEFAULT '' CHECK (char_length(minutes) <= 12000),
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (application_id, id),
    CHECK (ends_at IS NULL OR ends_at > scheduled_at)
);
CREATE INDEX interview_arrangements_application ON interview_arrangements(application_id, created_at DESC, id);
CREATE INDEX interview_arrangements_inbox ON interview_arrangements(interviewer_id, scheduled_at, id);
