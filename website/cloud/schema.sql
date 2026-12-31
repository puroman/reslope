CREATE TABLE IF NOT EXISTS cloud_waitlist (
  email text PRIMARY KEY,
  joined_at timestamptz NOT NULL DEFAULT now()
);
