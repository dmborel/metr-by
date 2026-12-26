import {
  ANALYTICS_SNAPSHOT_KEY,
  AnalyticsPayloadSchema,
  DedupApplyRequestSchema,
  IngestChunkRequestSchema,
  type AnalyticsSyncResponse,
  type DedupApplyResponse,
  type InternalStateResponse,
} from "@metr-by/shared";
import { ingestChunk } from "../db/ingest.js";
import { rebuildSnapshotsFromD1 } from "../db/snapshots.js";
import { sendDailyDigest, sendWeeklyDigest } from "../notifications/daily-digest.js";
import { jsonResponse, type WorkerEnv } from "../env.js";

export async function handleGetInternalState(env: WorkerEnv): Promise<Response> {
  const listingsRes = await env.DB.prepare(
    `SELECT
       l.ad_id,
       l.source,
       l.price_usd,
       l.first_price_usd,
       l.payload_hash,
       l.cluster_id,
       l.first_seen_at,
       l.consecutive_misses,
       EXISTS (
         SELECT 1 FROM listing_price_history h WHERE h.ad_id = l.ad_id
       ) AS has_price_history
     FROM listings l
     WHERE l.status = 'active'`,
  ).all<{
    ad_id: string;
    source: "kufar" | "realt";
    price_usd: number | null;
    first_price_usd: number | null;
    payload_hash: string;
    cluster_id: string;
    first_seen_at: string;
    consecutive_misses: number;
    has_price_history: number;
  }>();

  const rentRes = await env.DB.prepare(
    `SELECT district, rooms, median_rent_usd, median_rent_per_m2, sample_size, updated_at
     FROM rent_benchmarks`,
  ).all<{
    district: string;
    rooms: number;
    median_rent_usd: number;
    median_rent_per_m2: number;
    sample_size: number;
    updated_at: string;
  }>();

  const body: InternalStateResponse = {
    generated_at: new Date().toISOString(),
    active_count: listingsRes.results.length,
    listings: listingsRes.results.map((r) => ({
      ad_id: r.ad_id,
      source: r.source,
      price_usd: r.price_usd,
      first_price_usd: r.first_price_usd,
      payload_hash: r.payload_hash,
      cluster_id: r.cluster_id,
      first_seen_at: r.first_seen_at,
      consecutive_misses: r.consecutive_misses,
      has_price_history: Boolean(r.has_price_history),
    })),
    rent_benchmarks: rentRes.results,
  };

  return jsonResponse(body, 200);
}

export async function handlePostInternalIngest(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const parsed = IngestChunkRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: "validation_failed",
        issues: parsed.error.issues.slice(0, 10),
      },
      400,
    );
  }

  const result = await ingestChunk(env.DB, parsed.data, env);
  return jsonResponse(result, 200);
}

export async function handlePostRebuildSnapshots(env: WorkerEnv): Promise<Response> {
  const updated = await rebuildSnapshotsFromD1(env.DB);
  return jsonResponse({ ok: true, snapshots_updated: updated }, 200);
}

export async function handlePostDailyDigest(env: WorkerEnv): Promise<Response> {
  const result = await sendDailyDigest(env);
  return jsonResponse(
    {
      ok: true,
      period: "daily",
      sent: result.sent,
      skipped_unconfigured: result.skippedUnconfigured,
      flats_active: result.metrics.flatsActive,
    },
    200,
  );
}

export async function handlePostWeeklyDigest(env: WorkerEnv): Promise<Response> {
  const result = await sendWeeklyDigest(env);
  return jsonResponse(
    {
      ok: true,
      period: "weekly",
      sent: result.sent,
      skipped_unconfigured: result.skippedUnconfigured,
      flats_active: result.metrics.flatsActive,
    },
    200,
  );
}

export async function handlePostInternalAnalytics(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const parsed = AnalyticsPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: "validation_failed",
        issues: parsed.error.issues.slice(0, 10),
      },
      400,
    );
  }

  const body = JSON.stringify(parsed.data);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO snapshots (key, body, updated_at) VALUES (?, ?, ?)`,
  )
    .bind(ANALYTICS_SNAPSHOT_KEY, body, updatedAt)
    .run();

  const response: AnalyticsSyncResponse = {
    ok: true,
    key: ANALYTICS_SNAPSHOT_KEY,
    as_of_date: parsed.data.as_of_date,
    updated_at: updatedAt,
    bytes: new TextEncoder().encode(body).byteLength,
  };
  return jsonResponse(response, 200);
}

export async function handlePostDedupApply(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const parsed = DedupApplyRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse(
      {
        error: "validation_failed",
        issues: parsed.error.issues.slice(0, 10),
      },
      400,
    );
  }

  const { assignments, clusters, rebuild_snapshots } = parsed.data;
  let listingsUpdated = 0;
  let clustersUpserted = 0;

  const ASSIGN_BATCH = 50;
  for (let i = 0; i < assignments.length; i += ASSIGN_BATCH) {
    const batchJson = JSON.stringify(assignments.slice(i, i + ASSIGN_BATCH));
    const res = await env.DB.prepare(
      `UPDATE listings
       SET cluster_id = (
         SELECT json_extract(j.value, '$.cluster_id')
         FROM json_each(?) j
         WHERE json_extract(j.value, '$.ad_id') = listings.ad_id
       )
       WHERE ad_id IN (SELECT json_extract(value, '$.ad_id') FROM json_each(?))`,
    )
      .bind(batchJson, batchJson)
      .run();
    listingsUpdated += Number(res.meta?.changes ?? 0);
  }

  const CLUSTER_BATCH = 75;
  for (let i = 0; i < clusters.length; i += CLUSTER_BATCH) {
    const batch = clusters.slice(i, i + CLUSTER_BATCH);
    await env.DB.prepare(
      `INSERT INTO clusters (
         cluster_id, canonical_ad_id, first_seen_at, member_count,
         min_price_usd, max_price_usd, updated_at
       )
       SELECT
         json_extract(value, '$.cluster_id'),
         json_extract(value, '$.canonical_ad_id'),
         json_extract(value, '$.first_seen_at'),
         json_extract(value, '$.member_count'),
         json_extract(value, '$.min_price_usd'),
         json_extract(value, '$.max_price_usd'),
         json_extract(value, '$.updated_at')
       FROM json_each(?)
       WHERE true
       ON CONFLICT(cluster_id) DO UPDATE SET
         canonical_ad_id = excluded.canonical_ad_id,
         first_seen_at = MIN(clusters.first_seen_at, excluded.first_seen_at),
         member_count = excluded.member_count,
         min_price_usd = excluded.min_price_usd,
         max_price_usd = excluded.max_price_usd,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(batch))
      .run();
    clustersUpserted += batch.length;
  }

  let snapshotsUpdated = 0;
  if (rebuild_snapshots) {
    snapshotsUpdated = await rebuildSnapshotsFromD1(env.DB);
  }

  const response: DedupApplyResponse = {
    ok: true,
    listings_updated: listingsUpdated,
    clusters_upserted: clustersUpserted,
    snapshots_updated: snapshotsUpdated,
  };
  return jsonResponse(response, 200);
}
