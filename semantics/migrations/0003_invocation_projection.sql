-- Generated from metadata.invocation. This is a rebuildable service projection, not an authored registry.
CREATE TABLE invocation_bindings (
    asset_path TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('page', 'http', 'sql')),
    definition JSONB NOT NULL,
    revision TEXT NOT NULL
);
CREATE INDEX invocation_bindings_revision_idx ON invocation_bindings(revision);
