-- Login identity is owned by OIDC. A missing profile represents an unassigned
-- person, so existing and newly registered accounts need no backfill.
CREATE TABLE org_people (
  user_id text PRIMARY KEY REFERENCES auth_users(id) ON DELETE CASCADE,
  manager_id text REFERENCES auth_users(id) ON DELETE RESTRICT,
  department_id uuid,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  location text NOT NULL DEFAULT '' CHECK (char_length(location) <= 120),
  employee_number text NOT NULL DEFAULT '' CHECK (char_length(employee_number) <= 64),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_by text NOT NULL REFERENCES auth_users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id <> manager_id)
);
CREATE INDEX org_people_manager ON org_people (manager_id) WHERE manager_id IS NOT NULL;
CREATE INDEX org_people_department ON org_people (department_id) WHERE department_id IS NOT NULL;
CREATE UNIQUE INDEX org_people_employee ON org_people(lower(employee_number)) WHERE employee_number <> '';

-- No write to the JSON department catalog can strand a personnel reference.
-- Application writes to either side take the same catalog row lock.
CREATE FUNCTION ats_keep_assigned_departments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM org_people p WHERE p.department_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.value->'nodes') n
                      WHERE n->>'id'=p.department_id::text)
  ) THEN RAISE EXCEPTION 'Reassign people before removing their department'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ats_department_assignments BEFORE UPDATE OF value ON workspace_settings
FOR EACH ROW WHEN (OLD.key='departments') EXECUTE FUNCTION ats_keep_assigned_departments();
