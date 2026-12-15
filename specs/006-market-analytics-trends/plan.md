# Implementation Plan: Minsk Market Analytics ("Тренды")

**Branch**: `006-market-analytics-trends` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/006-market-analytics-trends/spec.md`

## Summary

Add a Russian-language Minsk Market Analytics (`"Тренды"`) section to `metr.by` powered by 7 BigQuery analytical views (`v_daily_latest`, `v_ad_lifecycle`, and 5 report views) in `infra/bigquery/views.sql`, precomputed once per day into a compact Zod-validated `AnalyticsPayload` (`packages/shared`), pushed by a lightweight collector CLI step (`collector/`) to `POST /internal/analytics`, stored in the existing D1 `snapshots` table under key `'analytics_v1'` (zero new D1 tables or listing indexes), served via `GET /api/analytics` with `Cache-Control: public, max-age=21600`, and rendered in a mobile-first (`max-width: 672px`, zero overflow on `375px`) Russian UI (`web/`) built exclusively with `@ui-sdk/react` primitives and zero-dependency inline SVG charts with tap-to-inspect readout bars.

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode) on Node.js 22 (container-only); Standard SQL (BigQuery `europe-north1`)  
**Primary Dependencies**: `@metr-by/shared` (Zod 3.24), `@google-cloud/bigquery` 7.9.3 (`collector/`), Cloudflare Workers + D1 (`worker/`), React 19 + Vite 6 + `@ui-sdk/react` `0.1.0-beta.25` (`segmented-control`, `tabs`, `progress`) (`web/`)  
**Storage**: BigQuery `metr_by` dataset (`flats_daily_snapshots` + 7 views); existing Cloudflare D1 `snapshots` table (`key = 'analytics_v1'`, zero new tables/indexes)  
**Testing**: `node --test` (`packages/shared`, `collector`, `worker`), Vitest + React Testing Library (`web`) — all run inside Docker (`mcr.microsoft.com/devcontainers/typescript-node:22`)  
**Target Platform**: Cloudflare Workers + Workers Static Assets (mobile-first iOS Safari / Chrome `375px+` and desktop up to `672px`) + Node 22 collector CLI  
**Project Type**: Full-stack TypeScript monorepo (`packages/shared`, `collector`, `worker`, `web`, `infra/bigquery`)  
**Performance Goals**: `< 1s` cached analytics load on mobile, `< 100ms` chart tap-to-inspect update, `< 150 KB` uncompressed `analytics_v1` payload, zero live BigQuery queries per visitor  
**Constraints**: Cloudflare Free Tier (`$0/mo`), GCP cap `≤ $10/mo`, zero new D1 tables/secondary indexes, zero external chart libraries, Russian-only UI copy, no hand-rolled ARIA roles, container-only Node toolchain  
**Scale/Scope**: 7 BigQuery views, 1 shared Zod schema module, 1 collector sync module + CLI mode, 2 Worker endpoints, 1 lazy-loaded `AnalyticsView` with 5 report panels and 3 inline SVG chart components

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Design Status | Post-Design Status | Verification |
|---|---|---|---|
| **I. Container-Only Toolchain** | PASS | PASS | All `npm`, `tsc`, `vitest`, `node --test`, and `wrangler` commands run inside Docker with named volume `metr-by-node-modules`. |
| **II. Strict TypeScript & Shared Contracts** | PASS | PASS | Single source of truth `AnalyticsPayloadSchema` in `packages/shared/src/analytics.schema.ts` imported by `collector/`, `worker/`, and `web/`. |
| **III. Local-First, Cloud-Ready** | PASS | PASS | Collector supports `--local-fixture` and `--dry-run` with zero GCP credentials; Web UI gracefully handles `404` empty state before first sync. |
| **IV. Free-Tier & Budget Discipline** | PASS | PASS | Reuses existing D1 `snapshots` table (`key = 'analytics_v1'`); zero new D1 tables or `listings` indexes; `Cache-Control: public, max-age=21600`; daily BigQuery views scan partitioned `flats_daily_snapshots` (free tier). |
| **V. Verification & Safe Deploys** | PASS | PASS | `npm run typecheck` and `npm test` inside Docker required; no `git push`, `wrangler deploy`, or BigQuery `bq query` run without explicit user confirmation. |
| **UI Primitives & Russian Mobile-First (v1.1.0)** | PASS | PASS | Uses `@ui-sdk/react/segmented-control`, `@ui-sdk/react/tabs`, `@ui-sdk/react/progress` styled via `[data-slot]`; zero hand-rolled ARIA; 100% Russian copy; inline SVG charts with tap-to-inspect readout bars; zero horizontal overflow at `375px`. |

## Project Structure

### Documentation (this feature)

```text
specs/006-market-analytics-trends/
├── plan.md                      # This file (/speckit-plan output)
├── research.md                  # Phase 0 design decisions
├── data-model.md                # BigQuery views, Zod schema, D1 snapshot layout
├── quickstart.md                # Local & production validation guide
├── contracts/
│   └── analytics-api.md         # HTTP, CLI, and UI interaction contracts
├── checklists/
│   └── requirements.md          # Spec quality checklist
└── tasks.md                     # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
infra/
└── bigquery/
    ├── schema.sql                           # Existing tables
    └── views.sql                            # NEW: v_daily_latest, v_ad_lifecycle + 5 report views

