# Data Model: Mobile-First Russian Best Deals Dashboard

**Feature**: `002-mobile-first-web-ui`  
**Date**: 2026-12-11

## 1. Extended `ColumnarSnapshot` / `SnapshotRow` (`packages/shared/src/snapshot.ts`)

Extends the existing 19-field `SnapshotRow` with 5 UI-required columns (24 columns total):

| Field | Type | Nullable | Source | UI Usage |
|---|---|---|---|---|
| `ad_id` | `string` | No | `listings.ad_id` | Row key + detail fetch ID |
| `cluster_id` | `string` | No | `listings.cluster_id` | Cluster identity |
| `price_usd` | `UsdDollars \| null` | Yes | `listings.price_usd` | Row Line 1 price, KPI avg price, price filter |
| `ppsm` | `number \| null` | Yes | `round(price_usd / area_total)` | Row Line 2 $/m², KPI median/avg $/m² |
| `rooms` | `number` (`1..5`) | No | `listings.rooms` | Row Line 1 `1к..4+`, quick room filter |
| `area_total` | `number` | No | `listings.area_total` | Row Line 2 area, area filter |
| `floor` | `number \| null` | Yes | `listings.floor` | Row Line 2 floor, 1st/last floor warning & switches |
| `total_floors` | `number \| null` | Yes | `listings.total_floors` | Row Line 2 `floor/total`, last-floor switch |
| `year_built` | `number \| null` | Yes | `listings.year_built` | Min year filter |
| `is_new_build` | `boolean` (`0 \| 1`) | No | `listings.is_new_build` | Quick market filter (`Втор.` / `Нов.`) |
| `district` | `string \| null` | Yes | `listings.district` | District filter selector |
| `microdistrict` | `string \| null` | Yes | `listings.microdistrict` *(NEW)* | Row Line 2 microdistrict label |
| `address` | `string \| null` | Yes | `listings.address` *(NEW)* | Row Line 1 short street/house title |
| `house_type` | `string \| null` | Yes | `listings.house_type` *(NEW)* | Wall material multi-select filter |
| `flat_repair` | `string \| null` | Yes | `listings.flat_repair` *(NEW)* | Renovation multi-select filter |
| `metro_station` | `string \| null` | Yes | `listings.metro_station` | Row Line 2 nearest metro |
| `metro_walk_min` | `number \| null` | Yes | `listings.metro_walk_min` | Row Line 2 walk min, metro filter |
| `cdom_days` | `number` | No | `clusters.first_seen_at` | Row Line 2 CDOM, KPI median CDOM, sort |
| `deal_score` | `number` (`0..100`) | No | `listings.deal_score` | Row Line 2 score, default sort |
| `peer_discount_pct` | `number \| null` | Yes | `listings.peer_discount_pct` | Row Line 1 discount %, min discount filter, KPI ≥10% |
| `total_drop_usd` | `number` (`<= 0`) | No | `min(0, price_usd - first_price_usd)` *(NEW)* | Row Line 2 drop `$`, KPI drops count/avg, "Только со снижением" switch, sort |
| `gross_yield_pct` | `number \| null` | Yes | `listings.gross_yield_pct` | Retained in snapshot for downstream analytics/MCP |
| `cover_image_path` | `string \| null` | Yes | `listings.cover_image_path` | Retained for fallback preview |
| `ai_verdict` | `string \| null` | Yes | `ai_verdicts.verdict` | Retained for optional indicator |

*Backward compatibility:* `decodeColumnarSnapshot` MUST default newly added optional columns (`address`, `microdistrict`, `house_type`, `flat_repair` → `null`; `total_drop_usd` → `0`) if reading an older snapshot JSON before the next collector run refreshes D1.

---

## 2. Client-Side `FilterState` (`web/src/state/filters.ts`)

| Field | Type | Default | Constraints |
|---|---|---|---|
| `rooms` | `"all" \| "1" \| "2" \| "3" \| "4"` | `"all"` | `"4"` matches `rooms >= 4` |
| `cond` | `"all" \| "sec" \| "new"` | `"all"` | Filters `is_new_build` |
| `district` | `string` | `"all"` | Exact match against `row.district` |
| `minPrice` | `number \| null` | `null` | `>= 0`; filters `price_usd >= minPrice` |
| `maxPrice` | `number \| null` | `null` | `>= 0`; filters `price_usd <= maxPrice` |
| `minArea` | `number \| null` | `null` | `> 0`; filters `area_total >= minArea` |
| `maxArea` | `number \| null` | `null` | `> 0`; filters `area_total <= maxArea` |
| `minYear` | `number \| null` | `null` | `1850..2035`; filters `year_built >= minYear` |
| `maxMetro` | `number` | `99` | `5 \| 10 \| 15 \| 99`; `metro_walk_min <= maxMetro` |
| `minDiscount` | `number` | `0` | `0 \| 5 \| 10 \| 12`; `(peer_discount_pct ?? -999) >= minDiscount` |
| `houseTypes` | `ReadonlySet<string>` | empty | Multi-select: `Каркасно-блочный`, `Кирпичный`, `Панельный` |
| `repairs` | `ReadonlySet<string>` | empty | Multi-select: `Без отделки`, `Требует ремонта`, `Хороший`, `Евроремонт`, `Дизайнерский` |
| `onlyDrops` | `boolean` | `false` | Requires `total_drop_usd < 0` |
| `notFirst` | `boolean` | `false` | Excludes `floor !== null && floor <= 1` |
| `notLast` | `boolean` | `false` | Excludes `floor !== null && total_floors !== null && floor >= total_floors` |
| `sort` | `"score" \| "discount" \| "drop" \| "price" \| "dom"` | `"score"` | Deterministic tie-break by `ad_id` |

---

## 3. On-Demand `ListingDetailResponse` (`GET /api/listing/:id`)

Already served by `worker/src/routes/api.ts`:
- `listing`: full D1 `listings` row (including `image_paths_json`, `area_snb`, `area_living`, `house_type`, `flat_repair`, `apartment_complex`, `ad_link`, `seller_name`, `trademark`).
- `price_history`: array of `{ observed_at, prev_price_usd, new_price_usd, delta_usd, delta_pct, is_alert_worthy }`.
- `cluster_siblings`: array of `{ ad_id, ad_link, price_usd, status, company_ad, first_seen_at, last_seen_at }`.
- `ai_verdict`: nullable `{ verdict, summary, pros_json, cons_json, red_flags_json, renovation_tier, analyzed_at }`.
