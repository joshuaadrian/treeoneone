-- Per-user private map starting point (lat/lng + optional label).
-- Never exposed in public/spot/leaderboard APIs — only /api/auth/me for the owner.

ALTER TABLE app_users ADD COLUMN home_lat REAL;
ALTER TABLE app_users ADD COLUMN home_lng REAL;
ALTER TABLE app_users ADD COLUMN home_label TEXT;

-- Carry forward existing nearby-alert pins into the profile home point.
UPDATE app_users
SET
  home_lat = (
    SELECT p.home_lat FROM notification_prefs p WHERE p.user_id = app_users.id
  ),
  home_lng = (
    SELECT p.home_lng FROM notification_prefs p WHERE p.user_id = app_users.id
  )
WHERE home_lat IS NULL
  AND EXISTS (
    SELECT 1 FROM notification_prefs p
    WHERE p.user_id = app_users.id
      AND p.home_lat IS NOT NULL
      AND p.home_lng IS NOT NULL
  );
