# Phase 0 Research: Business Apartments Classification, Filtering & Separate Analytics

**Feature**: `003-business-apartments-filter`
**Date**: 2026-12-11

## Decisions & Rationale

### 1. Classification Signal Strategy (No Kufar API Field Exists)
- **Decision**: Implement a deterministic two-tier classifier `classifyBusinessApartment(input)` in `packages/shared/src/business-apartments.ts` combining (a) an authoritative 5-quarter Minsk World registry (verified street addresses, quarter/building address strings, building names, and lot numbers) and (b) explicit text markers in `subject` + `body_short`, with strict false-positive guards.
- **Rationale**: Inspection of 10,572 raw Kufar payloads in `data/warehouse/2026-12-11/flats_raw_changelog.ndjson.gz` confirmed that Kufar has **no** `ad_parameters` key distinguishing business apartments from regular flats (all arrive under `category: "Квартиры"`). Text-only matching catches only ~1,447 active ads because agency/developer listings in Minsk World frequently cite only the building or street (e.g., *«Дом Медитерранеан РАССРОЧКА»* at `Игоря Лученка ул, 22` or *«Дом Континенталь»* at `Брилевская ул, 54`). Combining the 5 verified `birby.by` quarters with explicit text markers classifies **6,035 active business apartments (56.1%)** vs. **4,725 residential flats (43.9%)** with 0% false positives on residential control cases.
- **Alternatives considered**:
  - *Keyword match on `апартамент*`*: Rejected — falsely classifies regular residential flats using promotional titles like *"Дизайнерские апартаменты, м. Петровщина"* or *"Стильные апартаменты в ЖК Чайковский"*.
  - *Automatic building-level statistical propagation (e.g., ≥25% threshold)*: Rejected — falsely flags residential flats in mixed-use buildings such as `Белградская ул, 1`.

### 2. Authoritative 5-Quarter Address Verification (`birby.by` × Local D1)
- **Decision**: Lock the launch registry to the 5 user-verified `birby.by` Minsk World business-apartment quarters and their exact DB-verified addresses:
  1. **Австралия и Океания** (11.1–11.6): `Игоря Лученка ул, 18 / 20 / 22`, `Братская ул, 24`, `Михаила Савицкого ул, 25 / 27`, `квартал Австралия и Океания`, `здание Каспиан/Медитерранеан/Атлантик/Пацифик/Адриатик/Карибиан`.
  2. **Родная страна** (16.38–16.39): `Жореса Алфёрова ул, 22`, `Михаила Савицкого ул, 24`, `квартал Родная страна`.
  3. **Квартал 4** (4.1–4.4, Эверест 4.2): `Николы Теслы ул, 33`, `Леонида Щемелёва ул, 8С`.
  4. **Звёздный** (24.2.1–24.2.5: Лира, Орион, Андромеда, Сириус, Вега): `площадь Старый Аэропорт` (unnumbered, `2`, `2С`), `Игоря Лученка ул, 4` (verified 779/779 new-build lots `24.2.x` in D1), `квартал Звёздный`, `здание Лира/Орион/Андромеда/Сириус/Вега`.
  5. **Западный** (21.1 Континенталь): `Брилевская ул, 54`, `квартал Западный`.
- **Rationale**: Every address above was cross-checked directly against active rows in local D1 to verify 100% alignment with business-apartment lots and zero overlap with unrelated residential buildings.
- **Alternatives considered**: Geocoding polygon boundaries for Minsk World quarters — unnecessary complexity when normalized street/quarter/lot matching is O(1), deterministic, and works even when coordinates are missing or snapped to a generic quarter pin.

### 3. Storage & Cloudflare Free-Tier Index Compliance
- **Decision**: Add `is_business_apartment INTEGER NOT NULL DEFAULT 0 CHECK (is_business_apartment IN (0, 1))` to D1 `listings` via `worker/migrations/0002_business_apartments.sql` with **zero new secondary indexes**.
- **Rationale**: Preserves the mandatory ≤ 3 secondary indexes guardrail on `listings` (`idx_listings_building`, `idx_listings_status_newbuild`, `idx_listings_cluster`). All dashboard filtering runs client-side on edge-cached columnar snapshots, so D1 never needs an index on `is_business_apartment`.
- **Alternatives considered**: Creating separate D1 tables or separate snapshot shards (`r1_new_biz`, etc.) — rejected because it breaks the locked-in 5-shard snapshot layout (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`) and adds unnecessary worker/client complexity. Adding a single `(0 | 1)[]` column to existing columnar snapshots adds only ~20 KB uncompressed across 10k rows.

### 4. Snapshot Schema Versioning & Backward Compatibility
- **Decision**: Add optional `is_business_apartment?: (0 | 1)[]` to `ColumnarSnapshot["columns"]` (defaulting to `false` in `decodeColumnarSnapshot` when absent) and bump `SNAPSHOT_SCHEMA_VERSION` in `web/src/api/client.ts` from `4` to `5`.
- **Rationale**: Guarantees zero crashes against older snapshots during rollout while immediately bypassing the 6-hour `Cache-Control: public, max-age=21600` edge/browser cache once deployed.
- **Alternatives considered**: Requiring the column unconditionally — rejected because it breaks deserialization of any cached v4 snapshot.

### 5. Segmented Peer Scoring & `daily_stats` Contract
- **Decision**:
  - Partition `computePeerMedianPpsm` in `collector/src/index.ts` by `${district ?? "__all__"}:${rooms}:${is_new_build ? 1 : 0}:${is_business_apartment ? 1 : 0}`.
  - Extend `daily_stats` with explicit `flats` and `business_apartments` sub-objects (`active_count`, `median_ppsm`, `median_gross_yield_pct`, `median_cdom_days`, `hot_deals_score_80plus`), and set top-level legacy fields (`active_count`, `median_ppsm`, etc.) to the `flats` segment (plus `total_active_count` for full-market visibility) so existing consumers immediately see unskewed residential metrics without breaking schema compatibility.
- **Rationale**: Prevents \$1,503/m² Minsk World business apartments from distorting \$2,310/m² residential flat peer discounts, deal scores, and headline KPIs.
- **Alternatives considered**: Keeping top-level `daily_stats` blended — rejected because the blended \$1,750/m² median misleads any consumer reading top-level stats.

### 6. Backfill Strategy for Existing Local D1 Database
- **Decision**: Provide an idempotent CLI/script (e.g., `collector/src/scripts/backfill-business-apartments.ts` or local D1 rebuild script invoked inside Docker) that re-classifies all existing `listings` rows using the shared `classifyBusinessApartment` function, recomputes segmented `peer_discount_pct` and `deal_score` for active listings, and rebuilds all 7 `snapshots` rows (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, `price_events_90d`) without needing a live Kufar scrape.
- **Rationale**: Allows immediate local validation and UI verification against the existing 14,421-row database without waiting for or repeating a full Kufar sweep.
- **Alternatives considered**: Pure SQL `UPDATE` in migration — rejected because SQL regex cannot share the exact TypeScript classifier logic in `packages/shared` (violating Constitution Principle II: Single Source of Truth) and cannot rebuild columnar JSON snapshots or recompute `deal_score`.
