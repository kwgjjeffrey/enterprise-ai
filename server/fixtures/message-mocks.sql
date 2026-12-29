-- Explicit opt-in only. Never issue a login or grant for these contacts.
-- If any of the reserved IDs already belongs to someone, abort the whole seed.
BEGIN;
DO $$
DECLARE
  profile record;
BEGIN
  FOR profile IN SELECT * FROM (VALUES
    ('mock.lina','Lina Chen · Mock'),
    ('mock.kai','Kai Lin · Mock'),
    ('mock.mia','Mia Zhou · Mock')
  ) AS names(id, label) LOOP
    INSERT INTO auth_users(id,issuer,subject,email,display_name)
      VALUES(profile.id,'urn:enterprise-ai:message-mock',profile.id,profile.id || '@example.test',profile.label)
      ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT FROM message_test_contacts
                    WHERE id=profile.id AND display_name=profile.label AND email=profile.id || '@example.test')
       OR EXISTS(SELECT FROM auth_sessions WHERE user_id=profile.id) THEN
      RAISE EXCEPTION 'Cannot reserve test contact %',profile.id;
    END IF;
  END LOOP;
END $$;
COMMIT;
