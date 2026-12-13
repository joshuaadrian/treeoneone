-- PIN-only sign-in abuse log (no secrets / PINs stored).
CREATE TABLE IF NOT EXISTS auth_abuse_log (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  email TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_auth_abuse_created ON auth_abuse_log(created_at DESC);
