-- The workbook, saved revisions and retry receipts never depend on cursors.
-- Losing these positions on PostgreSQL restart is intentional.
CREATE UNLOGGED TABLE sheet_presence (
    workbook_id uuid NOT NULL,
    user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    client_id uuid NOT NULL,
    tab_id uuid NOT NULL,
    selection text NOT NULL CHECK (char_length(selection) BETWEEN 2 AND 21),
    moved_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (workbook_id,user_id),
    FOREIGN KEY (workbook_id,tab_id) REFERENCES sheet_tabs(workbook_id,id) ON DELETE CASCADE
);
CREATE INDEX sheet_presence_expiry ON sheet_presence(seen_at);
