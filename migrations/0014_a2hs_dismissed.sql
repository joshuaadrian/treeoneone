-- Per-user "I've already added it" / A2HS tip dismissal.
-- When set, every signed-in device hides the auto-shown tip and banner.
-- The You-tab how-to row can still open the guide manually.

ALTER TABLE app_users ADD COLUMN a2hs_dismissed INTEGER NOT NULL DEFAULT 0;
