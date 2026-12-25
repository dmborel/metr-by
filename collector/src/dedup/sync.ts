import { BigQuery } from "@google-cloud/bigquery";
import {
  asUsdDollars,
  type DedupClusterAssignment,
  type IngestCluster,
  type NormalizedListing,
  type RoomCount,
} from "@metr-by/shared";
import type { CollectorConfig } from "../config.js";
import { WorkerClient } from "../sinks/worker-client.js";
import { buildClusters } from "./cluster.js";
import { findTier1CandidatePairs } from "./tier1.js";
import {
  loadImageHashCache,
  saveImageHashCache,
  verifyTier2Pairs,
  type Tier2CacheStats,
} from "./tier2.js";

const DEDUP_APPLY_CHUNK_SIZE = 150;

interface BigQueryDedupRow {
  readonly ad_id: string;
  readonly source: string | null;
  readonly cluster_id: string | null;
  readonly price_usd: number | string | null;
  readonly rooms: number | string;
  readonly area_total: number | string;
  readonly area_snb: number | string | null;
  readonly floor: number | string | null;
  readonly total_floors: number | string | null;
  readonly is_new_build: boolean;
  readonly address: string | null;
  readonly yandex_building_key: string | null;
  readonly lat: number | string | null;
  readonly lon: number | string | null;
  readonly first_seen_at: string | { value: string } | null;
  readonly image_paths: readonly string[] | null;
}

function toTimestampString(val: string | { value: string } | null | undefined, fallback: string): string {
  if (!val) return fallback;
  if (typeof val === "string") return val;
  if (typeof val === "object" && typeof val.value === "string") return val.value;
  return fallback;
}

function toNullableNumber(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function toRoomCount(val: number | string): RoomCount {
  const n = Math.round(Number(val));
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 4) return 4;
  return 5;
}

function mapRowToStubListing(row: BigQueryDedupRow, nowIso: string): NormalizedListing {
  const lat = toNullableNumber(row.lat);
  const lon = toNullableNumber(row.lon);
  const price = toNullableNumber(row.price_usd);
  const floor = toNullableNumber(row.floor);
  const totalFloors = toNullableNumber(row.total_floors);
  const area = toNullableNumber(row.area_total) ?? 1;
  const areaSnb = toNullableNumber(row.area_snb);
  const imagePaths = Array.isArray(row.image_paths)
    ? row.image_paths.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];

  return {
    ad_id: String(row.ad_id),
    source: row.source === "realt" ? "realt" : "kufar",
    ad_link: "",
    price_usd: price !== null ? asUsdDollars(Math.round(price)) : null,
    price_byn: null,
    currency: "USD",
    rooms: toRoomCount(row.rooms),
    area_total: area,
    area_snb: areaSnb !== null && areaSnb > 0 ? areaSnb : null,
    area_living: null,
    area_kitchen: null,
    floor: floor !== null ? Math.round(floor) : null,
    total_floors: totalFloors !== null ? Math.round(totalFloors) : null,
    year_built: null,
    is_new_build: Boolean(row.is_new_build),
    is_business_apartment: false,
    house_type: null,
    flat_repair: null,
    ceiling_height: null,
    balcony: null,
    bathroom: null,
    district: null,
    microdistrict: null,
    apartment_complex: null,
    distance_to_center_km: null,
    address: row.address ?? null,
    yandex_building_key: row.yandex_building_key ?? null,
    geo: lat !== null && lon !== null ? { lat, lon } : null,
    metro_station: null,
    metro_walk_min: null,
    subject: "",
    body_short: null,
    cover_image_path: imagePaths[0] ?? null,
    image_paths: imagePaths,
    company_ad: false,
    account_id: null,
    seller_name: null,
    trademark: null,
    vat_number: null,
    list_time: toTimestampString(row.first_seen_at, nowIso),
    payload_hash: "",
  };
}

export async function fetchActiveSecondaryListingsFromBigQuery(
  config: CollectorConfig,
): Promise<readonly BigQueryDedupRow[]> {
  if (!config.gcpProjectId) {
    throw new Error("GCP_PROJECT_ID is required for --mode=dedup");
  }
  const bq = new BigQuery({
    projectId: config.gcpProjectId,
    location: config.bqLocation,
  });
  const ds = `${config.gcpProjectId}.${config.bqDataset}`;

  const query = `
    WITH latest_snap AS (
      SELECT
        ad_id,
        source,
        cluster_id,
        price_usd,
        rooms,
        area_total,
        area_snb,
        floor,
        total_floors,
        is_new_build,
        address,
        yandex_building_key,
        lat,
        lon,
        first_seen_at
      FROM \`${ds}.v_daily_latest\`
      WHERE snapshot_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 2 DAY)
        AND status = 'active'
        AND NOT is_new_build
        AND floor IS NOT NULL
      QUALIFY ROW_NUMBER() OVER (
        PARTITION BY ad_id
        ORDER BY snapshot_date DESC, last_seen_at DESC
      ) = 1
    ),
    latest_raw AS (
      SELECT ad_id, raw_payload
      FROM \`${ds}.flats_raw_changelog\`
      WHERE snapshot_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 45 DAY)
      QUALIFY ROW_NUMBER() OVER (
        PARTITION BY ad_id
        ORDER BY observed_at DESC
      ) = 1
    )
    SELECT
      s.ad_id,
      s.source,
      s.cluster_id,
      s.price_usd,
      s.rooms,
      s.area_total,
      s.area_snb,
      s.floor,
      s.total_floors,
      s.is_new_build,
      s.address,
      s.yandex_building_key,
      s.lat,
      s.lon,
      s.first_seen_at,
      CASE
        WHEN s.source = 'realt' THEN ARRAY(
          SELECT JSON_VALUE(img)
          FROM UNNEST(JSON_QUERY_ARRAY(r.raw_payload, '$.images')) AS img WITH OFFSET pos
          WHERE pos < 5 AND JSON_VALUE(img) IS NOT NULL
        )
        ELSE ARRAY(
          SELECT JSON_VALUE(img, '$.path')
          FROM UNNEST(JSON_QUERY_ARRAY(r.raw_payload, '$.images')) AS img WITH OFFSET pos
          WHERE pos < 5 AND JSON_VALUE(img, '$.path') IS NOT NULL
        )
      END AS image_paths
    FROM latest_snap s
    LEFT JOIN latest_raw r USING (ad_id)
  `;

  const [rows] = await bq.query({ query, location: config.bqLocation });
  return rows as BigQueryDedupRow[];
}

