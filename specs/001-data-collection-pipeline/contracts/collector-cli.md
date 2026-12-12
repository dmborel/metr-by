# Contract: Collector CLI & Warehouse Sink

**Feature**: `001-data-collection-pipeline`  
**Service**: `collector/` (`npm run collect --workspace=collector -- [flags]`)

## CLI Modes & Flags
| Flag | Values | Default | Behavior |
|---|---|---|---|
| `--mode` | `inc` \| `full` \| `rent` | `inc` | `inc`: recent sale pages; `full`: 10-shard complete Minsk sale sweep; `rent`: weekly long-term rental sweep |
| `--limit-pages` | positive integer | unlimited | Caps pages fetched per shard (for fast local smoke tests) |
| `--skip-ai` | boolean flag | `false` | Skips Gemini 2.5 Flash shortlist analysis even if `GEMINI_API_KEY` is set |
| `--skip-images` | boolean flag | `false` | Skips Tier-2 thumbnail downloads (runs Tier-1 blocking only) |
| `--dry-run` | boolean flag | `false` | Fetches, parses, dedups, and scores without writing to Worker or Warehouse |

## 10-Shard Full Sale Plan (`--mode=full`)
All queries include `cat=1010&typ=sell&rgn=7&size=200&lang=ru&cur=USD`:
1. `rms=v.or:1&cnd=1` (1k secondary)
2. `rms=v.or:1&cnd=2&prc=r:0,60000` (1k new-build bucket 1)
3. `rms=v.or:1&cnd=2&prc=r:60001,68000` (1k new-build bucket 2)
4. `rms=v.or:1&cnd=2&prc=r:68001,76000` (1k new-build bucket 3)
5. `rms=v.or:1&cnd=2&prc=r:76001,99999999` (1k new-build bucket 4)
6. `rms=v.or:2&cnd=1` (2k secondary)
7. `rms=v.or:2&cnd=2` (2k new-build)
8. `rms=v.or:3&cnd=1` (3k secondary)
9. `rms=v.or:3&cnd=2` (3k new-build)
10. `rms=v.or:4,5` (4k + 5+k combined)

## Environment Variables
- `WORKER_URL` (default `http://127.0.0.1:8787`)
- `INTERNAL_INGEST_TOKEN` (default `local-dev-token` in local mode)
- `WAREHOUSE_SINK` (`local` default | `gcp`)
- `LOCAL_WAREHOUSE_DIR` (default `./data/warehouse`)
- `GCP_PROJECT_ID`, `GCS_STAGING_BUCKET`, `BQ_DATASET` (required only when `WAREHOUSE_SINK=gcp`)
- `GEMINI_API_KEY` (optional; if empty, AI batch step logs a skip notice and succeeds)

## Exit Codes
- `0`: Run completed (`status: 'ok'`, or `dry-run` succeeded)
- `1`: Fatal configuration error, Worker ingest rejection, or complete sweep failure
- `2`: Partial sweep (`shards_completed < shards_expected`; safe data archived, misses NOT incremented)
