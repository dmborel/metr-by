-- Track the exact timestamp when a listing flips to status = 'inactive'
-- (after consecutive_misses >= 3), so 24h / 7d digests count closed ads accurately
-- instead of filtering on stale last_seen_at.
-- Zero new secondary indexes on listings (strictly <= 3).
ALTER TABLE listings ADD COLUMN inactive_at TEXT;
