-- Account identities become immutable readable strings. All other entity UUIDs
-- remain UUIDs. This migration is transactional, including physical namespaces.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM user_tables WHERE physical_schema<>'u_'||replace(owner_id::text,'-','') OR physical_table<>name) THEN
  RAISE EXCEPTION 'Personal storage ownership differs; inspect the registry before migrating';
 END IF;
END $$;
CREATE TABLE auth_user_id_history (
 old_id text PRIMARY KEY, user_id text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION ats_user_id_base(seed text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT left(coalesce(nullif(btrim(regexp_replace(lower(btrim(seed)), '[^a-z0-9._-]+', '-', 'g'), '._-'), ''), 'user'),48)
$$;
CREATE FUNCTION ats_choose_user_id(seed text, issuer_value text, subject_value text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE base text := ats_user_id_base(seed); candidate text := base; counter integer := 0;
BEGIN
 -- Serializes allocation across providers and simultaneous first logins.
 PERFORM pg_advisory_xact_lock(91836041);
 LOOP
  IF NOT EXISTS(SELECT 1 FROM auth_users WHERE id::text=candidate)
     AND NOT EXISTS(SELECT 1 FROM auth_user_id_history WHERE user_id=candidate OR old_id=candidate)
  THEN RETURN candidate; END IF;
  counter := counter+1;
  candidate := left(base,35)||'-'||substr(md5(issuer_value||chr(31)||subject_value||chr(31)||counter::text),1,12);
 END LOOP;
END $$;

-- Capture only service-owned views, retaining definitions/options/owners/grants.
-- DROP without CASCADE fails closed if an unknown external view depends on them.
CREATE TEMP TABLE _account_views ON COMMIT DROP AS
 SELECT c.oid,n.nspname,c.relname,pg_get_viewdef(c.oid,true) AS definition,
 c.reloptions,pg_get_userbyid(c.relowner) AS owner_name,obj_description(c.oid,'pg_class') AS description,
 (SELECT jsonb_object_agg(a.attname,col_description(c.oid,a.attnum)) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND col_description(c.oid,a.attnum) IS NOT NULL) AS column_comments,
 (SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,'privilege',a.privilege_type,'grantable',a.is_grantable)) FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a) AS grants,
 false AS dropped,false AS restored
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='ats_visible' AND c.relkind='v';
DO $$ DECLARE item record; remaining integer; progressed boolean; BEGIN
 LOOP
  progressed := false;
  FOR item IN SELECT * FROM _account_views WHERE NOT dropped LOOP
   BEGIN
    EXECUTE format('DROP VIEW %I.%I',item.nspname,item.relname);
    UPDATE _account_views SET dropped=true WHERE oid=item.oid; progressed := true;
   EXCEPTION WHEN dependent_objects_still_exist THEN NULL;
   END;
  END LOOP;
  SELECT count(*) INTO remaining FROM _account_views WHERE NOT dropped;
  EXIT WHEN remaining=0;
  IF NOT progressed THEN RAISE EXCEPTION 'Unknown views depend on account projections; inspect before migrating'; END IF;
 END LOOP;
END $$;
CREATE TEMP TABLE _account_fks ON COMMIT DROP AS
 SELECT conrelid,conname,pg_get_constraintdef(oid) AS definition,conkey
 FROM pg_constraint WHERE contype='f' AND confrelid='auth_users'::regclass;
CREATE TEMP TABLE _account_columns ON COMMIT DROP AS
 SELECT DISTINCT f.conrelid,a.attname FROM _account_fks f JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=ANY(f.conkey);
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM _account_fks LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',item.conrelid::regclass,item.conname); END LOOP;
 FOR item IN SELECT * FROM _account_columns LOOP EXECUTE format('ALTER TABLE %s ALTER COLUMN %I TYPE text USING %I::text',item.conrelid::regclass,item.attname,item.attname); END LOOP;
END $$;
ALTER TABLE jobs ALTER COLUMN collaborator_ids DROP DEFAULT, ALTER COLUMN resume_evaluator_ids DROP DEFAULT, ALTER COLUMN interviewer_ids DROP DEFAULT;
ALTER TABLE jobs
 ALTER COLUMN collaborator_ids TYPE text[] USING collaborator_ids::text[],
 ALTER COLUMN resume_evaluator_ids TYPE text[] USING resume_evaluator_ids::text[],
 ALTER COLUMN interviewer_ids TYPE text[] USING interviewer_ids::text[];
ALTER TABLE jobs ALTER COLUMN collaborator_ids SET DEFAULT '{}', ALTER COLUMN resume_evaluator_ids SET DEFAULT '{}', ALTER COLUMN interviewer_ids SET DEFAULT '{}';
ALTER TABLE auth_users ALTER COLUMN id DROP DEFAULT;
ALTER TABLE auth_users ALTER COLUMN id TYPE text USING id::text;

DO $$ DECLARE person record; new_id text; item record; BEGIN
 FOR person IN SELECT * FROM auth_users ORDER BY issuer,subject,id LOOP
  new_id := ats_choose_user_id(split_part(person.email,'@',1),person.issuer,person.subject);
  INSERT INTO auth_user_id_history(old_id,user_id) VALUES(person.id,new_id);
 END LOOP;
 FOR item IN SELECT * FROM _account_columns LOOP
  EXECUTE format('UPDATE %s t SET %I=h.user_id FROM auth_user_id_history h WHERE t.%I=h.old_id',item.conrelid::regclass,item.attname,item.attname);
 END LOOP;
 UPDATE jobs SET
 collaborator_ids=ARRAY(SELECT coalesce(h.user_id,x) FROM unnest(collaborator_ids) WITH ORDINALITY a(x,i) LEFT JOIN auth_user_id_history h ON h.old_id=x ORDER BY i),
 resume_evaluator_ids=ARRAY(SELECT coalesce(h.user_id,x) FROM unnest(resume_evaluator_ids) WITH ORDINALITY a(x,i) LEFT JOIN auth_user_id_history h ON h.old_id=x ORDER BY i),
 interviewer_ids=ARRAY(SELECT coalesce(h.user_id,x) FROM unnest(interviewer_ids) WITH ORDINALITY a(x,i) LEFT JOIN auth_user_id_history h ON h.old_id=x ORDER BY i);
 UPDATE auth_users u SET id=h.user_id FROM auth_user_id_history h WHERE u.id=h.old_id;
 FOR item IN SELECT * FROM _account_fks LOOP EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s',item.conrelid::regclass,item.conname,item.definition); END LOOP;
END $$;
-- Cached Agent credentials deliberately reauthorize through the normal PKCE
-- flow. Never weaken the client's same-account refresh check for a renamed PK.
UPDATE auth_agent_grants SET revoked=true;
DELETE FROM auth_agent_codes;
ALTER TABLE auth_user_id_history ADD FOREIGN KEY(user_id) REFERENCES auth_users(id);
ALTER TABLE auth_users ADD CONSTRAINT auth_users_readable_id CHECK (id ~ '^[a-z0-9][a-z0-9._-]{0,47}$');

-- Metadata-only references are rewritten; immutable compiled/source bytes are not.
CREATE FUNCTION ats_migrate_identity_text(value text) RETURNS text LANGUAGE plpgsql STABLE STRICT AS $$
DECLARE item record; BEGIN
 FOR item IN SELECT old_id,user_id FROM auth_user_id_history LOOP
  value := replace(value,'users/'||item.old_id||'/','users/'||item.user_id||'/');
 END LOOP;
 RETURN value;
END $$;
UPDATE user_pages SET asset_path=ats_migrate_identity_text(asset_path);
UPDATE user_tables SET asset_path=ats_migrate_identity_text(asset_path),pending_source=ats_migrate_identity_text(pending_source);
DO $$ DECLARE item record; next_schema text; previous_schema text; BEGIN
 FOR item IN SELECT h.*,u.physical_schema,u.physical_table FROM user_tables u JOIN auth_user_id_history h ON h.user_id=u.owner_id LOOP
  next_schema := 'u_'||item.user_id; previous_schema:=item.physical_schema;
  IF previous_schema<>next_schema AND EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=previous_schema) THEN
   IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname=next_schema) THEN RAISE EXCEPTION 'Account namespace already exists: %',next_schema; END IF;
   EXECUTE format('ALTER SCHEMA %I RENAME TO %I',previous_schema,next_schema);
  END IF;
  EXECUTE format('ALTER POLICY personal_owner ON %I.%I USING (current_setting(''ats.actor'',true)=%L) WITH CHECK (current_setting(''ats.actor'',true)=%L)',next_schema,item.physical_table,item.user_id,item.user_id);
  UPDATE user_tables SET physical_schema=next_schema,pending_source=CASE WHEN pending_source IS NULL THEN NULL ELSE jsonb_set(pending_source::jsonb,'{invocation,schema}',to_jsonb(next_schema))::text END WHERE owner_id=item.user_id AND physical_schema=previous_schema;
 END LOOP;
