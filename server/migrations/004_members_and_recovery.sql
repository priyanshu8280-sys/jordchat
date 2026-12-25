-- A number every member can show. Random, so nobody can count or guess members.
CREATE FUNCTION new_member_id() RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE candidate text;
BEGIN
  LOOP
    candidate := lpad((abs(hashtextextended(gen_random_uuid()::text, 7)) % 100000000)::text, 8, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE member_id = candidate);
  END LOOP;
  RETURN candidate;
END $$;
ALTER TABLE users ADD COLUMN member_id text UNIQUE;
DO $$ DECLARE u record; BEGIN
  FOR u IN SELECT id FROM users LOOP UPDATE users SET member_id = new_member_id() WHERE id = u.id; END LOOP;
END $$;
ALTER TABLE users ALTER COLUMN member_id SET DEFAULT new_member_id(), ALTER COLUMN member_id SET NOT NULL;

-- The QR code of a group holds this. Resetting it makes old codes useless.
ALTER TABLE spaces ADD COLUMN invite_code text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '');
-- Shown to people who have not joined. Otherwise a group is found only by its QR code.
ALTER TABLE spaces ADD COLUMN listed boolean NOT NULL DEFAULT false;

CREATE TABLE settings (name text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO settings VALUES ('memberChats', 'false');

-- Chat recovery. Devices lock each packet for the vault. The vault opens only with a code the owner keeps, which never reaches the server.
CREATE TABLE vaults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_key text NOT NULL,
  locked_key jsonb NOT NULL,
  created_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);
CREATE UNIQUE INDEX vaults_one_active ON vaults ((true)) WHERE retired_at IS NULL;
CREATE TABLE backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
  vault_id uuid NOT NULL REFERENCES vaults ON DELETE CASCADE,
  to_seq bigint NOT NULL,
  count integer NOT NULL,
  iv text NOT NULL,
  key text NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX backups_user ON backups (user_id, conversation_id, to_seq);
CREATE TABLE recoveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'refused', 'done')),
  note text NOT NULL DEFAULT '',
  salt text,
  keys jsonb,
  decided_by uuid REFERENCES users ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX recoveries_one_open ON recoveries (user_id) WHERE status IN ('pending', 'approved');
