# Data Model: Minsk Real Estate Data Collection & Ingestion Pipeline

**Feature**: `001-data-collection-pipeline`  
**Date**: 2026-12-06

## 1. Operational Database Schema (Cloudflare D1 / Local SQLite)

Migration file: `worker/migrations/0001_init.sql`

### `listings` (Active & Retired Minsk Sale Listings)
| Column | Type | Nullable | Notes |
|---|---|---|---|
| `ad_id` | `TEXT PRIMARY KEY` | No | Kufar listing ID |
| `ad_link` | `TEXT` | No | Canonical Kufar URL |
| `cluster_id` | `TEXT` | No | FK logical cluster ID |
| `status` | `TEXT` | No | `'active'` or `'inactive'` |
| `price_usd` | `INTEGER` | Yes | Whole USD dollars (`0` / negotiable → `NULL`) |
| `price_byn` | `INTEGER` | Yes | Whole BYN (`price_byn / 100`, `0` → `NULL`) |
| `currency` | `TEXT` | Yes | Original Kufar listing currency (`USD`/`BYN`/`EUR`) |
| `first_price_usd` | `INTEGER` | Yes | First observed non-null USD price (for cumulative drop %) |
| `rooms` | `INTEGER` | No | `1..5` (studios → `1`, 5+ → `5`) |
| `area_total` | `REAL` | No | Total m² |
| `area_snb` | `REAL` | Yes | Area by SNB (`size_snb`) m² |
| `area_living` | `REAL` | Yes | Living m² |
| `area_kitchen` | `REAL` | Yes | Kitchen m² |
| `floor` | `INTEGER` | Yes | Floor number (nullable on rare developer/seller ads; Tier-1 vetoes merge if `NULL`) |
| `total_floors` | `INTEGER` | Yes | Nullable (`re_number_floors` present on ~90.5% of ads) |
| `year_built` | `INTEGER` | Yes | 1850..2035 (includes future delivery years) |
| `is_new_build` | `INTEGER` | No | `0` secondary / `1` new-build |
| `house_type` | `TEXT` | Yes | Wall material (`house_type`, e.g. `Каркасно-блочный`) |
| `flat_repair` | `TEXT` | Yes | Renovation state (`flat_repair`, e.g. `Без отделки`) |
| `ceiling_height` | `TEXT` | Yes | Ceiling height (`flat_ceiling_height`) |
| `balcony` | `TEXT` | Yes | Balcony / loggia (`balcony`) |
| `bathroom` | `TEXT` | Yes | Bathroom layout (`bathroom`) |
| `district` | `TEXT` | Yes | Minsk district label |
| `microdistrict` | `TEXT` | Yes | Microdistrict (`re_district`, e.g. `Минск-Мир`) |
| `apartment_complex` | `TEXT` | Yes | Residential complex (`new_buildings_apartment_complex`) |
| `distance_to_center_km` | `REAL` | Yes | Distance to Minsk city center (km) |
| `address` | `TEXT` | Yes | Human-readable street address |
| `yandex_building_key` | `TEXT` | Yes | Normalized `~street-...~house-...` key |
| `lat` | `REAL` | Yes | Validated Minsk latitude (53.5..54.3) |
| `lon` | `REAL` | Yes | Validated Minsk longitude (27.0..28.2) |
| `metro_station` | `TEXT` | Yes | Nearest Minsk Metro station name |
| `metro_walk_min` | `INTEGER` | Yes | Haversine walking estimate (min) |
| `subject` | `TEXT` | No | Listing title |
| `body_short` | `TEXT` | Yes | Short description snippet |
| `cover_image_path` | `TEXT` | Yes | `images[0].path` for `rms.kufar.by/v1/list_thumbs_2x/` |
| `image_paths_json` | `TEXT` | No | JSON array of up to 10 image paths |
| `company_ad` | `INTEGER` | No | `0` private / `1` agency/developer |
| `account_id` | `TEXT` | Yes | Seller account ID |
| `seller_name` | `TEXT` | Yes | Seller / agency legal name (`account_parameters.name`) |
| `trademark` | `TEXT` | Yes | Agency / developer brand (`ad_parameters.trademark`) |
| `vat_number` | `TEXT` | Yes | Agency/developer УНП |
| `deal_score` | `INTEGER` | No | Transparent 0–100 Deal Score |
| `peer_discount_pct` | `REAL` | Yes | % below peer median $/m² |
| `gross_yield_pct` | `REAL` | Yes | Estimated Gross Rental Yield % |
| `payback_years` | `REAL` | Yes | Estimated Payback Years |
| `list_time` | `TEXT` | No | Kufar bump/list timestamp (informational only) |
| `first_seen_at` | `TEXT` | No | ISO-8601 first observation timestamp |
| `last_seen_at` | `TEXT` | No | ISO-8601 latest observation timestamp |
| `consecutive_misses` | `INTEGER` | No | Default `0`; incremented only on complete `full_sharded` ok runs |
| `payload_hash` | `TEXT` | No | SHA-256 hash of normalized/raw payload for delta diffing |

