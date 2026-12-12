import { asUsdDollars, type NormalizedListing, type RentBenchmark, type RoomCount } from "@metr-by/shared";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  return sorted[mid]!;
}

/**
 * Aggregates weekly Minsk long-term rental listings into median monthly rent
 * and median rent per m² by (district, rooms), plus a citywide '__all__' fallback.
 */
export function computeRentBenchmarks(
  listings: readonly NormalizedListing[],
  updatedAt: string,
): RentBenchmark[] {
  const groups = new Map<string, { district: string; rooms: RoomCount; rents: number[]; perM2: number[] }>();

  const pushSample = (district: string, rooms: RoomCount, priceUsd: number, area: number) => {
    const key = `${district}::${rooms}`;
    let g = groups.get(key);
    if (!g) {
      g = { district, rooms, rents: [], perM2: [] };
      groups.set(key, g);
    }
    g.rents.push(priceUsd);
    g.perM2.push(priceUsd / area);
  };

  for (const l of listings) {
    if (l.price_usd === null || l.price_usd < 100 || l.price_usd > 10_000 || l.area_total <= 0) {
      continue;
    }
    if (l.district) {
      pushSample(l.district, l.rooms, l.price_usd, l.area_total);
    }
    pushSample("__all__", l.rooms, l.price_usd, l.area_total);
  }

  const benchmarks: RentBenchmark[] = [];
  for (const g of groups.values()) {
    if (g.rents.length < 3 && g.district !== "__all__") continue;
    if (g.rents.length === 0) continue;
    benchmarks.push({
      district: g.district,
      rooms: g.rooms,
      median_rent_usd: asUsdDollars(median(g.rents)),
      median_rent_per_m2: Number(median(g.perM2).toFixed(2)),
      sample_size: g.rents.length,
      updated_at: updatedAt,
    });
  }

  return benchmarks;
}

export function lookupRentPerM2(
  benchmarks: readonly RentBenchmark[],
  district: string | null,
  rooms: RoomCount,
): number | null {
  if (district) {
    const exact = benchmarks.find((b) => b.district === district && b.rooms === rooms);
    if (exact) return exact.median_rent_per_m2;
  }
  const fallback = benchmarks.find((b) => b.district === "__all__" && b.rooms === rooms);
  return fallback?.median_rent_per_m2 ?? null;
}
