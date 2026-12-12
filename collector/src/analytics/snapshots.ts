import {
  computeEffectiveDropUsd,
  encodeColumnarSnapshot,
  getSnapshotKey,
  isValidMarketPpsm,
  type AllSnapshotKey,
  type DailyStatsSnapshot,
  type IngestListingDelta,
  type IngestPriceEvent,
  type RoomCount,
  type SegmentDailyStats,
  type SnapshotKey,
  type SnapshotRow,
} from "@metr-by/shared";

export interface BuiltSnapshot {
  readonly key: AllSnapshotKey;
  readonly body: string;
  readonly updated_at: string;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(2))
    : Number(sorted[mid]!.toFixed(2));
}

interface SegmentAccumulator {
  activeCount: number;
  ppsm: number[];
  yieldPct: number[];
  cdom: number[];
  hotDeals: number;
}

function createAccumulator(): SegmentAccumulator {
  return {
    activeCount: 0,
    ppsm: [],
    yieldPct: [],
    cdom: [],
    hotDeals: 0,
  };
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

export function buildAllSnapshots(
  listings: readonly IngestListingDelta[],
  cdomDaysByCluster: ReadonlyMap<string, number>,
  aiVerdictByAd: ReadonlyMap<string, string>,
  priceEvents: readonly IngestPriceEvent[],
  generatedAt: string,
): BuiltSnapshot[] {
  const buckets: Record<SnapshotKey, SnapshotRow[]> = {
    r1_sec: [],
    r1_new: [],
    r2: [],
    r3: [],
    r4plus: [],
  };

  const flatsAcc = createAccumulator();
  const bizAcc = createAccumulator();

  for (const l of listings) {
    if (l.status !== "active") continue;
    const ppsm =
      l.price_usd !== null && l.area_total > 0 ? Math.round(l.price_usd / l.area_total) : null;
    const cdom = cdomDaysByCluster.get(l.cluster_id) ?? 0;
    const isBiz = Boolean(l.is_business_apartment);

    const acc = isBiz ? bizAcc : flatsAcc;
    acc.activeCount++;
    if (ppsm !== null && isValidMarketPpsm(l.price_usd, l.area_total)) acc.ppsm.push(ppsm);
    if (l.gross_yield_pct !== null) acc.yieldPct.push(l.gross_yield_pct);
    acc.cdom.push(cdom);
    if (l.deal_score >= 80) acc.hotDeals++;

    const totalDropUsd = computeEffectiveDropUsd(
      l.first_price_usd,
      l.price_usd,
      l.area_total,
    );

    const key = getSnapshotKey(l.rooms as RoomCount, l.is_new_build);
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
      is_new_build: l.is_new_build,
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
      ai_verdict: aiVerdictByAd.get(l.ad_id) ?? null,
    });
  }

  const out: BuiltSnapshot[] = [];

  for (const key of ["r1_sec", "r1_new", "r2", "r3", "r4plus"] as const) {
    const sorted = buckets[key].sort((a, b) => b.deal_score - a.deal_score);
    const col = encodeColumnarSnapshot(key, sorted, generatedAt);
    out.push({ key, body: JSON.stringify(col), updated_at: generatedAt });
  }

  const flatsStats = finalizeSegment(flatsAcc);
  const bizStats = finalizeSegment(bizAcc);
  const dailyStats: DailyStatsSnapshot = {
    generated_at: generatedAt,
    // Backward-compatible top-level fields reflect regular residential flats
    active_count: flatsStats.active_count,
    total_active_count: flatsStats.active_count + bizStats.active_count,
    median_ppsm: flatsStats.median_ppsm,
    median_gross_yield_pct: flatsStats.median_gross_yield_pct,
    median_cdom_days: flatsStats.median_cdom_days,
    hot_deals_score_80plus: flatsStats.hot_deals_score_80plus,
    flats: flatsStats,
    business_apartments: bizStats,
  };

  out.push({
    key: "daily_stats",
    body: JSON.stringify(dailyStats),
    updated_at: generatedAt,
  });

  out.push({
    key: "price_events_90d",
    body: JSON.stringify({
      generated_at: generatedAt,
      count: priceEvents.length,
      events: priceEvents.slice(0, 500),
    }),
    updated_at: generatedAt,
  });

  return out;
}