export async function runDedupSync(config: CollectorConfig): Promise<void> {
  const nowIso = new Date().toISOString();
  const rows = await fetchActiveSecondaryListingsFromBigQuery(config);

  const listings: NormalizedListing[] = [];
  const currentClusterByAd = new Map<string, string>();
  const priorFirstSeenByAd = new Map<string, string>();

  for (const row of rows) {
    const adId = String(row.ad_id);
    listings.push(mapRowToStubListing(row, nowIso));
    currentClusterByAd.set(adId, row.cluster_id ?? `c-${adId}`);
    priorFirstSeenByAd.set(adId, toTimestampString(row.first_seen_at, nowIso));
  }

  const tier1Pairs = findTier1CandidatePairs(listings);
  const pathHashCache = loadImageHashCache(config.dedupHashCachePath);
  const cacheStats: Tier2CacheStats = { hits: 0, misses: 0 };
  console.log(
    `[dedup-sync] fetched active_secondary=${listings.length} tier1_pairs=${tier1Pairs.length} cached_hashes=${pathHashCache.size}`,
  );

  const verifiedPairs = config.skipImages
    ? []
    : await verifyTier2Pairs(tier1Pairs, undefined, pathHashCache, cacheStats, {
        maxNewDownloads: 2500,
        maxDurationMs: 180_000,
        logProgress: true,
      });

  if (!config.skipImages) {
    saveImageHashCache(config.dedupHashCachePath, pathHashCache);
  }

  const clustering = buildClusters(listings, verifiedPairs, priorFirstSeenByAd, nowIso);

  const changedAssignments: DedupClusterAssignment[] = [];
  const changedClusterIds = new Set<string>();
  for (const [adId, newClusterId] of clustering.clusterIdByAd.entries()) {
    const prevClusterId = currentClusterByAd.get(adId);
    if (prevClusterId !== newClusterId) {
      changedAssignments.push({ ad_id: adId, cluster_id: newClusterId });
      changedClusterIds.add(newClusterId);
    }
  }

  const multiClusters = clustering.clusters.filter((c) => c.member_count > 1);
  const clustersToUpsert: IngestCluster[] = clustering.clusters
    .filter((c) => c.member_count > 1 || changedClusterIds.has(c.cluster_id))
    .map((c) => ({
      cluster_id: c.cluster_id,
      canonical_ad_id: c.canonical_ad_id,
      first_seen_at: c.first_seen_at,
      member_count: c.member_count,
      min_price_usd: c.min_price_usd,
      max_price_usd: c.max_price_usd,
      updated_at: c.updated_at,
    }));

  let listingsUpdated = 0;
  let clustersUpserted = 0;
  let snapshotsUpdated = 0;

  if (!config.dryRun) {
    const workerClient = new WorkerClient(config.workerUrl, config.internalIngestToken);
    if (changedAssignments.length > 0 || clustersToUpsert.length > 0) {
      const totalChunks = Math.max(
        1,
        Math.ceil(changedAssignments.length / DEDUP_APPLY_CHUNK_SIZE),
        Math.ceil(clustersToUpsert.length / DEDUP_APPLY_CHUNK_SIZE),
      );
      for (let i = 0; i < totalChunks; i++) {
        const assignSlice = changedAssignments.slice(
          i * DEDUP_APPLY_CHUNK_SIZE,
          (i + 1) * DEDUP_APPLY_CHUNK_SIZE,
        );
        const clusterSlice = clustersToUpsert.slice(
          i * DEDUP_APPLY_CHUNK_SIZE,
          (i + 1) * DEDUP_APPLY_CHUNK_SIZE,
        );
        const resp = await workerClient.postDedupApply({
          assignments: assignSlice,
          clusters: clusterSlice,
          rebuild_snapshots: false,
        });
        listingsUpdated += resp.listings_updated;
        clustersUpserted += resp.clusters_upserted;
      }
    }

    // Rebuild snapshots once at the end of the pipeline in its own dedicated Worker request
    const rebuildResp = await workerClient.postDedupApply({
      assignments: [],
      clusters: [],
      rebuild_snapshots: true,
    });
    snapshotsUpdated = rebuildResp.snapshots_updated;
  }

  console.log(
    `[dedup-sync] active_secondary=${listings.length} tier1_pairs=${tier1Pairs.length} verified_pairs=${verifiedPairs.length} multi_clusters=${multiClusters.length} cache_hits=${cacheStats.hits} cache_misses=${cacheStats.misses} changed_ads=${changedAssignments.length} d1_updated=${listingsUpdated} clusters_upserted=${clustersUpserted} snapshots=${snapshotsUpdated}`,
  );
}
