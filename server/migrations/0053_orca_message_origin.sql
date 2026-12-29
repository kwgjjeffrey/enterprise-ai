-- Conversation content stays in Orca. Only the sender attribution lives here.
ALTER TABLE message_items
  DROP CONSTRAINT message_items_agent_check,
  ADD CONSTRAINT message_items_agent_check
    CHECK (agent IN ('codex', 'myflicker', 'workbuddy', 'orca'));
