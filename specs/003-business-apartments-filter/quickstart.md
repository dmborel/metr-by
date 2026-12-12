# Quickstart Validation Guide: Business Apartments Classification, Filtering & Separate Analytics

**Feature**: `003-business-apartments-filter`
**Date**: 2026-12-11

All commands below run inside Docker / Dev Container with the named `node_modules` volume (`-v metr-by-node-modules:/workspaces/metr-by/node_modules`) per `AGENTS.md` and `constitution.md`.

## 1. Prerequisites
- Docker Desktop running locally
- Local D1 SQLite database populated under `worker/.wrangler/state/v3/d1/`

## 2. Apply Local D1 Migration & Backfill Existing Data
1. Apply migration `worker/migrations/0002_business_apartments.sql` to local D1 via Wrangler inside Docker:
   - `wrangler d1 migrations apply metr-by-db --local`
2. Run the idempotent backfill command against local D1 to classify all existing listings, recompute segmented `peer_discount_pct` and `deal_score`, and rebuild all 7 snapshots (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, `price_events_90d`).

## 3. Automated Typecheck & Test Verification
Run inside Docker:
- `npm run typecheck`
- `npm test`

Expected test coverage:
- **`packages/shared`**: unit tests for `classifyBusinessApartment` covering all 5 verified Minsk World quarters, explicit text markers, false-positive residential ads (*"Дизайнерские апартаменты"*, *"ЖК Чайковский"*, `Белградская ул, 1`), and columnar snapshot v5 encode/decode + v4 fallback.
- **`collector`**: snapshot builder tests confirming `daily_stats` separates `flats` and `business_apartments`, and peer-median partitioning insulates residential flat scores from business apartments.
- **`worker`**: ingest & API tests confirming `is_business_apartment` persists through `POST /internal/ingest` and returns in `GET /api/listing/:id` and `GET /api/snapshot/:key`.
- **`web`**: filter & component tests confirming default `"flats"` view excludes business apartments, switching to `"business_apartments"` / `"all"` displays the `Бизнес-апартаменты` badge and updates `MetricStrip`, and reset restores `"flats"`.

## 4. End-to-End Local Verification
1. Verify D1 secondary index count on `listings` remains `<= 3` (`PRAGMA index_list(listings)`).
2. Verify `GET /api/snapshot/daily_stats` returns non-empty `flats` (~4,725 active, median ~\$2,310/m²) and `business_apartments` (~6,035 active, median ~\$1,503/m²), with `flats.active_count + business_apartments.active_count == total_active_count`.
3. Open the local Web UI:
   - Confirm default load shows only residential flats and unskewed residential median `$/m²`.
   - Open Filters → switch **Тип недвижимости** to **Бизнес-апартаменты** → confirm only business apartments appear with the `Бизнес-апартаменты` badge and updated `MetricStrip`.
   - Switch to **Все** → confirm both segments appear and only business apartments carry the badge.
   - Click **Сбросить** → confirm view returns to residential flats only.
