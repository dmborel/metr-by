# Feature Specification: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Feature Branch**: `004-realt-by-source`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Add Realt.by (`https://realt.by/sale/flats/`) as a second Minsk flat-sale data source alongside Kufar: bootstrap enum lookup tables and live FX conversion rates from `__NEXT_DATA__`, fetch Minsk flat-sale listings politely via the Realt.by GraphQL search endpoint, normalize listings into the unified model with business-apartment classification and metro distance, archive 100% of raw Realt.by JSON payloads and sweep metadata in the warehouse (never in operational storage), persist unified listings without breaking Kufar retirement tracking, deduplicate flats across Kufar and Realt.by, and display source attribution and working links in the web interface."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Full Minsk Market Coverage Across Both Kufar and Realt.by (Priority: P1)

A homebuyer or analyst using the platform wants to see Minsk flat-sale listings from **Realt.by** alongside Kufar in a single unified catalog, with prices accurately normalized to USD, human-readable property attributes (house type, wall material, renovation state, balcony), walking time to the nearest Minsk metro station, and business-apartment classification applied consistently across both portals.

**Why this priority**: Many Minsk real estate agencies and private sellers list exclusively on Realt.by or post earlier/cheaper there than on Kufar. Adding Realt.by expands market coverage by ~6,200 active Minsk listings and closes blind spots in market medians and deal discovery.

**Independent Test**: Run a Realt.by collection sweep over Minsk flat sales. Verify that enum lookups and live currency rates are bootstrapped first, all valid Minsk listings are fetched politely, normalized to USD with readable attribute labels and business-apartment flags, and persisted into unified operational storage without disturbing existing Kufar listings or Kufar retirement counters.

**Acceptance Scenarios**:

1. **Given** a live Realt.by Minsk flat-sale catalog, **When** a collection sweep runs, **Then** the collector first retrieves enum lookup tables and live FX rates from the Realt.by listing page payload, then fetches all paginated Minsk flat-sale listings politely (~1 req/sec with jitter) and normalizes every valid listing into the unified listing model.
2. **Given** Realt.by listings priced in BYN, EUR, RUB, or USD with integer-coded attributes (wall material, renovation, balcony, house type), **When** normalization runs, **Then** prices are accurately converted to integer USD using the bootstrapped FX rates and integer attribute codes are mapped to human-readable labels using the bootstrapped lookup tables.
3. **Given** existing active Kufar listings in operational storage, **When** a Realt.by-only sweep completes, **Then** Kufar listings remain untouched and their consecutive-miss counters are never incremented by a Realt.by sweep (and vice versa).

---

### User Story 2 - Complete Raw JSON Archiving & Self-Describing Historical Snapshots (Priority: P1)

A data analyst wants 100% of raw JSON payloads from Realt.by preserved in the historical warehouse archive—alongside the exact enum lookup tables and FX conversion rates active during each sweep—so historical price changes, attribute reclassifications, and future analytics can be reprocessed without re-scraping Realt.by, while keeping operational storage lightweight and free-tier compliant.

**Why this priority**: Retaining raw Realt.by payloads and lookup/FX metadata guarantees zero data loss for downstream research and model retraining while keeping operational storage within strict size and index budgets.

**Independent Test**: Complete a Realt.by sweep and inspect both the historical archive and operational storage. Verify that every new or changed Realt.by listing has its complete raw JSON payload archived with source attribution (`realt`), all active Realt.by listings appear in the daily normalized archive, the sweep's enum lookups and FX rates are archived, and zero raw JSON payloads are stored in operational storage.

**Acceptance Scenarios**:

1. **Given** a completed Realt.by sweep with new or updated listings, **When** archiving runs, **Then** the complete raw listing payload for each new or changed listing is written to the raw changelog archive tagged with source `"realt"`, and every active Realt.by listing is written to the daily normalized snapshot archive.
2. **Given** a Realt.by sweep using bootstrapped enum lookups and FX rates, **When** archiving runs, **Then** the sweep's enum lookup dictionary and derived FX rates are archived alongside the sweep date so historical raw records remain self-describing.
3. **Given** operational storage after ingesting Realt.by listings, **When** inspecting the operational listings table, **Then** zero raw JSON payloads are stored there and total secondary indexes remain within the strict ≤ 3 index budget.

---

### User Story 3 - Cross-Portal Deduplication & Source Attribution in the Web UI (Priority: P2)

A buyer inspecting a flat listed simultaneously on both Kufar and Realt.by sees the listings grouped into a single deduplicated property cluster with unified cumulative days on market (CDOM) and the lowest available asking price highlighted. When opening any listing's detail drawer, the buyer clearly sees which portal the listing came from (Kufar or Realt.by), can click directly to the original portal page, and can compare sibling ads across both portals in the cluster list.

