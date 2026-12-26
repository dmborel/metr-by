import { createHash } from "node:crypto";
import {
  extractRealtBootstrapFromHtml,
  extractRealtPriceHistoryFromHtml,
  parseRealtAd,
  type ListingStateEntry,
  type RealtBootstrapLookups,
  type RealtPriceHistoryExtraction,
} from "@metr-by/shared";
import type { RawFetchedAd } from "../kufar/client.js";

export const REALT_BASE_URL = "https://realt.by";
export const REALT_FLATS_URL = "https://realt.by/sale/flats/";
export const REALT_GRAPHQL_URL = "https://realt.by/bff/graphql";
export const REALT_MINSK_TOWN_UUID = "4cb07174-7b00-11eb-8943-0cc47adabd66";
export const REALT_FLATS_CATEGORY = 5;

const DEFAULT_PAGE_SIZE = 100;
const BASE_DELAY_MS = 1000;
const JITTER_MS = 350;
const MAX_RETRIES = 3;

export const REALT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "ru-BY,ru;q=0.9,en;q=0.8",
  "Accept-Encoding": "gzip, deflate, br",
  Origin: REALT_BASE_URL,
  Referer: REALT_FLATS_URL,
};

const SEARCH_OBJECTS_QUERY = `query searchObjects($data: GetObjectsByAddressInput!) {
  searchObjects(data: $data) {
    body {
      results {
        uuid
        code
        price
        priceCurrency
        pricePerM2
        rooms
        areaTotal
        areaLiving
        areaKitchen
        storey
        storeys
        buildingYear
        availableYear
        address
        streetName
        houseNumber
        stateDistrictName
        townDistrictUuid
        location
        metroStationName
        metroTime
        houseType
        wallMaterial
        repairState
        balconyType
        objectType
        agencyName
        agencyUuid
        companyName
        contactName
        userUuid
        headline
        title
        description
        images
        createdAt
        updatedAt
        priceChangeDirection
        priceChangeDate
      }
      pagination {
        page
        pageSize
        totalCount
      }
    }
  }
}`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitteredDelayMs(): number {
  return BASE_DELAY_MS + Math.floor(Math.random() * JITTER_MS);
}

export function computeRealtStableHash(rawObj: Record<string, unknown>): string {
  const volatileKeys = new Set(["updatedAt", "customSorting", "isFavorite"]);
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(rawObj).sort()) {
    if (volatileKeys.has(key)) continue;
    filtered[key] = rawObj[key];
  }
  return createHash("sha256").update(JSON.stringify(filtered)).digest("hex").slice(0, 24);
}

