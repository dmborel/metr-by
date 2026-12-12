# Research: Address Watchlist & Telegram Alerts

**Feature**: `005-address-watchlist-alerts` | **Date**: 2026-12-12

## Decision 1: Cross-Portal Minsk Address Normalization & Matching

- **Decision**: Implement a pure 3-tier matcher in `packages/shared/src/watchlist.ts` (`normalizeMinskAddress` + `matchesWatchedAddress`):
  1. **Building key**: exact case-insensitive trimmed `yandex_building_key` match when both the watch and listing have non-empty values.
  2. **Normalized street + house/corps**:
     - Strip city/region noise (`минск`, `г. минск`, `беларусь`, `минская область`).
     - Fold `ё` → `е`, lowercase, remove quotes/extra punctuation.
     - Remove street-type tokens anywhere in the string (`ул`, `улица`, `пр`, `пр-т`, `проспект`, `пер`, `переулок`, `б-р`, `бульвар`, `пл`, `площадь`, `наб`, `набережная`, `тракт`, `шоссе`, `ш`, `проезд`, `пр-д`, `туп`, `тупик`) and house markers (`д`, `дом`).
     - Extract trailing or comma-separated house/corps identifier (e.g., `22`, `22к1`, `22/1`, `8с`, `22 к. 1` → normalized to `22к1`, `22/1`, `8с`).
     - Match when `watch.street_norm === listing.street_norm` AND (`watch.house_norm === null` for street-only watches OR `watch.house_norm === listing.house_norm`).
  3. **Geo proximity fallback**: Haversine distance (`packages/shared/src/metro.ts` or shared helper) `<= watch.radius_m` (default `75` m) when both watch and listing have valid `(lat, lon)`.
- **Rationale**: Kufar provides `yandex_building_key` and formats addresses like `"Игоря Лученка ул, 22, Минск"`, whereas Realt.by sets `yandex_building_key: null` and formats addresses like `"ул. Игоря Лученка, 22"` or `"г. Минск, ул. Игоря Лученка, д. 22"`. Combining exact building key, canonical `(street_norm, house_norm)`, and 75 m geo fallback ensures 100% cross-portal coverage without false positives on neighboring buildings.
- **Alternatives considered**:
  - *`yandex_building_key`-only matching*: Rejected because Realt.by listings have `yandex_building_key: null`.
  - *Substring `LIKE` queries in D1*: Rejected because it causes full table scans, breaks on word-order differences (`ул. X` vs `X ул`), and matches house `2` inside `22`.

## Decision 2: Detecting New Listings & Price Changes in Worker Ingest

- **Decision**: Detect both events inside `worker/src/db/ingest.ts` during `ingestChunk` (with Telegram dispatch invoked right after the D1 writes succeed, wrapped in `try/catch` so Telegram errors never fail ingestion):
  - **Early exit**: Load `SELECT * FROM address_watchlist` once per `ingestChunk`. If `0` watches exist, skip all watchlist queries and matching immediately.
  - **New listings**: Before running the `INSERT INTO listings ... ON CONFLICT` batch upsert, query existing `ad_id`s for the incoming `payload.listings` using `SELECT ad_id FROM listings WHERE ad_id IN (SELECT value FROM json_each(?))`. Any incoming listing whose `ad_id` is not in the existing set AND whose `first_seen_at >= watch.created_at` is a candidate `new_listing` event.
  - **Price changes**: Inspect `payload.price_events` (already filtered by the collector's FX-jitter deadband `|Δ| >= $250 AND |Δ%| >= 1.0%`, covering both drops and increases). Look up the corresponding listing from `payload.listings` (or D1 fallback if not in the same chunk) and match against `address_watchlist`.
- **Rationale**: Keeps `collector/` completely unchanged, guarantees zero extra D1 indexes on `listings` (the `ad_id` lookup uses the primary key), and handles both Kufar and Realt.by uniformly.
- **Alternatives considered**:
  - *Evaluating watchlist inside `collector/`*: Rejected because `collector/` does not own D1 state directly and would require adding another internal endpoint to fetch/write watchlist notification logs.
  - *Cloudflare Queue / Cron polling*: Rejected as unnecessary complexity and extra bindings on Cloudflare Free Tier when `ingestChunk` already receives exact deltas and price events.

## Decision 3: Outbound Telegram Delivery, Idempotency & Burst Control

- **Decision**: Use standard `fetch()` against `https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/sendMessage` with `parse_mode: "HTML"` and `disable_web_page_preview: true`.
  - **HTML escaping**: Escape `&`, `<`, `>` in dynamic strings (`address`, `ad_link`) to prevent Telegram 400 parse errors.
  - **Idempotency**: Before sending, filter candidates against `watchlist_notifications` using `(watch_id, ad_id, event_type, price_usd)`. Only insert into `watchlist_notifications` (`INSERT OR IGNORE`) *after* `sendMessage` returns HTTP 200, so transient Telegram failures do not permanently suppress an alert.
  - **Burst digest**: If `> 5` unsent events qualify in a single ingest batch, render a single HTML digest message (up to ~3,800 chars, safely under Telegram's 4,096-char limit) and send 1 HTTP request, then record all included events in `watchlist_notifications`.
  - **Local no-op**: If `env.TELEGRAM_BOT_TOKEN` or `env.TELEGRAM_CHAT_ID` is empty/undefined, log a concise `[watchlist] telegram unconfigured; skipping N alerts` line and return without error.
- **Rationale**: Outbound `sendMessage` requires zero inbound webhook setup, zero extra dependencies, respects Cloudflare Worker subrequest limits, and works cleanly in local dev without secrets.
- **Alternatives considered**:
  - *MarkdownV2 formatting*: Rejected because MarkdownV2 requires escaping 18+ punctuation characters (including `.`, `-`, `(`, `)`) which is error-prone for Russian addresses and prices.

## Decision 4: Watchlist Write Protection & Web UI Flow

- **Decision**:
  - `GET /api/watchlist` is public (returns watched addresses list, `Cache-Control: no-store`).
  - `POST /api/watchlist` and `DELETE /api/watchlist/:id` check `Authorization: Bearer <token>` against `env.WATCHLIST_ADMIN_TOKEN` using the existing `timingSafeEquals` helper in `worker/src/index.ts`. If `env.WATCHLIST_ADMIN_TOKEN` is unset (local dev), writes are allowed without a token.
  - In `web/`, add a lightweight `useWatchlist` hook (or state in `App.tsx`) that loads `/api/watchlist` once on startup, exposes `isWatched(listing)`, `addWatch(...)`, and `removeWatch(id)`, and prompts via `window.prompt` (saving to `localStorage["metr_watchlist_token"]`) if a write returns HTTP 401, then automatically retries.
  - Reuse `@ui-sdk/react/drawer` (already used by `ListingDrawer` and `FiltersSheet`) for `WatchlistDrawer`, and reuse `/api/geocode` for Minsk address autocomplete.
- **Rationale**: Reuses existing UI primitives and geocoding endpoint, keeps bundle size tiny, works frictionlessly in local dev, and protects production writes against public abuse without introducing a full user-auth system.
- **Alternatives considered**:
  - *Full OAuth / Cloudflare Access*: Rejected as overkill for a single-owner watchlist; Cloudflare Access can still be layered in front later with zero code changes.
