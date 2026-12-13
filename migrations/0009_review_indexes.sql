-- TOO-16: indexes for list/map/leaderboard/upload caps
CREATE INDEX IF NOT EXISTS idx_spots_status_created ON spots(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_spots_created_by ON spots(created_by);
CREATE INDEX IF NOT EXISTS idx_spots_trimmed_by ON spots(trimmed_by);
CREATE INDEX IF NOT EXISTS idx_photos_created_by ON photos(created_by, created_at);
CREATE INDEX IF NOT EXISTS idx_photos_orphans ON photos(spot_id, created_at);
