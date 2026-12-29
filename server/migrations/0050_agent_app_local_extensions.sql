-- Preserve historical rows. The sharing API only accepts Skill archives
-- and portable local extension declarations for new transfers.
ALTER TABLE agent_app_chunks DROP CONSTRAINT agent_app_chunks_component_check;
ALTER TABLE agent_app_chunks ADD CONSTRAINT agent_app_chunks_component_check
    CHECK (component IN ('skill','daemon','local'));
