# Phase 0 Research: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Feature**: `004-realt-by-source`
**Date**: 2026-12-12

## Decisions & Rationale

### 1. Realt.by Data Access Architecture (Bootstrap + GraphQL)
- **Decision**: Use a two-step polite collection flow:
  1. **Single Bootstrap GET** to `https://realt.by/sale/flats/` to parse `<script id="__NEXT_DATA__">` (`props.pageProps`) for:
     - Category `5` enum lookup maps in `pageProps.shortcuts` (`houseType`, `wallsMaterial`, `repairState`, `balconyType`, `toilet`, `seller`, `owner`, `objectType`).
     - Live FX conversion rates (`BYN`/`933`, `EUR`/`978`, `RUB`/`643` → `USD`/`840`) derived from `pageProps.objects[].priceRates` (taking the median ratio across valid priced objects on page 1, with safe fallback defaults if missing).
  2. **Paginated GraphQL `POST https://realt.by/bff/graphql`** executing `searchObjects($data: GetObjectsByAddressInput!)` with `where: { category: 5, addressV2: [{ townUuid: "4cb07174-7b00-11eb-8943-0cc47adabd66" }] }` and `pagination: { page, pageSize: 100 }` (or up to 200), throttled at ~1 req/sec with jitter and gzip compression.
- **Rationale**: Verified live (`HTTP 200`, 6,249 Minsk active listings, zero auth/CAPTCHA). GraphQL returns strictly requested fields without HTML bloat (~3.3 MB/page) and does not depend on rotating Next.js `buildId`s, while the single bootstrap GET guarantees fresh enum labels and live FX rates on every sweep.
- **Alternatives considered**:
  - *Scraping `/_next/data/<buildId>/sale/flats.json?page=N`*: Rejected as primary paginated transport because `buildId` rotates on every Realt.by deploy and each page payload includes heavy `apolloState` + SEO bloat.
  - *Hardcoding Realt.by integer enums and static FX rates*: Rejected because enum IDs and BYN/EUR/USD rates drift over time.

### 2. Listing ID Namespacing & Source Attribution
- **Decision**: Add `source: "kufar" | "realt"` to `NormalizedListing`, `IngestListingDelta`, `SnapshotRow`, `DailySnapshotArchiveRow`, `RawChangelogArchiveRow`, and D1 `listings` (`source TEXT NOT NULL DEFAULT 'kufar' CHECK (source IN ('kufar', 'realt'))` via `worker/migrations/0003_listing_source.sql` with **0 new secondary indexes**). Namespace Realt.by IDs as `realt:<code>` (e.g., `realt:4245708`) while keeping existing Kufar IDs as bare numeric strings.
- **Rationale**: Prevents any ID collision with Kufar's numeric `ad_id`s, preserves 100% backward compatibility with existing Kufar D1 rows/price history/URLs, and keeps `listings` strictly at ≤ 3 secondary indexes.
- **Alternatives considered**: Composite primary key `(source, ad_id)` — rejected because it requires rebuilding the `listings` table and breaking `ad_id` foreign-key references in `listing_price_history`, `ai_verdicts`, and `clusters`.

### 3. Source-Isolated Retirement (`consecutive_misses`) & Snapshot Preservation
- **Decision**:
  - Add optional `reconcile_source?: "kufar" | "realt" | "all"` to `IngestChunkRequestSchema` (default `"kufar"` for backward compatibility). When reconciling `consecutive_misses` on a complete `full_sharded` `ok` run, filter `UPDATE listings ... WHERE status = 'active' AND (source = ? OR ? = 'all')`.
  - Add `--source=all|kufar|realt` CLI option to `collector/src/config.ts` (defaulting to `all` for `full` mode and `kufar` for `rent` mode).
  - For single-source sweeps (`--source=realt` or `--source=kufar`), only update `snapshots` when `source === "all"` (or merge active listings from the other source via `/internal/state` / D1 rebuild) so a single-source sweep never wipes the other portal's listings from the cached dashboard snapshots.
