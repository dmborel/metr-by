import {
  computeEffectiveDropUsd,
  encodeColumnarSnapshot,
  getSnapshotKey,
  isValidMarketPpsm,
  type AllSnapshotKey,
  type DailyStatsSnapshot,
  type ListingSource,
  type RoomCount,
  type SegmentDailyStats,
  type SnapshotKey,
  type SnapshotRow,
} from "@metr-by/shared";

const SNAPSHOT_GZIP_THRESHOLD_BYTES = 1_000_000;

interface ActiveListingRow {
  readonly ad_id: string;
  readonly source: ListingSource | null;
  readonly cluster_id: string;
  readonly price_usd: number | null;
  readonly first_price_usd: number | null;
  readonly rooms: number;
  readonly area_total: number;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly year_built: number | null;
  readonly is_new_build: number;
  readonly is_business_apartment: number;
  readonly district: string | null;
  readonly microdistrict: string | null;
  readonly apartment_complex: string | null;
  readonly address: string | null;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly house_type: string | null;
  readonly flat_repair: string | null;
  readonly metro_station: string | null;
  readonly metro_walk_min: number | null;
  readonly deal_score: number;
  readonly peer_discount_pct: number | null;
  readonly gross_yield_pct: number | null;
  readonly first_seen_at: string;
  readonly cover_image_path: string | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(2))
    : Number(sorted[mid]!.toFixed(2));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function encodeBodyForD1(jsonText: string): Promise<string> {
  const utf8 = new TextEncoder().encode(jsonText);
  if (utf8.byteLength <= SNAPSHOT_GZIP_THRESHOLD_BYTES) {
    return jsonText;
  }
  const stream = new Blob([utf8]).stream().pipeThrough(new CompressionStream("gzip"));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return `gz:${bytesToBase64(compressed)}`;
}

interface SegmentAccumulator {
  activeCount: number;
  ppsm: number[];
  yieldPct: number[];
  cdom: number[];
  hotDeals: number;
}

function createAccumulator(): SegmentAccumulator {
  return { activeCount: 0, ppsm: [], yieldPct: [], cdom: [], hotDeals: 0 };
}

function finalizeSegment(acc: SegmentAccumulator): SegmentDailyStats {
  return {
    active_count: acc.activeCount,
    median_ppsm: median(acc.ppsm),
    median_gross_yield_pct: median(acc.yieldPct),
    median_cdom_days: median(acc.cdom),
    hot_deals_score_80plus: acc.hotDeals,
  };
}

/**
 * Rebuilds all 7 dashboard snapshots (`r1_sec`, `r1_new`, `r2`, `r3`, `r4plus`,
 * `daily_stats`, `price_events_90d`) directly from D1 so hybrid multi-source
 * sweeps (e.g. Realt.by on Cloud Run + Kufar from a non-GCP host) stay combined.
 */
