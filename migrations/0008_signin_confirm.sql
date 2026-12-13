-- TOO-16 S1: magic-link confirm digits (number matching) so GET verify cannot
-- approve a handoff for whoever holds pendingId (email scanners / attackers).

ALTER TABLE login_tokens ADD COLUMN confirm_hash TEXT;
ALTER TABLE login_tokens ADD COLUMN confirm_attempts INTEGER NOT NULL DEFAULT 0;
