# Workspace Rules (`metr-by`)

Minsk Real Estate Analytics & Deal Finder (`https://github.com/dmborel/metr-by.git`) — an all-TypeScript monorepo running local-first in a VS Code Dev Container and deploying to Cloudflare Free + GCP (`metr-by-prod`).

## Mandatory Guardrails
- **Never install Node on the host:** Run all `npm`, `tsc`, `wrangler`, and test commands inside the Dev Container (`mcr.microsoft.com/devcontainers/typescript-node:22`) or Docker.
- **Keep `node_modules` off the Mac host:** Always mount the Docker named volume `-v metr-by-node-modules:/workspaces/metr-by/node_modules` when running Docker commands from the host so packages and Linux `sharp` binaries stay inside Docker.
- **Always confirm before deploying or pushing:** Never run `git push origin main`, `wrangler deploy`, remote D1 migrations, or destructive GCP changes without explicit user confirmation.
- **Respect Kufar API politeness & compliance:** Send browser `User-Agent`, `Origin: https://re.kufar.by`, `Referer: https://re.kufar.by/`, `Accept-Encoding: gzip`; throttle `~1 req/sec` with jitter; never bypass WAFs or CAPTCHAs. *(Verified: GCP Cloud Run receives HTTP 403 from `api.kufar.by` due to GCP ASN blocking; scheduled collection runs keyless on GitHub Actions via `.github/workflows/sync-pipeline.yml`.)*
- **Keep Git commits clean:** Never commit `node_modules/`, `dist/`, `.wrangler/`, `data/`, `.env`, or `.dev.vars`.
- **UI, Design Mockups & Copy:** Before editing `web/`, creating HTML design mockups, or writing Telegram UI copy, read `docs/design/ui-guidelines.md` and `.agents/skills/ui-sdk/SKILL.md` (strict `ui-sdk` primitives, Russian UI copy, mobile-first `672px` layout, lightweight inline SVG charts).

## Locked-In Stack & Architecture
- **Monorepo (npm workspaces, strict TypeScript):**
  - `packages/shared` (`@metr-by/shared`): pure TS + Zod domain types (`UsdDollars`, `GeoPoint`), per-ad lenient Kufar parser, Minsk Metro Haversine, FX deadband, Deal Score, columnar snapshot codec, Worker/Collector API contracts.
  - `collector/`: Node 22 + strict TS + Zod + `sharp` (10-shard Kufar sweep, weekly rent sweep, Tier-1/Tier-2 pHash/dHash dedup, Cluster CDOM, Gemini 2.5 Flash shortlist analysis, pluggable `LocalFsSink` / `GcpBigQuerySink`).
  - `worker/`: Cloudflare Worker + D1 (SQLite) + Workers Static Assets (`GET /internal/state`, `POST /internal/ingest`, `GET /api/snapshot/:key`, `GET /api/listing/:id`, `POST /api/ai/ask`, Telegram alerts).
  - `web/`: Vite + React + `@ui-sdk/react` (`vercel-labs/ui`, pinned versions) + plain modern CSS (`[data-slot]` / CSS custom properties), built into static assets served by the Worker.

## Hard Budget & Data Rules
- **Cloudflare Free Tier (\$0/mo):**
  - Keep **≤ 3 secondary indexes** on D1 `listings`: `(yandex_building_key, rooms, floor)`, `(status, is_new_build)`, `(cluster_id)`. Never index `size` or `year_built` or store `raw_payload_json` in D1.
  - Batch upserts via `json_each(?)` (50–100 rows/query).
  - Serve dashboard data from the D1 `snapshots` table (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, `price_events_90d`, `analytics_v1`) with `ETag` + `Cache-Control: private, no-cache` (`304 Not Modified`).
- **GCP (`metr-by-prod`, hard cap ≤ \$10/mo):**
  - Stage `.ndjson.gz` in GCS (14-day lifecycle) and load into BigQuery (`flats_daily_snapshots`, `flats_raw_changelog`) using **free Batch Load jobs only** — never paid Streaming Inserts.
- **Kufar & Price Logic:**
  - Always pass `cur=USD` and explicit integer `prc` bounds (`0`, `99999999`) — open bounds return HTTP 422.
  - Parse ads individually (`safeParse`) so one malformed ad never fails a 200-ad page.
  - FX-jitter deadband: record price history only on `|Δ| ≥ $250` or `|Δ%| ≥ 1.0%`; alert on `Δ ≤ -$1,000`, `Δ% ≤ -3.0%`, or cumulative drop `≥ 5.0%`.
  - Increment `consecutive_misses` only on `run_type = 'full_sharded'` with `status = 'ok'` and `shards_completed == shards_expected`; mark inactive at `≥ 3` misses.

## Spec-Driven Workflow (Spec Kit)
This repo is initialized with GitHub Spec Kit (`--integration agy`). For new features or major changes, use the skills in `.agents/skills/speckit-*` (`speckit-constitution`, `speckit-specify`, `speckit-plan`, `speckit-tasks`, `speckit-implement`) and keep `.specify/memory/constitution.md` aligned with these rules.
