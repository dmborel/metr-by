# Quickstart Validation Guide: Realt.by Minsk Flat-Sale Data Source & Cross-Portal Deduplication

**Feature**: `004-realt-by-source`
**Date**: 2026-12-12

All commands run inside Docker / Dev Container with `-v metr-by-node-modules:/workspaces/metr-by/node_modules`.

## 1. Apply Local D1 Migration
Apply `worker/migrations/0003_listing_source.sql` to local D1 (`npm run db:migrate:local --workspace=@metr-by/worker`) and confirm `PRAGMA index_list(listings)` still has strictly ≤ 3 secondary indexes.

## 2. Automated Typecheck & Tests
Run inside Docker:
- `npm run typecheck`
- `npm test`

Expected coverage:
- **`packages/shared`**: unit tests for `extractRealtBootstrapFromHtml`, `parseRealtAd` (BYN/EUR/USD conversion, enum mapping, missing/unknown enum fallback, malformed ad safety, Realt.by Minsk World business-apartment address matching), `kufarThumbUrl` passthrough for `https://cdn.realt.by/...`, and columnar snapshot v6 encode/decode + v5 fallback.
- **`collector`**: tests for cross-portal Tier-1 dedup (`kufar` + `realt` matching on same `(rooms, floor, area, geo <= 150m)`), source-tagged warehouse archiving (`flats_raw_changelog` + `realt_metadata.json.gz`), and `--source` CLI config parsing.
- **`worker`**: tests for source-isolated `consecutive_misses` retirement (Realt.by `full_sharded` `ok` sweep never increments misses on Kufar rows and vice versa) and `GET /api/listing/realt%3A...`.
- **`web`**: tests for `Realt.by` drawer attribution/link, cluster sibling portal labels, and Realt.by URL search parsing.

## 3. Live Dry-Run & Local Sweep Verification
1. Dry-run 1 page of Realt.by politely inside Docker:
   - `node collector/dist/src/index.js --mode=full --source=realt --limit-pages=1 --skip-images --skip-ai --dry-run`
   - Confirm bootstrap FX rates + category-5 enum counts log cleanly and ~100 listings parse with 0 crashes.
2. Run a local sweep against local Worker (`http://127.0.0.1:8787`) and verify:
   - Raw Realt.by JSON payloads appear in `data/warehouse/YYYY-MM-DD/` alongside `realt_metadata.json.gz`.
   - Local D1 `listings` contains both `source = 'kufar'` and `source = 'realt'` rows with 0 raw JSON stored in D1.
   - Opening a Realt.by listing in the Web UI displays `Realt.by #<code>`, working images, and `Открыть на Realt.by`.
