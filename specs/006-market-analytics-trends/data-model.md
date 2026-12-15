# Phase 1 Data Model: Minsk Market Analytics ("Тренды")

**Feature**: `006-market-analytics-trends`  
**Date**: 2026-12-15

## 1. Shared Filter Dimensions

All five reports share a consistent set of filter keys used across BigQuery views, Zod schemas in `packages/shared/src/analytics.schema.ts`, and React state in `web/src/components/analytics/`:

| Field | Allowed Values | UI Labels (Russian) |
|---|---|---|
| `segment` | `"flats" \| "business_apartments"` | `Квартиры` / `Бизнес-апарты` |
| `build_type` | `"all" \| "secondary" \| "new_build"` | `Все` / `Втор.` / `Нов.` |
| `source` | `"all" \| "kufar" \| "realt"` | `Все` / `Kufar` / `Realt` |

---

## 2. BigQuery Analytical Views (`infra/bigquery/views.sql`)

Dataset: `metr_by` (location: `europe-north1`). Base table: `metr_by.flats_daily_snapshots`.

### 2.1 Base Views

1. **`metr_by.v_daily_latest`**
   - Deduplicates multiple collector runs per `(snapshot_date, ad_id)` using `QUALIFY ROW_NUMBER() OVER (PARTITION BY snapshot_date, ad_id ORDER BY last_seen_at DESC) = 1`.
   - Exposes all columns of `flats_daily_snapshots` plus derived `segment` (`IF(is_business_apartment, 'business_apartments', 'flats')`) and `build_type` (`IF(is_new_build, 'new_build', 'secondary')`).

2. **`metr_by.v_ad_lifecycle`**
   - Aggregates `v_daily_latest` per `ad_id` across all available history:
     - `ad_id`: STRING
     - `source`: STRING (`'kufar' | 'realt'`)
     - `segment`: STRING (`'flats' | 'business_apartments'`)
     - `is_business_apartment`: BOOL
     - `is_new_build`: BOOL
     - `build_type`: STRING (`'secondary' | 'new_build'`)
     - `rooms`: INT64
     - `district`: STRING
     - `first_seen_date`: DATE (`MIN(snapshot_date)`)
     - `last_seen_date`: DATE (`MAX(snapshot_date)`)
     - `first_price_usd`: INT64 (first non-null `price_usd` ordered by `snapshot_date ASC`)
     - `last_price_usd`: INT64 (latest non-null `price_usd` ordered by `snapshot_date DESC`)
     - `cumulative_discount_usd`: INT64 (`last_price_usd - first_price_usd`; negative means price dropped)
     - `cumulative_discount_pct`: FLOAT64 (`ROUND(SAFE_DIVIDE(last_price_usd - first_price_usd, first_price_usd) * 100, 2)`)
     - `cdom_days`: INT64 (`GREATEST(MAX(cdom_days), DATE_DIFF(MAX(snapshot_date), MIN(snapshot_date), DAY))`)
     - `is_closed`: BOOL (`latest_status = 'inactive'` OR `MAX(snapshot_date) <= DATE_SUB(max_dataset_date, INTERVAL 2 DAY)`)
     - `closed_date`: DATE (nullable; `DATE_ADD(last_seen_date, INTERVAL 1 DAY)` when `is_closed` is true)

### 2.2 Report Views

3. **`metr_by.v_rpt_price_index_monthly`**
   - Granularity: `(month, segment, build_type, source)` where `build_type IN ('all', 'secondary', 'new_build')` and `source IN ('all', 'kufar', 'realt')`.
   - Filters active listings with valid `ppsm BETWEEN 400 AND 15000`.
   - Columns: `month` (`YYYY-MM`), `segment`, `build_type`, `source`, `median_ppsm` (INT64), `p25_ppsm` (INT64), `p75_ppsm` (INT64), `mom_pct` (FLOAT64, nullable), `yoy_pct` (FLOAT64, nullable), `listing_count` (INT64).
   - Window: last 36 months.

4. **`metr_by.v_rpt_daily_supply_pulse`**
   - Granularity: `(snapshot_date, segment, build_type, source)`.
   - Columns: `snapshot_date` (`YYYY-MM-DD`), `segment`, `build_type`, `source`, `active_count` (INT64), `new_count` (INT64), `closed_count` (INT64), `net_change` (INT64), `median_ppsm` (INT64, nullable).
   - Window: trailing 30 days.

