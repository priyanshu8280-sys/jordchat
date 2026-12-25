CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE,
  data bytea NOT NULL CHECK (length(data) <= 100000),
  created_at timestamptz NOT NULL DEFAULT now()
);
