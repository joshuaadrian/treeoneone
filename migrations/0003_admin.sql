-- Admin roles, account status, activity, and audit log.
-- Role/status values enforced in application code:
--   role: user | admin | super_admin
--   status: active | suspended | banned

ALTER TABLE app_users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE app_users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE app_users ADD COLUMN last_active_at TEXT;

CREATE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email);
CREATE INDEX IF NOT EXISTS idx_app_users_role ON app_users(role);
CREATE INDEX IF NOT EXISTS idx_app_users_status ON app_users(status);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES app_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id);
