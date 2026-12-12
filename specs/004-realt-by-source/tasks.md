---

description: "Actionable, dependency-ordered task list for Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication"
---

# Tasks: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Input**: Design documents from `/specs/004-realt-by-source/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/contracts.md`, `quickstart.md`

**Tests**: Included across `packages/shared`, `collector`, `worker`, and `web` per Constitution Principle V (`npm run typecheck` and `npm test` inside Docker).

**Organization**: Tasks are grouped by user story (`US1`, `US2`, `US3`) so each story can be implemented and validated independently after the foundational shared contracts and zero-index D1 migration.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`, `[US2]`, `[US3]`) — used only in User Story phases
- All file paths are repository-relative

---

## Phase 1: Setup (Zero-Index D1 Migration & Shared Source Types)

**Purpose**: Prepare the D1 `source` column migration (0 new secondary indexes) and core `ListingSource` domain type.

- [X] T001 Create D1 migration adding `listings.source` per `data-model.md` (strictly 0 new secondary indexes) in `worker/migrations/0003_listing_source.sql`
- [X] T002 [P] Add `ListingSource`, `NormalizedListing.source`, and update `kufarThumbUrl` to pass through full `https://` URLs unchanged per `data-model.md` and `contracts/contracts.md` in `packages/shared/src/types.ts`

---

## Phase 2: Foundational (Shared Contracts, Realt.by Parser, Snapshot v6 & Source-Isolated D1 Ingest)

**Purpose**: Core shared parsers, Zod contracts, snapshot v6 codec, and source-isolated D1 ingest/state required by ALL user stories.

**⚠️ CRITICAL**: No user story phase can start until this phase is complete.

- [X] T003 Normalize Realt.by address punctuation (`"Минск Игоря Лученка ул. 22"` → matches verified Minsk World registry) in `packages/shared/src/business-apartments.ts`
- [X] T004 [P] Set `NormalizedListing.source` (`"kufar"`) per `data-model.md` in `packages/shared/src/kufar.schema.ts`
- [X] T005 [P] Implement `RealtBootstrapLookups` (`RealtBootstrapLookups.fetched_at`, `RealtBootstrapLookups.fx_to_usd`, `RealtBootstrapLookups.enums`), `extractRealtBootstrapFromHtml`, and lenient `parseRealtAd` producing `NormalizedListing.source`, `NormalizedListing.ad_id`, `NormalizedListing.ad_link`, and `NormalizedListing.image_paths` per `data-model.md` and `contracts/contracts.md` in `packages/shared/src/realt.schema.ts`
- [X] T006 Export `./realt.schema.js` from `packages/shared/src/index.ts`
- [X] T007 [P] Add `ListingStateEntry.source`, `IngestListingDelta.source`, and `IngestChunkRequest.reconcile_source` per `data-model.md` in `packages/shared/src/ingest.schema.ts`
- [X] T008 [P] Add `SnapshotRow.source` and optional `ColumnarSnapshot.columns.source` per `data-model.md` with backward-compatible v5 decode fallback (`"kufar"`) in `packages/shared/src/snapshot.ts`
- [X] T009 Update D1 `json_each` upsert to persist `listings.source` and scope `consecutive_misses` reconciliation by `IngestChunkRequest.reconcile_source` per `data-model.md` in `worker/src/db/ingest.ts`
- [X] T010 [P] Include `listings.source` in `GET /internal/state` projection per `data-model.md` in `worker/src/routes/internal.ts`
- [X] T011 [P] Include `listings.source` in `cluster_siblings` projection in `GET /api/listing/:id` per `data-model.md` in `worker/src/routes/api.ts`
- [X] T012 [P] Write unit tests for `extractRealtBootstrapFromHtml`, `parseRealtAd` (BYN/EUR/RUB/USD conversion, enum mapping, unknown enum fallback, malformed ad safety, Realt.by Minsk World business-apartment classification), `kufarThumbUrl` passthrough, and columnar snapshot v6 round-trip + v5 fallback in `packages/shared/test/realt.test.ts`

**Checkpoint**: Shared Realt.by parser, v6 snapshot codec, and source-isolated D1 ingest/state are implemented and unit-tested.

---

