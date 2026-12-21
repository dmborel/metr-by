import { haversineMeters, normalizeMinskAddress, type NormalizedListing } from "@metr-by/shared";

export interface CandidatePair {
  readonly a: NormalizedListing;
  readonly b: NormalizedListing;
  readonly matchReason: "yandex_key" | "exact_address" | "geo_150m";
}

const MAX_AREA_DIFF_M2 = 1.0;
const MAX_GEO_DISTANCE_M = 60;

/**
 * Hard structural check between two listings.
 * Vetoes:
 *  - Different floor -> never merge
 *  - Either listing is a new-build -> never auto-merge
 *  - Different room count -> never merge
 *  - Area diff > 1.0 m² -> never merge
 *  - Both have total_floors and they differ -> never merge
 */
export function isTier1Match(
  a: NormalizedListing,
  b: NormalizedListing,
): "yandex_key" | "exact_address" | "geo_150m" | null {
  if (a.ad_id === b.ad_id) return null;
  if (a.is_new_build || b.is_new_build) return null;
  if (a.floor === null || b.floor === null || a.floor !== b.floor) return null;
  if (a.rooms !== b.rooms) return null;
  if (Math.abs(a.area_total - b.area_total) > MAX_AREA_DIFF_M2) return null;
  if (a.total_floors !== null && b.total_floors !== null && a.total_floors !== b.total_floors) {
    return null;
  }

  if (a.yandex_building_key && b.yandex_building_key) {
    if (a.yandex_building_key === b.yandex_building_key) {
      return "yandex_key";
    }
    return null;
  }

  // Normalize addresses once to both veto neighboring buildings and match exact same building
  let sameExactAddress = false;
  if (a.address && b.address) {
    const na = normalizeMinskAddress(a.address);
    const nb = normalizeMinskAddress(b.address);
    if (na.street_norm && nb.street_norm && na.house_norm && nb.house_norm) {
      if (na.street_norm !== nb.street_norm || na.house_norm !== nb.house_norm) {
        return null;
      }
      sameExactAddress = true;
    }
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
