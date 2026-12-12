-- Address watchlist and Telegram push notification log.
-- Guardrail: ZERO new secondary indexes on listings (listings remains untouched with <= 3 secondary indexes).

CREATE TABLE IF NOT EXISTS address_watchlist (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  street_norm TEXT NOT NULL,
  house_norm TEXT,
  yandex_building_key TEXT,
  lat REAL,
  lon REAL,
  radius_m INTEGER NOT NULL DEFAULT 75 CHECK (radius_m BETWEEN 10 AND 500),
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_watchlist_street_house
  ON address_watchlist(street_norm, COALESCE(house_norm, ''));

CREATE TABLE IF NOT EXISTS watchlist_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('new_listing', 'price_change')),
  price_usd INTEGER,
  sent_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_watchlist_notif_dedup
  ON watchlist_notifications(watch_id, ad_id, event_type, COALESCE(price_usd, -1));
