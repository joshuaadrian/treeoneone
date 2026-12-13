-- Magic-link 6-digit code + cross-context pending login handoff (TOO-10).

ALTER TABLE login_tokens ADD COLUMN code_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS pending_logins (
  id TEXT PRIMARY KEY,
  login_token_id TEXT NOT NULL REFERENCES login_tokens(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  claimed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pending_logins_token ON pending_logins(login_token_id);
CREATE INDEX IF NOT EXISTS idx_pending_logins_user ON pending_logins(user_id);
CREATE INDEX IF NOT EXISTS idx_login_tokens_user_open
  ON login_tokens(user_id, used_at, expires_at);