5. **`metr_by.v_rpt_daily_price_cut_velocity`**
   - Computes day-over-day price changes per `ad_id` via `LAG(price_usd)` over `v_daily_latest`, applying the FX deadband (`ABS(delta_usd) >= 250 OR ABS(delta_pct) >= 1.0`).
   - Granularity: `(snapshot_date, segment, build_type, source)`.
   - Columns: `snapshot_date`, `segment`, `build_type`, `source`, `cuts_count` (INT64), `rolling_7d_avg_cuts` (FLOAT64, nullable), `median_cut_usd` (INT64, nullable; negative for drops), `median_cut_pct` (FLOAT64, nullable; negative for drops), `drops_count` (INT64), `raises_count` (INT64).
   - Companion biggest single-day drops query (in `views.sql` as `v_rpt_biggest_daily_drops` or queried alongside `v_rpt_daily_price_cut_velocity`): top 30 single-day drops on the latest `snapshot_date` across segments/sources (so every filter slice has up to 10 items): `ad_id`, `source`, `segment`, `is_new_build`, `rooms`, `area_total`, `address`, `district`, `prev_price_usd`, `new_price_usd`, `cut_usd`, `cut_pct`, `ppsm`.

6. **`metr_by.v_rpt_weekly_absorption`**
   - Latest 7-day rolling window (`start_date = max_date - 7 days`, `end_date = max_date`).
   - Granularity: `(segment, source, dimension_type, dimension_key)` where:
     - `dimension_type = 'rooms'`: `dimension_key IN ('1к', '2к', '3к', '4+')` (also sliced by `build_type`)
     - `dimension_type = 'build_type'`: `dimension_key IN ('secondary', 'new_build')`
     - `dimension_type = 'district'`: `dimension_key` = Minsk district name (also sliced by `build_type`)
   - Columns: `segment`, `build_type`, `source`, `dimension_type`, `dimension_key`, `active_start_7d` (INT64), `closed_7d` (INT64), `absorption_rate_pct` (FLOAT64, nullable when `active_start_7d = 0`).

7. **`metr_by.v_rpt_cdom_discount_curve`**
   - Uses `v_ad_lifecycle` for listings that are either `closed_7d` (`is_closed AND closed_date > DATE_SUB(max_date, INTERVAL 7 DAY)`) or `active` (`NOT is_closed`).
   - Age cohorts (`cohort`): `'0-14d'` (`cdom_days <= 14`), `'15-30d'` (`15..30`), `'31-60d'` (`31..60`), `'60+d'` (`> 60`).
   - Granularity: `(segment, build_type, source, cohort, bucket)` where `bucket IN ('closed_7d', 'active')`.
   - Columns: `segment`, `build_type`, `source`, `cohort`, `bucket`, `listing_count` (INT64), `median_cdom_days` (INT64, nullable), `median_discount_usd` (INT64, nullable; negative for price cuts), `median_discount_pct` (FLOAT64, nullable; negative for price cuts).

---

## 3. Shared TypeScript / Zod Schema (`packages/shared/src/analytics.schema.ts`)

Top-level `AnalyticsPayloadSchema`:

```ts
{
  version: 1,
  generated_at: string,       // ISO 8601 UTC timestamp
  as_of_date: string,         // YYYY-MM-DD latest snapshot_date in BigQuery
  price_index_monthly: PriceIndexMonthlyRow[],
  daily_supply_pulse: DailySupplyPulseRow[],
  daily_price_cut_velocity: DailyPriceCutVelocityRow[],
  biggest_daily_drops: BiggestDailyDropRow[],
  weekly_absorption: WeeklyAbsorptionRow[],
  cdom_discount_curve: CdomDiscountCohortRow[],
}
```

### Validation Rules
- `version`: literal `1`.
- `generated_at`: non-empty ISO datetime string.
- `as_of_date`: regex `/^\d{4}-\d{2}-\d{2}$/`.
- All numeric counts (`listing_count`, `active_count`, `new_count`, `closed_count`, `cuts_count`, `drops_count`, `raises_count`, `active_start_7d`, `closed_7d`) are non-negative integers.
- All `ppsm` values are positive finite numbers (or `null` when empty).
- `cohort` is restricted to `z.enum(["0-14d", "15-30d", "31-60d", "60+d"])`.
- `bucket` is restricted to `z.enum(["closed_7d", "active"])`.
- `dimension_type` is restricted to `z.enum(["rooms", "build_type", "district"])`.
- `biggest_daily_drops`: max 50 items, each with `cut_usd < 0` and `cut_pct < 0`.

---

## 4. D1 Storage Layout (Zero Schema Changes)

Stored in existing table `snapshots(key TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL)`:

| Column | Value |
|---|---|
| `key` | `'analytics_v1'` |
| `body` | UTF-8 JSON of `AnalyticsPayload` (or `gz:<base64>` if > 1 MB, reusing existing helper) |
| `updated_at` | ISO 8601 UTC timestamp of ingest |

**Secondary indexes added**: `0`.  
**New D1 tables added**: `0`.
