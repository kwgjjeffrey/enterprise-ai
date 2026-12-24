-- Every document is private on creation. A named editor can change content,
-- never the document's audience. Owners never appear as additional members.
CREATE TABLE office_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL REFERENCES auth_users(id),
    create_key uuid,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    access_revision bigint NOT NULL DEFAULT 1,
    generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
    -- A single canonical Yjs V1 snapshot. The server derives text for semantic
    -- reads and search from that snapshot after every successful merge.
    state bytea NOT NULL,
    plain_text text NOT NULL,
    updated_by text NOT NULL REFERENCES auth_users(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived boolean NOT NULL DEFAULT false,
    UNIQUE (owner_id, create_key)
);
CREATE INDEX office_documents_library ON office_documents(owner_id, archived, updated_at DESC, id);

CREATE TABLE office_document_members (
    document_id uuid NOT NULL REFERENCES office_documents(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES auth_users(id),
    role text NOT NULL CHECK (role IN ('editor', 'viewer')),
    PRIMARY KEY (document_id, user_id)
);
CREATE INDEX office_document_members_by_account ON office_document_members(user_id, document_id);

-- Replay at most 63 deltas from a checkpoint to restore an exact revision.
-- A restore or full replacement starts a new generation so stale offline deltas
-- cannot reintroduce the old body. Normal edits merge within their generation.
CREATE TABLE office_document_versions (
    document_id uuid NOT NULL REFERENCES office_documents(id) ON DELETE CASCADE,
    revision bigint NOT NULL CHECK (revision > 0),
    generation bigint NOT NULL,
    actor_id text NOT NULL REFERENCES auth_users(id),
    operation_id uuid,
    kind text NOT NULL,
    title text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    delta bytea,
    snapshot bytea,
    PRIMARY KEY (document_id, revision),
    UNIQUE (document_id, actor_id, operation_id)
);
CREATE INDEX office_document_checkpoints ON office_document_versions(document_id, revision DESC)
    WHERE snapshot IS NOT NULL;

CREATE TABLE office_document_comments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES office_documents(id) ON DELETE CASCADE,
    actor_id text NOT NULL REFERENCES auth_users(id),
    operation_id uuid NOT NULL,
    revision bigint NOT NULL,
    quote text NOT NULL CHECK (char_length(quote) <= 1000),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    resolved boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (document_id, actor_id, operation_id)
);
CREATE INDEX office_document_comments_on_document ON office_document_comments(document_id, created_at DESC);

-- Ephemeral positions only. Clearing this table on restart is harmless.
CREATE UNLOGGED TABLE office_document_presence (
    document_id uuid NOT NULL REFERENCES office_documents(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES auth_users(id),
    client_id bigint NOT NULL,
    generation bigint NOT NULL,
    position jsonb,
    seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (document_id, client_id)
);
CREATE INDEX office_document_presence_expiry ON office_document_presence(seen_at);
