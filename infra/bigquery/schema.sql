-- BigQuery DDL for metr-by-prod (dataset: metr_by, location: europe-north1)
-- Loaded via FREE Batch Load jobs from GCS .ndjson.gz staging files (never Streaming Inserts).

CREATE TABLE IF NOT EXISTS `metr_by.flats_daily_snapshots` (
  snapshot_date DATE NOT NULL,
  ad_id STRING NOT NULL,
  source STRING NOT NULL,
  cluster_id STRING NOT NULL,
  status STRING NOT NULL,
  price_usd INT64,
  price_byn INT64,
  currency STRING,
  ppsm INT64,
  rooms INT64 NOT NULL,
  area_total FLOAT64 NOT NULL,
  area_snb FLOAT64,
  area_living FLOAT64,
  area_kitchen FLOAT64,
  floor INT64,
  total_floors INT64,
  year_built INT64,
  is_new_build BOOL NOT NULL,
  is_business_apartment BOOL NOT NULL,
  house_type STRING,
  flat_repair STRING,
  ceiling_height STRING,
  balcony STRING,
  bathroom STRING,
  district STRING,
  microdistrict STRING,
  apartment_complex STRING,
  distance_to_center_km FLOAT64,
  address STRING,
  yandex_building_key STRING,
  lat FLOAT64,
  lon FLOAT64,
  metro_station STRING,
  metro_walk_min INT64,
  company_ad BOOL NOT NULL,
  account_id STRING,
  seller_name STRING,
  trademark STRING,
  vat_number STRING,
  deal_score INT64 NOT NULL,
  peer_discount_pct FLOAT64,
  gross_yield_pct FLOAT64,
  payback_years FLOAT64,
  cdom_days INT64 NOT NULL,
  first_seen_at TIMESTAMP NOT NULL,
  last_seen_at TIMESTAMP NOT NULL,
  payload_hash STRING NOT NULL
)
PARTITION BY snapshot_date
CLUSTER BY source, district, rooms;

CREATE TABLE IF NOT EXISTS `metr_by.flats_raw_changelog` (
  observed_at TIMESTAMP NOT NULL,
  snapshot_date DATE NOT NULL,
  ad_id STRING NOT NULL,
  source STRING NOT NULL,
  payload_hash STRING NOT NULL,
  raw_payload JSON
)
PARTITION BY snapshot_date
CLUSTER BY source, ad_id;
