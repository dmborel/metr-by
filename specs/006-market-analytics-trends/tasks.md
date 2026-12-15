---

description: "Actionable, dependency-ordered task list for Minsk Market Analytics (\"Тренды\")"
---

# Tasks: Minsk Market Analytics ("Тренды")

**Input**: Design documents from `/specs/006-market-analytics-trends/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/analytics-api.md](./contracts/analytics-api.md), [quickstart.md](./quickstart.md)

**Tests**: Included per Constitution Principle V (every change MUST pass `npm run typecheck` and automated tests inside Docker).

**Organization**: Tasks are grouped by user story in dependency/priority order (Foundational → US4 [P1] backend/warehouse → US1 [P1] UI shell & monthly index → US2 [P1] daily pulse & price cuts → US3 [P2] weekly liquidity & CDOM cohorts → Polish).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Which user story this task belongs to (`[US4]`, `[US1]`, `[US2]`, `[US3]`)
- Exact file paths included in every task description

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify installed `@ui-sdk/react` component APIs and workspace baseline inside Docker before modifying code.

- [X] T001 Verify `@ui-sdk/react` `0.1.0-beta.25` component parts, slots, and CSS variables for `tabs` and `progress` by reading `node_modules/@ui-sdk/react/docs/components/tabs.md` and `node_modules/@ui-sdk/react/docs/components/progress.md` inside Docker
- [X] T002 Verify clean baseline by running `npm run typecheck && npm test` inside Docker (`mcr.microsoft.com/devcontainers/typescript-node:22` with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Single source of truth Zod schemas and TypeScript types in `@metr-by/shared` required by `collector/`, `worker/`, and `web/`.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 Create strict Zod schemas and TypeScript types in `packages/shared/src/analytics.schema.ts` implementing all entities and constrained fields per `data-model.md` (`AnalyticsPayload.version`, `AnalyticsPayload.generated_at`, `AnalyticsPayload.as_of_date`, `AnalyticsPayload.biggest_daily_drops`, `PriceIndexMonthlyRow.segment`, `PriceIndexMonthlyRow.build_type`, `PriceIndexMonthlyRow.source`, `PriceIndexMonthlyRow.median_ppsm`, `PriceIndexMonthlyRow.p25_ppsm`, `PriceIndexMonthlyRow.p75_ppsm`, `PriceIndexMonthlyRow.listing_count`, `DailySupplyPulseRow.active_count`, `DailySupplyPulseRow.new_count`, `DailySupplyPulseRow.closed_count`, `DailySupplyPulseRow.median_ppsm`, `DailyPriceCutVelocityRow.cuts_count`, `DailyPriceCutVelocityRow.drops_count`, `DailyPriceCutVelocityRow.raises_count`, `BiggestDailyDropRow.cut_usd`, `BiggestDailyDropRow.cut_pct`, `WeeklyAbsorptionRow.dimension_type`, `WeeklyAbsorptionRow.active_start_7d`, `WeeklyAbsorptionRow.closed_7d`, `CdomDiscountCohortRow.cohort`, `CdomDiscountCohortRow.bucket`, `CdomDiscountCohortRow.listing_count`) plus `ANALYTICS_SNAPSHOT_KEY = "analytics_v1"` and `AnalyticsSyncResponseSchema`
- [X] T004 Export `analytics.schema.js` from `packages/shared/src/index.ts`
- [X] T005 [P] Add unit tests for valid payloads, nullable deltas/medians, and invalid constraint rejections in `packages/shared/test/analytics.schema.test.ts`

**Checkpoint**: `@metr-by/shared` builds and passes unit tests; `collector/`, `worker/`, and `web/` can import `AnalyticsPayloadSchema` and types.

---

## Phase 3: User Story 4 - Daily Precomputed Analytics Sync & Cached Delivery (Priority: P1) 🎯 Backend MVP

**Goal**: Provide the 7 BigQuery analytical views, daily collector sync CLI (with `--dry-run` and `--local-fixture`), authenticated `POST /internal/analytics` upsert into existing D1 `snapshots` (`key = 'analytics_v1'`), and cached `GET /api/analytics` (`Cache-Control: public, max-age=21600`).

**Independent Test**: Run `collector` `--local-fixture` and `--dry-run` modes, test `POST /internal/analytics` (401 without token, 400 on invalid payload preserving prior snapshot, 200 on valid payload), and test `GET /api/analytics` (404 with `Cache-Control: no-store` when empty, 200 with `Cache-Control: public, max-age=21600` after sync).

### Implementation for User Story 4

- [X] T006 [P] [US4] Create BigQuery Standard SQL views (`v_daily_latest`, `v_ad_lifecycle`, `v_rpt_price_index_monthly`, `v_rpt_daily_supply_pulse`, `v_rpt_daily_price_cut_velocity`, `v_rpt_biggest_daily_drops`, `v_rpt_weekly_absorption`, `v_rpt_cdom_discount_curve`) targeting dataset `metr_by` (`europe-north1`) in `infra/bigquery/views.sql` enforcing all view fields and filters from `data-model.md` (`v_daily_latest.segment`, `v_daily_latest.build_type`, `v_ad_lifecycle.cumulative_discount_usd`, `v_ad_lifecycle.cumulative_discount_pct`, `v_ad_lifecycle.cdom_days`, `v_ad_lifecycle.is_closed`, `v_rpt_price_index_monthly.median_ppsm`, `v_rpt_weekly_absorption.absorption_rate_pct`, `v_rpt_cdom_discount_curve.cohort`, `v_rpt_cdom_discount_curve.bucket`)
- [X] T007 [P] [US4] Add `handlePostInternalAnalytics` in `worker/src/routes/internal.ts` to validate JSON with `AnalyticsPayloadSchema` and upsert into existing D1 `snapshots` (`snapshots.key = 'analytics_v1'`, `snapshots.body`, `snapshots.updated_at` per `data-model.md`) with zero new D1 tables or indexes
- [X] T008 [P] [US4] Add `handleGetAnalytics` in `worker/src/routes/api.ts` reading `snapshots.key = 'analytics_v1'` per `contracts/analytics-api.md` (returning `200` with `Cache-Control: public, max-age=21600` and `X-Snapshot-Updated-At`, or `404` `{ error: "analytics_not_found" }` with `Cache-Control: no-store`)
- [X] T009 [US4] Wire `POST /internal/analytics` (under `isAuthorizedInternal`) and `GET /api/analytics` (under optional OIDC gate) in `worker/src/index.ts` (depends on T007, T008)
- [X] T010 [P] [US4] Add deterministic local-first fixture builder generating a complete, realistic Minsk `AnalyticsPayload` across all 5 reports and filter slices in `collector/src/analytics/fixture.ts`
- [X] T011 [P] [US4] Add `postAnalytics(payload)` method calling `POST /internal/analytics` with bearer auth and retry logic in `collector/src/sinks/worker-client.ts`
- [X] T012 [US4] Implement BigQuery report querying, row normalization, Zod validation, `--dry-run`, and `--local-fixture` dispatch in `collector/src/analytics/sync.ts` (depends on T010, T011)
- [X] T013 [US4] Extend CLI config parsing (`--mode=analytics`, `--local-fixture`, `BQ_LOCATION` default `europe-north1`) in `collector/src/config.ts`, dispatch `mode === "analytics"` in `collector/src/index.ts`, and add `"sync:analytics"` script in `collector/package.json` (depends on T012)
- [X] T014 [P] [US4] Add Worker route tests covering `POST /internal/analytics` (401/400/200, preserving prior snapshot on 400, zero schema changes) and `GET /api/analytics` (404 `no-store` vs 200 `public, max-age=21600`) in `worker/test/analytics-routes.test.ts`
- [X] T015 [P] [US4] Add collector analytics sync tests covering fixture validation (`< 150 KB`), BigQuery row mapping, `--dry-run`, and `WorkerClient.postAnalytics` in `collector/test/analytics-sync.test.ts`

**Checkpoint**: BigQuery views defined, daily sync CLI and Worker endpoints tested and green.

---

## Phase 4: User Story 1 - Explore Minsk Monthly Price Index in "Тренды" (Priority: P1) 🎯 Frontend MVP

**Goal**: Add `Список / Тренды` header toggle, lazy-loaded `AnalyticsView` with global filters (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`), 5 Russian `@ui-sdk/react/tabs` navigation tabs, freshness timestamp, empty/error states, and the complete `Индекс $/м²` report with inline SVG chart + tap-to-inspect readout bar.

