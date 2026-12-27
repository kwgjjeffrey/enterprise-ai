-- The same Unicode spans as a chat message, kept separate from the document's CRDT.
ALTER TABLE office_document_comments ADD COLUMN object_refs jsonb NOT NULL DEFAULT '[]';