packages/shared/
├── src/
│   ├── analytics.schema.ts                  # NEW: strict Zod schemas & TS types for AnalyticsPayload
│   └── index.ts                             # UPDATED: export analytics.schema.ts
└── test/
    └── analytics.schema.test.ts             # NEW: schema validation & edge-case tests

collector/
├── package.json                             # UPDATED: add sync:analytics script
├── src/
│   ├── config.ts                            # UPDATED: support --mode=analytics, --local-fixture, BQ_LOCATION
│   ├── index.ts                             # UPDATED: dispatch --mode=analytics to syncAnalytics()
│   ├── analytics/
│   │   ├── sync.ts                          # NEW: query 5 BigQuery views, build & validate AnalyticsPayload
│   │   └── fixture.ts                       # NEW: deterministic local-first fixture generator
│   └── sinks/
│       └── worker-client.ts                 # UPDATED: add postAnalytics(payload) -> POST /internal/analytics
└── test/
    └── analytics-sync.test.ts               # NEW: row mapping, validation, dry-run & fixture tests

worker/
├── src/
│   ├── index.ts                             # UPDATED: wire POST /internal/analytics & GET /api/analytics
│   └── routes/
│       ├── internal.ts                      # UPDATED: handlePostInternalAnalytics (Zod validate + upsert snapshots)
│       └── api.ts                           # UPDATED: handleGetAnalytics (read 'analytics_v1' + 6h cache)
└── test/
    └── analytics-routes.test.ts             # NEW: auth, validation, upsert, 200 cache headers, 404 empty state

web/
├── src/
│   ├── App.tsx                              # UPDATED: view state ('list' | 'trends') + lazy AnalyticsView
│   ├── api/
│   │   └── client.ts                        # UPDATED: fetchAnalytics() -> GET /api/analytics
│   ├── components/
│   │   ├── HeaderBar.tsx                    # UPDATED: Список / Тренды SegmentedControl toggle
│   │   └── analytics/
│   │       ├── AnalyticsView.tsx            # NEW: global filters, Tabs shell, freshness bar, empty/error states
│   │       ├── PriceIndexReport.tsx         # NEW: Индекс $/м² + inline SVG band/line chart + readout bar
│   │       ├── SupplyPulseReport.tsx        # NEW: Пульс дня + inline SVG inventory/flow chart + readout bar
│   │       ├── PriceCutsReport.tsx          # NEW: Снижения цен + inline SVG bars/7d-avg chart + biggest drops rows
│   │       ├── AbsorptionReport.tsx         # NEW: Ликвидность 7д + @ui-sdk/react/progress bars by rooms/build/district
│   │       └── CdomDiscountReport.tsx       # NEW: CDOM и скидки + 4 age cohorts (closed_7d vs active)
│   └── styles/
│       └── app.css                          # UPDATED: [data-slot] styles for Tabs/Progress + SVG chart & readout styles
└── test/
    └── analytics.test.tsx                   # NEW: UI tests for toggle, filters, 5 tabs, tap-to-inspect readout, empty state
```

**Structure Decision**: Extends the existing 4-workspace monorepo (`packages/shared`, `collector`, `worker`, `web`) plus `infra/bigquery` with zero new packages, zero new D1 tables, and zero new npm dependencies.

## Complexity Tracking

No constitution violations — Complexity Tracking table is not required.
