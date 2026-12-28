-- Task files use the same personal filing rules as text documents and workbooks.
CREATE TABLE task_lists (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id text NOT NULL REFERENCES auth_users(id),
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
    fields jsonb NOT NULL,
    roles jsonb NOT NULL,
    archived boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 1,
    schema_revision bigint NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by text NOT NULL REFERENCES auth_users(id),
    create_id uuid NOT NULL,
    UNIQUE (owner_id,create_id)
);
CREATE INDEX task_lists_by_owner ON task_lists (owner_id,archived,updated_at DESC,id);
CREATE TABLE task_list_members (
    list_id uuid NOT NULL REFERENCES task_lists ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    role text NOT NULL CHECK(role IN ('viewer','editor')),
    PRIMARY KEY(list_id,user_id)
);
CREATE INDEX task_lists_shared ON task_list_members(user_id,list_id);
CREATE TABLE task_items (
    list_id uuid NOT NULL REFERENCES task_lists ON DELETE CASCADE,
    id text NOT NULL,
    ordinal bigint GENERATED ALWAYS AS IDENTITY,
    cells jsonb,
    PRIMARY KEY(list_id,id)
);
-- A null row retires the ID permanently, even after an offline retry.
CREATE INDEX task_items_ordered ON task_items(list_id,ordinal) WHERE cells IS NOT NULL;
CREATE TABLE task_list_mutations (
    list_id uuid NOT NULL REFERENCES task_lists ON DELETE CASCADE,
    actor_id text NOT NULL REFERENCES auth_users(id),
    mutation_id uuid NOT NULL,
    digest bytea NOT NULL,
    revision bigint NOT NULL,
    task_id text,
    PRIMARY KEY(list_id,actor_id,mutation_id)
);
ALTER TABLE docs_filing
    ADD COLUMN task_list_id uuid REFERENCES task_lists(id) ON DELETE CASCADE,
    DROP CONSTRAINT docs_filing_check,
    ADD CONSTRAINT docs_filing_single_file CHECK(num_nonnulls(document_id, workbook_id, task_list_id)=1),
    ADD UNIQUE (user_id,task_list_id);
