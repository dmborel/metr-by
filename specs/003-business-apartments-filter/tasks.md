---

description: "Actionable, dependency-ordered task list for Business Apartments Classification, Filtering & Separate Analytics"
---

# Tasks: Business Apartments Classification, Filtering & Separate Analytics

**Input**: Design documents from `/specs/003-business-apartments-filter/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/contracts.md`, `quickstart.md`

**Tests**: Included across `packages/shared`, `collector`, `worker`, and `web` per Constitution Principle V (`npm run typecheck` and `npm test` inside Docker).

**Organization**: Tasks are grouped by user story (`US1`, `US2`, `US3`) so each story can be implemented and validated independently after the shared foundational layer.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`, `[US2]`, `[US3]`) — used only in User Story phases
- All file paths are repository-relative

---

## Phase 1: Setup (Database Migration & Shared Module Scaffolding)

**Purpose**: Prepare the D1 schema migration (zero new secondary indexes) and shared module entry point.

- [X] T001 Create D1 migration adding `listings.is_business_apartment` per `data-model.md` (strictly 0 new secondary indexes) in `worker/migrations/0002_business_apartments.sql`
- [X] T002 [P] Add `SegmentDailyStats`, `DailyStatsSnapshot`, and `NormalizedListing.is_business_apartment` per `data-model.md` in `packages/shared/src/types.ts`

---

## Phase 2: Foundational (Blocking Shared Classifier, Contracts & Snapshot Codec)

**Purpose**: Core shared classification, Zod schemas, columnar snapshot codec, and Worker ingest persistence required by ALL user stories.

**⚠️ CRITICAL**: No user story phase can start until this phase is complete.

- [X] T003 Implement deterministic classifier `classifyBusinessApartment` and `isBusinessApartment` returning `BusinessApartmentClassification.is_business_apartment` and `BusinessApartmentClassification.reason` per `data-model.md` and `contracts/contracts.md` (5 verified Minsk World quarters + explicit text markers + false-positive guards) in `packages/shared/src/business-apartments.ts`
- [X] T004 Export `./business-apartments.js` from `packages/shared/src/index.ts`
- [X] T005 [P] Wire `isBusinessApartment(...)` into `parseKufarAd` to populate `NormalizedListing.is_business_apartment` per `data-model.md` in `packages/shared/src/kufar.schema.ts`
- [X] T006 [P] Add `IngestListingDelta.is_business_apartment` per `data-model.md` to `IngestListingDeltaSchema` in `packages/shared/src/ingest.schema.ts`
- [X] T007 [P] Add `SnapshotRow.is_business_apartment` and optional `ColumnarSnapshot.columns.is_business_apartment` per `data-model.md` with backward-compatible v4 decode fallback (`false`) in `packages/shared/src/snapshot.ts`
- [X] T008 Update D1 `json_each` upsert and conflict update to persist `listings.is_business_apartment` per `data-model.md` in `worker/src/db/ingest.ts`
- [X] T009 [P] Write unit tests for `classifyBusinessApartment` (all 5 verified Minsk World quarters, explicit text markers, promotional false-positive guards, mixed-use `Белградская ул, 1`) and columnar snapshot v5 encode/decode + v4 fallback in `packages/shared/test/business-apartments.test.ts`

**Checkpoint**: Shared classifier, Zod schemas, columnar snapshot v5 codec, and D1 ingest persistence are ready and tested.

---

## Phase 3: User Story 1 - Residential Flat Buyer Views Unskewed Market by Default (Priority: P1) 🎯 MVP

**Goal**: Residential buyers see only regular residential flats by default in the Web UI, with residential peer medians, `peer_discount_pct`, `deal_score`, and `MetricStrip` completely insulated from business-apartment pricing.

**Independent Test**: Load the dashboard with a mixed dataset of flats and business apartments; verify default load shows only residential flats, `MetricStrip` reflects only flats, residential `peer_discount_pct` and `deal_score` are unchanged by business-apartment prices, and clicking "Reset filters" restores the default `"flats"` view.

### Implementation for User Story 1

- [X] T010 [US1] Partition `computePeerMedianPpsm` by `(district, rooms, is_new_build, is_business_apartment)` and propagate `IngestListingDelta.is_business_apartment` per `data-model.md` in `collector/src/index.ts`
- [X] T011 [P] [US1] Bump `SNAPSHOT_SCHEMA_VERSION` from `4` to `5` and add `ListingDetailRecord.listing.is_business_apartment` per `data-model.md` in `web/src/api/client.ts`
- [X] T012 [P] [US1] Add `PropertyTypeFilter` and `FilterState.propertyType` (default `"flats"`) per `data-model.md` to `DEFAULT_FILTERS`, `filterRows`, and `getActiveFilterTags` in `web/src/state/filters.ts`
- [X] T013 [US1] Add unit tests verifying default `"flats"` filtering, `MetricStrip` summary isolation, and filter reset behavior in `web/test/filters.test.ts`

**Checkpoint**: User Story 1 is independently functional — residential flat buyers see an unskewed residential market by default with insulated peer scoring.

---

## Phase 4: User Story 2 - Investor Browses & Filters Business Apartments Explicitly (Priority: P1)

**Goal**: Investors can switch between **Квартиры**, **Бизнес-апартаменты**, and **Все** in `FiltersSheet`, see active filter tags for non-default selections, view dynamic `MetricStrip` KPIs for the chosen segment, and visually distinguish business apartments via a `Бизнес-апартаменты` badge in both `DealList` and `ListingDrawer`.

**Independent Test**: Open Filters, switch **Тип недвижимости** to **Бизнес-апартаменты** and then **Все**; verify only business apartments carry the `Бизнес-апартаменты` badge in list rows and detail drawer, active filter tags appear and reset cleanly to `"flats"`, and `MetricStrip` updates dynamically.

### Implementation for User Story 2

- [X] T014 [P] [US2] Add 3-way **Тип недвижимости** (`Квартиры` / `Бизнес-апартаменты` / `Все`) control bound to `FilterState.propertyType` per `data-model.md` and `contracts/contracts.md` in `web/src/components/FiltersSheet.tsx`
- [X] T015 [P] [US2] Render a `Бизнес-апартаменты` badge on business-apartment rows (`row.is_business_apartment`) in `web/src/components/DealList.tsx`
- [X] T016 [P] [US2] Render a `Бизнес-апартаменты` badge in the detail drawer (`selectedRow?.is_business_apartment || listing?.is_business_apartment === 1`) in `web/src/components/ListingDrawer.tsx`
- [X] T017 [P] [US2] Add minimal badge styling for `.badge-biz-apt` in `web/src/styles/` (matching existing pill badge tokens)
- [X] T018 [US2] Add UI integration tests covering property-type filter switching (`flats` / `business_apartments` / `all`), active filter tag clearing, `MetricStrip` updates, and `Бизнес-апартаменты` badge rendering in `web/test/app.test.tsx`

**Checkpoint**: User Stories 1 and 2 are both independently functional and tested in the Web UI.

---

## Phase 5: User Story 3 - Complete Data Collection & Separate Market-Level Statistics (Priority: P2)

**Goal**: Preserve 100% listing retention in `collector` and warehouse archives, emit separate `flats` and `business_apartments` summaries in `daily_stats`, and provide an idempotent local D1 backfill + snapshot rebuild script so existing 14,421 records are updated immediately without a live Kufar scrape.

**Independent Test**: Run `buildAllSnapshots` on mixed listings and verify `daily_stats` exposes separate `flats` and `business_apartments` blocks (`flats.active_count + business_apartments.active_count == total_active_count`); verify worker ingest + detail endpoint preserve `is_business_apartment`; run backfill against local D1 and verify zero listings dropped and refreshed snapshots.

### Implementation for User Story 3

- [X] T019 [P] [US3] Add `DailySnapshotArchiveRow.is_business_apartment` per `data-model.md` in `collector/src/sinks/warehouse.ts` and populate it in `collector/src/index.ts`
- [X] T020 [US3] Update `buildAllSnapshots` to encode `SnapshotRow.is_business_apartment` and compute separate `DailyStatsSnapshot.flats`, `DailyStatsSnapshot.business_apartments`, and `DailyStatsSnapshot.total_active_count` (with `SegmentDailyStats.active_count`, `SegmentDailyStats.median_ppsm`, `SegmentDailyStats.median_gross_yield_pct`, `SegmentDailyStats.median_cdom_days`, `SegmentDailyStats.hot_deals_score_80plus`) per `data-model.md` and `contracts/contracts.md` in `collector/src/analytics/snapshots.ts`
- [X] T021 [US3] Create idempotent local D1 backfill & snapshot rebuild script using `classifyBusinessApartment` and segmented peer scoring in `collector/src/scripts/backfill-business-apartments.ts`
- [X] T022 [P] [US3] Add unit tests for `buildAllSnapshots` verifying separate `flats` vs. `business_apartments` `daily_stats` and columnar `is_business_apartment` encoding in `collector/test/snapshots.test.ts`
- [X] T023 [P] [US3] Update Worker integration tests to verify `is_business_apartment` persists through `POST /internal/ingest` and is returned by `GET /api/listing/:id` and `GET /api/snapshot/:key` in `worker/test/worker.test.ts`

**Checkpoint**: All 3 user stories are complete — collector retains 100% of data, archives and `daily_stats` separate flats vs. business apartments, and existing D1 data can be backfilled idempotently.

---

## Phase 6: Polish & Cross-Cutting Verification

**Purpose**: Apply migration and backfill locally, verify Constitution guardrails, and run full container-only typecheck + test gates.

- [X] T024 Apply `worker/migrations/0002_business_apartments.sql` to local D1 and run `collector/src/scripts/backfill-business-apartments.ts` inside Docker (per `quickstart.md`), verifying `PRAGMA index_list(listings)` has ≤ 3 secondary indexes
- [X] T025 Run full `npm run typecheck` and `npm test` across all workspaces inside Docker (`-v metr-by-node-modules:/workspaces/metr-by/node_modules`) and verify `daily_stats` split (~4,725 flats vs. ~6,035 business apartments) per `quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — starts immediately (`T001`, `T002` in parallel).
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS** all user story phases (`T003` → `T004`, then `T005`/`T006`/`T007`/`T009` in parallel, `T008` in worker).
- **Phase 3 (US1 - P1 MVP)**: Depends on Phase 2 (`T010`, `T011`, `T012` parallelizable, then `T013`).
- **Phase 4 (US2 - P1)**: Depends on Phase 2 and `T012` (`FilterState.propertyType`); `T014`, `T015`, `T016`, `T017` run in parallel, then `T018`.
- **Phase 5 (US3 - P2)**: Depends on Phase 2 (and `T010` for shared `collector/src/index.ts` edits); `T019`, `T022`, `T023` parallelizable alongside `T020` → `T021`.
- **Phase 6 (Polish)**: Depends on Phases 3, 4, and 5 completion.

### Parallel Execution Examples

```text
# Phase 2 parallel batch after T003 + T004:
- T005 packages/shared/src/kufar.schema.ts
- T006 packages/shared/src/ingest.schema.ts
- T007 packages/shared/src/snapshot.ts
- T009 packages/shared/test/business-apartments.test.ts

# Phase 4 (US2) parallel UI batch:
- T014 web/src/components/FiltersSheet.tsx
- T015 web/src/components/DealList.tsx
- T016 web/src/components/ListingDrawer.tsx
- T017 web/src/styles/
```

---

## Implementation Strategy

1. **MVP First (Phases 1 → 2 → 3)**: Delivers the shared 5-quarter classifier, D1 zero-index migration, segmented peer scoring, and default `"flats"` UI filtering.
2. **Full UI Experience (Phase 4)**: Adds the 3-way filter control in `FiltersSheet` and `Бизнес-апартаменты` badges in `DealList` and `ListingDrawer`.
3. **Complete Analytics & Local Backfill (Phase 5 → 6)**: Adds separate `daily_stats` segments, warehouse archive flag, local D1 backfill, and full Docker `typecheck` + `test` validation.
