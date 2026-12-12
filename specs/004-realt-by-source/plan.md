# Implementation Plan: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Branch**: `004-realt-by-source` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/004-realt-by-source/spec.md`

## Summary

Add **Realt.by** (`https://realt.by/sale/flats/`) as a second Minsk flat-sale data source alongside Kufar: bootstrap category-5 enum lookup maps and live FX conversion rates (`BYN`/`EUR`/`RUB` → `USD`) from a single polite GET to `__NEXT_DATA__`, fetch paginated Minsk flat sales politely via `POST https://realt.by/bff/graphql` (`searchObjects`), normalize listings leniently into the unified `NormalizedListing` model in `packages/shared` (namespaced `realt:<code>`, `source: "realt"`, business-apartment classification, nearest Minsk metro), archive 100% of raw Realt.by GraphQL JSON payloads + bootstrap metadata in the warehouse (zero raw JSON in D1), persist unified rows with **0 new D1 secondary indexes** and **source-isolated `consecutive_misses` retirement**, enable cross-portal Kufar+Realt.by deduplication, and surface source attribution and external links in the Web UI.

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode) on Node.js 22 (container-only)
**Primary Dependencies**: Zod (`@metr-by/shared`), Cloudflare Workers + D1 (`worker`), Vite + React + `@ui-sdk/react` (`web`), Node 22 + `sharp` (`collector`)
**Storage**: Cloudflare D1 (SQLite) operational DB + local `.ndjson.gz` / GCP GCS → BigQuery batch warehouse archives
**Testing**: `node:test` (`shared`, `collector`, `worker`) + Vitest + Testing Library (`web`) inside Docker
**Target Platform**: Cloudflare Workers + Workers Static Assets + Linux Docker container (`collector`)
**Project Type**: Full-stack TypeScript monorepo (`packages/shared`, `collector`, `worker`, `web`)
**Performance Goals**: Polite ~1 req/sec (~63 GraphQL pages for ~6,250 Minsk listings ≈ ~70s full Realt.by sweep); <16ms client-side UI filtering
**Constraints**: Cloudflare Free Tier (\$0/mo), strictly ≤ 3 secondary indexes on D1 `listings`, zero `raw_payload_json` in D1, container-only Node toolchain, polite scraping (no WAF/CAPTCHA bypass)
**Scale/Scope**: ~6,250 active Realt.by Minsk flats + ~10,760 active Kufar Minsk flats (~17k combined pre-dedup)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Container-Only Toolchain**: PASS — All builds, migrations, collector sweeps, and tests run inside Docker with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`.
- **II. Strict TypeScript & Shared Contracts**: PASS — `ListingSource`, `extractRealtBootstrapFromHtml`, `parseRealtAd`, `IngestListingDeltaSchema`, and columnar snapshot v6 live in `packages/shared`.
- **III. Local-First, Cloud-Ready**: PASS — Works end-to-end against local Wrangler D1 and `LocalFsSink` (`data/warehouse/`) with zero cloud credentials, and streams identically to `GcpBigQuerySink`.
- **IV. Free-Tier & Budget Discipline**: PASS — `0003_listing_source.sql` adds 1 column (`source`) and **0 new secondary indexes** (maintaining strictly 3 on `listings`); all raw Realt.by JSON stays in warehouse `.ndjson.gz` / BigQuery batch loads, never D1.
- **V. Verification & Safe Deploys**: PASS — Full `npm run typecheck` and `npm test` gate in Docker; no remote deploys, remote D1 migrations, or `git push` without explicit user confirmation.

*Post-Phase 1 Re-Check*: All 5 principles pass with zero violations.

## Project Structure

### Documentation (this feature)

```text
specs/004-realt-by-source/
├── spec.md              # Feature specification (/speckit-specify)
├── plan.md              # This file (/speckit-plan)
├── research.md          # Phase 0 architecture & GraphQL/NEXT_DATA decisions
├── data-model.md        # Phase 1 entity, D1 migration & archive schemas
├── quickstart.md        # Phase 1 runnable validation guide
├── contracts/
│   └── contracts.md     # Shared parser, GraphQL, Worker API & UI contracts
└── checklists/
    └── requirements.md  # Spec quality checklist
```

### Source Code (repository root)

```text
packages/shared/
├── src/
│   ├── types.ts                 # UPDATE: ListingSource, NormalizedListing.source, kufarThumbUrl passthrough
│   ├── business-apartments.ts   # UPDATE: normalize Realt.by address punctuation ("Минск ... ул. 22")
│   ├── kufar.schema.ts          # UPDATE: set source: "kufar"
│   ├── realt.schema.ts          # NEW: extractRealtBootstrapFromHtml, parseRealtAd, RealtBootstrapLookups
│   ├── ingest.schema.ts         # UPDATE: source on state/delta, reconcile_source on chunk request
│   ├── snapshot.ts              # UPDATE: optional source column (v6) with "kufar" v5 fallback
│   └── index.ts                 # UPDATE: export ./realt.schema.js
└── test/
    └── realt.test.ts            # NEW: unit tests for bootstrap, FX, enums, parser, business-apt & v6 snapshot

collector/
├── src/
│   ├── config.ts                # UPDATE: add --source=all|kufar|realt option
│   ├── realt/
│   │   └── client.ts            # NEW: polite bootstrap GET + paginated /bff/graphql searchObjects client
│   ├── dedup/
│   │   └── tier2.ts             # UPDATE: support full https:// image URLs alongside Kufar paths
│   ├── analytics/
│   │   └── snapshots.ts         # UPDATE: propagate source into SnapshotRow
│   ├── sinks/
│   │   └── warehouse.ts         # UPDATE: source field on archive rows + archive realt_metadata.json.gz
│   └── index.ts                 # UPDATE: multi-source orchestration (kufar/realt/all) & cross-portal dedup
└── test/
    └── realt-dedup.test.ts      # NEW: cross-portal Tier-1 dedup & source-tagged warehouse archive tests

worker/
├── migrations/
│   └── 0003_listing_source.sql  # NEW: ALTER TABLE listings ADD COLUMN source (0 new indexes)
├── src/
│   ├── db/
│   │   └── ingest.ts            # UPDATE: persist source & scope consecutive_misses by reconcile_source
│   └── routes/
│       ├── internal.ts          # UPDATE: return source in GET /internal/state
│       └── api.ts               # UPDATE: include source in cluster_siblings query
└── test/
    └── worker.test.ts           # UPDATE: test source-isolated retirement & realt: listing detail

web/
├── src/
│   ├── api/
│   │   └── client.ts            # UPDATE: SNAPSHOT_SCHEMA_VERSION = 6, source types on detail/siblings
│   ├── state/
│   │   └── search.ts            # UPDATE: parse https://realt.by/sale-flats/object/<code>/ URLs
│   └── components/
│       └── ListingDrawer.tsx    # UPDATE: Kufar vs Realt.by header, external link & sibling source badges
└── test/
    ├── search.test.ts           # UPDATE: Realt.by URL parsing tests
    └── app.test.tsx             # UPDATE: Realt.by drawer attribution & link tests
```

**Structure Decision**: Extends the existing 4-workspace npm monorepo cleanly with a dedicated `packages/shared/src/realt.schema.ts` parser and `collector/src/realt/client.ts` fetcher, keeping all cross-portal contracts in `packages/shared`.

## Complexity Tracking

*No Constitution violations; no extra complexity justifications required.*
