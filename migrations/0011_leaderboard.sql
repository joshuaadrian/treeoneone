-- Leaderboard aggregates: trimmer / reporter rankings by period.
CREATE INDEX IF NOT EXISTS idx_spots_created_by_created
  ON spots(created_by, created_at);

CREATE INDEX IF NOT EXISTS idx_spots_trimmed_by_trimmed
  ON spots(trimmed_by, trimmed_at)
  WHERE trimmed_by IS NOT NULL AND status = 'trimmed';
