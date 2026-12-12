# Implementation Plan: Business Apartments Classification, Filtering & Separate Analytics

**Branch**: `003-business-apartments-filter` | **Date**: 2026-12-11 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/003-business-apartments-filter/spec.md`

## Summary

Classify Minsk real estate listings into regular residential flats vs. multifunctional business apartments using a deterministic shared classifier in `packages/shared` (combining the 5 verified `birby.by` Minsk World quarters with explicit text markers and false-positive guards), persist `is_business_apartment` across D1, columnar snapshots, and warehouse archives with **zero data loss in `collector`** and **zero new D1 secondary indexes**, compute separate peer scoring (`peer_discount_pct`, `deal_score`) and separate `daily_stats` segments (`flats` vs. `business_apartments`), and expose a 3-way property-type filter (`Квартиры` default / `Бизнес-апартаменты` / `Все`) with clear badges and dynamic `MetricStrip` analytics in the Web UI.

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode) on Node.js 22 (container-only)
**Primary Dependencies**: Zod (`@metr-by/shared`), Cloudflare Workers + D1 (`worker`), Vite + React + `@ui-sdk/react` (`web`), Node 22 + `sharp` (`collector`)
**Storage**: Cloudflare D1 (SQLite) operational DB + local `.ndjson.gz` / GCP GCS → BigQuery batch warehouse archives
**Testing**: Node test runner / Vitest across workspaces (`npm run typecheck`, `npm test` inside Docker)
**Target Platform**: Cloudflare Workers + Workers Static Assets (edge web app) + Linux Docker container (`collector`)
**Project Type**: Full-stack TypeScript monorepo (`packages/shared`, `collector`, `worker`, `web`)
**Performance Goals**: Zero regression in client-side snapshot filtering (<16ms over ~10k rows); compact columnar snapshots (+~20 KB uncompressed for boolean column)
**Constraints**: Cloudflare Free Tier (\$0/mo), strictly ≤ 3 secondary indexes on D1 `listings`, no Node/packages on macOS host, zero data loss in `collector`
**Scale/Scope**: ~10,760 active listings (6,035 business apartments + 4,725 residential flats), 14,421 total D1 rows, 5 verified Minsk World quarters

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Container-Only Toolchain**: PASS — All `npm`, `tsc`, `wrangler`, backfill, and test commands execute inside Docker with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`.
- **II. Strict TypeScript & Shared Contracts**: PASS — Classifier (`classifyBusinessApartment`), domain types, Zod ingest schemas, and columnar snapshot codec live in `packages/shared` as the single source of truth.
- **III. Local-First, Cloud-Ready**: PASS — Works end-to-end against local Wrangler D1 SQLite and local `.ndjson.gz` warehouse sink with zero cloud credentials.
- **IV. Free-Tier & Budget Discipline**: PASS — `0002_business_apartments.sql` adds 1 integer column and **0 new secondary indexes** (maintaining ≤ 3 on `listings`); dashboard traffic continues serving from edge-cached snapshots (`v=5`).
- **V. Verification & Safe Deploys**: PASS — Full `npm run typecheck` and `npm test` gate in Docker; no remote D1 migrations, `wrangler deploy`, or `git push` without explicit user confirmation.

*Post-Phase 1 Re-Check*: All 5 principles remain satisfied with zero violations.

## Project Structure

### Documentation (this feature)

```text
specs/003-business-apartments-filter/
├── spec.md              # Feature specification (/speckit-specify)
├── plan.md              # This file (/speckit-plan)
├── research.md          # Phase 0 research & verified address decisions
├── data-model.md        # Phase 1 schema, snapshot & filter state model
├── quickstart.md        # Phase 1 runnable validation guide
├── contracts/
│   └── contracts.md     # Shared classifier, Worker API & UI contracts
└── checklists/
    └── requirements.md  # Spec quality checklist
```

### Source Code (repository root)

```text
packages/shared/
├── src/
│   ├── business-apartments.ts   # NEW: deterministic 5-quarter + text classifier
│   ├── types.ts                 # UPDATE: is_business_apartment, DailyStatsSnapshot types
│   ├── kufar.schema.ts          # UPDATE: invoke classifyBusinessApartment in parseKufarAd
│   ├── ingest.schema.ts         # UPDATE: is_business_apartment on IngestListingDeltaSchema
│   ├── snapshot.ts              # UPDATE: optional is_business_apartment column (v5)
│   └── index.ts                 # UPDATE: export business-apartments module
└── test/
    └── business-apartments.test.ts  # NEW: unit tests for classifier & snapshot codec

collector/
├── src/
│   ├── index.ts                 # UPDATE: segment computePeerMedianPpsm & propagate flag
│   ├── analytics/
│   │   └── snapshots.ts         # UPDATE: encode flag & compute separate daily_stats
│   ├── sinks/
│   │   └── warehouse.ts         # UPDATE: add is_business_apartment to archive row
│   └── scripts/
│       └── backfill-business-apartments.ts  # NEW: idempotent local D1 backfill & snapshot rebuild
└── test/
    └── snapshots.test.ts        # NEW/UPDATE: segmented peer scoring & daily_stats tests

worker/
├── migrations/
│   └── 0002_business_apartments.sql  # NEW: ALTER TABLE listings ADD COLUMN (0 new indexes)
├── src/
│   └── db/
│       └── ingest.ts            # UPDATE: persist is_business_apartment in json_each upsert
└── test/
    └── worker.test.ts           # UPDATE: verify ingest & detail endpoint with flag

web/
├── src/
│   ├── api/
│   │   └── client.ts            # UPDATE: SNAPSHOT_SCHEMA_VERSION = 5, detail type
│   ├── state/
│   │   └── filters.ts           # UPDATE: propertyType ("flats"|"business_apartments"|"all")
│   └── components/
│       ├── FiltersSheet.tsx     # UPDATE: 3-way propertyType filter control
│       ├── DealList.tsx         # UPDATE: "Бизнес-апартаменты" badge on row
│       └── ListingDrawer.tsx    # UPDATE: "Бизнес-апартаменты" badge in drawer
└── test/
    ├── filters.test.ts          # UPDATE: propertyType filter, tags & metrics tests
    └── app.test.tsx             # UPDATE: UI filter switching & badge rendering tests
```

**Structure Decision**: Extends the existing 4-workspace npm monorepo (`packages/shared`, `collector`, `worker`, `web`) with zero new packages or services, preserving the single-source-of-truth contract architecture.

## Complexity Tracking

*No Constitution violations; no extra complexity justifications required.*
