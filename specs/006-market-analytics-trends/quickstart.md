# Quickstart Validation Guide: Minsk Market Analytics ("Тренды")

**Feature**: `006-market-analytics-trends`  
**Date**: 2026-12-15

All Node/npm/Wrangler commands MUST run inside the Dev Container or Docker with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`.

## 1. Prerequisites

- Docker running on host (or inside the VS Code Dev Container).
- Local D1 database initialized via existing Worker migrations (no new migrations required for `analytics_v1`).

## 2. Typecheck & Automated Tests

```bash
docker run --rm \
  -v "$(pwd)":/workspaces/metr-by \
  -v metr-by-node-modules:/workspaces/metr-by/node_modules \
  -w /workspaces/metr-by \
  mcr.microsoft.com/devcontainers/typescript-node:22 \
  sh -c "npm run typecheck && npm test"
```

**Expected outcome**:
- All workspace typechecks (`packages/shared`, `collector`, `worker`, `web`) pass with 0 errors.
- Unit tests pass for:
  - `AnalyticsPayloadSchema` validation & edge cases (`packages/shared`)
  - `POST /internal/analytics` (auth, schema validation, D1 `snapshots` upsert) and `GET /api/analytics` (`200` + `Cache-Control: public, max-age=21600`, `404` when empty) (`worker`)
  - Collector analytics assembly, dry-run, and fixture sync (`collector`)
  - `HeaderBar` `Список / Тренды` toggle, global filters, all 5 Russian report tabs, tap-to-inspect SVG chart readout bar, and empty state (`web`)

## 3. Local End-to-End Flow (Zero Cloud Credentials)

1. Start local Worker + Vite dev server inside Docker.
2. Verify empty state before sync:
   - `GET http://127.0.0.1:8787/api/analytics` returns `404` `{ "error": "analytics_not_found" }` with `Cache-Control: no-store`.
   - Open the web UI, switch to `Тренды`, and confirm the Russian empty state renders cleanly without affecting `Список`.
3. Push local fixture snapshot:
   ```bash
   npm run sync:analytics -w @metr-by/collector -- --local-fixture
   ```
4. Verify cached response:
   - `GET http://127.0.0.1:8787/api/analytics` returns `200` with `Cache-Control: public, max-age=21600` and payload size `< 150 KB`.
5. Verify mobile UI at `375px` viewport width:
   - Toggle `Список / Тренды` in `HeaderBar`.
   - Cycle through all 5 Russian tabs (`Индекс $/м²`, `Пульс дня`, `Снижения цен`, `Ликвидность 7д`, `CDOM и скидки`) and all 3 global filter controls (`Квартиры / Бизнес-апарты`, `Все / Втор. / Нов.`, `Все / Kufar / Realt`).
   - Tap multiple points/bars on each inline SVG chart and confirm the readout bar above the chart updates immediately.
   - Confirm zero horizontal overflow (`document.documentElement.scrollWidth <= 375`).

## 4. Production BigQuery Views & Sync (Requires Explicit User Confirmation)

1. Apply `infra/bigquery/views.sql` to `metr-by-prod` (`metr_by` dataset in `europe-north1`):
   ```bash
   bq query --use_legacy_sql=false --location=europe-north1 < infra/bigquery/views.sql
   ```
2. Run a dry-run sync against production BigQuery to verify payload shape and byte size:
   ```bash
   GCP_PROJECT_ID=metr-by-prod BQ_DATASET=metr_by npm run sync:analytics -w @metr-by/collector -- --dry-run
   ```
3. Push to Worker (only after explicit user confirmation):
   ```bash
   GCP_PROJECT_ID=metr-by-prod BQ_DATASET=metr_by WORKER_URL=<prod-url> INTERNAL_INGEST_TOKEN=<token> \
     npm run sync:analytics -w @metr-by/collector
   ```