**Independent Test**: Render `App` with mocked `GET /api/analytics`, switch `HeaderBar` to `Тренды`, verify `Индекс $/м²` displays median `$/м²`, `P25–P75`, `MoM`, `YoY`, change global filters, tap chart points to update the readout bar, and verify Russian empty state on `404`.

### Implementation for User Story 1

- [X] T016 [P] [US1] Add `fetchAnalytics(fetcher)` client helper calling `GET /api/analytics` (returning `{ status: "ok", data }` or `{ status: "empty" }` on 404, validating with `AnalyticsPayloadSchema`) in `web/src/api/client.ts`
- [X] T017 [P] [US1] Add `Список / Тренды` `@ui-sdk/react/segmented-control` toggle to `HeaderBar` in `web/src/components/HeaderBar.tsx` (hiding listing-only search bar, sort select, filters button, and room/market quick-strip when `view === "trends"`)
- [X] T018 [P] [US1] Create `PriceIndexReport` (`Индекс $/м²`) with hairline 2-column `.metric-strip` (median `$/м²`, `P25–P75`, `MoM`, `YoY`), zero-dependency inline SVG P25–P75 band + median line chart, and tap-to-inspect readout bar above the chart in `web/src/components/analytics/PriceIndexReport.tsx`
- [X] T019 [US1] Create `AnalyticsView` shell with Russian freshness banner (`Обновлено: ...`), 3 global `@ui-sdk/react/segmented-control` filters (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`), `@ui-sdk/react/tabs` for all 5 Russian report tabs (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`), loading/empty/error states, and `PriceIndexReport` wired into the default tab in `web/src/components/analytics/AnalyticsView.tsx` (depends on T016, T018)
- [X] T020 [US1] Wire `view` state (`"list" | "trends"`) and lazy-loaded `AnalyticsView` into `web/src/App.tsx` (depends on T017, T019)
- [X] T021 [US1] Add `[data-slot]` styles for `@ui-sdk/react/tabs`, analytics filter strip, SVG chart containers, and tap-to-inspect readout bars (zero horizontal overflow at `375px`) in `web/src/styles/app.css`
- [X] T022 [US1] Add UI tests for `Список / Тренды` switching, `404` Russian empty state, global filter switching, and `Индекс $/м²` chart tap-to-inspect readout updates in `web/test/analytics.test.tsx`

