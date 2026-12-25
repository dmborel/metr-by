import { haversineMeters, normalizeMinskAddress, type NormalizedListing } from "@metr-by/shared";

export type Tier1MatchReason = "yandex_key" | "exact_address" | "geo_150m" | "snb_area_visual";

export interface CandidatePair {
  readonly a: NormalizedListing;
  readonly b: NormalizedListing;
  readonly matchReason: Tier1MatchReason;
}

const MAX_AREA_DIFF_M2 = 1.0;
const MAX_SNB_VISUAL_AREA_DIFF_M2 = 10.0;
const MAX_SNB_VISUAL_PRICE_DIFF_RATIO = 0.03;
const MAX_GEO_DISTANCE_M = 60;
const MAX_SURNAME_GEO_SANITY_M = 250;

/**
 * Compares normalized house tokens, treating corps ("8к1") and slash ("8/1")
 * variants as equivalent across Kufar and Realt.by.
 */
export function housesMatchForDedup(houseA: string, houseB: string): boolean {
  if (houseA === houseB) return true;
  return houseA.replace(/\//g, "к") === houseB.replace(/\//g, "к");
}

/**
 * Compares normalized street names across Kufar (full name, e.g. "франциска скорины")
 * and Realt.by (surname-only, e.g. "скорины" or initial "ф скорины"), while rejecting
 * distinct numbered/prefixed streets like "1-й кольцова" vs "2-й кольцова".
 */
export function streetsMatchForDedup(streetA: string, streetB: string): boolean {
  if (streetA === streetB) return true;
  const ta = streetA.split(" ").filter(Boolean);
  const tb = streetB.split(" ").filter(Boolean);
  if (ta.length === 0 || tb.length === 0) return false;

  const lastA = ta[ta.length - 1]!;
  const lastB = tb[tb.length - 1]!;
  if (lastA !== lastB || lastA.length < 4) return false;

  if (ta.length === 1 || tb.length === 1) return true;

  if (ta.length === 2 && tb.length === 2) {
    const firstA = ta[0]!;
    const firstB = tb[0]!;
    if (
      (firstA.length === 1 && firstB.startsWith(firstA)) ||
      (firstB.length === 1 && firstA.startsWith(firstB))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Compares normalized Minsk street + house across two listings.
 * Returns "match" when both point to the same building, "mismatch" when both have
 * parseable addresses that disagree, or "unknown" when address parts are missing.
 */
export function compareNormalizedBuildings(
  a: NormalizedListing,
  b: NormalizedListing,
): "match" | "mismatch" | "unknown" {
  if (!a.address || !b.address) return "unknown";
  const na = normalizeMinskAddress(a.address);
  const nb = normalizeMinskAddress(b.address);
  if (!na.street_norm || !nb.street_norm || !na.house_norm || !nb.house_norm) {
    return "unknown";
  }
  if (!housesMatchForDedup(na.house_norm, nb.house_norm)) {
    return "mismatch";
  }
  if (!streetsMatchForDedup(na.street_norm, nb.street_norm)) {
    return "mismatch";
  }
  if (
    na.street_norm !== nb.street_norm &&
    a.geo &&
    b.geo &&
    haversineMeters(a.geo, b.geo) > MAX_SURNAME_GEO_SANITY_M
  ) {
    return "mismatch";
  }
  return "match";
}

/**
 * Returns true when `area_total` or `area_snb` pairs match within `maxDiffM2`.
 */
export function areasMatchWithin(
  a: NormalizedListing,
  b: NormalizedListing,
  maxDiffM2: number = MAX_AREA_DIFF_M2,
): boolean {
  if (Math.abs(a.area_total - b.area_total) <= maxDiffM2) return true;
  if (a.area_snb !== null && Math.abs(a.area_snb - b.area_total) <= maxDiffM2) return true;
  if (b.area_snb !== null && Math.abs(a.area_total - b.area_snb) <= maxDiffM2) return true;
  if (a.area_snb !== null && b.area_snb !== null && Math.abs(a.area_snb - b.area_snb) <= maxDiffM2) {
    return true;
  }
  return false;
}

function isWideAreaSnbCandidate(a: NormalizedListing, b: NormalizedListing): boolean {
  if (a.source === b.source) return false;
  if (a.total_floors === null || b.total_floors === null || a.total_floors !== b.total_floors) {
    return false;
  }
  if (Math.abs(a.area_total - b.area_total) > MAX_SNB_VISUAL_AREA_DIFF_M2) return false;
  if (a.price_usd === null || b.price_usd === null || a.price_usd <= 0 || b.price_usd <= 0) {
    return false;
  }
  const priceDiffRatio = Math.abs(a.price_usd - b.price_usd) / Math.max(a.price_usd, b.price_usd);
  return priceDiffRatio <= MAX_SNB_VISUAL_PRICE_DIFF_RATIO;
}

/**
 * Hard structural check between two listings.
 * Vetoes:
 *  - Different floor -> never merge
 *  - Either listing is a new-build -> never auto-merge
 *  - Different room count -> never merge
 *  - Area diff > 1.0 m² (checking area_total & area_snb) -> veto unless cross-portal
 *    exact building + same total_floors + price within 3% + area diff <= 10 m² (visual-only)
 *  - Both have total_floors and they differ -> never merge
 */
export function isTier1Match(
  a: NormalizedListing,
  b: NormalizedListing,
): Tier1MatchReason | null {
  if (a.ad_id === b.ad_id) return null;
  if (a.is_new_build || b.is_new_build) return null;
  if (a.floor === null || b.floor === null || a.floor !== b.floor) return null;
  if (a.rooms !== b.rooms) return null;
  if (a.total_floors !== null && b.total_floors !== null && a.total_floors !== b.total_floors) {
    return null;
  }

  const tightArea = areasMatchWithin(a, b, MAX_AREA_DIFF_M2);
  const wideSnbArea = !tightArea && isWideAreaSnbCandidate(a, b);
  if (!tightArea && !wideSnbArea) return null;

  if (a.yandex_building_key && b.yandex_building_key) {
    if (a.yandex_building_key === b.yandex_building_key) {
      return tightArea ? "yandex_key" : "snb_area_visual";
    }
    return null;
  }

  // Normalize addresses once to both veto neighboring buildings and match exact same building
  const buildingCmp = compareNormalizedBuildings(a, b);
  if (buildingCmp === "mismatch") {
    return null;
  }
  const sameExactAddress = buildingCmp === "match";

  if (wideSnbArea) {
    return sameExactAddress ? "snb_area_visual" : null;
  }

  if (a.geo && b.geo && haversineMeters(a.geo, b.geo) <= MAX_GEO_DISTANCE_M) {
    return "geo_150m";
  }

  if (sameExactAddress) {
    return "exact_address";
  }

  return null;
}

/**
 * Tier-1 blocking across secondary-market listings.
 * Buckets by (rooms, floor, yandex_building_key) plus a geo bucket fallback for missing keys.
 */
export function findTier1CandidatePairs(listings: readonly NormalizedListing[]): CandidatePair[] {
  const secondary = listings.filter((l) => !l.is_new_build && l.floor !== null);
  const byRoomsFloor = new Map<string, NormalizedListing[]>();

  for (const l of secondary) {
    const key = `${l.rooms}:${l.floor}`;
    let bucket = byRoomsFloor.get(key);
    if (!bucket) {
      bucket = [];
      byRoomsFloor.set(key, bucket);
    }
    bucket.push(l);
  }

  const pairs: CandidatePair[] = [];

  for (const group of byRoomsFloor.values()) {
    for (let i = 0; i < group.length; i++) {
      const a = group[i]!;
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j]!;
        const reason = isTier1Match(a, b);
        if (reason) {
          pairs.push({ a, b, matchReason: reason });
        }
      }
    }
  }

  return pairs;
}
