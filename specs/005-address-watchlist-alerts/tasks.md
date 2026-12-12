---

description: "Actionable, dependency-ordered task list for Address Watchlist & Telegram Alerts"
---

# Tasks: Address Watchlist & Telegram Alerts

**Input**: Design documents from `/specs/005-address-watchlist-alerts/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/watchlist-api.md](./contracts/watchlist-api.md), [quickstart.md](./quickstart.md)

**Tests**: Included for core normalization/matching, Worker CRUD + Telegram notification dispatch, and Web UI flows per Constitution Principle V (`npm run typecheck` and `npm test` inside Docker).

**Organization**: Tasks are grouped by user story (with P1 cross-portal matching and Telegram alerts first, followed by P2 Web UI flows) so each increment is independently testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- All file paths are repository-relative

---

## Phase 1: Setup (Schema & Environment)

**Purpose**: Add D1 tables (with zero new indexes on `listings`) and Worker secret typings.

- [X] T001 Create D1 migration `worker/migrations/0004_watchlist.sql` defining `address_watchlist` (`address_watchlist.id`, `address_watchlist.label`, `address_watchlist.street_norm`, `address_watchlist.house_norm`, `address_watchlist.yandex_building_key`, `address_watchlist.lat`, `address_watchlist.lon`, `address_watchlist.radius_m`, `address_watchlist.created_at` and unique index on `(street_norm, COALESCE(house_norm, ''))` per `data-model.md`) and `watchlist_notifications` (`watchlist_notifications.id`, `watchlist_notifications.watch_id`, `watchlist_notifications.ad_id`, `watchlist_notifications.event_type`, `watchlist_notifications.price_usd`, `watchlist_notifications.sent_at` and unique dedup index per `data-model.md`), leaving `listings` untouched (strictly `<= 3` secondary indexes).
- [X] T002 [P] Extend `WorkerEnv` in `worker/src/env.ts` with optional `TELEGRAM_BOT_TOKEN?: string`, `TELEGRAM_CHAT_ID?: string`, and `WATCHLIST_ADMIN_TOKEN?: string`.

---

## Phase 2: Foundational (Shared Contracts & Watchlist D1/API Layer)

**Purpose**: Establish shared Zod contracts and the Worker watchlist CRUD API needed by both Telegram alerting and Web UI stories.

**⚠️ CRITICAL**: Must complete before User Story phases begin.

- [X] T003 Create `packages/shared/src/watchlist.ts` defining `NormalizedMinskAddress`, `WatchlistItem`, `WatchlistMatchCandidate`, `CreateWatchlistRequestSchema` (validating `CreateWatchlistRequest.label`, `CreateWatchlistRequest.yandex_building_key`, `CreateWatchlistRequest.lat`, `CreateWatchlistRequest.lon`, `CreateWatchlistRequest.radius_m` per `data-model.md`), and response schemas, and re-export from `packages/shared/src/index.ts`.
- [X] T004 [P] Export `timingSafeEquals` from `worker/src/index.ts` (or extract to a small helper in `worker/src/env.ts`) so both `/internal/*` and `/api/watchlist` share constant-time Bearer token comparison.
- [X] T005 Implement D1 watchlist persistence helpers (`listWatchlist`, `findWatchlistByStreetHouse`, `createWatchlistItem`, `deleteWatchlistItem`, `hasSentNotification`, `recordSentNotifications`) in `worker/src/db/watchlist.ts` matching `data-model.md` constraints.
- [X] T006 Implement `GET /api/watchlist`, `POST /api/watchlist`, and `DELETE /api/watchlist/:id` handlers in `worker/src/routes/watchlist.ts` per `contracts/watchlist-api.md` (with optional `WATCHLIST_ADMIN_TOKEN` Bearer auth on `POST`/`DELETE`, idempotent `200` on duplicate address, `Cache-Control: no-store` on `GET`), and wire routes in `worker/src/index.ts`.

**Checkpoint**: Watchlist CRUD API and shared schemas are ready; user stories can proceed.

---

## Phase 3: User Story 2 - Cross-Portal Address Matching (Priority: P1)

**Goal**: Reliably normalize and match Minsk addresses across both Kufar and Realt.by formats using building key, normalized street+house (or street-only), and 75 m geo proximity fallback.

**Independent Test**: Run `packages/shared` unit tests covering Kufar vs Realt.by street formatting, `ё`/`е` folding, corps/letter suffixes, street-only watches, 75 m geo fallback, and non-matching neighboring house numbers.

### Implementation & Tests for User Story 2

- [X] T007 [US2] Implement `normalizeMinskAddress(address)` and 3-tier `matchesWatchedAddress(listing, watch)` (exact `yandex_building_key`, normalized `(street_norm, house_norm)` / street-only, and Haversine `<= radius_m` fallback reusing distance math from `packages/shared/src/metro.ts`) in `packages/shared/src/watchlist.ts`.
- [X] T008 [P] [US2] Add unit tests in `packages/shared/test/watchlist.test.ts` verifying cross-portal Kufar/Realt.by address equivalence, `ё`/`е`, city/street-type stripping, corps (`22` vs `22к1` vs `22к2`, `8С`), street-only matches, geo proximity within/outside `radius_m`, and missing-address/missing-geo safety.

**Checkpoint**: User Story 2 is independently verified via unit tests.

---

## Phase 4: User Story 1 - Receive Telegram Alerts for New Listings & Price Changes (Priority: P1) 🎯 MVP

**Goal**: Detect new listings and any price changes (drops and increases above the FX deadband) during `/internal/ingest`, deduplicate against `watchlist_notifications`, and push concise HTML Telegram notifications (or a single digest when `> 5` events trigger), gracefully no-oping when Telegram secrets are unset.

**Independent Test**: Run Worker integration tests posting synthetic `IngestChunkRequest` payloads (new listing, price drop, price increase, pre-existing listing, retry duplicate, `> 5` burst, and unconfigured Telegram) with mocked `fetch` and verify exact Telegram calls and `watchlist_notifications` rows.

### Implementation & Tests for User Story 1

- [X] T009 [P] [US1] Implement Telegram HTML escaping, single-event message formatting (`🆕 Новое объявление`, `📉 Снижение цены`, `📈 Повышение цены`), burst digest formatting (`> 5` events capped under 4,096 chars), and `sendTelegramMessage` (`POST https://api.telegram.org/bot<token>/sendMessage`) in `worker/src/notifications/telegram.ts` per `contracts/watchlist-api.md`.
- [X] T010 [US1] Implement `evaluateAndSendWatchlistAlerts` in `worker/src/notifications/watchlist-alerts.ts`: load `address_watchlist` (early exit if empty), match truly new listings (`first_seen_at >= watch.created_at`) and `payload.price_events` (both drops and increases), deduplicate against `watchlist_notifications`, dispatch individual or digest Telegram messages (no-op with log if `TELEGRAM_BOT_TOKEN` or `TELEGRAM_CHAT_ID` is unset), and record delivered rows only on HTTP 200 without throwing into ingest.
- [X] T011 [US1] Update `ingestChunk` in `worker/src/db/ingest.ts` and `handlePostInternalIngest` in `worker/src/routes/internal.ts` to query existing `ad_id`s before the batch upsert (using primary key `ad_id IN (SELECT value FROM json_each(?))`) when watches exist, pass newly inserted listings + `payload.price_events` to `evaluateAndSendWatchlistAlerts` after D1 writes complete, and wrap dispatch in `try/catch` so Telegram failures never fail ingestion.
- [X] T012 [P] [US1] Add Worker integration tests in `worker/test/watchlist.test.ts` covering CRUD (`GET`/`POST`/`DELETE`), `WATCHLIST_ADMIN_TOKEN` enforcement (set vs unset), new-listing alerts, price-drop & price-increase alerts, backfill suppression (`first_seen_at < watch.created_at`), idempotent retry dedup, burst digest (`> 5` events → 1 Telegram call), Telegram error resilience, and unconfigured local no-op.

**Checkpoint**: Full backend MVP (Watchlist CRUD + Cross-Portal Matching + Telegram Push Alerts) works and is tested end-to-end.

---

## Phase 5: User Story 3 - One-Click Building Watch Toggle from Listing Details (Priority: P2)

**Goal**: Let users watch/unwatch a listing's building with a single click inside `ListingDrawer`, prompting for the admin token once if `401` is returned.

**Independent Test**: Render `ListingDrawer` with an unwatched listing, click `"Следить за домом"`, confirm `POST /api/watchlist` payload includes `address`, `yandex_building_key`, `lat`, `lon` and button changes to `"В отслеживаемых"`; click again and confirm `DELETE /api/watchlist/:id`.

### Implementation for User Story 3

- [X] T013 [P] [US3] Create `web/src/api/watchlist.ts` implementing `fetchWatchlist`, `createWatchlistItem`, `deleteWatchlistItem`, `WatchlistUnauthorizedError`, and `localStorage` (`metr_watchlist_token`) get/set helpers per `contracts/watchlist-api.md`.
- [X] T014 [US3] Wire watchlist state (`watchlist`, `loading`, `toggleWatchForListing`, `addWatch`, `removeWatch`, and automatic 401 `window.prompt` token capture + retry) in `web/src/App.tsx`.
- [X] T015 [US3] Add the one-click `"Следить за домом"` / `"В отслеживаемых"` toggle button to `web/src/components/ListingDrawer.tsx` using `matchesWatchedAddress` against loaded watchlist items, and add compact button styles to `web/src/styles/app.css`.

**Checkpoint**: Users can watch/unwatch any building directly from `ListingDrawer`.

---

## Phase 6: User Story 4 - View, Add via Autocomplete, and Remove Watched Addresses (Priority: P2)

**Goal**: Provide a dedicated `Отслеживаемые` drawer accessible from `HeaderBar` to view all watched addresses, add new Minsk addresses via existing `/api/geocode` autocomplete (or direct text), and remove watched addresses.

**Independent Test**: Open `WatchlistDrawer` from `HeaderBar`, search for a Minsk address via mocked `/api/geocode`, select a suggestion to add it, confirm it appears in the list, and click remove to delete it.

### Implementation & Tests for User Story 4

- [X] T016 [US4] Create `web/src/components/WatchlistDrawer.tsx` using `@ui-sdk/react/drawer`: debounced `/api/geocode` autocomplete input (plus direct "Добавить" fallback), list of watched addresses with street-only badge when `house_norm === null`, empty state, error banner, and delete button per item.
- [X] T017 [US4] Add compact `"Отслеживаемые"` button (with active count badge) to `web/src/components/HeaderBar.tsx`, wire `WatchlistDrawer` open/close state in `web/src/App.tsx`, and add drawer styles in `web/src/styles/app.css`.
- [X] T018 [P] [US4] Add Web UI component tests in `web/test/watchlist.test.tsx` covering `ListingDrawer` one-click watch/unwatch toggle, 401 admin-token prompt/retry flow, and `WatchlistDrawer` autocomplete add & delete flows.

**Checkpoint**: All 4 user stories are implemented and independently testable.

---

## Phase 7: Polish & Cross-Cutting Verification

**Purpose**: Verify local migration, full monorepo typecheck, test suite, and constitution guardrails inside Docker.

- [X] T019 Apply `worker/migrations/0004_watchlist.sql` to local D1 (`npm run db:migrate:local --workspace=@metr-by/worker`) inside Docker and verify `listings` still has strictly `<= 3` secondary indexes.
- [X] T020 Run full `npm run typecheck` and `npm test` across all workspaces inside Docker and verify all checks pass per `specs/005-address-watchlist-alerts/quickstart.md`.

---

## Dependencies & Execution Order

### Phase Dependencies
- **Phase 1 (Setup)** → **Phase 2 (Foundational)** → **Phase 3 (US2: Matching)** → **Phase 4 (US1: Telegram Alerts)**
- **Phase 5 (US3: ListingDrawer Toggle)** and **Phase 6 (US4: WatchlistDrawer)** depend on **Phase 2** and **Phase 3** (`matchesWatchedAddress`), and can run in parallel with **Phase 4**.
- **Phase 7 (Polish & Verification)** runs after all desired stories complete.

### Parallel Opportunities
- `T001` and `T002` (Phase 1) can run in parallel.
- `T003` and `T004` (Phase 2) can run in parallel.
- `T009` and `T012` (Phase 4) can run in parallel with `T013` (Phase 5).
- `T018` (Web tests) can run as soon as `T015`–`T017` are complete.

### Suggested MVP Scope
- **MVP**: Phases 1–4 (`T001`–`T012`) — delivers full cross-portal address matching, Watchlist REST API, and push-only Telegram alerts on ingest.
- **Full Feature**: Add Phases 5–7 (`T013`–`T020`) — delivers one-click `ListingDrawer` watching and the `HeaderBar` `WatchlistDrawer` UI.
