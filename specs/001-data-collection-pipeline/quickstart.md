# Quickstart Validation Guide: Data Collection & Ingestion Pipeline

**Feature**: `001-data-collection-pipeline`  
**References**: [data-model.md](./data-model.md) · [worker-internal-api.md](./contracts/worker-internal-api.md) · [collector-cli.md](./contracts/collector-cli.md)

## Prerequisites
- Docker Desktop running on host (Node.js is **never** installed on host).
- All commands execute inside the VS Code Dev Container (`mcr.microsoft.com/devcontainers/typescript-node:22`) with `node_modules` mounted on Docker volume `metr-by-node-modules`.
- Zero cloud credentials required for local validation.

## 1. Typecheck & Unit/Contract Tests
Run inside the Dev Container (or via `docker run --rm -v $(pwd):/workspaces/metr-by -v metr-by-node-modules:/workspaces/metr-by/node_modules -w /workspaces/metr-by mcr.microsoft.com/devcontainers/typescript-node:22 ...`):
```bash
npm install
npm run typecheck
npm test
```
**Expected outcome:** 0 TypeScript errors across `packages/shared`, `collector`, and `worker`; all parser, FX-deadband, metro, scoring, deduplication, and snapshot codec tests pass.

## 2. Initialize Local D1 & Start Worker
```bash
npm run db:migrate:local --workspace=worker
npm run dev:worker
```
**Expected outcome:** Local D1 SQLite applies `worker/migrations/0001_init.sql` (verifying ≤ 3 secondary indexes on `listings`) and serves on `http://127.0.0.1:8787`.

## 3. Verify Empty Active State
```bash
curl -s -H "Authorization: Bearer local-dev-token" http://127.0.0.1:8787/internal/state
```
**Expected outcome:** `200 OK` with `"active_count": 0`, `"listings": []`, `"rent_benchmarks": []`.

## 4. Run Local Collector Smoke Sweep
In a second terminal inside the Dev Container:
```bash
npm run collect -- --mode=inc --limit-pages=2 --skip-ai
```
**Expected outcome:**
- Fetches up to 2 pages (~200–400 Minsk listings) politely (~1 req/sec with jitter).
- Logs parsed vs. skipped malformed counts without crashing.
- Pushes chunked deltas to `POST /internal/ingest` (`200 OK`) and refreshes snapshots.
- Writes compressed archives to `./data/warehouse/YYYY-MM-DD/flats_daily_snapshots.ndjson.gz` and `flats_raw_changelog.ndjson.gz`.

## 5. Verify Snapshots & Delta Idempotency
```bash
curl -i http://127.0.0.1:8787/api/snapshot/r1_sec
npm run collect -- --mode=inc --limit-pages=2 --skip-ai
```
**Expected outcome:**
- `GET /api/snapshot/r1_sec` returns `200 OK` with `Cache-Control: public, max-age=21600` and compact columnar JSON.
- Re-running the same smoke sweep immediately uploads near-zero changed listing deltas (proving hash-based delta diffing and FX deadband suppression).