export async function bootstrapRealtLookups(): Promise<RealtBootstrapLookups> {
  const res = await fetch(REALT_FLATS_URL, {
    method: "GET",
    headers: {
      "User-Agent": REALT_HEADERS["User-Agent"]!,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": REALT_HEADERS["Accept-Language"]!,
      "Accept-Encoding": "gzip, deflate, br",
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    throw new Error(`Realt.by bootstrap GET failed with HTTP ${res.status}`);
  }

  const html = await res.text();
  return extractRealtBootstrapFromHtml(html, new Date().toISOString());
}

export interface RealtSweepResult {
  readonly ok: boolean;
  readonly lookups: RealtBootstrapLookups;
  readonly pagesFetched: number;
  readonly totalReported: number;
  readonly adsRawCount: number;
  readonly adsSkipped: number;
  readonly items: RawFetchedAd[];
  readonly error?: string;
}

async function fetchRealtGraphqlPage(
  page: number,
  pageSize: number,
  sortByUpdated = false,
): Promise<{
  results: unknown[];
  totalCount: number;
}> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const dataPayload: Record<string, unknown> = {
        where: {
          category: REALT_FLATS_CATEGORY,
          addressV2: [{ townUuid: REALT_MINSK_TOWN_UUID }],
        },
        pagination: { page, pageSize },
      };
      if (sortByUpdated) {
        dataPayload.sort = [{ by: "updatedAt", order: "DESC" }];
      }
      const res = await fetch(REALT_GRAPHQL_URL, {
        method: "POST",
        headers: {
          ...REALT_HEADERS,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          operationName: "searchObjects",
          variables: { data: dataPayload },
          query: SEARCH_OBJECTS_QUERY,
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 403) {
        throw new Error("Realt.by returned HTTP 403 (WAF/ASN block); stopping politely");
      }

      if (res.status === 429 || res.status >= 500) {
        const backoff = 1500 * attempt + Math.floor(Math.random() * 500);
        await sleep(backoff);
        continue;
      }

      if (!res.ok) {
        throw new Error(`Realt.by GraphQL HTTP ${res.status}`);
      }

      const json = (await res.json()) as {
        data?: {
          searchObjects?: {
            body?: {
              results?: unknown[];
              pagination?: { totalCount?: number };
            };
          };
        };
        errors?: Array<{ message?: string }>;
      };

      if (json.errors && json.errors.length > 0) {
        throw new Error(`Realt.by GraphQL error: ${json.errors[0]?.message ?? "unknown"}`);
      }

      const body = json.data?.searchObjects?.body;
      return {
        results: Array.isArray(body?.results) ? body.results : [],
        totalCount: Number(body?.pagination?.totalCount ?? 0),
      };
    } catch (err) {
      lastError = err;
      if (err instanceof Error && err.message.includes("HTTP 403")) {
        throw err;
      }
      if (attempt < MAX_RETRIES) {
        await sleep(1200 * attempt);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function sweepRealtMinsk(options?: {
  limitPages?: number | null;
  pageSize?: number;
  sortByUpdated?: boolean;
}): Promise<RealtSweepResult> {
  const lookups = await bootstrapRealtLookups();
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const maxPages = options?.limitPages ?? 200;
  const sortByUpdated = options?.sortByUpdated ?? false;

  const items: RawFetchedAd[] = [];
  const seenIds = new Set<string>();
  let pagesFetched = 0;
  let totalReported = 0;
  let adsRawCount = 0;
  let adsSkipped = 0;

  try {
    for (let page = 1; page <= maxPages; page++) {
      await sleep(jitteredDelayMs());
      const { results, totalCount } = await fetchRealtGraphqlPage(page, pageSize, sortByUpdated);
      pagesFetched++;
      if (totalCount > 0) totalReported = totalCount;
      adsRawCount += results.length;

      for (const rawObj of results) {
        const hash =
          rawObj && typeof rawObj === "object"
            ? computeRealtStableHash(rawObj as Record<string, unknown>)
            : "invalid";
        const parsed = parseRealtAd(rawObj, lookups, hash);
        if (!parsed.ok) {
          adsSkipped++;
          continue;
        }
        if (seenIds.has(parsed.listing.ad_id)) continue;
        seenIds.add(parsed.listing.ad_id);
        items.push({ listing: parsed.listing, rawPayload: rawObj });
      }

      const totalPages = totalReported > 0 ? Math.ceil(totalReported / pageSize) : page;
      if (results.length < pageSize || page >= totalPages) {
        break;
      }
    }

    return {
      ok: true,
      lookups,
      pagesFetched,
      totalReported,
      adsRawCount,
      adsSkipped,
      items,
    };
  } catch (err) {
    return {
      ok: false,
      lookups,
      pagesFetched,
      totalReported,
      adsRawCount,
      adsSkipped,
      items,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchRealtPriceHistory(
  code: string | number,
  fetcher: typeof fetch = fetch,
): Promise<RealtPriceHistoryExtraction | null> {
  const url = `${REALT_BASE_URL}/sale-flats/object/${code}/`;
  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: {
        "User-Agent": REALT_HEADERS["User-Agent"]!,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": REALT_HEADERS["Accept-Language"]!,
        "Accept-Encoding": "gzip, deflate, br",
        Referer: REALT_FLATS_URL,
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    return extractRealtPriceHistoryFromHtml(html);
  } catch {
    return null;
  }
}

export async function backfillRealtPriceHistories(
  items: readonly RawFetchedAd[],
  priorStateByAd: ReadonlyMap<string, ListingStateEntry>,
  options: {
    readonly limit: number;
    readonly fetcher?: typeof fetch;
    readonly delayMs?: () => number;
  },
): Promise<Map<string, RealtPriceHistoryExtraction>> {
  const results = new Map<string, RealtPriceHistoryExtraction>();
  if (options.limit <= 0) return results;

  const candidates: { adId: string; code: string }[] = [];
  for (const { listing, rawPayload } of items) {
    if (listing.source !== "realt") continue;
    const prior = priorStateByAd.get(listing.ad_id);
    if (prior?.has_price_history) continue;

    const raw = rawPayload as { priceChangeDirection?: unknown; code?: unknown } | null;
    if (!raw || raw.priceChangeDirection === null || raw.priceChangeDirection === undefined) {
      continue;
    }
    const code =
      raw.code !== undefined && raw.code !== null
        ? String(raw.code)
        : listing.ad_id.replace(/^realt:/, "");
    if (!code) continue;

    candidates.push({ adId: listing.ad_id, code });
    if (candidates.length >= options.limit) break;
  }

  const getDelay = options.delayMs ?? jitteredDelayMs;
  for (let i = 0; i < candidates.length; i++) {
    if (i > 0) await sleep(getDelay());
    const { adId, code } = candidates[i]!;
    const extracted = await fetchRealtPriceHistory(code, options.fetcher);
    if (extracted && !extracted.forbidPriceHistory && extracted.points.length > 0) {
      results.set(adId, extracted);
    }
  }

  return results;
}
