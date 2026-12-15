# Phase 0 Research: Minsk Market Analytics ("Тренды")

**Feature**: `006-market-analytics-trends`  
**Date**: 2026-12-15

## 1. BigQuery Analytical Views & Statistical Rollups

- **Decision**: Define 2 base views (`v_daily_latest`, `v_ad_lifecycle`) and 5 report views (`v_rpt_price_index_monthly`, `v_rpt_daily_supply_pulse`, `v_rpt_daily_price_cut_velocity`, `v_rpt_weekly_absorption`, `v_rpt_cdom_discount_curve`) in `infra/bigquery/views.sql` targeting dataset `metr_by` in `europe-north1`. Precompute `"all"` rollups directly in BigQuery using `UNNEST` / `GROUPING SETS` rather than averaging medians client-side.
- **Rationale**:
  - Medians (`APPROX_QUANTILES(ppsm, 100)[OFFSET(50)]`) and interquartile ranges (`P25`, `P75`) are non-additive: you cannot accurately combine the median of `kufar` and the median of `realt`, or `secondary` and `new_build`, in the browser. Computing explicit slices (`segment` × `build_type` × `source`, including `'all'` rollups where needed) inside BigQuery guarantees mathematically accurate medians across every global filter combination.
  - `v_daily_latest` uses `QUALIFY ROW_NUMBER() OVER (PARTITION BY snapshot_date, ad_id ORDER BY last_seen_at DESC) = 1`, which cleanly deduplicates multiple collector runs per day without mutating the append-only partitioned table `metr_by.flats_daily_snapshots`.
  - Filtering `ppsm BETWEEN 400 AND 15000` (matching `isValidMarketPpsm` in `packages/shared/src/fx.ts`) inside the price-index and median calculations prevents corrupted outlier ads from distorting market medians.
  - All views scan only `metr_by.flats_daily_snapshots` (partitioned by `snapshot_date`, clustered by `source, district, rooms`), keeping daily query scan volume in the low megabytes — well within BigQuery's 1 TB/month free query tier.
- **Alternatives considered**:
  - *Querying BigQuery live per user request*: Rejected — violates free-tier latency/cost discipline and exposes GCP credentials to edge traffic.
  - *Computing analytics from D1 `listings`*: Rejected — D1 only holds current state + 90-day price events, not full historical daily snapshots needed for monthly `$/м²` index, YoY, and historical supply pulse.
  - *Client-side weighted average of subgroup medians*: Rejected — statistically inaccurate for skewed real-estate price distributions.

## 2. Precomputed Snapshot Storage & Caching (`analytics_v1`)

- **Decision**: Store the precomputed analytics JSON inside the existing D1 `snapshots` table (`key = 'analytics_v1'`) via `POST /internal/analytics` (protected by `INTERNAL_INGEST_TOKEN`) and serve it via `GET /api/analytics` with `Cache-Control: public, max-age=21600`.
- **Rationale**:
  - Zero new D1 tables, zero D1 migrations, and zero new secondary indexes on `listings` — fully compliant with Constitution Principle IV (Cloudflare Free Tier `$0/mo`).
  - Reuses the exact same `snapshots` table (`key`, `body`, `updated_at`) and gzip threshold (`1_000_000` bytes) pattern already proven in `worker/src/db/snapshots.ts` and `worker/src/routes/api.ts`.
  - When `analytics_v1` does not yet exist in D1, `GET /api/analytics` returns HTTP `404` `{ error: "analytics_not_found" }` with `Cache-Control: no-store` so the web UI renders a clean Russian empty state instead of caching an error.
  - Note on `AllSnapshotKey`: Keep `analytics_v1` served via its dedicated `GET /api/analytics` route (not mixed into `GET /api/snapshot/:key` listing shards), while validating its payload with `AnalyticsPayloadSchema` in `packages/shared`.
- **Alternatives considered**:
  - *Adding a new `analytics_snapshots` D1 table*: Rejected — explicitly prohibited by spec (`FR-010`) and unnecessary when `snapshots` already stores keyed JSON blobs.
  - *Cloudflare KV or R2*: Rejected — introduces extra bindings and local-dev emulation overhead for a single `< 150 KB` daily document.

## 3. Payload Compactness & Time-Window Bounds