**Checkpoint**: User Story 1 is independently functional and testable as the complete mobile-first `"Тренды"` MVP.

---

## Phase 5: User Story 2 - Monitor Daily Supply Pulse and Price-Cut Velocity (Priority: P1)

**Goal**: Implement `Пульс дня` (active inventory, net `+новые / -снятые`, median `$/м²` by source & segment) and `Снижения цен` (daily price cuts vs. 7-day rolling average, median cut `$` and `%`, drops vs. raises, and biggest single-day drops in compact `.deal-row`-style rows).

**Independent Test**: Open `Тренды`, switch to `Пульс дня` and verify summary metrics, source/segment filtering, and tap-to-inspect daily SVG chart; switch to `Снижения цен` and verify daily cuts vs. 7d rolling average chart, drops vs. raises readout, and biggest single-day drops rows.

### Implementation for User Story 2

- [X] T023 [P] [US2] Create `SupplyPulseReport` (`Пульс дня`) with hairline 2-column `.metric-strip` (active inventory, net `+новые / -снятые`, median `$/м²`), inline SVG active/net-flow chart, and tap-to-inspect readout bar in `web/src/components/analytics/SupplyPulseReport.tsx`
- [X] T024 [P] [US2] Create `PriceCutsReport` (`Снижения цен`) with hairline 2-column `.metric-strip` (daily cuts vs. 7-day rolling average, median cut `$` and `%`, drops vs. raises), inline SVG daily bars + 7d rolling-average line chart with tap-to-inspect readout bar, and compact `.deal-row`-style list of biggest single-day drops in `web/src/components/analytics/PriceCutsReport.tsx`
- [X] T025 [US2] Wire `SupplyPulseReport` and `PriceCutsReport` into the `Пульс дня` and `Снижения цен` `TabsPanel` slots in `web/src/components/analytics/AnalyticsView.tsx` (depends on T023, T024)
- [X] T026 [US2] Extend `web/test/analytics.test.tsx` with tests for `Пульс дня` and `Снижения цен` tab rendering, filter updates, tap-to-inspect readout bar updates, and zero-drops empty state