END $$;

DO $$ DECLARE item record; grant_item record; column_item record; progressed boolean; remaining integer; ddl text; BEGIN
 LOOP
  progressed:=false;
  FOR item IN SELECT * FROM _account_views WHERE NOT restored LOOP
   BEGIN
    ddl:=replace(item.definition,'NULLIF(current_setting(''ats.actor''::text, true), ''''::text)::uuid','NULLIF(current_setting(''ats.actor''::text, true), ''''::text)');
    EXECUTE format('CREATE VIEW %I.%I%s AS %s',item.nspname,item.relname,CASE WHEN item.reloptions IS NULL THEN '' ELSE ' WITH ('||array_to_string(item.reloptions,',')||')' END,ddl);
    EXECUTE format('ALTER VIEW %I.%I OWNER TO %I',item.nspname,item.relname,item.owner_name);
    FOR grant_item IN SELECT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END AS grantee FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=format('%I.%I',item.nspname,item.relname)::regclass LOOP
     EXECUTE format('REVOKE ALL ON %I.%I FROM %s',item.nspname,item.relname,grant_item.grantee);
    END LOOP;
    IF item.description IS NOT NULL THEN EXECUTE format('COMMENT ON VIEW %I.%I IS %L',item.nspname,item.relname,item.description);END IF;
    FOR column_item IN SELECT * FROM jsonb_each_text(item.column_comments) LOOP
     EXECUTE format('COMMENT ON COLUMN %I.%I.%I IS %L',item.nspname,item.relname,column_item.key,column_item.value);
    END LOOP;
    FOR grant_item IN SELECT * FROM jsonb_to_recordset(item.grants) AS g(grantee text,privilege text,grantable boolean) LOOP
     EXECUTE format('GRANT %s ON %I.%I TO %s%s',grant_item.privilege,item.nspname,item.relname,CASE WHEN grant_item.grantee='PUBLIC' THEN 'PUBLIC' ELSE quote_ident(grant_item.grantee) END,CASE WHEN grant_item.grantable THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;
    UPDATE _account_views SET restored=true WHERE oid=item.oid;progressed:=true;
   EXCEPTION WHEN undefined_table THEN NULL;
   END;
  END LOOP;
  SELECT count(*) INTO remaining FROM _account_views WHERE NOT restored;
  EXIT WHEN remaining=0;
  IF NOT progressed THEN RAISE EXCEPTION 'Unable to restore account query projections'; END IF;
 END LOOP;
END $$;
CREATE FUNCTION ats_allocate_user_id(seed text,issuer_value text,subject_value text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE existing text; BEGIN
 PERFORM pg_advisory_xact_lock(91836041);
 SELECT id INTO existing FROM auth_users WHERE issuer=issuer_value AND subject=subject_value;
 IF FOUND THEN RETURN existing; END IF;
 IF seed IS NULL OR btrim(seed)='' THEN RAISE EXCEPTION 'Verified account claim required for first registration'; END IF;
 RETURN ats_choose_user_id(seed,issuer_value,subject_value);
END $$;
CREATE FUNCTION ats_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.issuer<>OLD.issuer OR NEW.subject<>OLD.subject) THEN RAISE EXCEPTION 'Account identity is immutable'; END IF;
 IF TG_OP='INSERT' AND NEW.id IS NULL THEN NEW.id:=ats_allocate_user_id(split_part(NEW.email,'@',1),NEW.issuer,NEW.subject); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER auth_users_immutable_identity BEFORE INSERT OR UPDATE ON auth_users FOR EACH ROW EXECUTE FUNCTION ats_account_identity();
