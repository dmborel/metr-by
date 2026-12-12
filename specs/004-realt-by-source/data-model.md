# Phase 1 Data Model: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Feature**: `004-realt-by-source`
**Date**: 2026-12-12

## 1. Shared Domain Types (`packages/shared`)

### `ListingSource`
- `export type ListingSource = "kufar" | "realt";`

### `RealtBootstrapLookups` (`packages/shared/src/realt.schema.ts`)
Extracted from `https://realt.by/sale/flats/` `<script id="__NEXT_DATA__">`:
- `fetched_at: string` (ISO-8601)
- `fx_to_usd: Readonly<Record<string, number>>` — multiplier from numeric ISO-4217 currency code (`"840": 1`, `"933": <usd_per_byn>`, `"978": <usd_per_eur>`, `"643": <usd_per_rub>`) to USD
- `enums`:
  - `houseType: Readonly<Record<number, string>>`
  - `wallsMaterial: Readonly<Record<number, string>>`
  - `repairState: Readonly<Record<number, string>>`
  - `balconyType: Readonly<Record<number, string>>`
  - `toilet: Readonly<Record<number, string>>`
  - `objectType: Readonly<Record<number, string>>`

### `NormalizedListing` (`packages/shared/src/types.ts`)
- Add field: `readonly source: ListingSource;` (defaults to `"kufar"` in `parseKufarAd`, `"realt"` in `parseRealtAd`).
- `ad_id`: `"realt:<code>"` for Realt.by listings; bare numeric string for Kufar listings.
- `ad_link`: `"https://realt.by/sale-flats/object/<code>/"` for Realt.by; `"https://re.kufar.by/vi/<id>"` for Kufar.
- `image_paths` / `cover_image_path`: full `https://cdn.realt.by/...` URLs for Realt.by; relative `rms.kufar.by` paths for Kufar (resolved uniformly via `listingThumbUrl(path)`).

### `IngestListingDelta` & `IngestChunkRequest` (`packages/shared/src/ingest.schema.ts`)
- `ListingStateEntry`: add `source: z.enum(["kufar", "realt"]).default("kufar")`
- `IngestListingDelta`: add `source: z.enum(["kufar", "realt"]).default("kufar")`
- `IngestChunkRequest`: add `reconcile_source: z.enum(["kufar", "realt", "all"]).default("kufar")`

### `SnapshotRow` & `ColumnarSnapshot` (`packages/shared/src/snapshot.ts`)
- `SnapshotRow`: add `readonly source?: ListingSource;`
- `ColumnarSnapshot["columns"]`: add optional `readonly source?: ListingSource[];`
- `encodeColumnarSnapshot`: writes `r.source ?? "kufar"`
- `decodeColumnarSnapshot`: reads `c.source?.[i] ?? "kufar"` (backward-compatible with v5 snapshots)

## 2. Operational Database Schema (`worker/migrations/0003_listing_source.sql`)

```sql
ALTER TABLE listings
  ADD COLUMN source TEXT NOT NULL DEFAULT 'kufar'
  CHECK (source IN ('kufar', 'realt'));
```

- **Secondary index count on `listings`**: unchanged at **3** (strictly ≤ 3).
- **`worker/src/db/ingest.ts`**:
  - Include `source` in `INSERT INTO listings (...)` and `ON CONFLICT(ad_id) DO UPDATE SET`.
  - Scope `consecutive_misses` reconciliation strictly by `reconcile_source`:
    - If `reconcile_source === "all"`: reconcile all active listings.
    - Otherwise (`"kufar"` or `"realt"`): reconcile `WHERE status = 'active' AND source = ?`.
- **`worker/src/routes/internal.ts`**: include `source` in `GET /internal/state` listing projections.
- **`worker/src/routes/api.ts`**: `GET /api/listing/:id` returns `listing.source` automatically via `SELECT *` and includes `source` in `cluster_siblings` projection.

## 3. Warehouse Archive Schema (`collector/src/sinks/warehouse.ts`)

- `DailySnapshotArchiveRow`: add `readonly source: ListingSource;`
- `RawChangelogArchiveRow`: add `readonly source: ListingSource;`
- Optional `realtMetadata?: RealtBootstrapLookups | null` archived per sweep (`realt_metadata.json.gz` locally in `data/warehouse/YYYY-MM-DD/` or staged alongside in GCS) so raw integer enums and prices in `flats_raw_changelog` remain self-describing.
- Source-scoped local filenames when running single-source sweeps (e.g., `realt_daily_snapshots.ndjson.gz` / `realt_raw_changelog.ndjson.gz` or combined `flats_*.ndjson.gz` when `--source=all`) so separate Kufar and Realt.by runs on the same day never overwrite each other.

## 4. Web Client & Search State (`web/src/`)

- `web/src/api/client.ts`: bump `SNAPSHOT_SCHEMA_VERSION` from `5` to `6`; add `source?: ListingSource` to `ListingDetailRecord["listing"]` and `ListingDetailRecord["cluster_siblings"][number]`.
- `web/src/state/search.ts`: recognize Realt.by URLs (`https://realt.by/sale-flats/object/4245708/` → `realt:4245708`) in addition to Kufar URLs.
