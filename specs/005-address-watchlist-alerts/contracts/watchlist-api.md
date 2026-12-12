# Contracts: Watchlist REST API, Telegram Push & Web UI

**Feature**: `005-address-watchlist-alerts` | **Date**: 2026-12-12

## 1. Worker REST API (`worker/src/routes/watchlist.ts`)

### `GET /api/watchlist`
- **Auth**: Public (read-only).
- **Headers**: `Cache-Control: no-store`.
- **Response `200 OK`**:
  ```json
  {
    "items": [
      {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "label": "Игоря Лученка ул, 22",
        "street_norm": "игоря лученка",
        "house_norm": "22",
        "yandex_building_key": "минск|игоря лученка|22",
        "lat": 53.8685,
        "lon": 27.5471,
        "radius_m": 75,
        "created_at": "2026-12-12T16:10:00.000Z"
      }
    ]
  }
  ```

### `POST /api/watchlist`
- **Auth**: If `WATCHLIST_ADMIN_TOKEN` is set in Worker env, requires `Authorization: Bearer <token>` (verified with constant-time `timingSafeEquals`); returns `401 { "error": "unauthorized" }` otherwise. If unset, allowed without header.
- **Request Body**:
  ```json
  {
    "label": "Игоря Лученка ул, 22, Минск",
    "yandex_building_key": "минск|игоря лученка|22",
    "lat": 53.8685,
    "lon": 27.5471,
    "radius_m": 75
  }
  ```
- **Responses**:
  - `201 Created`: `{ "item": WatchlistItem, "created": true }`
  - `200 OK` (already watched): `{ "item": WatchlistItem, "created": false }`
  - `400 Bad Request`: `{ "error": "validation_failed" | "invalid_address", "issues"?: [...] }`
  - `401 Unauthorized`: `{ "error": "unauthorized" }`

### `DELETE /api/watchlist/:id`
- **Auth**: Same as `POST /api/watchlist`.
- **Responses**:
  - `200 OK`: `{ "deleted": true, "id": "..." }`
  - `404 Not Found`: `{ "error": "not_found" }`
  - `401 Unauthorized`: `{ "error": "unauthorized" }`

---

## 2. Outbound Telegram Push Contract (`worker/src/notifications/telegram.ts`)

- **Endpoint**: `POST https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`
- **Request JSON**:
  ```json
  {
    "chat_id": "<TELEGRAM_CHAT_ID>",
    "text": "<HTML formatted message>",
    "parse_mode": "HTML",
    "disable_web_page_preview": true
  }
  ```
- **Single-event message format** (when `1 <= events.length <= 5`):
  - **New listing**:
    ```html
    🆕 <b>Новое объявление</b> · Kufar
    📍 Игоря Лученка ул, 22
    2к · 54.2 м² · 8/15 эт.
    💵 <b>$92,500</b> ($1,707/м²)
    🔗 <a href="https://re.kufar.by/vi/...">Открыть на Kufar</a>
    ```
  - **Price change** (drop `📉 Снижение цены` or increase `📈 Повышение цены`):
    ```html
    📉 <b>Снижение цены</b> · Realt.by
    📍 Игоря Лученка ул, 22
    2к · 54.2 м² · 8/15 эт.
    💵 <b>$89,000</b> ($1,642/м²) · -$3,500 (-3.8%)
    🔗 <a href="https://realt.by/sale-flats/object/...">Открыть на Realt.by</a>
    ```
- **Digest message format** (when `events.length > 5`):
  ```html
  🔔 <b>Отслеживаемые адреса: 8 событий</b>

  • 🆕 Игоря Лученка ул, 22 · 2к 54.2м² · $92,500 (Kufar) — <a href="...">ссылка</a>
  • 📉 Брилевская ул, 54 · 1к 38.0м² · $64,000 (-$2,000, -3.0%, Realt.by) — <a href="...">ссылка</a>
  ...
  ```
  (Truncates cleanly with `… и ещё N событий` if approaching Telegram's 4,096-character limit.)

---

## 3. Web UI Component Contracts (`web/src/`)

- **`web/src/api/watchlist.ts`**:
  - `fetchWatchlist(fetcher?)`: `GET /api/watchlist`
  - `createWatchlistItem(input, token?, fetcher?)`: `POST /api/watchlist`
  - `deleteWatchlistItem(id, token?, fetcher?)`: `DELETE /api/watchlist/:id`
  - Custom `WatchlistUnauthorizedError` class on HTTP 401 so UI prompts for token and retries once.
- **`ListingDrawer.tsx`**:
  - Props added: `watchedMatch: WatchlistItem | null`, `watchBusy: boolean`, `onToggleWatch: () => void`.
  - Renders a compact action button in the drawer header/actions row:
    - Unwatched: `Следить за домом`
    - Watched: `В отслеживаемых` (active styling; clicking removes it).
- **`HeaderBar.tsx` + `WatchlistDrawer.tsx`**:
  - `HeaderBar` adds an `Отслеживаемые` button (with count badge when `watchlist.length > 0`) in `.topbar-actions`.
  - `WatchlistDrawer` uses `@ui-sdk/react/drawer`:
    - Search input querying `/api/geocode?q=...` (debounced 250ms) with clickable Minsk suggestions to add an address immediately, plus a fallback "Добавить как введено" button for direct street+house text entry.
    - List of active `WatchlistItem`s with label, optional street-only badge, and remove (`×`) button.
