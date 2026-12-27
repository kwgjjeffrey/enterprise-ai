-- The label remains in body/plain_text so old readers, search, and notifications
-- see the same human text. Object data and access grants stay at the target.
ALTER TABLE message_items ADD COLUMN object_refs jsonb NOT NULL DEFAULT '[]';
ALTER TABLE office_documents ADD COLUMN object_refs jsonb NOT NULL DEFAULT '[]';
