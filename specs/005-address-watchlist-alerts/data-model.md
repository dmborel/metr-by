# Data Model: Address Watchlist & Telegram Alerts

**Feature**: `005-address-watchlist-alerts` | **Date**: 2026-12-12

## D1 Schema Migration (`worker/migrations/0004_watchlist.sql`)

> **Guardrail check**: `listings` is **not modified** and retains strictly **3 secondary indexes** (`idx_listings_building`, `idx_listings_status_newbuild`, `idx_listings_cluster`).

### 1. `address_watchlist`

Stores user-watched Minsk buildings or streets.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `TEXT` | `PRIMARY KEY` | UUID (`crypto.randomUUID()`) |
| `label` | `TEXT` | `NOT NULL` | Display label shown in UI and Telegram (e.g. `"Игоря Лученка ул, 22"`) |
| `street_norm` | `TEXT` | `NOT NULL` | Normalized Minsk street name (lowercase, `ё→е`, street-type stripped) |
| `house_norm` | `TEXT` | nullable | Normalized house/corps (e.g. `"22"`, `"22к1"`, `"8с"`), or `NULL` for whole-street watch |
| `yandex_building_key` | `TEXT` | nullable | Optional Kufar/Yandex building key for exact match |
| `lat` | `REAL` | nullable | Optional latitude (WGS84) for proximity fallback |
| `lon` | `REAL` | nullable | Optional longitude (WGS84) for proximity fallback |
| `radius_m` | `INTEGER` | `NOT NULL DEFAULT 75 CHECK (radius_m BETWEEN 10 AND 500)` | Proximity fallback radius in meters |
| `created_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp; prevents alerting on pre-existing listings |

**Uniqueness**:
- `CREATE UNIQUE INDEX IF NOT EXISTS idx_watchlist_street_house ON address_watchlist(street_norm, COALESCE(house_norm, ''));`
  Ensures the same normalized building (or street-only entry) cannot be inserted twice.

### 2. `watchlist_notifications`

Tracks delivered Telegram notifications for idempotency and auditability.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Surrogate row ID |
| `watch_id` | `TEXT` | `NOT NULL` | References `address_watchlist.id` |
| `ad_id` | `TEXT` | `NOT NULL` | Listing ID (e.g. `"1012345678"` or `"realt:4245708"`) |
| `event_type` | `TEXT` | `NOT NULL CHECK (event_type IN ('new_listing', 'price_change'))` | Triggering event type |
| `price_usd` | `INTEGER` | nullable | Observed price in USD at notification time (normalized via `COALESCE(price_usd, -1)` in uniqueness if null, or stored as integer) |
| `sent_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC delivery timestamp |

**Uniqueness**:
- `CREATE UNIQUE INDEX IF NOT EXISTS idx_watchlist_notif_dedup ON watchlist_notifications(watch_id, ad_id, event_type, COALESCE(price_usd, -1));`
- Cascade cleanup: when a watch is deleted via `DELETE /api/watchlist/:id`, delete its rows from `watchlist_notifications` as well.

## Shared Domain Types (`packages/shared/src/watchlist.ts`)

### `NormalizedMinskAddress`
```ts
export interface NormalizedMinskAddress {
  readonly street_norm: string;
  readonly house_norm: string | null;
}
```

### `WatchlistItem`
```ts
export interface WatchlistItem {
  readonly id: string;
  readonly label: string;
  readonly street_norm: string;
  readonly house_norm: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly radius_m: number;
  readonly created_at: string;
}
```

### `CreateWatchlistRequest` (Zod-validated)
- `label`: non-empty trimmed string (1–200 chars), used to derive `street_norm` / `house_norm` via `normalizeMinskAddress(label)` unless explicitly validated.
- `yandex_building_key`: optional nullable string.
- `lat`: optional nullable finite number (`53.7 <= lat <= 54.1`).
- `lon`: optional nullable finite number (`27.2 <= lon <= 27.9`).
- `radius_m`: optional integer `10..500`, defaults to `75`.

### `WatchlistMatchCandidate`
Minimal listing projection required for `matchesWatchedAddress(listing, watch)`:
```ts
export interface WatchlistMatchCandidate {
  readonly address: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
}
```

## State Transitions

1. **Watch Added** (`POST /api/watchlist`):
   - `label` → `normalizeMinskAddress(label)` → if `street_norm` is empty and no `lat/lon`/`yandex_building_key`, return HTTP `400`.
   - If `(street_norm, COALESCE(house_norm, ''))` already exists, return HTTP `200` with the existing `WatchlistItem` (`created: false`).
   - Otherwise insert new row and return HTTP `201` (`created: true`).
2. **Ingest Event Matched** (`POST /internal/ingest`):
   - `new_listing`: `ad_id` not in `listings` prior to upsert AND `listing.first_seen_at >= watch.created_at`.
   - `price_change`: `event` in `payload.price_events` (any `delta_usd !== 0` already past FX deadband).
   - Dedup check against `watchlist_notifications` → send via Telegram (individual if `<= 5`, digest if `> 5`) → on HTTP 200 insert into `watchlist_notifications`.
3. **Watch Removed** (`DELETE /api/watchlist/:id`):
   - Deletes from `address_watchlist` and `watchlist_notifications` where `watch_id = id`. Returns `200 { deleted: true }` or `404`.