- **Rationale**: Eliminates the risk of a Realt.by sweep accidentally retiring Kufar listings or erasing Kufar rows from `r1_sec`/`r2`/etc. snapshots.
- **Alternatives considered**: Maintaining separate snapshot shards per portal (`r1_sec_realt`, etc.) — rejected because it doubles D1 snapshot rows and client fetches and breaks the locked-in 5-shard snapshot layout.

### 4. Raw JSON & Bootstrap Metadata Archiving (Zero Data Loss)
- **Decision**:
  - Tag every `RawChangelogArchiveRow` and `DailySnapshotArchiveRow` with `source: "kufar" | "realt"`.
  - Write Realt.by raw GraphQL objects for all new/changed listings into `flats_raw_changelog.ndjson.gz` (and BigQuery `flats_raw_changelog`) alongside Kufar rows.
  - Archive the bootstrapped Realt.by metadata (`realt_metadata.json.gz` locally in `data/warehouse/YYYY-MM-DD/` or staged alongside in GCS) containing `fetched_at`, `shortcuts` (category 5 enum maps), and derived `fx_rates` (`BYN`, `EUR`, `RUB` → `USD`).
  - When `LocalFsSink` writes multiple sources on the same date, use source-aware filenames or append/merge cleanly (e.g., `flats_daily_snapshots_<source>.ndjson.gz` or combined run archive when `--source=all`) so running `--source=kufar` then `--source=realt` on the same day never overwrites the other source's archive!
- **Rationale**: Guarantees 100% raw JSON preservation for both portals while keeping D1 completely free of `raw_payload_json`.

### 5. Cross-Portal Deduplication & Business-Apartment Address Normalization
- **Decision**:
  - Reuse `collector/src/dedup/tier1.ts` (`geo_150m` + exact `rooms`, `floor`, `total_floors`, `|Δarea| ≤ 1.0 m²`, secondary-only) and `tier2.ts` (pHash/dHash image verification supporting both Kufar `rms.kufar.by` paths and full `https://cdn.realt.by/...` URLs) across the combined Kufar + Realt.by listing array.
  - Enhance `normalizeAddress` in `packages/shared/src/business-apartments.ts` to normalize Realt.by's address format (`"Минск Игоря Лученка ул. 22"` → matches `"игоря лученка ул, 22, минск"`) so Realt.by Minsk World business apartments are classified with the same 100% precision as Kufar.
- **Rationale**: Realt.by provides GeoJSON `[lon, lat]` coordinates and full CDN image URLs, so existing Tier-1/Tier-2 dedup works cross-portal with minimal adaptation (`kufarThumbUrl` helper should pass through `https://` URLs unchanged!).
- **Alternatives considered**: Separate dedup pass per portal — rejected because it misses cross-posted flats and prevents cross-portal price comparison.

### 6. Web UI Source Attribution & URL Search
- **Decision**:
  - Pass `source: "kufar" | "realt"` in `SnapshotRow` / `ColumnarSnapshot` (optional `source?: ("kufar" | "realt")[]` column, defaulting to `"kufar"` for legacy v5 snapshots; bump `SNAPSHOT_SCHEMA_VERSION` to `6`).
  - Update `kufarThumbUrl` (or add `listingImageUrl`) in `packages/shared` so full `https://cdn.realt.by/...` URLs render directly while relative Kufar paths keep prefixing `https://rms.kufar.by/v1/list_thumbs_2x/`.
  - Update `ListingDrawer.tsx` to show `Kufar #123` vs `Realt.by #4245708`, action link `Открыть на Kufar` vs `Открыть на Realt.by`, and portal labels on each sibling in `cluster_siblings`.
  - Update `web/src/state/search.ts` so pasting a Realt.by URL (`https://realt.by/sale-flats/object/4245708/`) resolves directly to `realt:4245708`.
- **Rationale**: Seamless multi-portal UX with zero visual clutter and full backward compatibility.
