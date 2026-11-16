-- Complete definitions are content. File imports and runtime registrations share
-- one store; rebuilding file-supplied content must never remove user content.
CREATE TABLE asset_definitions (
    asset_path text PRIMARY KEY,
    source text NOT NULL,
    origin text NOT NULL CHECK (origin IN ('file', 'runtime')),
    owner_issuer text,
    owner_subject text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((origin = 'file' AND owner_issuer IS NULL AND owner_subject IS NULL)
        OR (origin = 'runtime' AND owner_issuer IS NOT NULL AND owner_subject IS NOT NULL))
);
