# Phase 1 Data Model: Business Apartments Classification, Filtering & Separate Analytics

**Feature**: `003-business-apartments-filter`
**Date**: 2026-12-11

## 1. Shared Domain Types (`packages/shared`)

### `BusinessApartmentClassification`
Output of pure classifier `classifyBusinessApartment(input)`:
- `is_business_apartment: boolean`
- `reason: BusinessApartmentMatchReason | null`
  - `"verified_address"` — exact normalized street address in one of the 5 verified Minsk World quarters
  - `"verified_quarter_address"` — quarter or building-pin substring in `address` (e.g. `квартал австралия и океания`, `здание лира`)
  - `"verified_house_or_lot"` — verified building name, quarter name, or lot number (`11.1–11.6`, `16.38–16.39`, `24.2.1–24.2.5`, `21.1`, `4.1–4.4`) in `subject` / `body_short`
  - `"explicit_text_marker"` — explicit business-apartment / non-residential phrase in `subject` / `body_short`

### `NormalizedListing` (`packages/shared/src/types.ts`)
- Add field: `readonly is_business_apartment: boolean;`
- Populated inside `parseKufarAd()` from `classifyBusinessApartment({ address, apartment_complex, subject, body_short })`.

### `IngestListingDelta` (`packages/shared/src/ingest.schema.ts`)
- Add field: `is_business_apartment: z.boolean().default(false)` (backward-compatible default for older payloads/tests).

### `SnapshotRow` & `ColumnarSnapshot` (`packages/shared/src/snapshot.ts`)
- `SnapshotRow`: add `readonly is_business_apartment: boolean;`
- `ColumnarSnapshot["columns"]`: add optional `readonly is_business_apartment?: (0 | 1)[];`
- `encodeColumnarSnapshot`: writes `r.is_business_apartment ? 1 : 0`
- `decodeColumnarSnapshot`: reads `c.is_business_apartment?.[i] === 1` (defaults to `false` for legacy v4 snapshots)

### `SegmentStats` & `DailyStatsSnapshot` (`packages/shared/src/snapshot.ts` or `types.ts`)
```ts
export interface SegmentDailyStats {
  readonly active_count: number;
  readonly median_ppsm: number | null;
  readonly median_gross_yield_pct: number | null;
  readonly median_cdom_days: number | null;
  readonly hot_deals_score_80plus: number;
}

export interface DailyStatsSnapshot {
  readonly generated_at: string;
  // Backward-compatible top-level fields (reflect regular residential flats)
  readonly active_count: number;
  readonly total_active_count: number;
  readonly median_ppsm: number | null;
  readonly median_gross_yield_pct: number | null;
  readonly median_cdom_days: number | null;
  readonly hot_deals_score_80plus: number;
  // Explicit segmented stats
  readonly flats: SegmentDailyStats;
  readonly business_apartments: SegmentDailyStats;
}
```

## 2. Operational Database Schema (`worker/migrations/0002_business_apartments.sql`)

```sql
ALTER TABLE listings
  ADD COLUMN is_business_apartment INTEGER NOT NULL DEFAULT 0
  CHECK (is_business_apartment IN (0, 1));
```

- **Secondary index count on `listings`**: unchanged at **3** (strictly ≤ 3).
- **`worker/src/db/ingest.ts`**: include `is_business_apartment` in both the `INSERT INTO listings (...)` projection (`CASE WHEN json_extract(value, '$.is_business_apartment') THEN 1 ELSE 0 END`) and the `ON CONFLICT(ad_id) DO UPDATE SET` clause.

## 3. Warehouse Archive Schema (`collector/src/sinks/warehouse.ts`)

- `DailySnapshotArchiveRow`: add `readonly is_business_apartment: boolean;`
- BigQuery / local `.ndjson.gz` batch load remains schema-compatible (additive boolean column).

## 4. Web Filter & UI State (`web/src/state/filters.ts`)

- New type: `export type PropertyTypeFilter = "flats" | "business_apartments" | "all";`
- `FilterState`: add `readonly propertyType: PropertyTypeFilter;`
- `DEFAULT_FILTERS`: `propertyType: "flats"`
- Filtering rules in `filterRows`:
  - `"flats"` → exclude rows where `row.is_business_apartment === true`
  - `"business_apartments"` → include only rows where `row.is_business_apartment === true`
  - `"all"` → include both
- Active filter tags in `getActiveFilterTags`:
  - `"flats"` (default) → no tag
  - `"business_apartments"` → tag `"Бизнес-апартаменты"` (clearing restores `"flats"`)
  - `"all"` → tag `"Квартиры + апартаменты"` (clearing restores `"flats"`)
- `ListingDetailRecord["listing"]` (`web/src/api/client.ts`): add optional `readonly is_business_apartment?: number;`
