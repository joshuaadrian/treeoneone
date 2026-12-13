-- Resend free-plan safety: daily email counter + auth request rate limits.

ALTER TABLE usage_totals ADD COLUMN emails_today INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage_totals ADD COLUMN emails_day TEXT;

-- Sliding/fixed windows for magic-link abuse protection.
-- key examples: email:user@x.com:min | email:user@x.com:hour | ip:1.2.3.4:hour
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
