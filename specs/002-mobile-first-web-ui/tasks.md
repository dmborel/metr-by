---
description: "Dependency-ordered implementation tasks for Mobile-First Russian Best Deals Dashboard (web)"
---

# Tasks: Mobile-First Russian Best Deals Dashboard

**Input**: Design documents from `/specs/002-mobile-first-web-ui/` and visual reference `/docs/design/dashboard-mock.html`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/web-data-contracts.md`, `quickstart.md`

**Tests**: Included per Constitution Principle V and `.agents/skills/ui-sdk/references/testing.md`.
**Organization**: Tasks are grouped by user story (`US1`–`US4`) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`US1`, `US2`, `US3`, `US4`) — used only in user story phases
- Exact file paths included in every task; constrained entity fields cite `data-model.md`

## Path Conventions

- Shared codec: `packages/shared/src/`, `packages/shared/test/`
- Collector snapshot builder: `collector/src/analytics/`
- Worker static assets routing: `worker/wrangler.toml`, `worker/src/`
- Web SPA: `web/src/`, `web/test/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Initialize Vite + React + pinned `@ui-sdk/core` / `@ui-sdk/react` + Vitest workspace in `web/` and wire root scripts.

- [X] T001 Configure `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, and `web/index.html` (`<html lang="ru">`) with React 19, Vite 6, pinned `@ui-sdk/core` & `@ui-sdk/react`, `vitest`, `@testing-library/react`, `jsdom`, and `/api` dev proxy to `http://127.0.0.1:8787`
- [X] T002 [P] Update root `package.json` `build` script to include `@metr-by/web`
- [X] T003 Install dependencies inside Docker (`metr-by-node-modules` volume) and inspect `node_modules/@ui-sdk/react/docs/llms.txt` to confirm exact `@ui-sdk/react/*` component entry paths before writing UI components

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core snapshot enrichment, plain CSS design tokens & `[data-slot]` styles, client API loader, and pure filter/KPI state engine required by all user stories.

**⚠️ CRITICAL**: No UI component work can begin until this phase is complete.