**Checkpoint**: User Stories 4, 1, and 2 are all independently functional and tested.

---

## Phase 6: User Story 3 - Analyze Weekly Liquidity and Time-on-Market Discount Curve (Priority: P2)

**Goal**: Implement `Ликвидность 7д` (7-day absorption rate by rooms `1к`–`4+`, build type, and Minsk district using `@ui-sdk/react/progress`) and `CDOM и скидки` (median CDOM and cumulative discount for closed-this-week vs. still-active listings across `0–14д`, `15–30д`, `31–60д`, `60+д` cohorts).

**Independent Test**: Open `Тренды`, switch to `Ликвидность 7д` and verify `@ui-sdk/react/progress` bars and percentages for rooms, build type, and Minsk districts (including zero-denominator handling); switch to `CDOM и скидки` and verify all 4 age cohorts comparing closed-this-week vs. still-active listings.

### Implementation for User Story 3

- [X] T027 [P] [US3] Create `AbsorptionReport` (`Ликвидность 7д`) displaying 7-day absorption rates (`closed_7d / active_start_7d`) grouped by rooms (`1к`–`4+`), build type, and Minsk district using `@ui-sdk/react/progress` bars and compact mobile rows in `web/src/components/analytics/AbsorptionReport.tsx`
- [X] T028 [P] [US3] Create `CdomDiscountReport` (`CDOM и скидки`) comparing `closed_7d` vs. `active` median CDOM and cumulative price cuts (`$` and `%`) across age cohorts (`0–14д`, `15–30д`, `31–60д`, `60+д`) with `@ui-sdk/react/progress` visual bars in `web/src/components/analytics/CdomDiscountReport.tsx`
- [X] T029 [US3] Wire `AbsorptionReport` and `CdomDiscountReport` into `web/src/components/analytics/AnalyticsView.tsx` and add `[data-slot]` `@ui-sdk/react/progress` and cohort row styles in `web/src/styles/app.css` (depends on T027, T028)
- [X] T030 [US3] Extend `web/test/analytics.test.tsx` with tests for `Ликвидность 7д` and `CDOM и скидки` tabs, `@ui-sdk/react/progress` bar rendering, and zero-denominator / empty-cohort edge cases

**Checkpoint**: All 5 Russian reports are complete and independently verified.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Final compliance audit, full monorepo verification inside Docker, and quickstart validation.

