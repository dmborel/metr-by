# Feature Specification: Minsk Real Estate Data Collection & Ingestion Pipeline

**Feature Branch**: `001-data-collection-pipeline`

**Created**: 2026-12-06

**Status**: Draft

**Input**: User description: "Feature: Minsk Real Estate Data Collection & Ingestion Pipeline — US-1: Sharded Sale & Weekly Rent Collection; US-2: Deduplication, FX-Aware Price History & Listing Lifecycle; US-3: Scoring, Compact Snapshots & Write-Frugal Worker Ingestion; US-4: Local-First Historical Warehouse with Cloud Parity."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Complete Minsk Sale & Weekly Rent Market Collection (Priority: P1)

As a Minsk apartment buyer or market analyst, I want an automated collection service that politely retrieves all active Minsk apartment sale listings (1-room through 5+-room, priced in USD) and weekly long-term rental listings, so that the platform maintains complete, up-to-date market coverage without hitting source pagination limits or losing entire pages to a single malformed listing.

**Why this priority**: Accurate, complete raw market data is the foundation for every downstream capability (deduplication, price tracking, deal scoring, and historical warehousing). Without reliable collection, no other story delivers value.

**Independent Test**: Can be fully tested by executing each collection mode (incremental, full segmented sale sweep, and weekly rental sweep) against recorded or live Minsk listing feeds and verifying that every valid listing is normalized while malformed listings are skipped and logged without aborting the run.

**Acceptance Scenarios**:

1. **Given** an active Minsk sale catalog exceeding 5,000 listings in a single room/condition segment, **When** a full segmented sale sweep is executed, **Then** the collector partitions the catalog into non-overlapping segments (by room count, condition, and explicit USD price bounds) so every segment stays below the source pagination cap and yields complete coverage with zero duplicate page overlap.
2. **Given** a routine update window between full sweeps, **When** an incremental collection run is executed, **Then** the collector retrieves only the most recently updated sale listings while pacing requests politely with randomized jitter.
3. **Given** a weekly rental benchmark refresh, **When** a rent collection run is executed, **Then** the collector retrieves active Minsk long-term apartment rental listings and aggregates median monthly rent and median rent per square meter by district and room count.
4. **Given** a fetched page containing 200 listings where 1 listing has missing or invalid required fields, **When** the page is processed, **Then** the 199 valid listings are parsed and retained while the 1 malformed listing is logged and skipped without failing the page or sweep.

---

### User Story 2 - Duplicate Clustering, FX-Aware Price History & Listing Lifecycle (Priority: P2)

As a buyer hunting for genuine bargains, I want duplicate agency reposts of the same physical apartment grouped into a single cluster, daily currency-exchange drift filtered out of price history, and removed listings retired safely, so that I see true days-on-market and real seller price drops instead of paid bump resets or FX noise.

**Why this priority**: Real-estate portals in Minsk contain frequent multi-agency duplicates and daily USD price fluctuations caused by EUR/BYN exchange-rate drift. Without deduplication and FX filtering, days-on-market and price-drop signals are misleading.

**Independent Test**: Can be fully tested using a curated dataset containing multi-agency reposts, template developer photos, small FX price drifts, genuine price drops, and partial vs. complete sweep runs, verifying cluster assignments, price history records, alert flags, and retirement transitions.

**Acceptance Scenarios**:

1. **Given** two active secondary-market listings at the same building, room count, floor, and area within 1.0 m² that share at least 2 non-template listing photos, **When** deduplication runs, **Then** both listings are assigned to the same cluster and the cluster's days-on-market reflects the earliest first-seen timestamp across all members.
2. **Given** two listings in the same building that are on different floors OR are marked as new-build properties, **When** deduplication runs, **Then** they are never automatically merged into the same cluster.
3. **Given** a photo that appears across 4 or more distinct listings (such as a developer render or agency watermark), **When** visual matching evaluates candidates, **Then** that photo is marked as a template image and excluded from duplicate-match evidence.
4. **Given** an active listing whose USD price changes by $80 (0.12%) due to FX drift, **When** price change evaluation runs, **Then** no price history event is recorded and no alert is triggered.
5. **Given** an active listing whose USD price drops by $1,200 (or by 3.5% in one step, or by 5.5% cumulatively since first seen), **When** price change evaluation runs, **Then** a price history event is recorded and flagged as alert-worthy.
6. **Given** an active listing that does not appear in a sweep, **When** the run is a complete, healthy full sweep (all expected segments succeeded), **Then** its consecutive-miss counter increments by 1 and the listing is marked inactive once it reaches 3 consecutive misses; if the run is incremental or incomplete, the miss counter does not increment.

