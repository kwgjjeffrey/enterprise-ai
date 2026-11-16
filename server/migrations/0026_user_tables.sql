CREATE SCHEMA user_data;
CREATE TABLE user_tables (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth_users(id),
    name text NOT NULL,
    asset_path text NOT NULL UNIQUE,
    pending_source text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner_id, name)
);
-- Each physical table is independently typed; this registry stores ownership
-- and an outbox until its complete semantic definition has been registered.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader') THEN
    GRANT USAGE ON SCHEMA user_data TO ats_sql_reader;
  END IF;
END $$;
