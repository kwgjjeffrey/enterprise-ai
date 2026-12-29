-- Existing and document-wide comments retain their quote only. Relative text
-- positions belong to one Yjs generation and must never map onto a restore.
ALTER TABLE office_document_comments
    ADD COLUMN generation bigint,
    ADD COLUMN position jsonb,
    ADD CONSTRAINT document_comment_position CHECK (
        (generation IS NULL AND position IS NULL) OR
        (generation IS NOT NULL AND generation > 0 AND position IS NOT NULL
         AND jsonb_typeof(position) = 'object' AND quote <> '')
    );