## Phase 3: User Story 1 - Full Minsk Market Coverage Across Both Kufar and Realt.by (Priority: P1) 🎯 MVP

**Goal**: Politely bootstrap Realt.by enum lookups + live FX rates from `__NEXT_DATA__`, fetch all Minsk flat-sale listings via `POST https://realt.by/bff/graphql`, normalize into `NormalizedListing`, and ingest into D1 without disturbing Kufar listings or retirement counters.

**Independent Test**: Run `collector` in `--mode=full --source=realt --limit-pages=1 --dry-run` (and unit/integration tests) and verify bootstrap lookups + FX rates parse cleanly, GraphQL listings normalize to USD with mapped enums and business-apartment flags, and Worker tests prove a Realt.by full sweep never increments `consecutive_misses` on Kufar listings.

### Implementation for User Story 1

- [X] T013 [P] [US1] Add `--source=all|kufar|realt` CLI option (`CollectorSource`) in `collector/src/config.ts`
- [X] T014 [P] [US1] Implement polite Realt.by bootstrap GET (`__NEXT_DATA__`) + paginated `/bff/graphql` `searchObjects` client (`~1 req/sec` with jitter, gzip, browser headers, safe WAF stop) per `contracts/contracts.md` in `collector/src/realt/client.ts`
- [X] T015 [US1] Propagate `SnapshotRow.source` per `data-model.md` in `collector/src/analytics/snapshots.ts`
- [X] T016 [US1] Update Worker client `pushAll` to forward `IngestChunkRequest.reconcile_source` per `data-model.md` in `collector/src/sinks/worker-client.ts`
- [X] T017 [US1] Wire multi-source orchestration (`--source=kufar|realt|all`), `IngestListingDelta.source`, and `reconcile_source` into `collector/src/index.ts` (preserving other-source snapshots on single-source runs)
- [X] T018 [P] [US1] Update Worker integration tests to verify `listings.source` persistence, source-isolated `consecutive_misses` retirement (Realt.by sweep does not retire Kufar and vice versa), and `GET /api/listing/realt%3A...` in `worker/test/worker.test.ts`

**Checkpoint**: User Story 1 is independently functional — Realt.by Minsk flats are collected politely, normalized with live FX & enums, and ingested safely alongside Kufar.

---

## Phase 4: User Story 2 - Complete Raw JSON Archiving & Self-Describing Historical Snapshots (Priority: P1)

**Goal**: Archive 100% of raw Realt.by GraphQL JSON payloads for new/changed listings (`source: "realt"`), all active Realt.by daily snapshots, and the sweep's bootstrapped `shortcuts` + FX metadata (`realt_metadata.json.gz`), while keeping raw JSON strictly out of D1 and avoiding same-day filename collisions across single-source runs.

**Independent Test**: Run `LocalFsSink` archive tests with mixed/single-source Kufar and Realt.by rows plus `RealtBootstrapLookups`; verify `flats_raw_changelog` (and source-scoped local files) contain complete raw GraphQL JSON tagged with `source: "realt"`, `realt_metadata.json.gz` preserves enums + FX rates, and D1 stores zero raw JSON.

### Implementation for User Story 2

- [X] T019 [US2] Add `DailySnapshotArchiveRow.source`, `RawChangelogArchiveRow.source`, optional `realtMetadata` (`RealtBootstrapLookups`) archiving (`realt_metadata.json.gz`), and collision-safe local archive filenames per `data-model.md` in `collector/src/sinks/warehouse.ts`
- [X] T020 [US2] Pass `source` on daily snapshot & raw changelog rows and pass `realtMetadata` into `sink.writeArchive(...)` in `collector/src/index.ts`
- [X] T021 [P] [US2] Add warehouse archive tests verifying source-tagged raw JSON changelog, daily snapshots, and `realt_metadata.json.gz` persistence in `collector/test/warehouse.test.ts`

**Checkpoint**: User Story 2 is independently functional — 100% of raw Realt.by JSON and bootstrap metadata are archived with zero data loss and zero raw JSON in D1.

---

## Phase 5: User Story 3 - Cross-Portal Deduplication & Source Attribution in the Web UI (Priority: P2)

