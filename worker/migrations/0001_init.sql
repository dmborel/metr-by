-- metr-by D1 (SQLite) operational schema
-- Guardrail: STRICTLY <= 3 secondary indexes on listings; NO raw_payload_json in D1.

CREATE TABLE IF NOT EXISTS listings (
  ad_id TEXT PRIMARY KEY,
  ad_link TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  price_usd INTEGER,
  price_byn INTEGER,
  currency TEXT,
  first_price_usd INTEGER,
  rooms INTEGER NOT NULL CHECK (rooms BETWEEN 1 AND 5),
  area_total REAL NOT NULL,
  area_snb REAL,
  area_living REAL,
  area_kitchen REAL,
  floor INTEGER,
  total_floors INTEGER,
  year_built INTEGER,
  is_new_build INTEGER NOT NULL DEFAULT 0 CHECK (is_new_build IN (0, 1)),
  house_type TEXT,
  flat_repair TEXT,
  ceiling_height TEXT,
  balcony TEXT,
  bathroom TEXT,
  district TEXT,
  microdistrict TEXT,
  apartment_complex TEXT,
  distance_to_center_km REAL,
  address TEXT,
  yandex_building_key TEXT,
  lat REAL,
  lon REAL,
  metro_station TEXT,
  metro_walk_min INTEGER,
  subject TEXT NOT NULL,
  body_short TEXT,
  cover_image_path TEXT,
  image_paths_json TEXT NOT NULL DEFAULT '[]',
  company_ad INTEGER NOT NULL DEFAULT 0 CHECK (company_ad IN (0, 1)),
  account_id TEXT,
  seller_name TEXT,
  trademark TEXT,
  vat_number TEXT,
  deal_score INTEGER NOT NULL DEFAULT 0 CHECK (deal_score BETWEEN 0 AND 100),
  peer_discount_pct REAL,
  gross_yield_pct REAL,
  payback_years REAL,
  list_time TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  consecutive_misses INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_misses >= 0),
  payload_hash TEXT NOT NULL
);

-- Strictly 3 secondary indexes on listings
CREATE INDEX IF NOT EXISTS idx_listings_building
  ON listings(yandex_building_key, rooms, floor);
CREATE INDEX IF NOT EXISTS idx_listings_status_newbuild
  ON listings(status, is_new_build);
CREATE INDEX IF NOT EXISTS idx_listings_cluster
  ON listings(cluster_id);

CREATE TABLE IF NOT EXISTS clusters (
  cluster_id TEXT PRIMARY KEY,
  canonical_ad_id TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  member_count INTEGER NOT NULL DEFAULT 1,
  min_price_usd INTEGER,
  max_price_usd INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS listing_price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ad_id TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  prev_price_usd INTEGER NOT NULL,
  new_price_usd INTEGER NOT NULL,
  delta_usd INTEGER NOT NULL,
  delta_pct REAL NOT NULL,
  is_alert_worthy INTEGER NOT NULL DEFAULT 0 CHECK (is_alert_worthy IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_price_history_ad
  ON listing_price_history(ad_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS rent_benchmarks (
  district TEXT NOT NULL,
  rooms INTEGER NOT NULL CHECK (rooms BETWEEN 1 AND 5),
  median_rent_usd INTEGER NOT NULL,
  median_rent_per_m2 REAL NOT NULL,
  sample_size INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (district, rooms)
);

CREATE TABLE IF NOT EXISTS snapshots (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sweep_runs (
  run_id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL CHECK (run_type IN ('incremental', 'full_sharded', 'rent_weekly')),
  status TEXT NOT NULL CHECK (status IN ('ok', 'partial', 'failed')),
  shards_completed INTEGER NOT NULL DEFAULT 0,
  shards_expected INTEGER NOT NULL DEFAULT 0,
  ads_fetched INTEGER NOT NULL DEFAULT 0,
  ads_upserted INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_verdicts (
  ad_id TEXT PRIMARY KEY,
  payload_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('strong_buy', 'good_deal', 'fair', 'caution', 'avoid')),
  summary TEXT NOT NULL,
  pros_json TEXT NOT NULL DEFAULT '[]',
  cons_json TEXT NOT NULL DEFAULT '[]',
  red_flags_json TEXT NOT NULL DEFAULT '[]',
  renovation_tier TEXT NOT NULL CHECK (renovation_tier IN ('shell', 'needs_work', 'livable', 'modern', 'designer', 'unknown')),
  analyzed_at TEXT NOT NULL
);
