# Implementation Plan: Mobile-First Russian Best Deals Dashboard

**Branch**: `002-mobile-first-web-ui` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-mobile-first-web-ui/spec.md` and visual reference `/docs/design/dashboard-mock.html`

## Summary

Build the mobile-first, Russian-language Best Deals web dashboard in `web/` using Vite + React + `@ui-sdk/react` (pinned versions, following `.agents/skills/ui-sdk`) + plain modern CSS (`@import "@ui-sdk/core/layer.css";` and `[data-slot]` selectors), reproducing `docs/design/dashboard-mock.html` 1-to-1. Extend `ColumnarSnapshot` in `packages/shared` and `collector` with 5 UI filter/display fields (`address`, `microdistrict`, `house_type`, `flat_repair`, `total_drop_usd`) so all filtering, sorting, and summary-strip metrics run client-side with zero extra D1 reads, and serve `web/dist` directly from `worker/` via Cloudflare Workers Static Assets on the same origin (`:8787` locally, Cloudflare Free Tier in prod).

## Technical Context

**Language/Version**: TypeScript 5.8 (`strict: true`, `noUncheckedIndexedAccess: true`), React 19, Vite 6, Node.js 22 (ESM, npm workspaces)

**Primary Dependencies**: `@ui-sdk/core`, `@ui-sdk/react` (pinned exact versions), `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `@metr-by/shared`

**Storage**: Client-side in-memory cache of edge-cached columnar snapshots (`GET /api/snapshot/:key`); on-demand reads from `GET /api/listing/:id` (D1)

**Testing**: `vitest` + `@testing-library/react` + `jsdom` for `web/` interaction/keyboard/ARIA tests; `node --test` for `packages/shared`, `collector`, `worker` (all inside Docker + `metr-by-node-modules`)

**Target Platform**: Mobile-first modern browsers (375px+ touchscreens through desktop), served via Cloudflare Workers Static Assets

**Project Type**: Frontend SPA workspace (`web/`) + small schema/asset integration in `packages/shared`, `collector/`, `worker/`

**Performance Goals**: `< 150ms` client-side filter/sort/KPI recompute over 11,400+ flats; 0px horizontal overflow at 375px; 0 additional backend requests during filtering; `< 500ms` local detail drawer load

**Constraints**: Zero host Node; `node_modules` isolated in Docker volume `metr-by-node-modules`; Cloudflare Free Tier (`$0/mo`, `$0` egress); plain modern CSS (`[data-slot]`, no Tailwind in production `web/`); WCAG contrast ≥ 4.5:1 text / 3:1 controls in light & dark modes

**Scale/Scope**: 11,400+ Minsk listings decoded from 5 compact snapshots, rendered progressively (50 rows/page with "Показать ещё")

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Design Check | Post-Design Check | Status |
|---|---|---|---|
| **I. Container-Only Toolchain** | All `npm`, `vite`, `tsc`, `vitest`, `wrangler` commands run inside Dev Container / Docker with `metr-by-node-modules` volume. | Confirmed in `research.md` & `quickstart.md`. | PASS |
| **II. Strict TypeScript & Shared Contracts** | Extended `SnapshotRow` / `ColumnarSnapshot` lives in `packages/shared`; `web/` imports exact types & codec from `@metr-by/shared`. | Confirmed in `data-model.md`. | PASS |
| **III. Local-First, Cloud-Ready** | Runs locally on `http://127.0.0.1:8787` (and Vite dev `:5173` proxy) with zero cloud credentials; deploys identically via `wrangler deploy`. | Confirmed in `contracts/web-data-contracts.md`. | PASS |
| **IV. Free-Tier & Budget Discipline** | Static assets served via Cloudflare Workers Static Assets (`$0` egress); client-side filtering uses 0 extra D1 reads. | Confirmed in `research.md` & `contracts/`. | PASS |
| **V. Verification & Safe Deploys** | Automated `typecheck`, `node --test`, `vitest` (keyboard/a11y), and `vite build` inside Docker; no deploy/push without confirmation. | Confirmed in `quickstart.md`. | PASS |

## Project Structure

### Documentation (this feature)

```text
specs/002-mobile-first-web-ui/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── web-data-contracts.md
└── tasks.md             # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
packages/shared/src/
└── snapshot.ts              # Extended with address, microdistrict, house_type, flat_repair, total_drop_usd

collector/src/
├── analytics/snapshots.ts   # Populate 5 new columnar snapshot fields
└── index.ts                 # Pass first_price_usd / total_drop_usd into snapshot builder

worker/
├── wrangler.toml            # Add [assets] directory = "../web/dist", binding = "ASSETS"
└── src/
    ├── env.ts               # Add optional ASSETS: Fetcher binding
    └── index.ts             # Delegate non-API GET routes to env.ASSETS.fetch(request)

web/
├── package.json             # Vite + React + pinned @ui-sdk/core + @ui-sdk/react + Vitest
├── tsconfig.json            # Strict TS (DOM + ES2022 + react-jsx)
├── vite.config.ts           # Build to dist/, dev proxy /api -> http://127.0.0.1:8787
├── index.html               # <html lang="ru">, mobile viewport meta
├── src/
│   ├── main.tsx             # React mount
│   ├── styles/
│   │   ├── tokens.css       # @import "@ui-sdk/core/layer.css"; semantic light/dark tokens
│   │   └── app.css          # [data-slot] component styles & editorial mobile-first layout
│   ├── api/
│   │   └── client.ts        # Snapshot loader + in-memory cache + GET /api/listing/:id
│   ├── state/
│   │   └── filters.ts       # Pure FilterState, filter/sort engine, KPI strip math, active tags
│   ├── components/
│   │   ├── HeaderBar.tsx        # Sticky compact header + sort Select + Фильтры trigger + quick controls + chips
│   │   ├── MetricStrip.tsx      # 2-column hairline metric strip (Медиана и средняя | Снижения цены)
│   │   ├── DealList.tsx         # Compact 2-line ~56px rows + progressive "Показать ещё" + empty state
│   │   ├── FiltersSheet.tsx     # @ui-sdk/react Drawer (bottom mobile / right desktop) with numeric inputs, toggles, switches
│   │   └── ListingDrawer.tsx    # @ui-sdk/react Drawer with rms.kufar.by photos, spec ledger, price history, cluster siblings, AI note
│   └── App.tsx              # Top-level composition & state wiring
└── test/
    ├── filters.test.ts      # Pure filter/sort/KPI/null-safety tests
    └── app.test.tsx         # @ui-sdk/react keyboard, Escape dismissal, ARIA & filter interaction tests
```

**Structure Decision**: Multi-workspace monorepo extending existing `packages/shared`, `collector/`, and `worker/` minimally while building the full mobile-first React + `@ui-sdk/react` SPA in `web/`.

## Complexity Tracking

No Constitution violations — all 5 principles pass with zero exceptions.