- [X] T004 Extend `SnapshotRow` and `ColumnarSnapshot` (`encodeColumnarSnapshot`, backward-compatible `decodeColumnarSnapshot`) in `packages/shared/src/snapshot.ts` citing `data-model.md` (`SnapshotRow.address`, `SnapshotRow.microdistrict`, `SnapshotRow.house_type`, `SnapshotRow.flat_repair`, `SnapshotRow.total_drop_usd`)
- [X] T005 [P] Update `collector/src/analytics/snapshots.ts` to populate `address`, `microdistrict`, `house_type`, `flat_repair`, and `total_drop_usd` (`min(0, price_usd - first_price_usd)`) when building the 5 columnar snapshots
- [X] T006 [P] Create global theme tokens and `@import "@ui-sdk/core/layer.css";` in `web/src/styles/tokens.css` (light & dark semantic tokens meeting WCAG ≥ 4.5:1 text / 3:1 control contrast) and Swiss-editorial `[data-slot]` styles in `web/src/styles/app.css` matching `docs/design/dashboard-mock.html`
- [X] T007 [P] Implement snapshot loader with session in-memory shard cache (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus` with graceful 404 handling) and `fetchListingDetail(adId)` per `contracts/web-data-contracts.md` in `web/src/api/client.ts`
- [X] T008 [P] Implement pure `FilterState`, `applyFiltersAndSort`, `computeSummaryMetrics` (median & avg $/m², avg flat price, price drop count & avg USD drop, median CDOM, ≥10% discount count), and `getActiveFilterTags` citing `data-model.md` (`FilterState.rooms`, `FilterState.cond`, `FilterState.minPrice`, `FilterState.maxPrice`, `FilterState.minArea`, `FilterState.maxArea`, `FilterState.minYear`, `FilterState.maxMetro`, `FilterState.minDiscount`, `FilterState.houseTypes`, `FilterState.repairs`, `FilterState.onlyDrops`, `FilterState.notFirst`, `FilterState.notLast`, `FilterState.sort`) in `web/src/state/filters.ts`
- [X] T009 [P] Update `packages/shared/test/shared.test.ts` to test extended 24-column snapshot round-trip and backward-compatible decoding of legacy snapshots, and create `web/test/filters.test.ts` covering all filter/sort/KPI/null-safety edge cases

**Checkpoint**: Foundation ready — enriched snapshots, CSS design system, client API cache, and tested filter/KPI engine are in place.

---

## Phase 3: User Story 1 - Mobile-First Best Deals Feed & Summary Strip (Priority: P1) 🎯 MVP

**Goal**: Deliver the Russian-language mobile-first sticky header, quick Rooms/Market controls, 2-column hairline summary strip, and compact 2-line (~56px) deal rows with zero horizontal overflow and progressive pagination.

**Independent Test**: Load the app against mock or local snapshots, switch Rooms/Market quick filters and sort order, verify live summary strip recomputation, 1st/last floor warning styling, and progressive `"Показать ещё"` pagination.

### Implementation for User Story 1

- [X] T010 [P] [US1] Build sticky Russian `HeaderBar` using `@ui-sdk/react` segmented/select primitives (title + active count, sort `Select`, `Фильтры` trigger with active count badge, horizontally scrollable `Комнат` & `Рынок` quick controls, and removable active-filter chips) in `web/src/components/HeaderBar.tsx`
- [X] T011 [P] [US1] Build compact 2-column hairline `MetricStrip` (`Медиана и средняя` | `Снижения цены` + CDOM/≥10% meta line) in `web/src/components/MetricStrip.tsx`
- [X] T012 [P] [US1] Build compact 2-line (~56px) `DealList` rows with right-aligned tabular numbers, subtle warning highlight on 1st/last floor, empty state (`Нет квартир по заданным фильтрам.` + `Сбросить фильтры`), and progressive `"Показать ещё"` (50 rows/page) in `web/src/components/DealList.tsx`
- [X] T013 [US1] Wire snapshot loading, error/retry state, filter state, `HeaderBar`, `MetricStrip`, and `DealList` in `web/src/App.tsx` and mount in `web/src/main.tsx` (depends on T010, T011, T012)

**Checkpoint**: User Story 1 (MVP) renders the full Russian mobile-first Best Deals feed with quick filters, sorting, and live metrics.

---

## Phase 4: User Story 2 - Detailed Filters Bottom Sheet / Drawer (Priority: P2)

**Goal**: Add the detailed Russian `Фильтры` bottom sheet (mobile) / right-side drawer (desktop) using `@ui-sdk/react` `Drawer`, `Select`, `Field`/`Input`, `Toggle`, and `Switch` with live `Показать (N)` count, Escape/backdrop dismissal, and active chips.

**Independent Test**: Open `Фильтры`, enter price/area/year bounds, toggle wall materials, renovations, and floor/price-drop switches, verify live count and chips, and dismiss with Escape key.

### Implementation for User Story 2

- [X] T014 [US2] Build `FiltersSheet` using `@ui-sdk/react` `Drawer`, `Select`, `Field`/`Input` (`inputMode="numeric"`), multi-select `Toggle` groups (Стены & Ремонт), and `Switch` controls (Только со снижением цены, Не первый этаж, Не последний этаж) with sticky `Сбросить` + `Показать (N)` footer in `web/src/components/FiltersSheet.tsx`
- [X] T015 [US2] Connect `FiltersSheet` open/close state and active-filter chip removal in `web/src/App.tsx` (depends on T013, T014)

**Checkpoint**: User Stories 1 and 2 work together with zero extra network queries during filtering.

---

## Phase 5: User Story 3 - Listing Detail Sheet (Photos, Price History & Cluster Siblings) (Priority: P3)

**Goal**: Open an on-demand listing detail bottom sheet / right drawer on row click showing live `rms.kufar.by` photos, hairline spec ledger, FX-filtered price history, cluster siblings, Kufar link, and optional AI verdict note.

**Independent Test**: Click a listing row, verify on-demand `GET /api/listing/:id` fetch, photo rendering with graceful fallback, spec ledger, price history, cluster siblings, and Escape dismissal preserving feed state.

### Implementation for User Story 3

- [X] T016 [US3] Build `ListingDrawer` using `@ui-sdk/react` `Drawer` with loading/error states, horizontal `rms.kufar.by` photo strip (with clean fallback), price/discount/score header, hairline `<dl>` spec ledger, FX-filtered price history timeline, cluster siblings list, external Kufar link, and optional AI note in `web/src/components/ListingDrawer.tsx`
- [X] T017 [US3] Wire row click selection and `ListingDrawer` into `web/src/App.tsx` (depends on T013, T016)
- [X] T018 [P] [US3] Write `@testing-library/react` interaction, keyboard navigation, ARIA label, Escape-dismissal, and detail-drawer tests in `web/test/app.test.tsx`

**Checkpoint**: All 3 user-facing UI stories work end-to-end with verified keyboard & ARIA accessibility.

---

## Phase 6: User Story 4 - Workers Static Assets Integration (Priority: P4)

**Goal**: Serve built `web/dist` static assets directly from `worker/` on the same origin (`:8787` locally, Cloudflare Free Tier in prod).

**Independent Test**: Build `web/dist`, start `wrangler dev --local` on `:8787`, verify `GET /` serves the Russian dashboard and `GET /api/snapshot/r1_sec` serves live D1 snapshot JSON from the same origin.

### Implementation for User Story 4

- [X] T019 [P] [US4] Add `[assets]` configuration (`directory = "../web/dist"`, `binding = "ASSETS"`, `not_found_handling = "single-page-application"`) per `contracts/web-data-contracts.md` in `worker/wrangler.toml`
- [X] T020 [US4] Add optional `ASSETS?: Fetcher` binding to `worker/src/env.ts` and delegate non-API `GET` routes to `env.ASSETS.fetch(request)` in `worker/src/index.ts` (preserving `404` JSON when `ASSETS` is absent in unit tests)

**Checkpoint**: Single-origin local & Cloudflare Free Tier serving is complete.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Comment cleanup per `ui-sdk` rules, full containerized build/typecheck/test verification, and local end-to-end quickstart validation.

- [X] T021 Audit `web/src/` comments and `[data-slot]` rules per `.agents/skills/ui-sdk/SKILL.md` (no hand-rolled ARIA roles, no inline state styles, concise comments only where needed)
- [X] T022 Run full containerized `npm run typecheck && npm test && npm run build` inside `mcr.microsoft.com/devcontainers/typescript-node:22` with `-v metr-by-node-modules:/workspaces/metr-by/node_modules` and verify 0 errors across all 4 workspaces
- [X] T023 Verify single-origin serving locally per `specs/002-mobile-first-web-ui/quickstart.md` (`wrangler dev --local` serving `web/dist` at `http://127.0.0.1:8787` + live `/api/snapshot/*` and `/api/listing/*`)

---

## Dependencies & Execution Order

- **Phase 1 (Setup):** `T001`–`T003` (must inspect `@ui-sdk/react/docs/llms.txt` in `T003` before writing UI components).
- **Phase 2 (Foundational):** `T004`–`T009` — **BLOCKS** all user stories.
- **Phase 3 (US1 — MVP):** `T010`–`T013` (parallel components → `App.tsx`).
- **Phase 4 (US2):** `T014`–`T015`.
- **Phase 5 (US3):** `T016`–`T018`.
- **Phase 6 (US4):** `T019`–`T020` (can run in parallel with Phases 3–5).
- **Phase 7 (Polish):** `T021`–`T023`.

## Parallel Example: Phase 2 Foundational

```bash
# Run independent foundational modules in parallel:
Task: "T004 Extend SnapshotRow & ColumnarSnapshot in packages/shared/src/snapshot.ts"
Task: "T006 Create tokens.css and app.css in web/src/styles/"
Task: "T007 Create snapshot/detail client in web/src/api/client.ts"
Task: "T008 Create pure filter & KPI engine in web/src/state/filters.ts"
```

## Implementation Strategy

1. **Setup + Foundational (`T001`–`T009`):** Pin `@ui-sdk/react`, verify exact component entries from `docs/llms.txt`, extend snapshots with the 5 new columns, and test the pure filter/KPI engine first.
2. **MVP Feed (`T010`–`T013`):** Deliver the Russian mobile-first header, metric strip, and compact 2-line rows.
3. **Interactive Sheets (`T014`–`T018`):** Add `FiltersSheet` and `ListingDrawer` with keyboard/Escape/ARIA tests.
4. **Single-Origin Serving & Verification (`T019`–`T023`):** Wire Workers Static Assets and verify everything builds and passes inside Docker.
