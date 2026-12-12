-- Add listing portal source attribution ('kufar' | 'realt')
-- Guardrail: STRICTLY 0 new secondary indexes on listings (keep <= 3 total).

ALTER TABLE listings
  ADD COLUMN source TEXT NOT NULL DEFAULT 'kufar'
  CHECK (source IN ('kufar', 'realt'));
