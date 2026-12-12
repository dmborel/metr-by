# Implementation Plan: Minsk Real Estate Data Collection & Ingestion Pipeline

**Branch**: `001-data-collection-pipeline` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-data-collection-pipeline/spec.md`

## Summary

Build the local-first, all-TypeScript data collection, deduplication, scoring, live D1 ingestion, and historical archival pipeline across `packages/shared`, `collector/`, and `worker/`. The collector politely sweeps Minsk apartment sale (10-shard USD plan) and weekly rental listings from Kufar, runs Tier-1 structural blocking + lazy Tier-2 `sharp` dHash/pHash deduplication with Cluster CDOM and FX-jitter deadband filtering, computes Minsk Metro walk time / Gross Rental Yield / 0–100 Deal Scores, archives `.ndjson.gz` snapshots & changelogs via a pluggable sink (`LocalFsSink` locally → `GcpBigQuerySink` in production), and pushes chunked deltas + 5 precomputed columnar snapshots to the Cloudflare Worker (`GET /internal/state`, `POST /internal/ingest`, `GET /api/snapshot/:key`, `GET /api/listing/:id`).

## Technical Context

**Language/Version**: TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`), Node.js 22 (ESM, npm workspaces)

**Primary Dependencies**: `zod` (lenient per-ad parsing & API contracts), `sharp` (Tier-2 JPEG decode/crop/resize for dHash/pHash), `wrangler` + `@cloudflare/workers-types` (Worker & local D1 SQLite), optional `@google-cloud/storage` + `@google-cloud/bigquery` (GCP batch load sink), native Node 22 `fetch` & `zlib`

**Storage**: Operational: Cloudflare D1 (SQLite locally via `wrangler dev --local`, ≤ 3 secondary indexes on `listings`); Historical: compressed `.ndjson.gz` via pluggable `LocalFsSink` (`./data/warehouse/`) / `GcpBigQuerySink` (GCS 14d staging + BigQuery Batch Load)

**Testing**: Node.js built-in test runner (`node --test`) inside Dev Container / Docker (`mcr.microsoft.com/devcontainers/typescript-node:22`)

**Target Platform**: Linux Dev Container / Docker (local or non-blocked regional host for `collector/`); Cloudflare Workers runtime (`worker/`)

**Project Type**: TypeScript monorepo (`packages/shared` library + `collector` CLI service + `worker` Cloudflare Worker API)

**Performance Goals**: Complete 10-shard full sweep (~11,368 ads, ~63 pages) in < 3 minutes at ~1 req/sec polite pacing; steady-state D1 writes < 15k/day (~9.1k/day target); 0 per-user D1 reads for cached snapshots

**Constraints**: Zero host Node installation; `node_modules` isolated in Docker named volume `metr-by-node-modules`; Cloudflare Free Tier ($0/mo, 100k D1 writes/day, 500 MB DB); GCP hard cap ≤ $10/mo (free BigQuery Batch Load only); no WAF/CAPTCHA bypass

**Scale/Scope**: ~11,400 active Minsk sale listings + ~2,000–3,000 weekly rental listings; ~3.1 GB/yr historical archive; top 30–40 deals/day optional Gemini 2.5 Flash review

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Design Check | Post-Design Check | Status |
|---|---|---|---|
| **I. Container-Only Toolchain** | All builds/tests run in `mcr.microsoft.com/devcontainers/typescript-node:22` with `metr-by-node-modules` volume; zero host Node. | Confirmed in `research.md` & `quickstart.md`. | PASS |
| **II. Strict TypeScript & Shared Contracts** | Domain types, Kufar Zod parser, FX rules, metro, scoring, snapshot codec, and Worker API contracts live in `packages/shared`. | Confirmed in `contracts/` & `data-model.md`. | PASS |
| **III. Local-First, Cloud-Ready** | Local D1 (`wrangler dev --local`), `WAREHOUSE_SINK=local`, optional/skippable Gemini key; prod switches via env vars only. | Confirmed in `contracts/collector-cli.md` & `quickstart.md`. | PASS |
| **IV. Free-Tier & Budget Discipline** | D1 `listings` has exactly 3 secondary indexes; `json_each(?)` batch upserts; 6h Edge-Cached snapshots; BigQuery free Batch Load only. | Verified exact index count (3) and schemas in `data-model.md`. | PASS |
| **V. Verification & Safe Deploys** | Automated `typecheck` + `node --test` inside Docker; no push/deploy without explicit confirmation. | Confirmed in `quickstart.md`. | PASS |

## Project Structure

### Documentation (this feature)

```text
specs/001-data-collection-pipeline/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   ├── worker-internal-api.md
│   └── collector-cli.md
└── tasks.md             # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root)

```text
packages/shared/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts
│   ├── types.ts             # Branded UsdDollars, GeoPoint, domain interfaces
│   ├── kufar.schema.ts      # Per-ad lenient Zod parser
│   ├── fx.ts                # FX-jitter deadband & price-drop alert rules
│   ├── metro.ts             # Minsk Metro Lines 1–3 + Haversine walk-min
│   ├── scoring.ts           # Gross Yield %, Payback Years, 0–100 Deal Score
│   ├── snapshot.ts          # Columnar snapshot encode/decode
│   └── ingest.schema.ts     # /internal/state, /internal/ingest, /api/* Zod schemas
└── test/
    └── shared.test.ts

collector/
├── package.json
├── tsconfig.json
├── Dockerfile
├── src/
│   ├── index.ts             # CLI entrypoint (--mode=inc|full|rent, flags)
│   ├── config.ts            # Env parsing & defaults
│   ├── kufar/
│   │   ├── client.ts        # Polite throttled HTTP client + pit cursor pagination
│   │   └── shards.ts        # 10-shard sale plan + rent query builder
│   ├── dedup/
│   │   ├── tier1.ts         # Structural blocking + floor/new-build hard vetoes
│   │   ├── tier2.ts         # Lazy sharp dHash/pHash + DF>=4 template filter
│   │   └── cluster.ts       # Union-Find with diameter guard + Cluster CDOM
│   ├── analytics/
│   │   ├── rent.ts          # Weekly district/room rent benchmark aggregation
│   │   ├── snapshots.ts     # 5 columnar snapshots + daily_stats + price_events_90d
│   │   └── gemini.ts        # Optional Gemini 2.5 Flash shortlist analyzer
│   └── sinks/
│       ├── worker-client.ts # GET /internal/state + chunked POST /internal/ingest
│       └── warehouse.ts     # WarehouseSink interface, LocalFsSink, GcpBigQuerySink
└── test/
    ├── dedup.test.ts
    └── warehouse.test.ts

worker/
├── package.json
├── tsconfig.json
├── wrangler.toml
├── migrations/
│   └── 0001_init.sql        # D1 schema (strictly <= 3 secondary indexes on listings)
├── src/
│   ├── index.ts             # Fetch router + Bearer auth for /internal/*
│   ├── db/
│   │   └── ingest.ts        # json_each(?) batch upserts + miss reconciliation
│   └── routes/
│       ├── internal.ts      # GET /internal/state, POST /internal/ingest
│       └── api.ts           # GET /api/snapshot/:key, GET /api/listing/:id
└── test/
    └── worker.test.ts
```

**Structure Decision**: Multi-workspace TypeScript monorepo (`packages/shared`, `collector/`, `worker/`). `web/` remains untouched by this backend feature and will consume `GET /api/snapshot/:key` and `GET /api/listing/:id` in a subsequent frontend feature spec.

## Complexity Tracking

No Constitution violations — all 5 principles pass with zero exceptions.