**Secondary Indexes on `listings` (STRICTLY ≤ 3 — Constitution Principle IV):**
1. `idx_listings_building ON listings(yandex_building_key, rooms, floor)`
2. `idx_listings_status_newbuild ON listings(status, is_new_build)`
3. `idx_listings_cluster ON listings(cluster_id)`

*Explicitly excluded from D1:* `raw_payload_json` (archived to `.ndjson.gz` / BigQuery only), indexes on `area_total` or `year_built`.

### `clusters`
| Column | Type | Notes |
|---|---|---|
| `cluster_id` | `TEXT PRIMARY KEY` | Deterministic ID (earliest member `ad_id` or UUID) |
| `canonical_ad_id` | `TEXT NOT NULL` | Representative listing ID |
| `first_seen_at` | `TEXT NOT NULL` | Minimum `first_seen_at` across all members (source of truth for Cluster CDOM) |
| `member_count` | `INTEGER NOT NULL` | Active + historical member count |
| `min_price_usd` | `INTEGER` | Lowest active asking price in cluster |
| `max_price_usd` | `INTEGER` | Highest active asking price in cluster |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 |

### `listing_price_history`
| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Row ID |
| `ad_id` | `TEXT NOT NULL` | Listing ID |
| `cluster_id` | `TEXT NOT NULL` | Cluster ID |
| `observed_at` | `TEXT NOT NULL` | ISO-8601 |
| `prev_price_usd` | `INTEGER NOT NULL` | Previous price (USD) |
| `new_price_usd` | `INTEGER NOT NULL` | New price (USD) |
| `delta_usd` | `INTEGER NOT NULL` | `new - prev` |
| `delta_pct` | `REAL NOT NULL` | Rounded to 2 decimals |
| `is_alert_worthy` | `INTEGER NOT NULL` | `1` if `Δ <= -$1000`, `Δ% <= -3.0%`, or cumulative drop `>= 5.0%` |

Index: `idx_price_history_ad ON listing_price_history(ad_id, observed_at DESC)`

### `rent_benchmarks`
| Column | Type | Notes |
|---|---|---|
| `district` | `TEXT NOT NULL` | Minsk district (or `'__all__'` citywide fallback) |
| `rooms` | `INTEGER NOT NULL` | `1..5` |
| `median_rent_usd` | `INTEGER NOT NULL` | Median monthly asking rent |
| `median_rent_per_m2` | `REAL NOT NULL` | Median $/m²/month |
| `sample_size` | `INTEGER NOT NULL` | Number of rental ads |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 |

Primary Key: `(district, rooms)`

### `snapshots` (Precomputed Edge-Cacheable Dashboard Payloads)
| Column | Type | Notes |
|---|---|---|
| `key` | `TEXT PRIMARY KEY` | `'r1_sec'`, `'r1_new'`, `'r2'`, `'r3'`, `'r4plus'`, `'daily_stats'`, `'price_events_90d'` |
| `body` | `TEXT NOT NULL` | Compact columnar JSON string |
| `updated_at` | `TEXT NOT NULL` | ISO-8601 |

