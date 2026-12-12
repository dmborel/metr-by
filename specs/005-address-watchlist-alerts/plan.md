# Implementation Plan: Address Watchlist & Telegram Alerts

**Branch**: `005-address-watchlist-alerts` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-address-watchlist-alerts/spec.md`

## Summary

Add a single-owner **Address Watchlist** with **push-only Telegram notifications** whenever a newly ingested listing or any price change (drop or increase above the existing FX-jitter deadband) matches a watched Minsk address across both Kufar and Realt.by. Cross-portal address normalization and 3-tier matching live in `packages/shared`; persistence uses two lightweight D1 tables (`address_watchlist` and `watchlist_notifications`, zero new indexes on `listings`); notification evaluation and outbound Telegram `sendMessage` delivery run inside the Worker's `/internal/ingest` path (with burst digesting, idempotent dedup, and graceful local no-op); and management is exposed via REST endpoints (`GET`/`POST`/`DELETE /api/watchlist` with optional `WATCHLIST_ADMIN_TOKEN`) and the Web UI (`ListingDrawer` one-click toggle + `WatchlistDrawer` opened from `HeaderBar` using existing `/api/geocode`).

## Technical Context

**Language/Version**: TypeScript 5.x (strict mode) on Node 22 (Dev Container) and Cloudflare Workers runtime
**Primary Dependencies**: `zod` (`@metr-by/shared`), `hono`/standard Fetch API (`worker`), React 19 + `@ui-sdk/react` (`web`), native `fetch` for Telegram Bot API (zero new npm packages)
**Storage**: Cloudflare D1 (SQLite) — new migration `worker/migrations/0004_watchlist.sql` (`address_watchlist`, `watchlist_notifications`)
**Testing**: `vitest` across `packages/shared`, `worker`, and `web` inside Docker
**Target Platform**: Cloudflare Workers + D1 + Workers Static Assets (production); Wrangler local D1 + Vite dev server (local-first)
**Project Type**: Full-stack TypeScript monorepo (`packages/shared`, `collector`, `worker`, `web`)
**Performance Goals**: Zero overhead on `/internal/ingest` when watchlist is empty; `< 10 ms` D1 overhead per ingest chunk when active; single digest message when `> 5` events trigger
**Constraints**: Cloudflare Free Tier (`$0/mo`), strictly `<= 3` secondary indexes on `listings`, no Telegram webhook/bot commands, no host Node.js installs, local-first without cloud secrets
**Scale/Scope**: Single-owner deployment (~1–50 watched Minsk addresses, evaluated against ~17k active listings during incremental/full sweeps)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Design | Post-Design | Notes |
|-----------|------------|-------------|-------|
| **I. Container-Only Toolchain** | PASS | PASS | All `npm`, `tsc`, `vitest`, and `wrangler` commands run inside Dev Container / Docker with named `metr-by-node-modules` volume. |
| **II. Strict TypeScript & Shared Contracts** | PASS | PASS | `normalizeMinskAddress`, `matchesWatchedAddress`, and Watchlist Zod schemas live in `packages/shared` as the single source of truth. |
| **III. Local-First, Cloud-Ready** | PASS | PASS | Runs locally with zero secrets (`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` unset → graceful no-op; `WATCHLIST_ADMIN_TOKEN` unset → open local writes). |
| **IV. Free-Tier & Budget Discipline** | PASS | PASS | Zero new secondary indexes on `listings`; `ad_id` existence check uses primary key; burst digest (`> 5` events → 1 request) protects Worker subrequest budget; zero new paid services. |
| **V. Verification & Safe Deploys** | PASS | PASS | Unit + integration + UI tests + `npm run typecheck` run inside Docker; no deploys, remote migrations, or pushes without explicit user confirmation. |

## Project Structure

### Documentation (this feature)

```text
specs/005-address-watchlist-alerts/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── watchlist-api.md # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root)

```text
packages/shared/
├── src/
│   ├── watchlist.ts             # NEW: normalizeMinskAddress, matchesWatchedAddress, Watchlist Zod schemas & types
│   └── index.ts                 # EXPORT watchlist helpers & schemas
└── test/
    └── watchlist.test.ts        # NEW: cross-portal address normalization & 3-tier matching tests

worker/
├── migrations/
│   └── 0004_watchlist.sql       # NEW: address_watchlist & watchlist_notifications tables (0 indexes on listings)
├── src/
│   ├── env.ts                   # UPDATE: optional TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, WATCHLIST_ADMIN_TOKEN
│   ├── index.ts                 # UPDATE: route /api/watchlist and /api/watchlist/:id; export timingSafeEquals
│   ├── db/
│   │   ├── ingest.ts            # UPDATE: capture new ad_ids before upsert, trigger watchlist evaluation after commit
│   │   └── watchlist.ts         # NEW: D1 CRUD for address_watchlist + dedup queries for watchlist_notifications
│   ├── notifications/
│   │   ├── telegram.ts          # NEW: HTML message/digest formatter + Bot API sendMessage client
│   │   └── watchlist-alerts.ts  # NEW: match new_listing & price_change events, dedup, dispatch, record sent
│   └── routes/
│       ├── internal.ts          # UPDATE: pass env (Telegram config) into ingestChunk / post-ingest alert hook
│       └── watchlist.ts         # NEW: GET/POST/DELETE /api/watchlist handlers with optional admin token auth
└── test/
    └── watchlist.test.ts        # NEW: CRUD, auth, ingest new/price alerts, dedup, burst digest, local no-op tests

web/
├── src/
│   ├── api/
│   │   └── watchlist.ts         # NEW: REST client + WatchlistUnauthorizedError + localStorage token helper
│   ├── components/
│   │   ├── HeaderBar.tsx        # UPDATE: add compact "Отслеживаемые" button with count badge
│   │   ├── ListingDrawer.tsx    # UPDATE: add one-click "Следить за домом" / "В отслеживаемых" toggle
│   │   └── WatchlistDrawer.tsx  # NEW: drawer/modal to view, add via /api/geocode autocomplete, and remove watches
│   ├── styles/
│   │   └── app.css              # UPDATE: minimal styles for watch toggle button and WatchlistDrawer
│   └── App.tsx                  # UPDATE: manage watchlist state, 401 token prompt/retry, wire HeaderBar & ListingDrawer
└── test/
    └── watchlist.test.tsx       # NEW: ListingDrawer toggle & WatchlistDrawer UI tests
```

**Structure Decision**: Extends the existing 3 active workspaces (`packages/shared`, `worker`, `web`) with zero changes required in `collector/` and zero new third-party dependencies.

## Complexity Tracking

No Constitution violations — table not required.