export async function rebuildSnapshotsFromD1(
  db: D1Database,
  generatedAt: string = new Date().toISOString(),
): Promise<number> {
  const [listingsRes, clustersRes, verdictsRes, eventsRes] = await Promise.all([
    db
      .prepare(
        `SELECT ad_id, source, cluster_id, price_usd, first_price_usd, rooms, area_total,
                floor, total_floors, year_built, is_new_build, is_business_apartment,
                district, microdistrict, apartment_complex, address, lat, lon,
                house_type, flat_repair, metro_station, metro_walk_min,
                deal_score, peer_discount_pct, gross_yield_pct, first_seen_at, cover_image_path
         FROM listings
         WHERE status = 'active'`,
      )
      .all<ActiveListingRow>(),
    db.prepare(`SELECT cluster_id, first_seen_at FROM clusters`).all<{
      cluster_id: string;
      first_seen_at: string;
    }>(),
    db.prepare(`SELECT ad_id, verdict FROM ai_verdicts`).all<{
      ad_id: string;
      verdict: string;
    }>(),
    db
      .prepare(
        `SELECT ad_id, cluster_id, observed_at, prev_price_usd, new_price_usd,
                delta_usd, delta_pct, is_alert_worthy
         FROM listing_price_history
         WHERE observed_at >= datetime('now', '-90 days')
         ORDER BY observed_at DESC
         LIMIT 500`,
      )
      .all<{
        ad_id: string;
        cluster_id: string;
        observed_at: string;
        prev_price_usd: number;
        new_price_usd: number;
        delta_usd: number;
        delta_pct: number;
        is_alert_worthy: number;
      }>(),
  ]);

  const nowMs = new Date(generatedAt).getTime();
  const cdomByCluster = new Map<string, number>();
  for (const c of clustersRes.results) {
    const startMs = new Date(c.first_seen_at).getTime();
    const days = Number.isFinite(startMs) ? Math.max(0, Math.floor((nowMs - startMs) / 86_400_000)) : 0;
    cdomByCluster.set(c.cluster_id, days);
  }

  const verdictByAd = new Map<string, string>();
  for (const v of verdictsRes.results) {
    verdictByAd.set(v.ad_id, v.verdict);
  }

  const buckets: Record<SnapshotKey, SnapshotRow[]> = {
    r1_sec: [],
    r1_new: [],
    r2: [],
    r3: [],
    r4plus: [],
  };

  const flatsAcc = createAccumulator();
  const bizAcc = createAccumulator();

  for (const l of listingsRes.results) {
    const ppsm =
      l.price_usd !== null && l.area_total > 0 ? Math.round(l.price_usd / l.area_total) : null;
    let cdom = cdomByCluster.get(l.cluster_id);
    if (cdom === undefined) {
      const startMs = new Date(l.first_seen_at).getTime();
      cdom = Number.isFinite(startMs) ? Math.max(0, Math.floor((nowMs - startMs) / 86_400_000)) : 0;
    }

    const isNewBuild = l.is_new_build === 1;
    const isBiz = l.is_business_apartment === 1;
    const acc = isBiz ? bizAcc : flatsAcc;

    acc.activeCount++;
    if (ppsm !== null && isValidMarketPpsm(l.price_usd, l.area_total)) acc.ppsm.push(ppsm);
    if (l.gross_yield_pct !== null) acc.yieldPct.push(l.gross_yield_pct);
    acc.cdom.push(cdom);
    if (l.deal_score >= 80) acc.hotDeals++;

    const totalDropUsd = computeEffectiveDropUsd(l.first_price_usd, l.price_usd, l.area_total);
    const key = getSnapshotKey(l.rooms as RoomCount, isNewBuild);

    buckets[key].push({
      ad_id: l.ad_id,
      source: l.source ?? "kufar",
      cluster_id: l.cluster_id,
      price_usd: l.price_usd as SnapshotRow["price_usd"],
      ppsm,
      rooms: l.rooms,
      area_total: l.area_total,
      floor: l.floor,
      total_floors: l.total_floors,
      year_built: l.year_built,
      is_new_build: isNewBuild,
      is_business_apartment: isBiz,
      district: l.district,
      microdistrict: l.microdistrict,
      apartment_complex: l.apartment_complex,
      address: l.address,
      lat: l.lat,
      lon: l.lon,
      house_type: l.house_type,
      flat_repair: l.flat_repair,
      metro_station: l.metro_station,
      metro_walk_min: l.metro_walk_min,
      cdom_days: cdom,
      deal_score: l.deal_score,
      peer_discount_pct: l.peer_discount_pct,
      total_drop_usd: totalDropUsd,
      gross_yield_pct: l.gross_yield_pct,
      cover_image_path: l.cover_image_path,
      ai_verdict: verdictByAd.get(l.ad_id) ?? null,
    });
  }

  const payloads: Array<{ key: AllSnapshotKey; json: string }> = [];

  for (const key of ["r1_sec", "r1_new", "r2", "r3", "r4plus"] as const) {
    const sorted = buckets[key].sort((a, b) => b.deal_score - a.deal_score);
    const col = encodeColumnarSnapshot(key, sorted, generatedAt);
    payloads.push({ key, json: JSON.stringify(col) });
  }

  const flatsStats = finalizeSegment(flatsAcc);
  const bizStats = finalizeSegment(bizAcc);
  const dailyStats: DailyStatsSnapshot = {
    generated_at: generatedAt,
    active_count: flatsStats.active_count,
    total_active_count: flatsStats.active_count + bizStats.active_count,
    median_ppsm: flatsStats.median_ppsm,
    median_gross_yield_pct: flatsStats.median_gross_yield_pct,
    median_cdom_days: flatsStats.median_cdom_days,
    hot_deals_score_80plus: flatsStats.hot_deals_score_80plus,
    flats: flatsStats,
    business_apartments: bizStats,
  };
  payloads.push({ key: "daily_stats", json: JSON.stringify(dailyStats) });

  const priceEvents = eventsRes.results.map((e) => ({
    ...e,
    is_alert_worthy: e.is_alert_worthy === 1,
  }));
  payloads.push({
    key: "price_events_90d",
    json: JSON.stringify({
      generated_at: generatedAt,
      count: priceEvents.length,
      events: priceEvents,
    }),
  });

  let updated = 0;
  for (const snap of payloads) {
    const body = await encodeBodyForD1(snap.json);
    await db
      .prepare(
        `INSERT INTO snapshots (key, body, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
      )
      .bind(snap.key, body, generatedAt)
      .run();
    updated++;
  }

  return updated;
}
