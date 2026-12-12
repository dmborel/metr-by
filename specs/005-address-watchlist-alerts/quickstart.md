# Quickstart Validation: Address Watchlist & Telegram Alerts

**Feature**: `005-address-watchlist-alerts` | **Date**: 2026-12-12

## Prerequisites
- Running inside the VS Code Dev Container (`mcr.microsoft.com/devcontainers/typescript-node:22`) or Docker with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`.
- Dependencies installed (`npm ci` inside container).

## 1. Apply Local D1 Migration
```bash
npm run db:migrate:local --workspace=@metr-by/worker
```
Verify `address_watchlist` and `watchlist_notifications` exist and `listings` still has strictly `<= 3` secondary indexes.

## 2. Run Typecheck & Automated Tests
```bash
npm run typecheck
npm test
```
Expected:
- `packages/shared`: unit tests pass for `normalizeMinskAddress` and `matchesWatchedAddress` (Kufar vs Realt.by street formatting, `ё`/`е`, corps/letters, street-only watches, 75 m geo fallback, non-matching neighbor house numbers).
- `worker`: integration tests pass for watchlist CRUD (`GET`/`POST`/`DELETE`), optional `WATCHLIST_ADMIN_TOKEN` enforcement, ingest `new_listing` + `price_change` (drops and increases) Telegram dispatch via mocked `fetch`, idempotent dedup on retry, pre-existing listing suppression, burst digest (`> 5` events → 1 message), and local no-op when Telegram env vars are unset.
- `web`: component tests pass for `ListingDrawer` watch toggle and `WatchlistDrawer` add/remove flows.

## 3. Manual End-to-End Check (Local Dev)
1. Start local Worker & Web dev servers:
   ```bash
   npm run dev:worker
   npm run dev:web
   ```
2. Open the Web UI:
   - Click any listing → click **"Следить за домом"** in `ListingDrawer` → button switches to **"В отслеживаемых"**.
   - Click **"Отслеживаемые"** in the header → verify the watched building appears, add another Minsk address via autocomplete, reload the page, and confirm persistence.
3. Optional real Telegram test (local `.dev.vars` — never commit):
   - Add `TELEGRAM_BOT_TOKEN=...` and `TELEGRAM_CHAT_ID=...` to `worker/.dev.vars`.
   - Restart `dev:worker` and POST a synthetic new listing or price-change chunk to `POST /internal/ingest` matching the watched address; verify the formatted message arrives in Telegram and a duplicate POST sends nothing.