**Why this priority**: Agencies routinely cross-post the exact same apartment on Kufar and Realt.by—often with different asking prices or repost dates. Cross-portal clustering eliminates duplicate clutter, reveals cross-portal price arbitrage, and gives buyers truthful time-on-market tracking.

**Independent Test**: Ingest a matching physical flat present on both Kufar and Realt.by (same building/coordinates, rooms, floor, area). Verify that both listings are assigned to the same cluster with unified earliest-seen CDOM, and that opening either listing in the web UI displays the correct portal badge ("Kufar" or "Realt.by"), a working external link to the listing's portal, and all cross-portal siblings in the cluster section.

**Acceptance Scenarios**:

1. **Given** the same physical apartment listed on both Kufar and Realt.by, **When** deduplication runs, **Then** both listings share a single cluster identifier, unified Cluster CDOM calculated from the earliest observed date across portals, and accurate cluster min/max prices.
2. **Given** a user opens a Realt.by listing in the web UI detail drawer, **When** viewing the header and action button, **Then** the portal is clearly identified as "Realt.by" and the external link opens `https://realt.by/sale-flats/object/<code>/` (while Kufar listings continue showing "Kufar" and opening `https://re.kufar.by/vi/<id>`).
3. **Given** a listing belongs to a multi-portal cluster, **When** the user views the cluster siblings section in the detail drawer, **Then** each sibling clearly displays its source portal ("Kufar" or "Realt.by"), price, and clickable external link.

---

### Edge Cases

- **Missing or changed FX rates on bootstrap**: If the initial Realt.by page payload lacks `priceRates` or returns an unexpected structure, the collector MUST fall back safely to documented fallback FX rates (or skip unconvertible currencies with a warning) without crashing the sweep.
- **Unknown integer enum IDs**: If Realt.by introduces a new integer code for `houseType`, `wallsMaterial`, `repairState`, or `balconyType` not present in the bootstrapped `shortcuts` map, normalization MUST gracefully fall back to `null` instead of failing the listing.
- **Malformed or incomplete individual listings**: If one listing in a GraphQL page has missing rooms, zero/negative area, or invalid coordinates, per-ad lenient parsing MUST skip only that listing and continue processing the rest of the page.
- **Listing ID collisions across portals**: Kufar numeric IDs and Realt.by numeric `code` values could theoretically overlap; namespacing Realt.by IDs (e.g., `realt:<code>`) MUST guarantee globally unique identifiers while preserving existing Kufar IDs unchanged.
- **Partial or failed Realt.by sweep**: If a Realt.by sweep terminates with partial pages or network errors, consecutive-miss retirement MUST NOT increment for Realt.by listings (mirroring the strict full-sweep completion rule used for Kufar).
- **Zero-price / negotiable listings**: Realt.by listings with price `0` or `null` ("Договорная") MUST normalize to `price_usd = null` without failing validation or distorting median `$/m²`.
- **Realt.by business apartments**: Realt.by listings in Minsk World business-apartment quarters (e.g., `Игоря Лученка ул. 22`) MUST be classified consistently by the shared business-apartment classifier (handling minor punctuation differences such as `ул.` vs `ул,`).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Bootstrap Lookups & FX Rates)**: At the start of each Realt.by sweep, the collector MUST fetch the Realt.by Minsk flat-sale page once and extract (a) category `5` enum lookup maps (`houseType`, `wallsMaterial`, `repairState`, `balconyType`, `toilet`, `seller`, `owner`, `objectType`) and (b) live FX conversion rates (`BYN`/`933`, `EUR`/`978`, `RUB`/`643` to `USD`/`840`) from the embedded page payload, with safe fallback behavior if any rate is absent.
- **FR-002 (Polite GraphQL Listing Collection)**: The collector MUST fetch all Minsk flat-sale listings (`category = 5`, Minsk `townUuid = 4cb07174-7b00-11eb-8943-0cc47adabd66`) via paginated GraphQL `searchObjects` requests using browser-like headers, gzip compression, and polite rate limiting (~1 request/sec with jitter), never bypassing WAFs or CAPTCHAs.
- **FR-003 (Per-Listing Lenient Normalization)**: Each raw Realt.by listing MUST be validated and normalized individually into the unified listing model with:
  - Namespaced globally unique ID (`realt:<code>`) and canonical external URL (`https://realt.by/sale-flats/object/<code>/`),
  - Source attribution (`source = "realt"`, while Kufar listings carry `source = "kufar"`),
  - Price converted to integer `UsdDollars` (and original `price_byn` / currency code preserved where available),
  - Integer enum IDs translated to human-readable labels via the bootstrapped lookup tables,
  - GeoJSON `[lon, lat]` coordinates mapped to nearest Minsk metro station and walk minutes,
  - Business-apartment classification via the shared classifier (including address-format normalization for Realt.by addresses like `Минск Игоря Лученка ул. 22`).
