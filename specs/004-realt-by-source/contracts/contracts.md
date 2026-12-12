# Phase 1 Interface Contracts: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Feature**: `004-realt-by-source`
**Date**: 2026-12-12

## 1. Shared Realt.by Parser & Image URL Helper (`@metr-by/shared`)

```ts
export function extractRealtBootstrapFromHtml(
  html: string,
  fetchedAt?: string,
): RealtBootstrapLookups;

export function parseRealtAd(
  rawObject: unknown,
  lookups: RealtBootstrapLookups,
  payloadHash: string,
): ParseAdResult;

/**
 * Resolves thumbnail URLs across portals:
 * - Full https:// URLs (Realt.by CDN) pass through unchanged
 * - Relative paths (Kufar) prefix https://rms.kufar.by/v1/list_thumbs_2x/
 */
export function kufarThumbUrl(imagePath: string): string;
```

### Normalization Rules (`parseRealtAd`)
- **ID & Link**: `ad_id = "realt:" + String(obj.code)`, `ad_link = "https://realt.by/sale-flats/object/" + String(obj.code) + "/"`
- **Price & Currency**:
  - `price <= 0` or `null` → `price_usd = null`
  - `priceCurrency === 840` → `price_usd = asUsdDollars(price)`
  - `priceCurrency === 933` (BYN) → `price_byn = Math.round(price)`, `price_usd = asUsdDollars(price * lookups.fx_to_usd["933"])`
  - `priceCurrency === 978` (EUR) / `643` (RUB) → `price_usd = asUsdDollars(price * lookups.fx_to_usd[code])`
- **Rooms & Area**: `rooms` clamped `1..5` (missing/invalid → `{ ok: false }`); `areaTotal` in `(0, 1000]` (missing/invalid → `{ ok: false }`).
- **Coordinates & Metro**: `location = [lon, lat]` parsed with `parseKufarCoordinates`; `nearestMetro(geo)` provides `metro_station` and `metro_walk_min` (falling back to `metroStationName` / `metroTime` if present).
- **Enums**: `wallsMaterial` / `wallMaterial` → `house_type`, `repairState` → `flat_repair`, `balconyType` → `balcony`, `toilet` → `bathroom` via `lookups.enums` (unknown ID → `null`).
- **New-Build Detection**: `buildingYear >= currentYear` or `availableYear >= currentYear` or `houseType` / `objectType` indicating новостройка.
- **Business Apartment Classification**: calls shared `isBusinessApartment({ address, apartment_complex, subject, body_short })` after normalizing Realt.by address punctuation (`"Минск Игоря Лученка ул. 22"`).

## 2. Realt.by External HTTP Contracts (`collector/src/realt/client.ts`)

### Bootstrap GET
- `GET https://realt.by/sale/flats/`
- Headers: browser `User-Agent`, `Accept-Encoding: gzip`, `Accept-Language: ru-BY,ru;q=0.9`
- Parses `<script id="__NEXT_DATA__">` via `extractRealtBootstrapFromHtml`.

### Paginated GraphQL Search
- `POST https://realt.by/bff/graphql`
- Headers: `Content-Type: application/json`, browser `User-Agent`, `Origin: https://realt.by`, `Referer: https://realt.by/sale/flats/`, `Accept-Encoding: gzip`
- Throttle: ~1 req/sec with jitter (`900–1300 ms`), retry on transient `429`/`5xx`, stop cleanly on `403`/WAF without bypassing.
- Variables:
  ```json
  {
    "data": {
      "where": {
        "category": 5,
        "addressV2": [{ "townUuid": "4cb07174-7b00-11eb-8943-0cc47adabd66" }]
      },
      "pagination": { "page": 1, "pageSize": 100 }
    }
  }
  ```

## 3. Worker Internal & Public API Contracts

- **`GET /internal/state`**: each entry in `listings[]` includes `source: "kufar" | "realt"`.
- **`POST /internal/ingest`**:
  - `listings[]` accepts `source?: "kufar" | "realt"` (default `"kufar"`).
  - `reconcile_source?: "kufar" | "realt" | "all"` (default `"kufar"`) scopes `consecutive_misses` updates strictly to matching source rows.
- **`GET /api/snapshot/:key`**: returns `ColumnarSnapshot` v6 with optional `columns.source: ("kufar" | "realt")[]`.
- **`GET /api/listing/:id`**: returns `listing.source` and `cluster_siblings[].source` (supports URL-encoded `realt%3A4245708`).

## 4. Web UI Contracts
- **`ListingDrawer`**:
  - Header shows `Realt.by #4245708` for `source === "realt"` and `Kufar #1094812011` for `source === "kufar"`.
  - Primary external button shows `Открыть на Realt.by` vs `Открыть на Kufar` linking to `listing.ad_link`.
  - Cluster siblings list displays portal label (`Kufar` / `Realt.by`) alongside price and link.
- **`SearchBar` / `search.ts`**: pasting `https://realt.by/sale-flats/object/4245708/` or `realt:4245708` opens the listing directly.
