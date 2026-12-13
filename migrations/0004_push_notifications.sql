-- Web Push subscriptions and per-user notification preferences.

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_success_at TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id TEXT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  -- Master: user opted into browser push (after tapping Turn on)
  push_enabled INTEGER NOT NULL DEFAULT 0,
  trimmed INTEGER NOT NULL DEFAULT 1,
  nearby INTEGER NOT NULL DEFAULT 0,
  nearby_radius_m INTEGER NOT NULL DEFAULT 1609,
  home_lat REAL,
  home_lng REAL,
  all_austin INTEGER NOT NULL DEFAULT 0,
  admin_events INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Daily push send counter (free-tier safety), keyed by UTC date YYYY-MM-DD
ALTER TABLE usage_totals ADD COLUMN push_sends_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_totals ADD COLUMN push_sends_day TEXT;
