-- BigQuery Analytical Views for metr-by-prod (dataset: metr_by, location: europe-north1)
-- Source table: `metr_by.flats_daily_snapshots` (partitioned by snapshot_date)
-- Apply with: bq query --use_legacy_sql=false --location=europe-north1 < infra/bigquery/views.sql

-- 1. Deduplicate multiple daily collector runs per (snapshot_date, ad_id), keeping latest last_seen_at
CREATE OR REPLACE VIEW `metr_by.v_daily_latest` AS
SELECT
  *,
  IF(is_business_apartment, 'business_apartments', 'flats') AS segment,
  IF(is_new_build, 'new_build', 'secondary') AS build_type
FROM `metr_by.flats_daily_snapshots`
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY snapshot_date, ad_id
  ORDER BY last_seen_at DESC
) = 1;

-- 2. Per-ad lifecycle: first/last seen date, initial & latest USD price, cumulative discount, CDOM, closed status
CREATE OR REPLACE VIEW `metr_by.v_ad_lifecycle` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
per_ad AS (
  SELECT
    ad_id,
    ARRAY_AGG(source ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS source,
    ARRAY_AGG(segment ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS segment,
    ARRAY_AGG(is_business_apartment ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS is_business_apartment,
    ARRAY_AGG(is_new_build ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS is_new_build,
    ARRAY_AGG(build_type ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS build_type,
    ARRAY_AGG(rooms ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS rooms,
    ARRAY_AGG(district ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS district,
    ARRAY_AGG(status ORDER BY snapshot_date DESC LIMIT 1)[OFFSET(0)] AS latest_status,
    MIN(snapshot_date) AS first_seen_date,
    MAX(snapshot_date) AS last_seen_date,
    ARRAY_AGG(price_usd IGNORE NULLS ORDER BY snapshot_date ASC LIMIT 1)[SAFE_OFFSET(0)] AS first_price_usd,
    ARRAY_AGG(price_usd IGNORE NULLS ORDER BY snapshot_date DESC LIMIT 1)[SAFE_OFFSET(0)] AS last_price_usd,
    GREATEST(
      MAX(cdom_days),
      DATE_DIFF(MAX(snapshot_date), MIN(snapshot_date), DAY)
    ) AS cdom_days
  FROM `metr_by.v_daily_latest`
  GROUP BY ad_id
)
SELECT
  p.ad_id,
  p.source,
  p.segment,
  p.is_business_apartment,
  p.is_new_build,
  p.build_type,
  p.rooms,
  p.district,
  p.first_seen_date,
  p.last_seen_date,
  p.first_price_usd,
  p.last_price_usd,
  IF(
    p.first_price_usd IS NOT NULL AND p.last_price_usd IS NOT NULL,
    p.last_price_usd - p.first_price_usd,
    NULL
  ) AS cumulative_discount_usd,
  IF(
    p.first_price_usd IS NOT NULL AND p.first_price_usd > 0 AND p.last_price_usd IS NOT NULL,
    ROUND(SAFE_DIVIDE(p.last_price_usd - p.first_price_usd, p.first_price_usd) * 100.0, 2),
    NULL
  ) AS cumulative_discount_pct,
  p.cdom_days,
  (
    p.latest_status = 'inactive'
    OR p.last_seen_date <= DATE_SUB(m.max_snapshot_date, INTERVAL 2 DAY)
  ) AS is_closed,
  IF(
    p.latest_status = 'inactive'
    OR p.last_seen_date <= DATE_SUB(m.max_snapshot_date, INTERVAL 2 DAY),
    DATE_ADD(p.last_seen_date, INTERVAL 1 DAY),
    NULL
  ) AS closed_date
FROM per_ad p
CROSS JOIN max_dt m;

-- 3a. Monthly Minsk $/m² Price Index (median, P25–P75, MoM, YoY) across segment, build_type & source rollups
CREATE OR REPLACE VIEW `metr_by.v_rpt_price_index_monthly` AS
WITH valid_rows AS (
  SELECT
    DATE_TRUNC(snapshot_date, MONTH) AS month_date,
    FORMAT_DATE('%Y-%m', snapshot_date) AS month,
    segment,
    build_type,
    source,
    ppsm
  FROM `metr_by.v_daily_latest`
  WHERE status = 'active'
    AND area_total >= 12
    AND ppsm BETWEEN 500 AND 8000
    AND snapshot_date >= DATE_SUB(DATE_TRUNC(CURRENT_DATE(), MONTH), INTERVAL 36 MONTH)
),
expanded AS (
  SELECT
    month_date,
    month,
    segment,
    bt AS build_type,
    'all' AS source,
    ppsm
  FROM valid_rows,
    UNNEST(['all', build_type]) AS bt
),
monthly_agg AS (
  SELECT
    month_date,
    month,
    segment,
    build_type,
    source,
    CAST(APPROX_QUANTILES(ppsm, 100)[OFFSET(50)] AS INT64) AS median_ppsm,
    CAST(APPROX_QUANTILES(ppsm, 100)[OFFSET(25)] AS INT64) AS p25_ppsm,
    CAST(APPROX_QUANTILES(ppsm, 100)[OFFSET(75)] AS INT64) AS p75_ppsm,
    COUNT(*) AS listing_count
  FROM expanded
  GROUP BY month_date, month, segment, build_type, source
)
SELECT
  cur.month,
  cur.segment,
  cur.build_type,
  cur.source,
  cur.median_ppsm,
  cur.p25_ppsm,
  cur.p75_ppsm,
  ROUND(SAFE_DIVIDE(cur.median_ppsm - prev_m.median_ppsm, prev_m.median_ppsm) * 100.0, 2) AS mom_pct,
  ROUND(SAFE_DIVIDE(cur.median_ppsm - prev_y.median_ppsm, prev_y.median_ppsm) * 100.0, 2) AS yoy_pct,
  cur.listing_count
FROM monthly_agg cur
LEFT JOIN monthly_agg prev_m
  ON cur.segment = prev_m.segment
  AND cur.build_type = prev_m.build_type
  AND cur.source = prev_m.source
  AND prev_m.month_date = DATE_SUB(cur.month_date, INTERVAL 1 MONTH)
LEFT JOIN monthly_agg prev_y
  ON cur.segment = prev_y.segment
  AND cur.build_type = prev_y.build_type
  AND cur.source = prev_y.source
  AND prev_y.month_date = DATE_SUB(cur.month_date, INTERVAL 12 MONTH)
ORDER BY cur.month ASC, cur.segment, cur.build_type, cur.source;

-- 3b. Daily Supply Pulse: day-over-day active inventory, net +new / -closed, and median $/m²
CREATE OR REPLACE VIEW `metr_by.v_rpt_daily_supply_pulse` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
window_rows AS (
  SELECT
    d.snapshot_date,
    d.ad_id,
    d.segment,
    d.build_type,
    d.source,
    d.area_total,
    d.ppsm,
    d.status,
    l.first_seen_date,
    l.closed_date
  FROM `metr_by.v_daily_latest` d
  JOIN `metr_by.v_ad_lifecycle` l USING (ad_id)
  CROSS JOIN max_dt m
  WHERE d.snapshot_date > DATE_SUB(m.max_snapshot_date, INTERVAL 30 DAY)
),
active_expanded AS (
  SELECT
    snapshot_date,
    segment,
    'all' AS build_type,
    src AS source,
    IF(status = 'active', 1, 0) AS is_active,
    IF(snapshot_date = first_seen_date, 1, 0) AS is_new,
    IF(status = 'active' AND area_total >= 12 AND ppsm BETWEEN 500 AND 8000, ppsm, NULL) AS valid_ppsm
  FROM window_rows,
    UNNEST(['all', source]) AS src
),
active_agg AS (
  SELECT
    snapshot_date,
    segment,
    build_type,
    source,
    SUM(is_active) AS active_count,
    SUM(is_new) AS new_count,
    CAST(APPROX_QUANTILES(valid_ppsm, 100)[SAFE_OFFSET(50)] AS INT64) AS median_ppsm
  FROM active_expanded
  GROUP BY snapshot_date, segment, build_type, source
),
closed_agg AS (
  SELECT
    l.closed_date AS snapshot_date,
    l.segment,
    'all' AS build_type,
    src AS source,
    COUNT(*) AS closed_count
  FROM `metr_by.v_ad_lifecycle` l
  CROSS JOIN max_dt m,
    UNNEST(['all', l.source]) AS src
  WHERE l.is_closed
    AND l.closed_date IS NOT NULL
    AND l.closed_date > DATE_SUB(m.max_snapshot_date, INTERVAL 30 DAY)
    AND l.closed_date <= m.max_snapshot_date
  GROUP BY snapshot_date, segment, build_type, source
)
SELECT
  FORMAT_DATE('%Y-%m-%d', a.snapshot_date) AS snapshot_date,
  a.segment,
  a.build_type,
  a.source,
  a.active_count,
  a.new_count,
  COALESCE(c.closed_count, 0) AS closed_count,
  a.new_count - COALESCE(c.closed_count, 0) AS net_change,
  a.median_ppsm
FROM active_agg a
LEFT JOIN closed_agg c
  USING (snapshot_date, segment, build_type, source)
ORDER BY a.snapshot_date ASC, a.segment, a.build_type, a.source;

-- 3c. Daily Price-Cut Velocity: daily cuts vs. 7-day rolling avg, median cut ($ and %), drops vs. raises
CREATE OR REPLACE VIEW `metr_by.v_rpt_daily_price_cut_velocity` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
price_diffs AS (
  SELECT
    snapshot_date,
    ad_id,
    segment,
    build_type,
    source,
    area_total,
    price_usd,
    LAG(price_usd) OVER (PARTITION BY ad_id ORDER BY snapshot_date) AS prev_price_usd
  FROM `metr_by.v_daily_latest`
  WHERE price_usd IS NOT NULL AND price_usd > 0
),
meaningful_events AS (
  SELECT
    snapshot_date,
    segment,
    build_type,
    source,
    price_usd - prev_price_usd AS delta_usd,
    ROUND(SAFE_DIVIDE(price_usd - prev_price_usd, prev_price_usd) * 100.0, 2) AS delta_pct
  FROM price_diffs
  CROSS JOIN max_dt m
  WHERE prev_price_usd IS NOT NULL
    AND prev_price_usd > 0
    AND snapshot_date > DATE_SUB(m.max_snapshot_date, INTERVAL 45 DAY)
    AND ABS(price_usd - prev_price_usd) >= 250
    AND ABS(SAFE_DIVIDE(price_usd - prev_price_usd, prev_price_usd) * 100.0) >= 1.0
    AND ABS(SAFE_DIVIDE(price_usd - prev_price_usd, prev_price_usd) * 100.0) <= 35.0
    AND (area_total IS NULL OR area_total <= 0 OR SAFE_DIVIDE(prev_price_usd, area_total) <= 10000)
),
calendar_slices AS (
  SELECT DISTINCT
    d.snapshot_date,
    d.segment,
    'all' AS build_type,
    src AS source
  FROM `metr_by.v_daily_latest` d
  CROSS JOIN max_dt m,
    UNNEST(['all', d.source]) AS src
  WHERE d.snapshot_date > DATE_SUB(m.max_snapshot_date, INTERVAL 45 DAY)
),
daily_events AS (
  SELECT
    snapshot_date,
    segment,
    'all' AS build_type,
    src AS source,
    COUNTIF(delta_usd < 0) AS drops_count,
    COUNTIF(delta_usd > 0) AS raises_count,
    CAST(APPROX_QUANTILES(IF(delta_usd < 0, delta_usd, NULL), 100)[SAFE_OFFSET(50)] AS INT64) AS median_cut_usd,
    ROUND(APPROX_QUANTILES(IF(delta_usd < 0, delta_pct, NULL), 100)[SAFE_OFFSET(50)], 2) AS median_cut_pct
  FROM meaningful_events,
    UNNEST(['all', source]) AS src
  GROUP BY snapshot_date, segment, build_type, source
),
with_rolling AS (
  SELECT
    c.snapshot_date,
    c.segment,
    c.build_type,
    c.source,
    COALESCE(e.drops_count, 0) AS cuts_count,
    ROUND(
      AVG(COALESCE(e.drops_count, 0)) OVER (
        PARTITION BY c.segment, c.build_type, c.source
        ORDER BY UNIX_DATE(c.snapshot_date)
        RANGE BETWEEN 6 PRECEDING AND CURRENT ROW
      ),
      2
    ) AS rolling_7d_avg_cuts,
    e.median_cut_usd,
    e.median_cut_pct,
    COALESCE(e.drops_count, 0) AS drops_count,
    COALESCE(e.raises_count, 0) AS raises_count
  FROM calendar_slices c
  LEFT JOIN daily_events e
    USING (snapshot_date, segment, build_type, source)
)
SELECT
  FORMAT_DATE('%Y-%m-%d', w.snapshot_date) AS snapshot_date,
  w.segment,
  w.build_type,
  w.source,
  w.cuts_count,
  w.rolling_7d_avg_cuts,
  w.median_cut_usd,
  w.median_cut_pct,
  w.drops_count,
  w.raises_count
FROM with_rolling w
CROSS JOIN max_dt m
WHERE w.snapshot_date > DATE_SUB(m.max_snapshot_date, INTERVAL 30 DAY)
ORDER BY w.snapshot_date ASC, w.segment, w.build_type, w.source;

-- Companion view for biggest single-day price drops across the last 30 days (top 15 per date & segment)
CREATE OR REPLACE VIEW `metr_by.v_rpt_biggest_daily_drops` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
price_diffs AS (
  SELECT
    snapshot_date,
    ad_id,
    source,
    segment,
    is_new_build,
    rooms,
    area_total,
    address,
    district,
    ppsm,
    price_usd AS new_price_usd,
    LAG(price_usd) OVER (PARTITION BY ad_id ORDER BY snapshot_date) AS prev_price_usd
  FROM `metr_by.v_daily_latest`
  WHERE price_usd IS NOT NULL AND price_usd > 0
)
SELECT
  FORMAT_DATE('%Y-%m-%d', p.snapshot_date) AS snapshot_date,
  p.ad_id,
  p.source,
  p.segment,
  p.is_new_build,
  p.rooms,
  p.area_total,
  p.address,
  p.district,
  p.prev_price_usd,
  p.new_price_usd,
  p.new_price_usd - p.prev_price_usd AS cut_usd,
  ROUND(SAFE_DIVIDE(p.new_price_usd - p.prev_price_usd, p.prev_price_usd) * 100.0, 2) AS cut_pct,
  IF(p.area_total >= 12 AND p.ppsm BETWEEN 500 AND 8000, p.ppsm, NULL) AS ppsm
FROM price_diffs p
CROSS JOIN max_dt m
WHERE p.snapshot_date > DATE_SUB(m.max_snapshot_date, INTERVAL 30 DAY)
  AND p.prev_price_usd IS NOT NULL
  AND p.prev_price_usd > 0
  AND p.new_price_usd < p.prev_price_usd
  AND ABS(p.new_price_usd - p.prev_price_usd) >= 250
  AND ABS(SAFE_DIVIDE(p.new_price_usd - p.prev_price_usd, p.prev_price_usd) * 100.0) >= 1.0
  AND ABS(SAFE_DIVIDE(p.new_price_usd - p.prev_price_usd, p.prev_price_usd) * 100.0) <= 35.0
  AND (p.area_total IS NULL OR p.area_total <= 0 OR SAFE_DIVIDE(p.prev_price_usd, p.area_total) <= 10000)
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY p.snapshot_date, p.segment
  ORDER BY (p.new_price_usd - p.prev_price_usd) ASC
) <= 15
ORDER BY p.snapshot_date DESC, cut_usd ASC;

-- 3d. Weekly Absorption: 7-day absorption rate (closed_7d / active_start_7d) by rooms, build_type, and district
CREATE OR REPLACE VIEW `metr_by.v_rpt_weekly_absorption` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
-- Pick each source's snapshot date closest to (max_snapshot_date - 7d), excluding max_snapshot_date,
-- so missing collection days or newly-added portals never produce an empty report.
source_baseline AS (
  SELECT
    d.source,
    d.snapshot_date AS baseline_date
  FROM (SELECT DISTINCT source, snapshot_date FROM `metr_by.v_daily_latest`) d
  CROSS JOIN max_dt m
  WHERE d.snapshot_date < m.max_snapshot_date
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY d.source
    ORDER BY ABS(DATE_DIFF(d.snapshot_date, DATE_SUB(m.max_snapshot_date, INTERVAL 7 DAY), DAY)) ASC,
             d.snapshot_date DESC
  ) = 1
),
start_active AS (
  SELECT
    d.ad_id,
    d.segment,
    d.build_type,
    d.source,
    CASE
      WHEN d.rooms <= 1 THEN '1к'
      WHEN d.rooms = 2 THEN '2к'
      WHEN d.rooms = 3 THEN '3к'
      ELSE '4+'
    END AS rooms_bucket,
    COALESCE(NULLIF(TRIM(d.district), ''), 'Не указан') AS district_label,
    (
      l.is_closed
      AND l.closed_date IS NOT NULL
      AND l.closed_date > sb.baseline_date
      AND l.closed_date <= m.max_snapshot_date
    ) AS closed_in_7d
  FROM `metr_by.v_daily_latest` d
  JOIN source_baseline sb
    ON d.source = sb.source AND d.snapshot_date = sb.baseline_date
  JOIN `metr_by.v_ad_lifecycle` l USING (ad_id)
  CROSS JOIN max_dt m
  WHERE d.status = 'active'
),
unpivoted AS (
  SELECT segment, 'all' AS build_type, src AS source, 'rooms' AS dimension_type, rooms_bucket AS dimension_key, closed_in_7d
  FROM start_active,
    UNNEST(['all', source]) AS src
  UNION ALL
  SELECT segment, 'all' AS build_type, src AS source, 'build_type' AS dimension_type, build_type AS dimension_key, closed_in_7d
  FROM start_active,
    UNNEST(['all', source]) AS src
  UNION ALL
  SELECT segment, 'all' AS build_type, src AS source, 'district' AS dimension_type, district_label AS dimension_key, closed_in_7d
  FROM start_active,
    UNNEST(['all', source]) AS src
)
SELECT
  segment,
  build_type,
  source,
  dimension_type,
  dimension_key,
  COUNT(*) AS active_start_7d,
  COUNTIF(closed_in_7d) AS closed_7d,
  ROUND(SAFE_DIVIDE(COUNTIF(closed_in_7d) * 100.0, COUNT(*)), 2) AS absorption_rate_pct
FROM unpivoted
GROUP BY segment, build_type, source, dimension_type, dimension_key
ORDER BY segment, build_type, source, dimension_type, absorption_rate_pct DESC;

-- 3e. CDOM & Discount Curve: closed-this-week vs. still-active across age cohorts (0-14d, 15-30d, 31-60d, 60+d)
CREATE OR REPLACE VIEW `metr_by.v_rpt_cdom_discount_curve` AS
WITH max_dt AS (
  SELECT MAX(snapshot_date) AS max_snapshot_date
  FROM `metr_by.v_daily_latest`
),
classified AS (
  SELECT
    l.segment,
    l.build_type,
    l.source,
    CASE
      WHEN l.cdom_days <= 14 THEN '0-14d'
      WHEN l.cdom_days <= 30 THEN '15-30d'
      WHEN l.cdom_days <= 60 THEN '31-60d'
      ELSE '60+d'
    END AS cohort,
    CASE
      WHEN NOT l.is_closed THEN 'active'
      WHEN l.closed_date > DATE_SUB(m.max_snapshot_date, INTERVAL 7 DAY)
        AND l.closed_date <= m.max_snapshot_date THEN 'closed_7d'
      ELSE NULL
    END AS bucket,
    l.cdom_days,
    l.cumulative_discount_usd,
    l.cumulative_discount_pct
  FROM `metr_by.v_ad_lifecycle` l
  CROSS JOIN max_dt m
)
SELECT
  segment,
  bt AS build_type,
  'all' AS source,
  cohort,
  bucket,
  COUNT(*) AS listing_count,
  CAST(APPROX_QUANTILES(cdom_days, 100)[SAFE_OFFSET(50)] AS INT64) AS median_cdom_days,
  CAST(APPROX_QUANTILES(cumulative_discount_usd, 100)[SAFE_OFFSET(50)] AS INT64) AS median_discount_usd,
  ROUND(APPROX_QUANTILES(cumulative_discount_pct, 100)[SAFE_OFFSET(50)], 2) AS median_discount_pct
FROM classified,
  UNNEST(['all', build_type]) AS bt
WHERE bucket IS NOT NULL
GROUP BY segment, build_type, source, cohort, bucket
ORDER BY segment, build_type, source, cohort, bucket;
