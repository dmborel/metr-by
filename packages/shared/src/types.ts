/**
 * Branded integer USD dollar amount (never cents).
 */
export type UsdDollars = number & { readonly __brand: "UsdDollars" };

export function asUsdDollars(value: number): UsdDollars {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Invalid UsdDollars value: ${value}`);
  }
  return Math.round(value) as UsdDollars;
}

/**
 * Explicit lat/lon struct so Kufar's GeoJSON [lon, lat] can never be silently swapped.
 */
export interface GeoPoint {
  readonly lat: number;
  readonly lon: number;
}

export type RoomCount = 1 | 2 | 3 | 4 | 5;

export type ListingStatus = "active" | "inactive";

export type ListingSource = "kufar" | "realt";

export type SnapshotKey = "r1_sec" | "r1_new" | "r2" | "r3" | "r4plus";

export type AllSnapshotKey = SnapshotKey | "daily_stats" | "price_events_90d";

export type SweepRunType = "incremental" | "full_sharded" | "rent_weekly";

export type SweepRunStatus = "ok" | "partial" | "failed";

export type AiVerdictTier = "strong_buy" | "good_deal" | "fair" | "caution" | "avoid";

export type RenovationTier =
  | "shell"
  | "needs_work"
  | "livable"
  | "modern"
  | "designer"
  | "unknown";

export interface NormalizedListing {
  readonly ad_id: string;
  readonly source: ListingSource;
  readonly ad_link: string;
  readonly list_time: string;
  readonly price_usd: UsdDollars | null;
  readonly price_byn: number | null;
  readonly currency: string | null;
  readonly rooms: RoomCount;
  readonly area_total: number;
  readonly area_snb: number | null;
  readonly area_living: number | null;
  readonly area_kitchen: number | null;
  readonly floor: number | null;
  readonly total_floors: number | null;
  readonly year_built: number | null;
  readonly is_new_build: boolean;
  readonly is_business_apartment: boolean;
  readonly house_type: string | null;
  readonly flat_repair: string | null;
  readonly ceiling_height: string | null;
  readonly balcony: string | null;
  readonly bathroom: string | null;
  readonly district: string | null;
  readonly microdistrict: string | null;
  readonly apartment_complex: string | null;
  readonly distance_to_center_km: number | null;
  readonly address: string | null;
  readonly yandex_building_key: string | null;
  readonly geo: GeoPoint | null;
  readonly metro_station: string | null;
  readonly metro_walk_min: number | null;
  readonly subject: string;
  readonly body_short: string | null;
  readonly image_paths: readonly string[];
  readonly cover_image_path: string | null;
  readonly company_ad: boolean;
  readonly account_id: string | null;
  readonly seller_name: string | null;
  readonly trademark: string | null;
  readonly vat_number: string | null;
  readonly payload_hash: string;
}

export interface ClusterSummary {
  readonly cluster_id: string;
  readonly canonical_ad_id: string;
  readonly first_seen_at: string;
  readonly member_count: number;
  readonly min_price_usd: UsdDollars | null;
  readonly max_price_usd: UsdDollars | null;
  readonly updated_at: string;
}

export interface PriceEvent {
  readonly ad_id: string;
  readonly cluster_id: string;
  readonly observed_at: string;
  readonly prev_price_usd: UsdDollars;
  readonly new_price_usd: UsdDollars;
  readonly delta_usd: number;
  readonly delta_pct: number;
  readonly is_alert_worthy: boolean;
}

export interface RentBenchmark {
  readonly district: string;
  readonly rooms: RoomCount;
  readonly median_rent_usd: UsdDollars;
  readonly median_rent_per_m2: number;
  readonly sample_size: number;
  readonly updated_at: string;
}

export interface DealScoreBreakdown {
  readonly discount_points: number;
  readonly yield_points: number;
  readonly metro_points: number;
  readonly dom_points: number;
  readonly layout_points: number;
}

export interface DealScoreResult {
  readonly score: number;
  readonly peer_discount_pct: number | null;
  readonly gross_yield_pct: number | null;
  readonly payback_years: number | null;
  readonly breakdown: DealScoreBreakdown;
}

export interface AiVerdict {
  readonly ad_id: string;
  readonly payload_hash: string;
  readonly model: string;
  readonly verdict: AiVerdictTier;
  readonly summary: string;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly red_flags: readonly string[];
  readonly renovation_tier: RenovationTier;
  readonly analyzed_at: string;
}

export interface SegmentDailyStats {
  readonly active_count: number;
  readonly median_ppsm: number | null;
  readonly median_gross_yield_pct: number | null;
  readonly median_cdom_days: number | null;
  readonly hot_deals_score_80plus: number;
}

export interface DailyStatsSnapshot {
  readonly generated_at: string;
  readonly active_count: number;
  readonly total_active_count: number;
  readonly median_ppsm: number | null;
  readonly median_gross_yield_pct: number | null;
  readonly median_cdom_days: number | null;
  readonly hot_deals_score_80plus: number;
  readonly flats: SegmentDailyStats;
  readonly business_apartments: SegmentDailyStats;
}

export function getSnapshotKey(rooms: RoomCount, isNewBuild: boolean): SnapshotKey {
  if (rooms === 1) return isNewBuild ? "r1_new" : "r1_sec";
  if (rooms === 2) return "r2";
  if (rooms === 3) return "r3";
  return "r4plus";
}

export function kufarThumbUrl(imagePath: string): string {
  if (/^https?:\/\//i.test(imagePath)) {
    return imagePath;
  }
  return `https://rms.kufar.by/v1/list_thumbs_2x/${imagePath}`;
}
