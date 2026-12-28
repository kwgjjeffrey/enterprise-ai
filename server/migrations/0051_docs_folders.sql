-- Filing is personal. A folder never grants or revokes access to a file.
CREATE TABLE docs_folders (
    user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    parent_id uuid,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, parent_id) REFERENCES docs_folders(user_id, id),
    CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX docs_folder_names ON docs_folders (user_id, parent_id, lower(name)) NULLS NOT DISTINCT;

CREATE TABLE docs_filing (
    user_id text NOT NULL,
    folder_id uuid NOT NULL,
    document_id uuid REFERENCES office_documents(id) ON DELETE CASCADE,
    workbook_id uuid REFERENCES sheet_workbooks(id) ON DELETE CASCADE,
    CHECK (num_nonnulls(document_id, workbook_id) = 1),
    FOREIGN KEY (user_id, folder_id) REFERENCES docs_folders(user_id, id) ON DELETE CASCADE,
    UNIQUE (user_id, document_id),
    UNIQUE (user_id, workbook_id)
);
CREATE INDEX docs_folder_contents ON docs_filing (user_id, folder_id);
