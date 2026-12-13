-- TreeOneOne schema
-- Table is `app_users` (not `users`) so we can reuse D1 `treeoneone_db`
-- which already has a legacy `users` / `submissions` experiment.

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS login_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_login_tokens_hash ON login_tokens(token_hash);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS spots (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  lat REAL,
  lng REAL,
  description TEXT,
  notify_email TEXT,
  status TEXT NOT NULL DEFAULT 'needs_trimming'
    CHECK (status IN ('needs_trimming', 'trimmed')),
  created_by TEXT REFERENCES app_users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  trimmed_by TEXT REFERENCES app_users(id),
  trimmed_at TEXT,
  legacy_timestamp TEXT
);

CREATE INDEX IF NOT EXISTS idx_spots_status ON spots(status);
CREATE INDEX IF NOT EXISTS idx_spots_created ON spots(created_at DESC);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  spot_id TEXT REFERENCES spots(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL DEFAULT 'image/jpeg',
  kind TEXT NOT NULL CHECK (kind IN ('before', 'after')),
  created_by TEXT REFERENCES app_users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_photos_spot ON photos(spot_id);