---

### User Story 3 - Deal Scoring, Compact Snapshots & Delta Synchronization (Priority: P3)

As a consumer of the live dashboard and price-drop alerts, I want the pipeline to compute transparent deal metrics, synchronize only changed records in bounded batches, publish compact precomputed market snapshots, and optionally enrich top shortlisted deals with automated qualitative reviews, so that dashboard views load rapidly and operational storage stays frugal.

**Why this priority**: Delivering scored deals, yield metrics, and precomputed snapshots turns raw listings into actionable buyer intelligence while keeping operational read/write volumes minimal.

**Independent Test**: Can be fully tested by running a collection cycle against an empty or pre-populated live state store and verifying that only changed listings are transmitted in bounded batches, all 5 room/condition snapshots plus daily stats and 90-day price events are published, and optional qualitative review skips cleanly when unconfigured.

**Acceptance Scenarios**:

1. **Given** an existing active catalog where 95% of listings are unchanged since the previous run, **When** a collection run completes, **Then** the collector compares against current active state and transmits only new or modified listings, new price events, updated rental benchmarks, and refreshed snapshots in bounded batches.
2. **Given** a valid active sale listing with price, area, coordinates, and matching rental benchmark, **When** scoring runs, **Then** the system computes nearest Minsk Metro station and estimated walking time, Estimated Gross Rental Yield %, Payback Years, peer price-per-square-meter discount %, and a transparent 0–100 Deal Score.
3. **Given** completed scoring and clustering for all active listings, **When** snapshots are generated, **Then** the system produces 5 compact segment snapshots (1-room secondary, 1-room new-build, 2-room, 3-room, and 4+-room) along with daily market summary statistics and 90-day price events.
4. **Given** active listings with Deal Score ≥ 75, **When** no AI review credential is configured, **Then** the run completes normally without failing and leaves qualitative review fields empty; when configured, the top 30–40 shortlisted deals receive structured qualitative verdicts.

---

### User Story 4 - Local-First Historical Archival with Cloud Parity (Priority: P4)

As an operator developing locally and deploying to the cloud later, I want daily typed snapshots and verbatim source change records archived through a switchable storage target, so that the entire pipeline runs locally with zero cloud credentials today and promotes to remote batch warehousing via configuration alone.

**Why this priority**: Local-first archival unblocks immediate end-to-end development and testing while preserving a lossless historical dataset for long-term market trends and future analysis.

**Independent Test**: Can be fully tested by executing a run in local archival mode with no cloud credentials present and verifying compressed daily snapshot and verbatim changelog files are written locally, and verifying that switching to remote mode uses the exact same archive payload format for batch upload.

**Acceptance Scenarios**:

1. **Given** local archival mode with zero cloud credentials configured, **When** a collection run completes, **Then** compressed daily typed snapshot files and verbatim raw changelog files (containing only listings whose raw payload changed) are written to the local date-partitioned archive directory.
2. **Given** remote archival mode configured with cloud storage and warehouse settings, **When** a collection run completes, **Then** the identical compressed archive files are staged remotely and loaded into historical tables via batch load operations (never per-row streaming inserts).

---

### Edge Cases

