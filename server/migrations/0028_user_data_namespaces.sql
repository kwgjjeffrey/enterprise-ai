ALTER TABLE user_tables
  ADD COLUMN physical_schema text,
  ADD COLUMN physical_table text,
  ADD COLUMN importing boolean NOT NULL DEFAULT false,
  ADD COLUMN import_key uuid,
  ADD COLUMN import_fingerprint text,
  ADD COLUMN source_name text,
  ADD COLUMN source_sha256 text,
  ADD COLUMN expected_rows bigint,
  ADD COLUMN imported_rows bigint NOT NULL DEFAULT 0;
-- Preserve identity and data. Invoker views keep old semantic bindings usable
-- while the complete definitions are repaired during this one-time migration.
DO $$ DECLARE item record; namespace text; old_name text; BEGIN
  FOR item IN SELECT id,owner_id,name,pending_source FROM user_tables LOOP
    namespace := 'u_' || replace(item.owner_id::text,'-','');
    old_name := 't_' || replace(item.id::text,'-','');
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I',namespace);
    EXECUTE format('ALTER TABLE user_data.%I SET SCHEMA %I',old_name,namespace);
    EXECUTE format('ALTER TABLE %I.%I RENAME TO %I',namespace,old_name,item.name);
    EXECUTE format('CREATE VIEW user_data.%I WITH (security_invoker=true) AS SELECT * FROM %I.%I',old_name,namespace,item.name);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader') THEN
      EXECUTE format('GRANT USAGE ON SCHEMA %I TO ats_sql_reader',namespace);
      EXECUTE format('GRANT SELECT ON user_data.%I TO ats_sql_reader',old_name);
    END IF;
    UPDATE user_tables SET physical_schema=namespace,physical_table=item.name,
      pending_source=CASE WHEN item.pending_source IS NULL THEN NULL ELSE
        jsonb_set(jsonb_set(item.pending_source::jsonb,'{invocation,schema}',to_jsonb(namespace)),
          '{invocation,table}',to_jsonb(item.name))::text END WHERE id=item.id;
  END LOOP;
END $$;
ALTER TABLE user_tables ALTER COLUMN physical_schema SET NOT NULL;
ALTER TABLE user_tables ALTER COLUMN physical_table SET NOT NULL;
ALTER TABLE user_tables ADD UNIQUE (physical_schema,physical_table);
ALTER TABLE user_tables ADD UNIQUE (owner_id,import_key);
ALTER TABLE user_tables ADD CHECK (expected_rows IS NULL OR expected_rows>=0);
CREATE TABLE user_table_import_batches (
  table_id uuid NOT NULL REFERENCES user_tables(id) ON DELETE CASCADE,
  batch_index integer NOT NULL CHECK (batch_index>=0),
  fingerprint text NOT NULL,
  inserted_rows bigint NOT NULL,
  PRIMARY KEY (table_id,batch_index)
);
