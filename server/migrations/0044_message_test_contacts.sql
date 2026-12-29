-- Empty by default. The optional fixture has no provider, password or session.
-- Keep its synthetic identities out of people, recruiting and sharing pickers.
CREATE VIEW workspace_users AS
  SELECT id, display_name, email, avatar_url
    FROM auth_users WHERE issuer <> 'urn:enterprise-ai:message-mock';

CREATE VIEW message_test_contacts AS
  SELECT id, display_name, email
    FROM auth_users
   WHERE issuer='urn:enterprise-ai:message-mock' AND subject=id AND id LIKE 'mock.%';
