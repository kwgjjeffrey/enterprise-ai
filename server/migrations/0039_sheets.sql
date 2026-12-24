-- A workbook is private until its owner grants membership. Cells are sparse and
-- have stable worksheet coordinates. No human or machine writes a computed cache.
CREATE TABLE sheet_workbooks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL REFERENCES auth_users(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    structure_revision bigint NOT NULL DEFAULT 1 CHECK (structure_revision BETWEEN 1 AND revision),
    live_cells integer NOT NULL DEFAULT 0 CHECK (live_cells BETWEEN 0 AND 100000),
    input_bytes integer NOT NULL DEFAULT 0 CHECK (input_bytes BETWEEN 0 AND 16777216),
    archived boolean NOT NULL DEFAULT false,
    created_by_mutation uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text NOT NULL REFERENCES auth_users(id),
    UNIQUE (owner_id, created_by_mutation)
);
CREATE INDEX sheet_workbooks_owner_updated ON sheet_workbooks (owner_id, archived, updated_at DESC, id);

CREATE TABLE sheet_members (
    workbook_id uuid NOT NULL REFERENCES sheet_workbooks(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('viewer', 'editor')),
    PRIMARY KEY (workbook_id, user_id)
);
CREATE INDEX sheet_members_user ON sheet_members (user_id, workbook_id);

CREATE TABLE sheet_tabs (
    workbook_id uuid NOT NULL REFERENCES sheet_workbooks(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    ordinal integer NOT NULL CHECK (ordinal > 0),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 31),
    PRIMARY KEY (workbook_id, id),
    UNIQUE (workbook_id, ordinal)
);
CREATE UNIQUE INDEX sheet_tabs_name ON sheet_tabs (workbook_id, lower(name));

CREATE TABLE sheet_cells (
    workbook_id uuid NOT NULL,
    tab_id uuid NOT NULL,
    row_idx integer NOT NULL CHECK (row_idx BETWEEN 1 AND 100000),
    col_idx integer NOT NULL CHECK (col_idx BETWEEN 1 AND 1024),
    input text NOT NULL CHECK (char_length(input) <= 32767),
    style jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(style) = 'object'),
    revision bigint NOT NULL CHECK (revision > 0),
    PRIMARY KEY (workbook_id, tab_id, row_idx, col_idx),
    FOREIGN KEY (workbook_id, tab_id) REFERENCES sheet_tabs(workbook_id, id) ON DELETE CASCADE
);
-- The empty value plus an empty style is a short-lived tombstone. It must
-- participate in conflict detection and catch-up just like a normal edit.
CREATE INDEX sheet_cells_delta ON sheet_cells (workbook_id, revision);
CREATE INDEX sheet_cells_empty ON sheet_cells (workbook_id, revision) WHERE input = '' AND style = '{}';

-- Small receipts make a lost response safely retryable without retaining
-- copies of sensitive cell data in an event stream.
CREATE TABLE sheet_mutations (
    workbook_id uuid NOT NULL REFERENCES sheet_workbooks(id) ON DELETE CASCADE,
    actor_id text NOT NULL REFERENCES auth_users(id),
    mutation_id uuid NOT NULL,
    digest bytea NOT NULL,
    revision bigint NOT NULL,
    tab_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workbook_id, actor_id, mutation_id),
    UNIQUE (workbook_id, revision)
);