**Goal**: Deduplicate identical secondary flats across Kufar and Realt.by into unified clusters (including full `https://cdn.realt.by/...` image support in Tier-2), and surface clear portal attribution (`Kufar` vs. `Realt.by`), working external links, cluster sibling source labels, and Realt.by URL search in the Web UI.

**Independent Test**: Run cross-portal Tier-1 dedup test pairing a Kufar ad and a Realt.by ad for the same secondary flat; run Web UI tests opening a Realt.by listing drawer and pasting a Realt.by URL into search, verifying `Realt.by #<code>`, `Открыть на Realt.by`, sibling portal badges, and working thumbnails.

### Implementation for User Story 3

- [X] T022 [P] [US3] Update Tier-2 image downloader to resolve full `https://` URLs via `kufarThumbUrl` alongside relative Kufar paths in `collector/src/dedup/tier2.ts`
- [X] T023 [P] [US3] Add cross-portal Tier-1 dedup & clustering test (`kufar` + `realt` matching on `(rooms, floor, area, geo <= 150m)` with unified Cluster CDOM) in `collector/test/realt-dedup.test.ts`
- [X] T024 [P] [US3] Bump `SNAPSHOT_SCHEMA_VERSION` from `5` to `6` and add `source?: ListingSource` to `ListingDetailRecord.listing` and `ListingDetailRecord.cluster_siblings` per `data-model.md` in `web/src/api/client.ts`
- [X] T025 [P] [US3] Support parsing Realt.by URLs (`https://realt.by/sale-flats/object/<code>/` → `realt:<code>`) and `realt:<code>` IDs in `web/src/state/search.ts`
- [X] T026 [US3] Display portal attribution (`Kufar #...` vs `Realt.by #...`), portal-specific external button (`Открыть на Kufar` / `Открыть на Realt.by`), and sibling source labels in `web/src/components/ListingDrawer.tsx`
- [X] T027 [P] [US3] Add Realt.by URL search tests in `web/test/search.test.ts` and Realt.by drawer attribution/link/sibling tests in `web/test/app.test.tsx`

**Checkpoint**: All 3 user stories are complete and independently verified across all 4 workspaces.

---

## Phase 6: Polish & Cross-Cutting Verification

**Purpose**: Apply local D1 migration, run full container-only typecheck + tests + web build, and validate a live 1-page Realt.by dry-run per `quickstart.md`.

- [X] T028 Apply `worker/migrations/0003_listing_source.sql` to local D1 inside Docker and verify `PRAGMA index_list(listings)` remains strictly ≤ 3 secondary indexes
- [X] T029 Run `npm run typecheck`, `npm test`, `npm run build --workspace=@metr-by/web`, and a live 1-page Realt.by dry-run (`--mode=full --source=realt --limit-pages=1 --skip-images --skip-ai --dry-run`) inside Docker per `quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — `T001`, `T002` run in parallel.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS** all user story phases (`T003`–`T005` → `T006`, then `T007`–`T012` largely in parallel).
- **Phase 3 (US1 - P1 MVP)**: Depends on Phase 2 (`T013`, `T014`, `T015`, `T016`, `T018` parallelizable before `T017`).
- **Phase 4 (US2 - P1)**: Depends on Phase 2 and `T017` (`T019` → `T020`, `T021` parallelizable).
- **Phase 5 (US3 - P2)**: Depends on Phase 2 (`T022`, `T023`, `T024`, `T025` parallelizable, then `T026`, `T027`).
- **Phase 6 (Polish)**: Depends on Phases 3–5 completion.

### Implementation Strategy

1. **MVP First (Phases 1 → 2 → 3)**: Delivers the Realt.by `__NEXT_DATA__` bootstrap + GraphQL collector, lenient parser, zero-index `source` column, and source-isolated retirement.
2. **Zero-Loss Archiving (Phase 4)**: Guarantees 100% raw GraphQL JSON + bootstrap metadata archiving in warehouse with zero raw JSON in D1.
3. **Cross-Portal Dedup & UI Attribution (Phase 5 → 6)**: Clusters cross-posted Kufar+Realt.by flats, surfaces portal labels/links in the UI, and validates end-to-end inside Docker.
