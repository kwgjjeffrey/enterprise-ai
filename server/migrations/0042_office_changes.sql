-- A transient directory invalidation carries no identity or profile data.
-- One notification per transaction covers identity, assignment and tree edits.
CREATE FUNCTION ats_directory_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('enterprise_changes',
    '{"topic":"people","id":"00000000-0000-0000-0000-000000000000","users":[]}');
  RETURN NULL;
END $$;
CREATE TRIGGER ats_directory_account_created AFTER INSERT OR DELETE ON auth_users
FOR EACH ROW EXECUTE FUNCTION ats_directory_changed();
CREATE TRIGGER ats_directory_account_updated AFTER UPDATE OF display_name, email, avatar_url ON auth_users
FOR EACH ROW WHEN ((OLD.display_name,OLD.email,OLD.avatar_url) IS DISTINCT FROM
                   (NEW.display_name,NEW.email,NEW.avatar_url)) EXECUTE FUNCTION ats_directory_changed();
CREATE TRIGGER ats_directory_people AFTER INSERT OR UPDATE OR DELETE ON org_people
FOR EACH ROW EXECUTE FUNCTION ats_directory_changed();
CREATE TRIGGER ats_directory_departments AFTER UPDATE OF value ON workspace_settings
FOR EACH ROW WHEN (NEW.key='departments' AND OLD.value IS DISTINCT FROM NEW.value)
EXECUTE FUNCTION ats_directory_changed();

-- A retry is paired with the original input even after a group is renamed.
ALTER TABLE message_rooms ADD COLUMN create_hash bytea;
CREATE INDEX message_recent ON message_items(sent_at DESC,id DESC) WHERE NOT removed;

-- pg_trgm is a trusted PostgreSQL extension. Plain substring search still
-- works on installations where optional extension files are unavailable.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='pg_trgm')
     AND (EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_trgm')
          OR has_database_privilege(current_database(),'CREATE')) THEN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX message_body_search ON message_items USING gin(body gin_trgm_ops) WHERE NOT removed;
    CREATE INDEX message_filename_search ON message_files USING gin(name gin_trgm_ops);
  END IF;
END $$;