- **Decision**: Cap the precomputed `AnalyticsPayload` to:
  - `price_index_monthly`: up to 36 most recent months per `(segment, build_type, source)`.
  - `daily_supply_pulse`: trailing 30 days per `(segment, build_type, source)`.
  - `daily_price_cut_velocity`: trailing 30 days per `(segment, build_type, source)` + top 10 `biggest_drops` for the latest available date (with `segment`, `is_new_build`, and `source` fields so the UI can filter them client-side).
  - `weekly_absorption`: latest 7-day window broken down by `rooms` (`1к`–`4+`), `build_type`, and `district` across `(segment, source)`.
  - `cdom_discount_curve`: latest snapshot comparing `closed_7d` vs `active` across 4 age cohorts (`0-14d`, `15-30d`, `31-60d`, `60+d`) per `(segment, build_type, source)`.
- **Rationale**:
  - Keeps total uncompressed JSON around `40–90 KB` (comfortably below the `150 KB` target in `SC-006`), ensuring sub-second download and parse on 3G/4G mobile connections.
  - Every global filter combination (`Квартиры / Бизнес-апарты` × `Все / Втор. / Нов.` × `Все / Kufar / Realt`) resolves instantaneously in memory with zero extra network calls.
- **Alternatives considered**:
  - *Separate API endpoints per report or per filter*: Rejected — multiplies D1 reads and adds mobile round-trip latency when switching tabs or filters.

## 4. Collector Daily Sync & Local-First Execution

- **Decision**: Add an analytics sync runner in `collector/src/analytics/sync.ts` exposed via `--mode=analytics` (and npm script `npm run sync:analytics -w @metr-by/collector`) plus a `WorkerClient.postAnalytics(payload)` method.
- **Rationale**:
  - Keeps scraping (`--mode=inc|full|rent`) decoupled from BigQuery reporting (`--mode=analytics`), so BigQuery sync can run once daily after the full sweep without slowing down incremental scrapes.
  - Supports `--dry-run` (logs payload size and summary without POSTing) and `--local-fixture` (generates/loads a deterministic sample `AnalyticsPayload` when `WAREHOUSE_SINK=local` and no GCP credentials are present) so the entire stack runs end-to-end inside the Dev Container with zero cloud credentials (Constitution Principle III).
- **Alternatives considered**:
  - *Running BigQuery queries at the end of every `--mode=full` sweep*: Rejected — couples scraping success to BigQuery IAM availability; keeping `--mode=analytics` standalone allows independent retries and scheduling (while still allowing a shell chain if desired).

## 5. Mobile-First Russian UI & `@ui-sdk/react` Primitives

- **Decision**:
  - Add a `Список / Тренды` `SegmentedControl` (`@ui-sdk/react/segmented-control`) inside `HeaderBar.tsx`.
  - Lazy-load `AnalyticsView` (`web/src/components/analytics/AnalyticsView.tsx`) so the `Список` initial bundle is unaffected.
  - Use `@ui-sdk/react/segmented-control` for the 3 global filter controls (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`), `@ui-sdk/react/tabs` for the 5 Russian report tabs (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`), and `@ui-sdk/react/progress` for proportional bars in `Ликвидность 7д` and `CDOM и скидки`.
  - Build zero-dependency responsive inline SVG charts (`viewBox="0 0 640 200"`, `width: 100%; height: auto`) with a dedicated tap-to-inspect readout bar directly above each SVG.
- **Rationale**:
  - Strictly complies with `docs/design/ui-guidelines.md`, `.agents/skills/ui-sdk/SKILL.md`, and Constitution v1.1.0 (zero hand-rolled ARIA roles, `[data-slot]` styling, Russian UI copy everywhere, `max-width: 672px`, zero horizontal overflow on `375px` iPhone viewports).
  - Tap-to-inspect readout bars eliminate clipped hover tooltips on iOS Safari and make every chart point keyboard- and touch-selectable.
- **Alternatives considered**:
  - *Chart.js / Recharts / ECharts*: Rejected — explicitly prohibited by constitution and spec (adds >50 KB JS bundle and mobile tooltip clipping).
  - *Custom `<div>` tabs or progress bars*: Rejected — prohibited by `ui-sdk` guidelines when `@ui-sdk/react/tabs` and `@ui-sdk/react/progress` are installed.
