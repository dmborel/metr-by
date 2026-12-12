---
description: "Dependency-ordered implementation tasks for Minsk Real Estate Data Collection & Ingestion Pipeline"
---

# Tasks: Minsk Real Estate Data Collection & Ingestion Pipeline

**Input**: Design documents from `/specs/001-data-collection-pipeline/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/worker-internal-api.md`, `contracts/collector-cli.md`, `quickstart.md`

**Tests**: Included per Constitution Principle V (`npm run typecheck && npm test` inside Docker) and `plan.md`.
**Organization**: Tasks are grouped by user story (`US1`–`US4`) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`US1`, `US2`, `US3`, `US4`) — used only in user story phases
- Exact file paths included in every task; constrained entity fields cite `data-model.md`

## Path Conventions

- Shared domain library: `packages/shared/src/`, `packages/shared/test/`
- Collector CLI service: `collector/src/`, `collector/test/`
- Cloudflare Worker + D1 API: `worker/src/`, `worker/migrations/`, `worker/test/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Configure workspace packages, TypeScript builds, Wrangler local D1 config, and production collector Dockerfile.

- [X] T001 Configure `collector/package.json` and `collector/tsconfig.json` with Node 22 ESM scripts (`build`, `typecheck`, `test`, `collect`), `zod`, `sharp`, and optional `@google-cloud/storage` + `@google-cloud/bigquery` dependencies
- [X] T002 [P] Configure `worker/package.json`, `worker/tsconfig.json`, and `worker/wrangler.toml` with `wrangler`, `@cloudflare/workers-types`, `zod`, local D1 binding (`DB`), and `db:migrate:local` / `dev` / `typecheck` / `test` scripts
- [X] T003 [P] Create multi-stage production container image definition in `collector/Dockerfile` using `node:22-slim` with `sharp` support
- [X] T004 [P] Update root `package.json` scripts (`build`, `typecheck`, `test`, `dev:worker`, `collect`) to wire `packages/shared`, `collector`, and `worker` workspaces cleanly

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core shared domain types, Minsk Metro reference data, D1 database schema migration, Worker router/auth shell, and collector environment configuration that block all user stories.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T005 Create branded domain primitives (`UsdDollars`, `GeoPoint`) and shared entity interfaces in `packages/shared/src/types.ts` citing `data-model.md` (`listings.price_usd`, `listings.rooms`, `listings.total_floors`, `listings.year_built`, `listings.status`, `listings.deal_score`, `snapshots.key`, `sweep_runs.run_type`, `sweep_runs.status`, `ai_verdicts.verdict`, `ai_verdicts.renovation_tier`)
- [X] T006 [P] Implement Minsk Metro Lines 1–3 station table and Haversine walking-minute estimator (`nearestMetro`) in `packages/shared/src/metro.ts`
- [X] T007 [P] Create D1 SQLite migration in `worker/migrations/0001_init.sql` implementing all tables from `data-model.md` (`listings`, `clusters`, `listing_price_history`, `rent_benchmarks`, `snapshots`, `sweep_runs`, `ai_verdicts`) with strictly ≤ 3 secondary indexes on `listings` (`idx_listings_building`, `idx_listings_status_newbuild`, `idx_listings_cluster`) and omitting `raw_payload_json`
- [X] T008 [P] Implement Worker entry router, JSON response helpers, and Bearer token middleware (`INTERNAL_INGEST_TOKEN`) for `/internal/*` per `contracts/worker-internal-api.md` in `worker/src/index.ts`
- [X] T009 [P] Implement collector environment & CLI flag parser (`--mode`, `--limit-pages`, `--skip-ai`, `--skip-images`, `--dry-run`) per `contracts/collector-cli.md` in `collector/src/config.ts`

**Checkpoint**: Foundation ready — `packages/shared` base types, D1 migration, Worker auth shell, and collector config are in place.

---

## Phase 3: User Story 1 - Complete Minsk Sale & Weekly Rent Market Collection (Priority: P1) 🎯 MVP

**Goal**: Politely sweep all active Minsk sale listings (10-shard USD plan + incremental mode) and weekly rental listings with per-ad lenient parsing so no malformed listing aborts a run.

**Independent Test**: Run `packages/shared` parser tests and execute `npm run collect -- --mode=inc --limit-pages=1 --dry-run` inside Docker to confirm valid Minsk listings are normalized and malformed records are skipped without crashing.

### Implementation for User Story 1

- [X] T010 [P] [US1] Implement per-ad lenient Kufar Zod parser (`parseKufarAd`, `parseKufarPriceUsd`, `parseKufarCoordinates`, `extractYandexBuildingKey`, `KufarPageSchema`) in `packages/shared/src/kufar.schema.ts` enforcing `data-model.md` constraints (`listings.price_usd`, `listings.rooms`, `listings.area_total`, `listings.floor`, `listings.total_floors`, `listings.year_built`, `listings.is_new_build`, `listings.lat`, `listings.lon`, `listings.yandex_building_key`, `listings.cover_image_path`)
- [X] T011 [P] [US1] Implement 10-shard Minsk sale query plan (explicit USD integer `prc` bounds `0..99999999` + `cur=USD`) and weekly rent query builder per `contracts/collector-cli.md` in `collector/src/kufar/shards.ts`
- [X] T012 [US1] Implement polite throttled Kufar HTTP client (`~1 req/sec` + jitter, gzip, browser headers, `pit` cursor pagination, bounded retries) in `collector/src/kufar/client.ts` (depends on T010, T011)
- [X] T013 [P] [US1] Implement weekly rental benchmark aggregator (median monthly rent and median $/m² by district and room count, with `__all__` fallback) citing `data-model.md` (`rent_benchmarks.district`, `rent_benchmarks.rooms`, `rent_benchmarks.median_rent_usd`, `rent_benchmarks.median_rent_per_m2`, `rent_benchmarks.sample_size`) in `collector/src/analytics/rent.ts`
- [X] T014 [US1] Wire `--mode=inc|full|rent` and `--dry-run` / `--limit-pages` execution flow with per-ad skip logging and exit codes (`0`/`1`/`2`) per `contracts/collector-cli.md` in `collector/src/index.ts` (depends on T012, T013)
- [X] T015 [P] [US1] Write unit tests for Kufar lenient per-ad parsing, malformed ad isolation, coordinates validation, and Minsk Metro Haversine in `packages/shared/test/shared.test.ts`

**Checkpoint**: User Story 1 (MVP) is independently functional and testable via `--dry-run` and unit tests.

---

## Phase 4: User Story 2 - Duplicate Clustering, FX-Aware Price History & Listing Lifecycle (Priority: P2)

**Goal**: Group duplicate secondary-market agency reposts into clusters with Cluster CDOM, filter FX-jitter from price history while flagging genuine price drops, and enforce safe retirement rules.

**Independent Test**: Run `packages/shared` FX tests and `collector/test/dedup.test.ts` with synthetic multi-agency reposts, floor/new-build vetoes, template images (`DF >= 4`), FX noise (`$80`), and real drops (`-$1,200`, `-5.5%` cumulative).

### Implementation for User Story 2

- [X] T016 [P] [US2] Implement FX-jitter deadband (`|Δ| >= $250` or `>= 1.0%`) and price-drop alert evaluation (`Δ <= -$1,000`, `Δ% <= -3.0%`, or cumulative `>= 5.0%`) citing `data-model.md` (`listing_price_history.delta_usd`, `listing_price_history.delta_pct`, `listing_price_history.is_alert_worthy`, `listings.first_price_usd`) in `packages/shared/src/fx.ts`
- [X] T017 [P] [US2] Implement Tier-1 structural blocking (`yandex_building_key`, `rooms`, `floor`, `|Δarea| <= 1.0 m²`, nullable-safe `total_floors`, ~150m Haversine fallback) with hard vetoes on different floors and `is_new_build` in `collector/src/dedup/tier1.ts`
- [X] T018 [P] [US2] Implement lazy Tier-2 visual similarity matching using `sharp` (full + center-80% crop → 64-bit dHash & 2D-DCT pHash, ≤ 5 photos/ad, template-image DF `>= 4` filter, Hamming `<= 8` on `>= 2` non-template images) in `collector/src/dedup/tier2.ts`
- [X] T019 [US2] Implement Union-Find clustering with cluster diameter guard and Cluster CDOM calculation citing `data-model.md` (`clusters.cluster_id`, `clusters.canonical_ad_id`, `clusters.first_seen_at`, `clusters.member_count`, `clusters.min_price_usd`, `clusters.max_price_usd`) in `collector/src/dedup/cluster.ts` (depends on T017, T018)
- [X] T020 [P] [US2] Write unit tests for Tier-1 blocking, floor/new-build vetoes, template-image DF filter, Union-Find diameter guard, and Cluster CDOM in `collector/test/dedup.test.ts`
- [X] T021 [P] [US2] Add FX-jitter deadband and cumulative price-drop alert test cases to `packages/shared/test/shared.test.ts`

**Checkpoint**: User Stories 1 and 2 work independently with full deduplication and FX-aware price evaluation verified by tests.

---

## Phase 5: User Story 3 - Deal Scoring, Compact Snapshots & Delta Synchronization (Priority: P3)

**Goal**: Score active listings, build 5 compact columnar snapshots + daily stats + 90-day price events, optionally run Gemini 2.5 Flash on top shortlisted deals, and sync deltas into D1 via chunked `json_each(?)` batch upserts.

**Independent Test**: Apply local D1 migrations, start `wrangler dev --local`, run `worker/test/worker.test.ts` and a collector smoke sync against `http://127.0.0.1:8787`, verifying delta diffing, `consecutive_misses >= 3` retirement gating, and `Cache-Control: public, max-age=21600` snapshot delivery.

### Implementation for User Story 3

- [X] T022 [P] [US3] Implement Gross Rental Yield %, Payback Years, and transparent 0–100 Deal Score calculator citing `data-model.md` (`listings.deal_score`, `listings.peer_discount_pct`, `listings.gross_yield_pct`, `listings.payback_years`) in `packages/shared/src/scoring.ts`
- [X] T023 [P] [US3] Implement compact columnar snapshot encoder/decoder for `r1_sec`, `r1_new`, `r2`, `r3`, `r4plus` citing `data-model.md` (`snapshots.key`, `snapshots.body`) in `packages/shared/src/snapshot.ts`
- [X] T024 [P] [US3] Implement Collector ↔ Worker Zod request/response schemas per `contracts/worker-internal-api.md` citing `data-model.md` (`sweep_runs.run_type`, `sweep_runs.status`, `listings.consecutive_misses`, `ai_verdicts.verdict`, `ai_verdicts.renovation_tier`) in `packages/shared/src/ingest.schema.ts`
- [X] T025 [US3] Implement D1 batch ingestion queries (`json_each(?)` upserts of 50–100 rows/query for `listings`, `clusters`, `listing_price_history`, `rent_benchmarks`, `ai_verdicts`, `snapshots`, `sweep_runs`, plus miss-retirement gated strictly on complete `full_sharded` `ok` runs with `consecutive_misses >= 3`) citing `data-model.md` (`listings.status`, `listings.consecutive_misses`) in `worker/src/db/ingest.ts` (depends on T007, T024)
- [X] T026 [US3] Implement `GET /internal/state` and `POST /internal/ingest` route handlers per `contracts/worker-internal-api.md` in `worker/src/routes/internal.ts` (depends on T008, T025)
- [X] T027 [P] [US3] Implement `GET /api/snapshot/:key` (with `Cache-Control: public, max-age=21600`) and `GET /api/listing/:id` (with price history, cluster siblings, and AI verdict) per `contracts/worker-internal-api.md` in `worker/src/routes/api.ts` (depends on T008)
- [X] T028 [P] [US3] Implement snapshot builder generating `r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, and `price_events_90d` in `collector/src/analytics/snapshots.ts` (depends on T022, T023)
- [X] T029 [P] [US3] Implement optional Gemini 2.5 Flash multimodal shortlist analyzer (top ~30–40 deals with `deal_score >= 75`, skips cleanly when `GEMINI_API_KEY` is unset or `--skip-ai` is passed) citing `data-model.md` (`ai_verdicts.payload_hash`, `ai_verdicts.verdict`, `ai_verdicts.renovation_tier`) in `collector/src/analytics/gemini.ts`
- [X] T030 [US3] Implement Worker HTTP sync client (`GET /internal/state` delta diff + chunked `POST /internal/ingest` of 100–200 listings/req) in `collector/src/sinks/worker-client.ts` (depends on T024)
- [X] T031 [P] [US3] Add scoring and columnar snapshot round-trip tests to `packages/shared/test/shared.test.ts` and Worker ingest/lifecycle/auth contract tests in `worker/test/worker.test.ts`

**Checkpoint**: User Stories 1, 2, and 3 form a complete live collector → Worker/D1 → cached snapshot pipeline locally.

---

## Phase 6: User Story 4 - Local-First Historical Archival with Cloud Parity (Priority: P4)

**Goal**: Archive daily typed snapshots and changed raw payloads as `.ndjson.gz` locally by default (`WAREHOUSE_SINK=local`), with a pluggable `GcpBigQuerySink` (GCS staging + free BigQuery Batch Load) selectable via env config.

**Independent Test**: Run `collector/test/warehouse.test.ts` and a local collector run with zero GCP credentials, verifying valid gzipped NDJSON files in `./data/warehouse/YYYY-MM-DD/` matching `data-model.md` archive schemas.

### Implementation for User Story 4

- [X] T032 [US4] Implement `WarehouseSink` interface, `LocalFsSink` (writing `flats_daily_snapshots.ndjson.gz` and `flats_raw_changelog.ndjson.gz` under `./data/warehouse/YYYY-MM-DD/`), and `GcpBigQuerySink` (GCS staging upload + BigQuery free Batch Load job, never streaming inserts) citing `data-model.md` (`flats_daily_snapshots`, `flats_raw_changelog`) in `collector/src/sinks/warehouse.ts`
- [X] T033 [US4] Wire full end-to-end pipeline orchestration (fetch → parse → dedup → FX price diff → score → optional Gemini → warehouse archive → chunked Worker ingest + snapshots) in `collector/src/index.ts` (depends on T014, T016, T019, T028, T029, T030, T032)
- [X] T034 [P] [US4] Write unit tests for `LocalFsSink` gzipped NDJSON output, changed-hash-only changelog filtering, and `WAREHOUSE_SINK` factory selection in `collector/test/warehouse.test.ts`

**Checkpoint**: All 4 user stories are independently functional and integrated end-to-end in local Dev Container mode.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Barrel exports, strict containerized verification, and quickstart smoke validation.

- [X] T035 [P] Export all public shared modules cleanly from `packages/shared/src/index.ts` and verify zero Node/DOM/Cloudflare imports in `packages/shared/src/`
- [X] T036 Run full containerized `npm install && npm run typecheck && npm test` inside `mcr.microsoft.com/devcontainers/typescript-node:22` with `-v metr-by-node-modules:/workspaces/metr-by/node_modules` and verify 0 errors
- [X] T037 Execute end-to-end local validation per `specs/001-data-collection-pipeline/quickstart.md` (verified live in Dev Container: 399 Minsk listings ingested into local D1, columnar snapshots served on `/api/snapshot/r1_sec`, `.ndjson.gz` warehouse archives written)

---

## Dependencies & Execution Order

### Phase Dependencies
- **Phase 1 (Setup):** Starts immediately.
- **Phase 2 (Foundational):** Depends on Phase 1 — **BLOCKS** all user stories.
- **Phase 3 (US1 — P1 MVP):** Depends on Phase 2.
- **Phase 4 (US2 — P2):** Depends on Phase 2 (and integrates with US1 parsed listings).
- **Phase 5 (US3 — P3):** Depends on Phase 2 (and consumes US1/US2 outputs for final snapshot & ingest wiring).
- **Phase 6 (US4 — P4):** Depends on Phase 2 (`LocalFsSink` / `GcpBigQuerySink` independent; T033 wires all stories in `collector/src/index.ts`).
- **Phase 7 (Polish):** Depends on Phases 3–6.

### Parallel Opportunities
- **Phase 1:** T002, T003, T004 can run in parallel alongside T001.
- **Phase 2:** T006, T007, T008, T009 can all run in parallel after T005.
- **US1:** T010, T011, T013, T015 can run in parallel before T012 → T014.
- **US2:** T016, T017, T018, T020, T021 can run in parallel before T019.
- **US3:** T022, T023, T024, T027, T028, T029, T031 have wide parallelization across `packages/shared`, `collector/`, and `worker/`.
- **US4:** T032 and T034 can run in parallel before final orchestration T033.

## Parallel Example: User Story 3

```bash
# Run shared contract/scoring/snapshot modules in parallel:
Task: "T022 [P] [US3] Implement scoring in packages/shared/src/scoring.ts"
Task: "T023 [P] [US3] Implement snapshot codec in packages/shared/src/snapshot.ts"
Task: "T024 [P] [US3] Implement Worker Zod contracts in packages/shared/src/ingest.schema.ts"
```

## Implementation Strategy

1. **MVP First (Phases 1–3 / US1):** Complete Setup + Foundational + US1 so we can fetch, leniently parse, and dry-run Minsk sale & rent data immediately.
2. **Data Quality & Deduplication (Phase 4 / US2):** Add Tier-1/Tier-2 dedup, Cluster CDOM, and FX-jitter deadband.
3. **Live Worker & Cached Snapshots (Phase 5 / US3):** Bring up local D1 + Worker ingestion, scoring, and edge-cached snapshots.
4. **Historical Archival & Full E2E (Phases 6–7 / US4 + Polish):** Wire `.ndjson.gz` local/GCP warehouse sink and run full `quickstart.md` smoke verification inside Docker.
