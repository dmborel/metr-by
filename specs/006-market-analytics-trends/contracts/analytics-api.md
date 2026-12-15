# Interface Contracts: Minsk Market Analytics ("Тренды")

**Feature**: `006-market-analytics-trends`  
**Date**: 2026-12-15

## 1. Internal Sync Endpoint: `POST /internal/analytics`

Stores a precomputed, strictly validated `AnalyticsPayload` in the D1 `snapshots` table under key `'analytics_v1'`.

- **Authentication**: `Authorization: Bearer <INTERNAL_INGEST_TOKEN>` (reuses existing `isAuthorizedInternal` constant-time check in `worker/src/index.ts`).
- **Content-Type**: `application/json`
- **Request Body**: `AnalyticsPayload` validated by `AnalyticsPayloadSchema` (`@metr-by/shared`).

### Responses

- **`200 OK`**:
  ```json
  {
    "ok": true,
    "key": "analytics_v1",
    "as_of_date": "2026-12-15",
    "updated_at": "2026-12-15T08:05:12.345Z",
    "bytes": 48120
  }
  ```
- **`400 Bad Request`** (invalid JSON or Zod validation failure — existing stored snapshot is NOT modified):
  ```json
  {
    "error": "validation_failed",
    "issues": [ ... ]
  }
  ```
- **`401 Unauthorized`** (missing or invalid bearer token):
  ```json
  {
    "error": "unauthorized"
  }
  ```

---

## 2. Public Read Endpoint: `GET /api/analytics`

Serves the precomputed `'analytics_v1'` snapshot from D1 `snapshots` with edge/browser caching. Subject to the same optional Microsoft OIDC gate as all other `/api/*` routes when `MS_CLIENT_ID` is configured.

- **Method**: `GET`
- **Query Params**: None (all filter slices are embedded in the compact precomputed payload).

### Responses

- **`200 OK`**:
  - Headers:
    - `Content-Type: application/json; charset=utf-8`
    - `Cache-Control: public, max-age=21600`
    - `X-Snapshot-Updated-At: <ISO 8601 updated_at>`
  - Body: `AnalyticsPayload` JSON (`version: 1`, `generated_at`, `as_of_date`, and the 5 report datasets).
- **`404 Not Found`** (no `'analytics_v1'` snapshot has been synced yet):
  - Headers:
    - `Content-Type: application/json; charset=utf-8`
    - `Cache-Control: no-store`
  - Body:
    ```json
    {
      "error": "analytics_not_found"
    }
    ```

---

## 3. Collector CLI Interface

Daily precomputation & push step in `collector/`:

- **Command**:
  ```bash
  # Live BigQuery sync (queries 5 views in dataset metr_by and POSTs to Worker)
  npm run sync:analytics -w @metr-by/collector

  # Dry-run (queries and validates payload, prints byte size & counts, skips POST)
  npm run sync:analytics -w @metr-by/collector -- --dry-run

  # Local-first fixture sync (no GCP credentials required, pushes deterministic fixture to local Worker)
  npm run sync:analytics -w @metr-by/collector -- --local-fixture
  ```
- **Environment Variables**:
  - `WORKER_URL` (default `http://127.0.0.1:8787`)
  - `INTERNAL_INGEST_TOKEN` (default `local-dev-token`)
  - `GCP_PROJECT_ID` (required for live BigQuery mode)
  - `BQ_DATASET` (default `metr_by`)
  - `BQ_LOCATION` (default `europe-north1`)

---

## 4. UI Interaction Contract (`web/`)

- **Header Switcher**: `@ui-sdk/react/segmented-control` in `HeaderBar` with items `value="list"` (`Список`) and `value="trends"` (`Тренды`).
- **Global Filters** (rendered inside `AnalyticsView`, using `@ui-sdk/react/segmented-control`):
  - Segment: `flats` (`Квартиры`) | `business_apartments` (`Бизнес-апарты`) — default `flats`
  - Build type: `all` (`Все`) | `secondary` (`Втор.`) | `new_build` (`Нов.`) — default `all`
  - Source: `all` (`Все`) | `kufar` (`Kufar`) | `realt` (`Realt`) — default `all`
- **Report Tabs** (using `@ui-sdk/react/tabs`):
  - `price_index` (`Индекс $/м²`) — default
  - `supply_pulse` (`Пульс дня`)
  - `price_cuts` (`Снижения цен`)
  - `absorption` (`Ликвидность 7д`)
  - `cdom` (`CDOM и скидки`)
- **Chart Readout Contract**:
  - Every inline SVG chart (`PriceIndexChart`, `SupplyPulseChart`, `PriceCutChart`) renders a readout bar immediately above the SVG showing the active point's date and metrics in `.num` tabular numerals.
  - Default active point is the latest period; tapping/clicking or focusing any point/bar updates the readout bar immediately without floating hover tooltips.
- **Proportional Bars**:
  - `Ликвидность 7д` and `CDOM и скидки` use `@ui-sdk/react/progress` styled via `[data-slot]` and `--progress-value`.
