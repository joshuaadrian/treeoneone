-- Per-user light/dark theme preference (null = follow device / local only).
ALTER TABLE app_users ADD COLUMN theme_preference TEXT;
