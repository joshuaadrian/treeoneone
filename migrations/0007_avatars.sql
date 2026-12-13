-- Profile avatars (TOO-11): R2 key + bump timestamp for cache-busting URLs.

ALTER TABLE app_users ADD COLUMN avatar_key TEXT;
ALTER TABLE app_users ADD COLUMN avatar_updated_at TEXT;
