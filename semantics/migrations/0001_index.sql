CREATE TABLE assets (
    asset_path TEXT PRIMARY KEY, kind TEXT NOT NULL, document JSONB NOT NULL,
    revision TEXT NOT NULL
);
CREATE TABLE documents (
    doc_key TEXT PRIMARY KEY, asset_path TEXT NOT NULL REFERENCES assets(asset_path) ON DELETE CASCADE,
    fragment TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    tokens TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || body)) STORED,
    content_hash TEXT NOT NULL, embedding vector, embedding_model TEXT,
    revision TEXT NOT NULL
);
CREATE INDEX documents_tokens_idx ON documents USING GIN(tokens);
CREATE INDEX documents_asset_idx ON documents(asset_path);
