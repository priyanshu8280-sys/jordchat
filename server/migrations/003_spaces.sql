-- Platform roles. Group roles come later and are separate.
ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'owner'));
-- The admin panel opens only for a short time after the password is typed again.
ALTER TABLE sessions ADD COLUMN admin_until timestamptz;

-- Chats: only admins pin things now, users sort chats with lists.
ALTER TABLE conversation_members DROP COLUMN pinned_at;
ALTER TABLE conversation_members ADD COLUMN muted boolean NOT NULL DEFAULT false;
-- Silent messages carry reactions and deletions, so they never count as unread.
ALTER TABLE messages ADD COLUMN silent boolean NOT NULL DEFAULT false;

CREATE TABLE chat_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 24),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);
CREATE TABLE chat_list_items (
  list_id uuid NOT NULL REFERENCES chat_lists ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
  PRIMARY KEY (list_id, conversation_id)
);

-- Groups and channels. Everyone signed in can read them.
CREATE TABLE spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('group', 'channel')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  photo_id uuid,
  members_can_post boolean NOT NULL DEFAULT false CHECK (kind = 'group' OR NOT members_can_post),
  everyone_joins boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 100,
  -- Who receives "DM to admin", and the message sent with the post.
  contact_id uuid REFERENCES users ON DELETE SET NULL,
  dm_text text NOT NULL DEFAULT 'Hi, I want to buy this ID. Is it available?' CHECK (length(dm_text) BETWEEN 1 AND 300),
  last_seq bigint NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE space_members (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  read_seq bigint NOT NULL DEFAULT 0,
  muted boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);
CREATE INDEX space_members_user ON space_members (user_id);
CREATE TABLE space_bans (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  banned_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);
CREATE TABLE posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  seq bigint NOT NULL,
  author_id uuid NOT NULL REFERENCES users,
  client_id uuid NOT NULL,
  text text NOT NULL CHECK (length(text) <= 4000),
  reply_to uuid REFERENCES posts ON DELETE SET NULL,
  vote boolean NOT NULL DEFAULT false,
  pinned_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, seq),
  UNIQUE (space_id, author_id, client_id)
);
CREATE INDEX posts_pinned ON posts (space_id, pinned_at) WHERE pinned_at IS NOT NULL;
CREATE TABLE post_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  post_id uuid REFERENCES posts ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  width integer NOT NULL,
  height integer NOT NULL,
  data bytea NOT NULL CHECK (length(data) <= 260000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX post_photos_post ON post_photos (post_id, position);
CREATE TABLE post_reactions (
  post_id uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  emoji text NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE post_votes (
  post_id uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  yes boolean NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
-- What admins did. The app only ever adds to it.
CREATE TABLE admin_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid REFERENCES users ON DELETE SET NULL,
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO spaces (kind, name, description, everyone_joins, pinned, position) VALUES
  ('group', 'Main Group', 'Every new ID is posted here first. Hold a post to message the admin about it.', true, true, 1),
  ('group', 'Scammer Alert', 'Warnings about scam IDs and people. Check here before you deal with anyone.', true, true, 2),
  ('channel', 'Announcements', 'Important news from JORD SHIVAM YT.', true, false, 3),
  ('channel', 'Price Updates', 'X-Suit, supercar and gun skin price changes.', true, false, 4);
INSERT INTO space_members (space_id, user_id) SELECT s.id, u.id FROM spaces s, users u;
