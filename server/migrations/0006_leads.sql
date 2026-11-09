CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    email TEXT NOT NULL DEFAULT '',
    phone_e164 TEXT CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
    headline TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    converted_talent_id UUID REFERENCES talents(id),
    converted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((converted_talent_id IS NULL) = (converted_at IS NULL))
);

CREATE INDEX leads_converted_talent ON leads(converted_talent_id) WHERE converted_talent_id IS NOT NULL;

CREATE TABLE lead_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id UUID NOT NULL REFERENCES leads(id),
    author TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL CHECK (btrim(body) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lead_id, id)
);

CREATE TABLE talent_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    talent_id UUID NOT NULL REFERENCES talents(id),
    author TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL CHECK (btrim(body) <> ''),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    source_lead_id UUID,
    source_lead_note_id UUID UNIQUE,
    source_created_at TIMESTAMPTZ,
    FOREIGN KEY (source_lead_id, source_lead_note_id) REFERENCES lead_notes(lead_id, id) MATCH FULL,
    CHECK ((source_lead_id IS NULL) = (source_created_at IS NULL))
);

CREATE INDEX talent_notes_talent_id ON talent_notes (talent_id, created_at DESC);
