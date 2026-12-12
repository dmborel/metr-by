# Contract: Worker Internal & Snapshot HTTP API

**Feature**: `001-data-collection-pipeline`  
**Service**: `worker/` (Cloudflare Worker + D1; local `http://127.0.0.1:8787`)  
**Shared Schemas**: `packages/shared/src/ingest.schema.ts`

## Authentication
- All `/internal/*` routes require `Authorization: Bearer <INTERNAL_INGEST_TOKEN>`.
- Missing or invalid token returns `401 Unauthorized` (`{ "error": "unauthorized" }`).
- Public `/api/*` routes require no auth (read-only edge-cached snapshots and listing details).

---

## 1. `GET /internal/state`
Returns compact current active listing state and rent benchmarks so the collector can compute deltas before uploading.

**Response `200 OK`:**
```json
{
  "generated_at": "2026-12-06T08:00:00.000Z",
  "active_count": 11368,
  "listings": [
    {
      "ad_id": "102938475",
      "price_usd": 68500,
      "first_price_usd": 70000,
      "payload_hash": "a1b2c3...",
      "cluster_id": "c-102938475",
      "first_seen_at": "2026-11-10T09:00:00.000Z",
      "consecutive_misses": 0
    }
  ],
  "rent_benchmarks": [
    {
      "district": "Московский",
      "rooms": 1,
      "median_rent_usd": 420,
      "median_rent_per_m2": 10.5,
      "sample_size": 48,
      "updated_at": "2026-12-01T06:00:00.000Z"
    }
  ]
}
```

---

## 2. `POST /internal/ingest`
Ingests one bounded chunk of deltas (`listings.length <= 250`, recommended `100–200`), price events, cluster updates, AI verdicts, rent benchmarks, and (on `is_final_chunk: true`) precomputed snapshots + miss-retirement reconciliation.

**Request Body:** Validated by `IngestChunkRequestSchema`:
- `run_id`: string
- `run_type`: `'incremental' | 'full_sharded' | 'rent_weekly'`
- `status`: `'ok' | 'partial' | 'failed'`
- `shards_completed`, `shards_expected`: non-negative integers
- `is_final_chunk`: boolean
- `listings`: array of up to 250 `IngestListingDelta` rows (upserted in batches of 50–100 via `json_each(?)`)
- `clusters`: optional array of `ClusterSummary` rows
- `price_events`: array of `IngestPriceEvent` rows
- `ai_verdicts`: array of `IngestAiVerdict` rows
- `rent_benchmarks`: optional array (sent on `rent_weekly` runs)
- `seen_ad_ids`: optional string array (sent on final chunk of complete `full_sharded` `ok` runs to reconcile `consecutive_misses`)
- `snapshots`: optional array of `{ key, body, updated_at }` (sent on `is_final_chunk: true`)

**Lifecycle Guarantee:**
- `consecutive_misses` increments **only** when `is_final_chunk === true`, `run_type === 'full_sharded'`, `status === 'ok'`, and `shards_completed === shards_expected`.
- Listings reaching `consecutive_misses >= 3` transition to `status = 'inactive'`.

**Response `200 OK`:**
```json
{
  "ok": true,
  "run_id": "2026-12-06T08-00-00Z-full",
  "listings_upserted": 150,
  "price_events_inserted": 4,
  "snapshots_updated": 7,
  "listings_inactivated": 12
}
```

---

## 3. `GET /api/snapshot/:key`
Serves one precomputed snapshot (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`, `daily_stats`, `price_events_90d`) directly from the `snapshots` table.

- **Headers:** `Content-Type: application/json`, `Cache-Control: public, max-age=21600`.
- **Errors:** `400` for unknown snapshot key; `404` if snapshot not yet generated.

---

## 4. `GET /api/listing/:id`
Returns full listing details, `listing_price_history`, cluster sibling listings, and optional `ai_verdict` for the slide-over detail drawer.

- **Errors:** `404` if `ad_id` does not exist.
