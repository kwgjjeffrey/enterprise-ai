-- Allocate positions under the room lock. BIGSERIAL alone would let later
-- commits become visible first, losing messages at a paging boundary.
CREATE TABLE message_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('direct','group')),
  name text NOT NULL CHECK (char_length(name) <= 120),
  owner_id text NOT NULL REFERENCES auth_users(id),
  direct_key text UNIQUE,
  create_key uuid NOT NULL,
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  revision bigint NOT NULL DEFAULT 1,
  members_revision bigint NOT NULL DEFAULT 1,
  activity_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(owner_id,create_key),
  CHECK ((kind='direct')=(direct_key IS NOT NULL)),
  CHECK (kind='direct' OR length(btrim(name))>0)
);
CREATE TABLE message_members (
  room_id uuid NOT NULL REFERENCES message_rooms(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_users(id),
  read_seq bigint NOT NULL DEFAULT 0 CHECK (read_seq>=0),
  pinned boolean NOT NULL DEFAULT false,
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY(room_id,user_id)
);
CREATE INDEX message_inbox ON message_members(user_id,pinned,room_id);

CREATE TABLE message_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES message_rooms(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq>0),
  revision bigint NOT NULL DEFAULT 1,
  change_seq bigint NOT NULL,
  sender_id text NOT NULL REFERENCES auth_users(id),
  client_id uuid NOT NULL,
  request_hash bytea NOT NULL,
  body text NOT NULL CHECK (char_length(body)<=16000),
  reply_to uuid,
  identity text NOT NULL CHECK (identity IN ('self','agent')),
  agent text CHECK (agent IN ('codex','myflicker','workbuddy')),
  thread_id text CHECK (length(thread_id) BETWEEN 1 AND 256),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  edited_at timestamptz,
  removed boolean NOT NULL DEFAULT false,
  UNIQUE(room_id,id),
  UNIQUE(room_id,seq),
  UNIQUE(room_id,sender_id,client_id),
  CHECK ((agent IS NULL)=(thread_id IS NULL)),
  CHECK (identity='self' OR agent IS NOT NULL),
  FOREIGN KEY(room_id,reply_to) REFERENCES message_items(room_id,id)
);
CREATE INDEX message_changes ON message_items(room_id,change_seq);
CREATE INDEX message_replies ON message_items(room_id,reply_to) WHERE reply_to IS NOT NULL;
CREATE TABLE message_files (
  item_id uuid PRIMARY KEY REFERENCES message_items(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 240),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760)
);
CREATE TABLE message_reactions (
  item_id uuid NOT NULL REFERENCES message_items(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_users(id),
  reaction text NOT NULL CHECK (reaction IN ('like','heart','celebrate','done','eyes','smile')),
  PRIMARY KEY(item_id,reaction,user_id)
);
