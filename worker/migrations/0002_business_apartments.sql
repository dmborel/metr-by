-- Add business apartment classification flag to listings
-- Guardrail: STRICTLY 0 new secondary indexes on listings (keep <= 3 total).

ALTER TABLE listings
  ADD COLUMN is_business_apartment INTEGER NOT NULL DEFAULT 0
  CHECK (is_business_apartment IN (0, 1));
