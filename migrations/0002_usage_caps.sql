-- Usage accounting so we stay under Cloudflare R2 free-tier limits.
-- Free tier (Standard storage, verified https://developers.cloudflare.com/r2/pricing/):
--   10 GB-month storage, 1M Class A ops, 10M Class B ops per month.

ALTER TABLE photos ADD COLUMN byte_size INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS usage_totals (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO usage_totals (id, storage_bytes) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS usage_monthly (
  year_month TEXT PRIMARY KEY, -- YYYY-MM
  class_a INTEGER NOT NULL DEFAULT 0,
  class_b INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
