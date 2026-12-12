# Research & Technical Decisions: Minsk Real Estate Data Collection & Ingestion Pipeline

**Feature**: `001-data-collection-pipeline`  
**Date**: 2026-12-06

## 1. Runtime & Containerized Toolchain
- **Decision:** All-TypeScript monorepo (`npm workspaces`, Node 22, `strict: true`, `noUncheckedIndexedAccess: true`) running exclusively inside `mcr.microsoft.com/devcontainers/typescript-node:22` with `node_modules` isolated in the Docker named volume `metr-by-node-modules`.
- **Rationale:** Satisfies Constitution Principles I & II; shares exact Zod schemas, branded domain types, Kufar parser, FX deadband, Deal Score, and snapshot codec across `packages/shared`, `collector`, and `worker` with zero schema drift; uses the already-cached Dev Container image on Debian Bookworm (`glibc`), where `sharp` installs prebuilt Linux binaries cleanly.
- **Alternatives considered:** Rust collector (`collector-rs`) — rejected because collector wall-clock time (~75–90s) is 95% rate-limit bound (~1 req/sec to Kufar), and Rust required duplicating all Worker/shared schemas plus hand-rolling GCP/Gemini REST auth.

## 2. Kufar API Collection Strategy & Host Placement
- **Decision:** 10-shard full sweep (`GET https://api.kufar.by/search-api/v2/search/rendered-paginated?cat=1010&typ=sell&rgn=7&size=200&lang=ru&cur=USD`) partitioning `(rooms, condition)` and splitting 1-room new-builds (`rms=v.or:1&cnd=2`) into 4 explicit integer USD buckets (`0..60000`, `60001..68000`, `68001..76000`, `76001..99999999`), paginated via `pit` cursor tokens at `~1 req/sec` with jitter. Parse `ads` individually via Zod `safeParse`. Run `collector/` locally in Dev Container (and later on a non-blocked regional/BY host or local Docker cron).
- **Rationale:** Live-verified against `api.kufar.by`: open `prc` bounds return HTTP 422; omitting `cur=USD` interprets bounds as BYN kopecks; 1-room new-builds (~6.6k ads) exceed Kufar's 5k pagination cap unless sharded; `pit` cursors guarantee zero overlap across 90s+ sweeps. Verified via Cloud Run smoke tests that both `europe-north1` and `us-central1` receive HTTP 403 (GCP ASN block), whereas local requests return HTTP 200.
- **Alternatives considered:** GCP Cloud Run Jobs / Google Colab — rejected due to verified GCP ASN HTTP 403 and ToS/cron constraints. Cloudflare Workers Free — rejected for full collector due to 50 subrequests/invocation and 10ms CPU caps.

## 3. Two-Level Deduplication & Visual Hashing
- **Decision:** Tier-1 structural blocking (`yandex_building_key + rooms + floor + |Δarea| <= 1.0 m²`, ~150m Haversine fallback; hard vetoes on floor mismatch and `is_new_build`) followed by lazy Tier-2 visual hashing on secondary-market candidates only (≤ 5 photos/ad from `rms.kufar.by/v1/list_thumbs_2x/{path}`), using `sharp` to decode/crop (full + center-80% crop) into grayscale raw buffers + pure-TS 64-bit dHash and 2D-DCT pHash, template-image DF filter (`>= 4` distinct `ad_id`s excluded), Hamming distance `<= 8` on `>= 2` non-template images, and Union-Find with a cluster diameter guard.
- **Rationale:** `sharp` (`libvips` + `libjpeg-turbo` SIMD) decodes ~82 KB JPEGs in milliseconds; lazy execution on secondary-market Tier-1 pairs avoids downloading photos for ~90%+ of listings; template-image DF filtering prevents false merges on developer renders or agency watermarks.
- **Alternatives considered:** Pure-JS JPEG decoder (`jpeg-js`) — slower and higher memory usage; eager hashing of all 11k listings — unnecessary bandwidth and latency.

## 4. Write-Frugal Cloudflare Worker & D1 Ingestion
- **Decision:** Local D1 SQLite via `wrangler dev --local` / remote Cloudflare D1 Free. Strictly **≤ 3 secondary indexes** on `listings`: `(yandex_building_key, rooms, floor)`, `(status, is_new_build)`, `(cluster_id)`. No `raw_payload_json` in D1. Collector fetches compact active state from `GET /internal/state` and sends chunked deltas (100–200 rows/request) to `POST /internal/ingest`, which upserts via `json_each(?)` (50–100 rows per SQL statement). Precomputed compact columnar snapshots (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, `price_events_90d`) live in a 7-row `snapshots` table served with `Cache-Control: public, max-age=21600`.
- **Rationale:** Keeps steady-state writes ~9.1k/day (9.1% of D1 Free's 100k/day cap), Day-1 backfill ~68.5k writes, DB growth ~68 MB/yr (13.6% of 500 MB cap), and dashboard reads at ~0 D1 reads/user via Cloudflare Edge Cache.
- **Alternatives considered:** Individual row `INSERT`/`UPDATE` statements — blows through D1 write/query limits on backfill; querying `listings` directly per dashboard load — wastes D1 read quota and increases latency.

## 5. Pluggable Historical Warehouse (Local-First → GCP BigQuery)
- **Decision:** Define a `WarehouseSink` interface in `collector/src/sinks/warehouse.ts`. Default `WAREHOUSE_SINK=local` writes gzipped NDJSON (`flats_daily_snapshots.ndjson.gz`, `flats_raw_changelog.ndjson.gz`) into `./data/warehouse/YYYY-MM-DD/`. Production `WAREHOUSE_SINK=gcp` uploads the identical `.ndjson.gz` files to a GCS staging bucket (14-day lifecycle) and triggers free BigQuery Batch Load jobs (`@google-cloud/storage`, `@google-cloud/bigquery`).
- **Rationale:** Zero cloud credentials needed for local Dev Container development; BigQuery Batch Load is free (unlike paid Streaming Inserts) and stays well under BigQuery Always Free 10 GB storage (~3.1 GB/yr).
- **Alternatives considered:** Storing raw JSON in D1 — violates 500 MB D1 Free cap; BigQuery Streaming Inserts — incurs unnecessary per-GB write fees.

## 6. Optional Gemini 2.5 Flash Shortlist Analysis
- **Decision:** Run multimodal Gemini 2.5 Flash analysis (text + up to 4 thumbnails) only on top ~30–40 shortlisted deals (`deal_score >= 75`) that lack a fresh verdict for their current `payload_hash`. When `GEMINI_API_KEY` is unset or `--skip-ai` is passed, skip cleanly with zero errors.
- **Rationale:** Keeps daily token usage within Gemini Free Tier or ~$0.30–$0.80/mo while allowing offline/zero-key local pipeline runs.
- **Alternatives considered:** Analyzing all listings — cost-prohibitive and unnecessary for overpriced listings.