- **Missing or negotiable price (`0` / "Договорная"):** Treated as an unspecified (`null`) asking price; listing is still tracked for presence and lifecycle but excluded from price-per-square-meter medians, yield calculations, and price-drop alerts.
- **Missing optional building attributes:** Missing total floor count, year built, living area, or building address tag must not prevent listing ingestion; deduplication falls back to geographic proximity (~150 m) when building key is absent and treats unknown total floor count safely without false vetoes.
- **Invalid or swapped coordinates:** Coordinates outside reasonable Minsk geographic bounds are discarded (`null`) rather than producing nonsensical metro distances.
- **Transient source errors or partial sweeps:** If any segment in a full sweep fails after polite retries, the run is recorded as `partial` or `failed`; valid data collected may still be archived, but `consecutive_misses` MUST NOT be incremented so active listings are never falsely retired.
- **Transitive cluster chaining:** If visual matches could chain dissimilar apartments together (`A ~ B` and `B ~ C` where `A` and `C` violate area or similarity bounds), the cluster diameter guard prevents merging them into a single oversized cluster.
- **Photo download failure during visual deduplication:** If a listing's thumbnail fails to fetch or decode, that candidate is skipped gracefully without failing the sweep.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The collection service MUST support three execution modes: incremental sale sweep, full segmented sale sweep covering all active Minsk apartments (1-room through 5+-room), and weekly long-term rental sweep.
- **FR-002**: Full sale sweeps MUST partition large listing slices by room count, property condition (secondary vs. new-build), and explicit integer USD price ranges so every segment stays within source pagination limits and preserves zero-overlap pagination across pages.
- **FR-003**: All external catalog requests MUST enforce polite rate limiting (~1 request per second with randomized jitter), request compressed responses, and supply standard browser-compatible request headers without attempting to bypass access controls or anti-bot challenges.
- **FR-004**: The parser MUST validate and normalize each listing independently so that one malformed record is logged and skipped without aborting the remaining listings on the page or run.
- **FR-005**: All monetary values MUST be normalized to whole USD integer dollars, treating zero or negotiable prices as unspecified (`null`).
- **FR-006**: The system MUST normalize listing attributes including room count (grouping studios with 1-room and 5+ rooms together), total/living/kitchen area, floor, nullable total floors, year built, new-build flag, district, normalized building key with address fallback, geographic coordinates (latitude/longitude), image paths, seller/agency indicators, and content hash.
- **FR-007**: Deduplication MUST apply Tier-1 structural blocking (building key, room count, floor, area within ±1.0 m², or ~150 m geographic fallback) with hard vetoes preventing merges across different floors or on new-build listings.
- **FR-008**: Deduplication MUST perform lazy Tier-2 visual similarity matching on secondary-market Tier-1 candidates (up to 5 photos per listing), automatically excluding template images shared by 4 or more distinct listings, merging only on at least 2 non-template visual matches within strict similarity bounds, and enforcing a cluster diameter guard.
- **FR-009**: The system MUST track listing days-on-market at the cluster level (Cluster CDOM from earliest `first_seen_at` across cluster members) rather than relying on portal bump timestamps.
- **FR-010**: Price history events MUST be recorded only when `|Δprice| ≥ $250` or `|Δ%| ≥ 1.0%`, and MUST be flagged as alert-worthy when a single drop is `≤ -$1,000` or `≤ -3.0%`, or when the cumulative drop from first-seen price is `≥ 5.0%`.
- **FR-011**: Listing retirement MUST increment `consecutive_misses` exclusively on complete, healthy full sweeps (`shards_completed == shards_expected`) and transition listings to `inactive` at `≥ 3` consecutive misses.
- **FR-012**: The pipeline MUST compute nearest Minsk Metro station and estimated walking time (minutes), district-and-room rental benchmarks, Estimated Gross Rental Yield %, Payback Years, peer price-per-square-meter discount %, and a transparent 0–100 Deal Score for active priced listings.
- **FR-013**: The collector MUST fetch compact active state before pushing updates so only new or changed listings, new price events, updated rental benchmarks, and refreshed snapshots are transmitted in bounded batches (100–200 listings per batch).
- **FR-014**: The pipeline MUST generate and publish 5 compact segment snapshots (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`) plus daily market statistics and 90-day price events for fast, read-frugal dashboard delivery.
- **FR-015**: The pipeline MUST support optional batch qualitative deal analysis for top shortlisted deals (Deal Score ≥ 75, capped at ~30–40 deals per run) that executes when configured and skips cleanly with zero errors when unconfigured.
- **FR-016**: The pipeline MUST archive daily typed snapshots and verbatim raw changelogs (appended only when a listing's raw content hash changes) as compressed line-delimited records through a pluggable sink supporting local filesystem archival by default and remote batch-load archival via configuration.

### Key Entities *(include if feature involves data)*

- **Listing**: A single Minsk apartment sale advertisement with normalized physical attributes, asking price in whole USD (nullable), location & nearest metro metrics, seller/agency metadata, cluster reference, lifecycle status (`active` / `inactive`), consecutive miss count, first/last seen timestamps, deal metrics, and content hash.
- **Listing Cluster**: A logical physical apartment grouping one or more duplicate listings across agencies, tracking canonical listing ID, earliest `first_seen_at` (for Cluster CDOM), member count, and active price range.
- **Price Event**: A verified, non-FX-noise price change for a listing/cluster capturing previous price, new price, absolute and percentage delta, observation timestamp, and alert-worthy flag.
- **Rent Benchmark**: Weekly aggregated long-term Minsk rental reference by district and room count, storing median monthly rent (USD), median rent per square meter, sample size, and update timestamp.
- **Market Snapshot**: A compact, precomputed segment payload (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, plus `daily_stats` and `price_events_90d`) optimized for cached dashboard consumption.
- **Sweep Run**: An execution audit record capturing run type (`incremental`, `full_sharded`, `rent_weekly`), status (`ok`, `partial`, `failed`), completed vs. expected segments, counts processed, and timestamps.
- **AI Verdict**: An optional structured qualitative assessment for a shortlisted listing containing verdict tier, concise summary, pros, cons, red flags, renovation tier, and analysis timestamp.
- **Historical Archive Record**: Daily typed listing snapshot rows and verbatim raw-change records persisted in compressed line-delimited archives.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A full segmented Minsk sale sweep collects ≥ 99% of active priced sale listings (~11,000+ ads) in under 3 minutes while maintaining polite request pacing (~1 req/sec).
- **SC-002**: 100% of pages containing up to 10% malformed listing records complete without aborting the sweep, preserving all valid listings on those pages.
- **SC-003**: Daily FX fluctuations under $250 and 1.0% generate 0 spurious price-history records, while 100% of genuine drops meeting alert thresholds (≥ $1,000, ≥ 3.0%, or ≥ 5.0% cumulative) are recorded and flagged.
- **SC-004**: Deduplication achieves 0 false merges across different floors or new-build listings, and excludes 100% of template photos shared by ≥ 4 distinct listings from visual matching.
- **SC-005**: Steady-state incremental and daily runs transmit only changed records, keeping operational live-database writes under 15,000 writes/day (well within free-tier quotas) and requiring 0 per-user live database queries to serve dashboard snapshots.
- **SC-006**: A developer can execute an end-to-end local collection, deduplication, scoring, live-ingestion, and archival cycle inside the containerized workspace in under 5 minutes with zero cloud credentials configured.

## Assumptions

- Target geography is strictly Minsk city; other Belarusian regions are out of scope for v1.
- The collector executes from a network host permitted by the listing source (such as a local developer machine or non-blocked regional host), not from blocked cloud datacenter IP ranges.
- Active listing thumbnails are rendered directly from the source CDN in the end-user interface; optional thumbnail archival for deleted listings is deferred to a future iteration.
- Notification delivery (e.g., Telegram alerts) consumes the alert-worthy price events flagged by this pipeline and is configured as an optional no-op locally when credentials are absent.
- Qualitative AI review runs only on a capped daily shortlist (~30–40 top-scoring deals) to stay within free/low-cost usage budgets.