- **FR-004 (Complete Raw JSON & Metadata Archiving)**: The collector MUST archive the complete raw Realt.by GraphQL JSON object for every new or changed listing into the raw changelog archive (tagged with `source: "realt"`), write all active Realt.by listings to the daily normalized snapshot archive, and archive the sweep's bootstrapped enum lookups and derived FX rates metadata—while keeping all raw JSON strictly out of operational storage.
- **FR-005 (Source-Isolated Retirement Tracking)**: Operational storage MUST persist Realt.by listings in the existing unified listings table with zero new secondary indexes beyond the strict ≤ 3 limit, and consecutive-miss retirement MUST be scoped per source so a completed Realt.by sweep retires only missing Realt.by listings and a completed Kufar sweep retires only missing Kufar listings.
- **FR-006 (Cross-Source Deduplication)**: Deduplication and clustering MUST operate across the combined active listing set (Kufar + Realt.by) so identical physical flats posted on both portals cluster together with unified Cluster CDOM, min/max prices, and canonical listing selection.
- **FR-007 (Segmented Scoring & Market Stats Continuity)**: Peer median pricing, deal scoring, and `daily_stats` (`flats` vs. `business_apartments`) MUST incorporate Realt.by listings cleanly without breaking existing residential vs. business-apartment separation.
- **FR-008 (Web UI Source Attribution & Links)**: The web dashboard MUST clearly display the listing's portal name ("Kufar" or "Realt.by") in the listing detail drawer header, action link ("Открыть на Kufar" / "Открыть на Realt.by"), and cluster siblings list, and support opening Realt.by listings directly via ID or URL search.

### Key Entities *(include if feature involves data)*

- **Source (`"kufar" | "realt"`)**: Identifies the origin portal of a listing, archive changelog record, and sweep run; used for source-isolated retirement and UI attribution.
- **Realt.by Bootstrap Metadata**: Snapshot-date artifact containing the extracted category `5` enum lookup tables (`shortcuts`) and derived FX conversion rates (`BYN/USD`, `EUR/USD`, `RUB/USD`) used during a Realt.by sweep.
- **Normalized Listing (Multi-Source)**: Unified listing entity extended with `source` and supporting namespaced IDs (`realt:<code>` alongside existing numeric Kufar IDs).
- **Cross-Portal Cluster**: Property cluster linking duplicate ads of the same physical flat across Kufar and/or Realt.by, tracking unified earliest-seen CDOM and price spread across portals.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A full Realt.by Minsk sweep successfully fetches, normalizes, and persists ≥ 99% of valid active Minsk flat-sale listings (~6,200+) with zero unhandled crashes from malformed ads.
- **SC-002**: 100% of new or changed Realt.by listings have their complete raw JSON payload archived in the warehouse raw changelog (tagged `source: "realt"`), 100% of active Realt.by listings appear in daily normalized archives, and 0 raw JSON payloads are written to operational storage.
- **SC-003**: Running a Realt.by sweep causes 0 unintended `consecutive_misses` increments or retirements on Kufar listings, and running a Kufar sweep causes 0 unintended retirements on Realt.by listings.
- **SC-004**: Duplicate listings of the same physical flat present on both Kufar and Realt.by are grouped into a single cluster with unified CDOM and accurate cross-portal min/max price spread.
- **SC-005**: Users viewing any listing in the web interface immediately see accurate source attribution ("Kufar" vs. "Realt.by") and can open the exact listing page on its origin portal in one click.
- **SC-006**: Operational listings storage adds 0 secondary indexes beyond the strict ≤ 3 index limit and remains fully backward-compatible with existing Kufar listings and snapshots.

## Assumptions

- **Existing Kufar IDs Unchanged**: Existing Kufar `ad_id` values remain bare numeric strings (backward-compatible with existing D1 rows, price history, and URLs), while Realt.by listings use the `realt:<code>` prefix and `source = "realt"`.
- **Execution Cadence**: Realt.by collection can run either as a dedicated sweep mode (e.g., `realt`) or alongside Kufar in a combined sweep without requiring cloud credentials locally.
- **Address Normalization for Business Apartments**: Realt.by formats Minsk addresses slightly differently from Kufar (e.g., `"Минск Игоря Лученка ул. 22"` vs. `"Игоря Лученка ул, 22, Минск"`); the shared business-apartment classifier will normalize both formats consistently so Minsk World business apartments from Realt.by are classified with the same precision as Kufar.
- **Realt.by `createdAt` Usage**: Where Realt.by provides an original `createdAt` timestamp, it may be stored in `list_time` (preserving existing `first_seen_at` semantics for consistent cross-portal CDOM tracking).
