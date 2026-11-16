CREATE TABLE offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 180),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 12000),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'extended', 'accepted', 'declined', 'withdrawn')),
    terms TEXT NOT NULL DEFAULT '' CHECK (char_length(terms) <= 12000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX offers_application ON offers(application_id, created_at DESC, id);
CREATE INDEX offers_status ON offers(status);