### `sweep_runs`
| Column | Type | Notes |
|---|---|---|
| `run_id` | `TEXT PRIMARY KEY` | Unique run identifier |
| `run_type` | `TEXT NOT NULL` | `'incremental'` \| `'full_sharded'` \| `'rent_weekly'` |
| `status` | `TEXT NOT NULL` | `'ok'` \| `'partial'` \| `'failed'` |
| `shards_completed` | `INTEGER NOT NULL` | Completed shard count |
| `shards_expected` | `INTEGER NOT NULL` | Expected shard count |
| `ads_fetched` | `INTEGER NOT NULL` | Total raw ads seen |
| `ads_upserted` | `INTEGER NOT NULL` | Delta rows written |
| `started_at` | `TEXT NOT NULL` | ISO-8601 |
| `finished_at` | `TEXT` | ISO-8601 |

### `ai_verdicts`
| Column | Type | Notes |
|---|---|---|
| `ad_id` | `TEXT PRIMARY KEY` | Listing ID |
| `payload_hash` | `TEXT NOT NULL` | Hash analyzed (avoids re-running Gemini on unchanged ads) |
| `model` | `TEXT NOT NULL` | e.g. `gemini-2.5-flash` |
| `verdict` | `TEXT NOT NULL` | `'strong_buy'` \| `'good_deal'` \| `'fair'` \| `'caution'` \| `'avoid'` |
| `summary` | `TEXT NOT NULL` | Short summary |
| `pros_json` | `TEXT NOT NULL` | JSON string array |
| `cons_json` | `TEXT NOT NULL` | JSON string array |
| `red_flags_json` | `TEXT NOT NULL` | JSON string array |
| `renovation_tier` | `TEXT NOT NULL` | `'shell'` \| `'needs_work'` \| `'livable'` \| `'modern'` \| `'designer'` \| `'unknown'` |
| `analyzed_at` | `TEXT NOT NULL` | ISO-8601 |

---

## 2. Historical Warehouse Archive Schemas (Local `.ndjson.gz` & BigQuery)

Written identically by `LocalFsSink` (`./data/warehouse/YYYY-MM-DD/`) and `GcpBigQuerySink` (GCS staging → BigQuery Batch Load):

1. **`flats_daily_snapshots.ndjson.gz`** (BigQuery: partitioned by `snapshot_date`, clustered by `rooms, is_new_build, district`):
   - `snapshot_date` (`YYYY-MM-DD`), `ad_id`, `cluster_id`, `status`, `price_usd`, `ppsm`, `rooms`, `area_total`, `area_living`, `area_kitchen`, `floor`, `total_floors`, `year_built`, `is_new_build`, `district`, `address`, `yandex_building_key`, `lat`, `lon`, `metro_station`, `metro_walk_min`, `company_ad`, `account_id`, `vat_number`, `deal_score`, `peer_discount_pct`, `gross_yield_pct`, `payback_years`, `cdom_days`, `first_seen_at`, `last_seen_at`, `payload_hash`.
2. **`flats_raw_changelog.ndjson.gz`** (appended only when `payload_hash` changes vs. previous active state):
   - `observed_at` (ISO-8601), `snapshot_date`, `ad_id`, `payload_hash`, `raw_payload` (verbatim Kufar JSON object; BigQuery native `JSON` column).

---

## 3. Lifecycle & Deduplication State Transitions

### Listing Lifecycle
```text
[New Ad Seen] ──► status='active', consecutive_misses=0, first_seen_at=now, first_price_usd=price_usd
      │
      ├── Seen in any sweep ──► status='active', consecutive_misses=0, last_seen_at=now
      │
      └── Missing in complete full_sharded run (status='ok' AND shards_completed == shards_expected)
            ├── consecutive_misses = 1 or 2 ──► remains status='active'
            └── consecutive_misses >= 3     ──► status='inactive'
                  └── Reappears later ──► status='active', consecutive_misses=0
```

### Deduplication Guardrails
- **Hard vetoes:** `a.floor !== b.floor` → never merge; `a.is_new_build || b.is_new_build` → never auto-merge.
- **Tier-1 candidate pair:** same `rooms`, same `floor`, `|a.area_total - b.area_total| <= 1.0`, compatible `total_floors` (if both non-null, must match), and either same `yandex_building_key` OR Haversine distance `<= 150 m`.
- **Tier-2 visual merge:** exclude any image hash appearing on `>= 4` distinct `ad_id`s (`is_template_img`); require `>= 2` non-template image pairs with Hamming distance `<= 8` (dHash or pHash on full or center-80% crop); enforce cluster diameter guard before Union-Find merge.
