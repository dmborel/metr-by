import { createHash } from "node:crypto";
import { setDefaultResultOrder } from "node:dns";
import { setDefaultAutoSelectFamily } from "node:net";
import { KufarPageSchema, parseKufarAd, type NormalizedListing } from "@metr-by/shared";
import type { KufarShard } from "./shards.js";

// Prevent IPv6 Happy Eyeballs stalls inside Docker Desktop / VPN environments
setDefaultResultOrder("ipv4first");
setDefaultAutoSelectFamily(false);

const KUFAR_SEARCH_URL = "https://api.kufar.by/search-api/v2/search/rendered-paginated";

export const KUFAR_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Encoding": "gzip",
  Origin: "https://re.kufar.by",
  Referer: "https://re.kufar.by/",
};

export interface RawFetchedAd {
  readonly listing: NormalizedListing;
  readonly rawPayload: unknown;
}

export interface ShardSweepResult {
  readonly shardId: string;
  readonly ok: boolean;
  readonly pagesFetched: number;
  readonly adsRawCount: number;
  readonly adsSkipped: number;
  readonly items: RawFetchedAd[];
  readonly error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function politeDelayMs(): number {
  return 900 + Math.floor(Math.random() * 400);
}

/**
 * Computes a stable content hash over meaningful normalized listing fields,
 * intentionally excluding volatile Kufar fields (calculator FX conversions,
 * price_byn, list_time bumps, paid_services, per-request rotated account_id,
 * and raw price_usd which is evaluated separately through the FX-jitter deadband).
 */
export function computeStableContentHash(listing: NormalizedListing): string {
  const stable = {
    rooms: listing.rooms,
    area_total: listing.area_total,
    area_snb: listing.area_snb,
    area_living: listing.area_living,
    area_kitchen: listing.area_kitchen,
    floor: listing.floor,
    total_floors: listing.total_floors,
    year_built: listing.year_built,
    is_new_build: listing.is_new_build,
    house_type: listing.house_type,
    flat_repair: listing.flat_repair,
    ceiling_height: listing.ceiling_height,
    balcony: listing.balcony,
    bathroom: listing.bathroom,
    district: listing.district,
    microdistrict: listing.microdistrict,
    apartment_complex: listing.apartment_complex,
    distance_to_center_km: listing.distance_to_center_km,
    address: listing.address,
    yandex_building_key: listing.yandex_building_key,
    geo: listing.geo,
    subject: listing.subject,
    body_short: listing.body_short,
    image_paths: listing.image_paths,
    company_ad: listing.company_ad,
    seller_name: listing.seller_name,
    trademark: listing.trademark,
    vat_number: listing.vat_number,
  };
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex").slice(0, 32);
}

async function fetchJsonWithRetries(url: string, maxAttempts = 3): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: KUFAR_HEADERS,
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 403 || res.status === 429) {
        const snippet = (await res.text()).slice(0, 160);
        throw new Error(`HTTP ${res.status} from Kufar (${snippet})`);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      return await res.json();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(1500 * attempt);
      }
    }
  }
  throw lastError;
}

export async function sweepShard(
  shard: KufarShard,
  options: { readonly limitPages: number | null; readonly skipDelay?: boolean },
): Promise<ShardSweepResult> {
  const items: RawFetchedAd[] = [];
  let pagesFetched = 0;
  let adsRawCount = 0;
  let adsSkipped = 0;
  let cursor: string | null = null;
  const seenCursors = new Set<string>();

  try {
    while (true) {
      if (options.limitPages !== null && pagesFetched >= options.limitPages) {
        break;
      }
      if (pagesFetched > 0 && !options.skipDelay) {
        await sleep(politeDelayMs());
      }

      const url = new URL(KUFAR_SEARCH_URL);
      for (const [k, v] of Object.entries(shard.params)) {
        url.searchParams.set(k, v);
      }
      if (cursor) {
        url.searchParams.set("cursor", cursor);
      }

      const json = await fetchJsonWithRetries(url.toString());
      const parsedPage = KufarPageSchema.safeParse(json);
      if (!parsedPage.success) {
        throw new Error(`Invalid page payload: ${parsedPage.error.message}`);
      }

      pagesFetched++;
      const ads = parsedPage.data.ads;
      adsRawCount += ads.length;

      for (const rawAd of ads) {
        const res = parseKufarAd(rawAd, "");
        if (res.ok) {
          const stableHash = computeStableContentHash(res.listing);
          items.push({
            listing: { ...res.listing, payload_hash: stableHash },
            rawPayload: rawAd,
          });
        } else {
          adsSkipped++;
          console.warn(
            `[kufar] skipped malformed ad in shard=${shard.id} ad_id=${res.ad_id ?? "?"}: ${res.reason}`,
          );
        }
      }

      const nextPage = parsedPage.data.pagination?.pages.find((p) => p.label === "next");
      const nextToken = nextPage?.token ?? null;
      if (!nextToken || seenCursors.has(nextToken) || ads.length === 0) {
        break;
      }
      seenCursors.add(nextToken);
      cursor = nextToken;
    }

    return {
      shardId: shard.id,
      ok: true,
      pagesFetched,
      adsRawCount,
      adsSkipped,
      items,
    };
  } catch (err) {
    const cause =
      err instanceof Error && "cause" in err && err.cause
        ? ` (cause: ${err.cause instanceof Error ? err.cause.message : String(err.cause)})`
        : "";
    return {
      shardId: shard.id,
      ok: false,
      pagesFetched,
      adsRawCount,
      adsSkipped,
      items,
      error: `${err instanceof Error ? err.message : String(err)}${cause}`,
    };
  }
}