- [X] T031 Audit `web/src/components/analytics/` and `web/src/components/HeaderBar.tsx` for strict `ui-sdk` compliance (zero hand-rolled `role=` attributes for shipped widgets, Russian-only copy, tabular numerals `.num`, zero horizontal overflow on `375px` viewports, and concise comments per `.agents/skills/ui-sdk/SKILL.md`)
- [X] T032 Run full monorepo verification (`npm run typecheck && npm test && npm run build -w @metr-by/web`) inside Docker (`mcr.microsoft.com/devcontainers/typescript-node:22` with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`) and validate local fixture sync per `specs/006-market-analytics-trends/quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — starts immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS** all user stories (`packages/shared/src/analytics.schema.ts`).
- **Phase 3 (US4 - Backend/Warehouse Sync & API)**: Depends on Phase 2 — delivers `infra/bigquery/views.sql`, `collector/` sync CLI, and `worker/` endpoints.
- **Phase 4 (US1 - UI Shell & `Индекс $/м²`)**: Depends on Phase 2 (can be developed in parallel with US4 using mocked `GET /api/analytics`, and integrated end-to-end once US4 is complete).
- **Phase 5 (US2 - `Пульс дня` & `Снижения цен`)**: Depends on Phase 4 (`AnalyticsView` shell).
- **Phase 6 (US3 - `Ликвидность 7д` & `CDOM и скидки`)**: Depends on Phase 4 (`AnalyticsView` shell); can run in parallel with Phase 5.
- **Phase 7 (Polish)**: Depends on Phases 3–6.

### Parallel Opportunities

- **Within Phase 3 (US4)**: `T006` (`infra/bigquery/views.sql`), `T007` (`worker/src/routes/internal.ts`), `T008` (`worker/src/routes/api.ts`), `T010` (`collector/src/analytics/fixture.ts`), and `T011` (`collector/src/sinks/worker-client.ts`) touch independent files and can run in parallel; `T014` and `T015` test files can run in parallel.
- **Within Phase 4 (US1)**: `T016` (`web/src/api/client.ts`), `T017` (`HeaderBar.tsx`), and `T018` (`PriceIndexReport.tsx`) can run in parallel.
- **Across Phases 5 & 6 (US2 & US3)**: `T023` (`SupplyPulseReport.tsx`), `T024` (`PriceCutsReport.tsx`), `T027` (`AbsorptionReport.tsx`), and `T028` (`CdomDiscountReport.tsx`) are completely independent report components and can all be authored in parallel.

### Parallel Example: Report Components (US2 + US3)

```bash
# Author all four remaining report components concurrently:
Task T023: "Create SupplyPulseReport in web/src/components/analytics/SupplyPulseReport.tsx"
Task T024: "Create PriceCutsReport in web/src/components/analytics/PriceCutsReport.tsx"
Task T027: "Create AbsorptionReport in web/src/components/analytics/AbsorptionReport.tsx"
Task T028: "Create CdomDiscountReport in web/src/components/analytics/CdomDiscountReport.tsx"
```

---

## Implementation Strategy

### MVP First (Phases 1–4: Foundational + US4 + US1)
1. Complete Phase 1 (Setup) + Phase 2 (`packages/shared/src/analytics.schema.ts`).
2. Complete Phase 3 (US4: BigQuery views, collector sync CLI + local fixture, Worker `POST /internal/analytics` & `GET /api/analytics`).
3. Complete Phase 4 (US1: `Список / Тренды` toggle, global filters, 5-tab shell, and `Индекс $/м²` chart + readout bar).
4. **Validate MVP**: Run Docker typecheck/tests + local fixture end-to-end flow.

### Incremental Delivery
5. Add Phase 5 (US2: `Пульс дня` + `Снижения цен`) → test independently.
6. Add Phase 6 (US3: `Ликвидность 7д` + `CDOM и скидки`) → test independently.
7. Complete Phase 7 (Polish, `ui-sdk` / `375px` audit, full Docker verification).
